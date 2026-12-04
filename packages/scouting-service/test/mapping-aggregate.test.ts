import { describe, expect, it } from 'vitest';
import { PROVIDER_PROVENANCE } from '@wonderscout/scouting-engine';
import { ScoutingServiceError, type ScoutingServiceErrorCode } from '../src/errors.js';
import type { ExternalIdRef, MatchRowRef } from '../src/aggregate-provenance.js';
import { mapSnapshotToPlayerRecords, type ObservationInput, type SnapshotInputs } from '../src/mapping.js';

/** Provider season totals (25B): every metric and minutes must cite the player's complete set of owned match rows. */

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const SNAP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const M = (n: number) => `5000000${n}-0000-4000-8000-00000000000${n}`;
const POS_1 = '61111111-1111-4111-8111-111111111111';
const POS_2 = '62222222-2222-4222-8222-222222222222';
const METRICS = ['minutes', 'goals', 'shots'] as const;

const matchRows: MatchRowRef[] = [
  { id: M(1), sourceFile: 'player_match_stats.parquet', sourceRowKey: '100:match:1:100' },
  { id: M(2), sourceFile: 'player_match_stats.parquet', sourceRowKey: '100:match:2:100' },
  { id: M(3), sourceFile: 'player_match_stats.parquet', sourceRowKey: '200:match:1:200' },
];
const sources = {
  matchRows,
  externalIds: [
    { playerId: P1, externalId: '100', sourceNamespace: 'openplay' },
    { playerId: P2, externalId: '200', sourceNamespace: 'openplay' },
  ] satisfies ExternalIdRef[],
};

function obs(playerId: string, metricKey: string, value: number, sourceRecordIds: string[]): ObservationInput {
  return {
    playerId,
    metricKey,
    sourceNamespace: 'openplay',
    metricDefinitionId: `def-${metricKey}`,
    metricVersion: 1,
    unit: 'count',
    formula: 'openplay season total',
    aggregationPolicy: 'sum deduplicated match rows',
    calculationVersion: 'real-data-staging@1',
    value,
    nullReason: null,
    sourceRecordIds,
  };
}

/** P1 owns M1 and M2; P2 owns M3. Each metric cites exactly the owned rows unless a test overrides the citation. */
function inputs(overrides: { p1?: string[]; p2?: string[]; observations?: ObservationInput[] } = {}): SnapshotInputs {
  const p1 = overrides.p1 ?? [M(1), M(2)];
  const p2 = overrides.p2 ?? [M(3)];
  const observations = overrides.observations ?? [
    ...METRICS.map((k) => obs(P1, k, k === 'minutes' ? 180 : 2, p1)),
    ...METRICS.map((k) => obs(P2, k, k === 'minutes' ? 90 : 1, p2)),
  ];
  return {
    snapshotId: SNAP,
    seasonCode: '2025-26',
    snapshotSourceRecordIds: [M(1), M(2), M(3), POS_1, POS_2],
    statRows: [
      { playerId: P1, minutes: 180, positionGroup: 'MID' },
      { playerId: P2, minutes: 90, positionGroup: 'FWD' },
    ],
    players: [
      { id: P1, birthDate: null, dobVerificationStatus: 'unverified_source_value', dobSourceRef: null },
      { id: P2, birthDate: null, dobVerificationStatus: 'unverified_source_value', dobSourceRef: null },
    ],
    observations,
    positionRecords: [
      { id: POS_1, sourceRowKey: `context:100`, rawValue: 'DML', playerId: P1 },
      { id: POS_2, sourceRowKey: `context:200`, rawValue: 'AML', playerId: P2 },
    ],
  };
}

const options = { acceptedProviderNamespace: 'openplay', providerAggregates: sources };

function codeOf(action: () => unknown): ScoutingServiceErrorCode | 'no_error' {
  try {
    action();
    return 'no_error';
  } catch (error) {
    if (error instanceof ScoutingServiceError) return error.code;
    throw error;
  }
}

describe('provider aggregate citations in the mapper', () => {
  it('accepts a complete citation on every metric and minutes, with the contributing records attached', () => {
    const { players } = mapSnapshotToPlayerRecords(inputs(), PROVIDER_PROVENANCE, options);
    const p1 = players.find((p) => p.playerId === P1);
    expect(p1?.minutes).toMatchObject({
      value: 180,
      sourceRecordId: M(1),
      aggregate: { sourceRecordIds: [M(1), M(2)], matchRowCount: 2, aggregationPolicy: 'sum deduplicated match rows' },
    });
    expect(p1?.metrics['goals']).toMatchObject({
      value: 2,
      sourceRecordId: M(1),
      aggregate: { sourceRecordIds: [M(1), M(2)], matchRowCount: 2 },
    });
    expect(p1?.metrics['shots']?.aggregate?.sourceRecordIds).toEqual([M(1), M(2)]);
  });

  it('refuses a partial citation: a season total that omits an owned match row', () => {
    const partial = inputs({ p1: [M(1)] });
    expect(codeOf(() => mapSnapshotToPlayerRecords(partial, PROVIDER_PROVENANCE, options))).toBe('snapshot_inconsistent');
  });

  it('refuses a citation that adds a match row the player does not own', () => {
    const foreign = inputs({ p1: [M(1), M(2), M(3)] });
    expect(codeOf(() => mapSnapshotToPlayerRecords(foreign, PROVIDER_PROVENANCE, options))).toBe('snapshot_inconsistent');
  });

  it('refuses a provider metric when the match rows were not loaded', () => {
    expect(codeOf(() => mapSnapshotToPlayerRecords(inputs(), PROVIDER_PROVENANCE, { acceptedProviderNamespace: 'openplay' }))).toBe(
      'snapshot_inconsistent',
    );
  });

  it('accepts one traceable record for a player with no owned match rows, marked as zero rows', () => {
    const noRows = inputs({
      observations: [
        ...METRICS.map((k) => obs(P1, k, k === 'minutes' ? 180 : 2, [M(1)])),
        ...METRICS.map((k) => obs(P2, k, k === 'minutes' ? 90 : 1, [M(3)])),
      ],
    });
    const { players } = mapSnapshotToPlayerRecords(noRows, PROVIDER_PROVENANCE, {
      acceptedProviderNamespace: 'openplay',
      providerAggregates: { matchRows: [], externalIds: [] },
    });
    const p2 = players.find((p) => p.playerId === P2);
    expect(p2?.minutes.aggregate).toMatchObject({ sourceRecordIds: [M(3)], matchRowCount: 0 });
    expect(codeOf(() => mapSnapshotToPlayerRecords(inputs({ observations: [...METRICS.map((k) => obs(P1, k, 1, [M(1), M(2)])), ...METRICS.map((k) => obs(P2, k, 1, [M(3)]))] }), PROVIDER_PROVENANCE, { acceptedProviderNamespace: 'openplay', providerAggregates: { matchRows: [], externalIds: [] } }))).toBe('snapshot_inconsistent');
  });
});
