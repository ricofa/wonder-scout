import { describe, expect, it } from 'vitest';
import { PROVIDER_PROVENANCE } from '@wonderscout/scouting-engine';
import { ScoutingServiceError, type ScoutingServiceErrorCode } from '../src/errors.js';
import { buildDiscoveryPopulation, type ExternalIdRef, type MatchRowRef } from '../src/discovery-population.js';
import type { ObservationInput, PlayerInput, PositionRecordInput, SnapshotInputs, StatRowInput } from '../src/mapping.js';

/** Pure tests for the discovery read model: aggregate season totals on provider data, with traceable evidence. */

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const P3 = '33333333-3333-4333-8333-333333333333';
const M = (n: number) => `5000000${n}-0000-4000-8000-00000000000${n}`;
const CTX_1 = '61111111-1111-4111-8111-111111111111';
const CTX_2 = '62222222-2222-4222-8222-222222222222';
const CTX_3 = '63333333-3333-4333-8333-333333333333';

const matchRows: MatchRowRef[] = [
  { id: M(1), sourceFile: 'player_match_stats.parquet', sourceRowKey: '100:match:1:100' },
  { id: M(2), sourceFile: 'player_match_stats.parquet', sourceRowKey: '100:match:2:100' },
  { id: M(3), sourceFile: 'player_match_stats.parquet', sourceRowKey: '200:match:1:200' },
];
const externalIds: ExternalIdRef[] = [
  { playerId: P1, externalId: '100', sourceNamespace: 'openplay' },
  { playerId: P2, externalId: '200', sourceNamespace: 'openplay' },
];

function minutesObs(playerId: string, value: number, sourceRecordIds: string[], namespace = 'openplay'): ObservationInput {
  return {
    playerId,
    metricKey: 'minutes',
    sourceNamespace: namespace,
    metricDefinitionId: 'def-minutes',
    metricVersion: 1,
    unit: 'minutes',
    formula: 'openplay minutes only; never mixed across providers',
    aggregationPolicy: 'sum deduplicated match rows; null in a played row makes the season metric unobserved',
    calculationVersion: 'real-data-staging@1',
    value,
    nullReason: null,
    sourceRecordIds,
  };
}

function provider(overrides: Partial<SnapshotInputs> = {}): SnapshotInputs {
  const statRows: StatRowInput[] = [
    { playerId: P1, minutes: 180, positionGroup: 'MID' },
    { playerId: P2, minutes: 90, positionGroup: 'FWD' },
    { playerId: P3, minutes: 0, positionGroup: 'MID' },
  ];
  const players: PlayerInput[] = [
    { id: P1, birthDate: '2003-04-12', dobVerificationStatus: 'verified', dobSourceRef: 'evidence:dob:p1' },
    { id: P2, birthDate: '2004-01-01', dobVerificationStatus: 'verified', dobSourceRef: 'evidence:dob:p2' },
    { id: P3, birthDate: null, dobVerificationStatus: 'unverified_source_value', dobSourceRef: null },
  ];
  const positionRecords: PositionRecordInput[] = [
    { id: CTX_1, sourceRowKey: 'context:100', rawValue: 'DML', playerId: P1 },
    { id: CTX_2, sourceRowKey: 'context:200', rawValue: 'AML', playerId: P2 },
  ];
  return {
    snapshotId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    seasonCode: '2025-26',
    snapshotSourceRecordIds: [M(1), M(2), M(3), CTX_1, CTX_2, CTX_3],
    statRows,
    players,
    observations: [
      minutesObs(P1, 180, [M(1), M(2)]),
      minutesObs(P2, 90, [M(3)]),
      minutesObs(P3, 0, []),
    ],
    positionRecords,
    ...overrides,
  };
}

function codeOf(action: () => unknown): ScoutingServiceErrorCode | 'no_error' {
  try {
    action();
    return 'no_error';
  } catch (error) {
    if (error instanceof ScoutingServiceError) return error.code;
    throw error;
  }
}

describe('buildDiscoveryPopulation (provider aggregate totals)', () => {
  it('accepts a season total that cites every match row, and carries the stored aggregation rule', () => {
    const [p1] = buildDiscoveryPopulation(provider(), PROVIDER_PROVENANCE, matchRows, externalIds);
    expect(p1).toMatchObject({
      playerId: P1,
      position: 'DML',
      minutes: { value: 180 },
      positionSourceRecordId: CTX_1,
      dobEvidenceRef: 'evidence:dob:p1',
    });
    expect(p1?.minutesEvidence).toEqual({
      sourceNamespace: 'openplay',
      aggregation: {
        formula: 'openplay minutes only; never mixed across providers',
        aggregationPolicy: 'sum deduplicated match rows; null in a played row makes the season metric unobserved',
        calculationVersion: 'real-data-staging@1',
        metricVersion: 1,
      },
      sourceRecordIds: [M(1), M(2)],
      matchRowCount: 2,
    });
  });

  it('refuses a season total that cites fewer match rows than the player has', () => {
    const inputs = provider({ observations: [minutesObs(P1, 180, [M(1)]), minutesObs(P2, 90, [M(3)]), minutesObs(P3, 0, [])] });
    expect(codeOf(() => buildDiscoveryPopulation(inputs, PROVIDER_PROVENANCE, matchRows, externalIds))).toBe('snapshot_inconsistent');
  });

  it('refuses a season total that cites a record which is not one of the player match rows', () => {
    const inputs = provider({ observations: [minutesObs(P1, 180, [M(1), M(3)]), minutesObs(P2, 90, [M(3)]), minutesObs(P3, 0, [])] });
    expect(codeOf(() => buildDiscoveryPopulation(inputs, PROVIDER_PROVENANCE, matchRows, externalIds))).toBe('snapshot_inconsistent');
  });

  it('refuses observations that mix namespaces, even when one is the provider namespace', () => {
    const inputs = provider({
      observations: [minutesObs(P1, 180, [M(1), M(2)]), minutesObs(P2, 90, [M(3)], 'fpl'), minutesObs(P3, 0, [])],
    });
    expect(codeOf(() => buildDiscoveryPopulation(inputs, PROVIDER_PROVENANCE, matchRows, externalIds))).toBe('real_data_blocked');
  });

  it('refuses provider data labelled with the synthetic namespace', () => {
    const inputs = provider({ observations: [minutesObs(P1, 180, [M(1), M(2)], 'synthetic-fixture'), minutesObs(P2, 90, [M(3)], 'synthetic-fixture'), minutesObs(P3, 0, [], 'synthetic-fixture')] });
    expect(codeOf(() => buildDiscoveryPopulation(inputs, PROVIDER_PROVENANCE, matchRows, externalIds))).toBe('real_data_blocked');
  });

  it('leaves a provider player with no exact position out of the population', () => {
    const inputs = provider({ positionRecords: [{ id: CTX_1, sourceRowKey: 'context:100', rawValue: 'DML', playerId: P1 }] });
    const ids = buildDiscoveryPopulation(inputs, PROVIDER_PROVENANCE, matchRows, externalIds).map((p) => p.playerId);
    expect(ids).toEqual([P1]);
  });

  it('refuses a minutes value that differs from the stat row', () => {
    const inputs = provider({ observations: [minutesObs(P1, 170, [M(1), M(2)]), minutesObs(P2, 90, [M(3)]), minutesObs(P3, 0, [])] });
    expect(codeOf(() => buildDiscoveryPopulation(inputs, PROVIDER_PROVENANCE, matchRows, externalIds))).toBe('snapshot_inconsistent');
  });
});
