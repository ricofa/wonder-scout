import { describe, expect, it } from 'vitest';
import { ScoutingServiceError, type ScoutingServiceErrorCode } from '../src/errors.js';
import {
  mapSnapshotToPlayerRecords,
  type ObservationInput,
  type PlayerInput,
  type PositionRecordInput,
  type SnapshotInputs,
  type StatRowInput,
} from '../src/mapping.js';

/** Mutable shape used by the tests, which edit single rows to create specific faults. */
interface MutableInputs {
  snapshotId: string;
  seasonCode: string;
  snapshotSourceRecordIds: string[];
  statRows: StatRowInput[];
  players: PlayerInput[];
  observations: ObservationInput[];
  positionRecords: PositionRecordInput[];
}

/** Pure tests: no database. They pin the mapping rules that the integration tests rely on. */

const SNAPSHOT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const STATS_1 = '31111111-1111-4111-8111-111111111111';
const STATS_2 = '32222222-2222-4222-8222-222222222222';
const POS_1 = '41111111-1111-4111-8111-111111111111';
const POS_2 = '42222222-2222-4222-8222-222222222222';

function observation(
  playerId: string,
  metricKey: string,
  value: number | null,
  sourceRecordIds: string[],
  nullReason: string | null = null,
): ObservationInput {
  return {
    playerId,
    metricKey,
    sourceNamespace: 'synthetic-fixture',
    metricDefinitionId: `def-${metricKey}`,
    metricVersion: 1,
    unit: 'count',
    formula: `synthetic count: ${metricKey}`,
    calculationVersion: 'synthetic-scouting-v1',
    value,
    nullReason,
    sourceRecordIds,
  };
}

/** Provider sources for fixtures whose players own no match rows: each value cites one record, which is accepted. */
const NO_OWNED_ROWS = { matchRows: [], externalIds: [] };

function validInputs(): MutableInputs {
  return {
    snapshotId: SNAPSHOT_ID,
    seasonCode: '2025-26',
    snapshotSourceRecordIds: [STATS_1, STATS_2, POS_1, POS_2],
    statRows: [
      { playerId: P1, minutes: 1800, positionGroup: 'MID' },
      { playerId: P2, minutes: 1500, positionGroup: 'FWD' },
    ],
    players: [
      { id: P1, birthDate: '2003-04-12', dobVerificationStatus: 'verified', dobSourceRef: 'evidence:dob:p1' },
      { id: P2, birthDate: null, dobVerificationStatus: 'unverified_source_value', dobSourceRef: null },
    ],
    observations: [
      observation(P1, 'minutes', 1800, [STATS_1]),
      observation(P1, 'key_passes', 12, [STATS_1]),
      observation(P1, 'assists', null, [], 'not_recorded'),
      observation(P2, 'minutes', 1500, [STATS_2]),
      observation(P2, 'shots', 7, [STATS_2]),
    ],
    positionRecords: [
      { id: POS_1, sourceRowKey: `position:${P1}:2025-26`, rawValue: 'AMC' },
      { id: POS_2, sourceRowKey: `position:${P2}:2025-26`, rawValue: 'FWL' },
    ],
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

describe('mapSnapshotToPlayerRecords', () => {
  it('maps identity, position, minutes provenance and a verified DOB with its evidence reference', () => {
    const { players, provenanceByPlayer } = mapSnapshotToPlayerRecords(validInputs());
    const p1 = players.find((p) => p.playerId === P1);
    expect(p1).toBeDefined();
    expect(p1?.position).toBe('AMC');
    expect(p1?.source).toBe('synthetic');
    expect(p1?.provenance).toBe('synthetic-fixture');
    expect(p1?.minutes).toEqual({ value: 1800, sourceRecordId: STATS_1 });
    expect(p1?.dob).toEqual({ status: 'verified', isoDate: '2003-04-12', sourceRecordId: 'evidence:dob:p1' });
    expect(provenanceByPlayer.get(P1)).toEqual({
      positionSourceRecordId: POS_1,
      minutesSourceRecordId: STATS_1,
      dobEvidenceRef: 'evidence:dob:p1',
    });
  });

  it('never passes a date for an unverified DOB, and keeps the metric value tied to its source record', () => {
    const { players, provenanceByPlayer } = mapSnapshotToPlayerRecords(validInputs());
    const p2 = players.find((p) => p.playerId === P2);
    expect(p2?.dob).toEqual({ status: 'unverified_source_value', isoDate: null, sourceRecordId: null });
    expect(provenanceByPlayer.get(P2)?.dobEvidenceRef).toBeNull();
    expect(p2?.metrics['shots']).toEqual({ value: 7, source: 'synthetic', sourceRecordId: STATS_2 });
  });

  it('carries an unobserved metric with its null reason and no source record, never as zero', () => {
    const { players } = mapSnapshotToPlayerRecords(validInputs());
    const p1 = players.find((p) => p.playerId === P1);
    expect(p1?.metrics['assists']).toEqual({
      value: null,
      source: 'synthetic',
      sourceRecordId: null,
      nullReason: 'not_recorded',
    });
  });

  it('produces the same players whatever order the rows arrive in', () => {
    const forward = mapSnapshotToPlayerRecords(validInputs());
    const reversed = validInputs();
    const shuffled: MutableInputs = {
      ...reversed,
      statRows: [...reversed.statRows].reverse(),
      players: [...reversed.players].reverse(),
      observations: [...reversed.observations].reverse(),
      positionRecords: [...reversed.positionRecords].reverse(),
    };
    const backward = mapSnapshotToPlayerRecords(shuffled);
    expect(backward.players).toEqual(forward.players);
    expect(backward.metricDefinitions).toEqual(forward.metricDefinitions);
  });

  it('lists each metric definition once, sorted by key', () => {
    const { metricDefinitions } = mapSnapshotToPlayerRecords(validInputs());
    expect(metricDefinitions.map((d) => d.metricKey)).toEqual(['assists', 'key_passes', 'minutes', 'shots']);
  });

  it('accepts provider observations only for the approved namespace, labelled as provider data', () => {
    const inputs = validInputs();
    const open = inputs.observations.map((o) => ({ ...o, sourceNamespace: 'openplay' }));
    const real = { ...inputs, observations: open };
    const mapped = mapSnapshotToPlayerRecords(real, 'provider-data', { acceptedProviderNamespace: 'openplay', providerAggregates: NO_OWNED_ROWS });
    expect(mapped.players.every((p) => p.provenance === 'provider-data')).toBe(true);
    expect(codeOf(() => mapSnapshotToPlayerRecords(real, 'provider-data'))).toBe('real_data_blocked');
    expect(codeOf(() => mapSnapshotToPlayerRecords(real, 'provider-data', { acceptedProviderNamespace: 'fpl' }))).toBe('real_data_blocked');
  });

  it('reads a provider namespace only under provider provenance, never under synthetic provenance', () => {
    const inputs = validInputs();
    const open = { ...inputs, observations: inputs.observations.map((o) => ({ ...o, sourceNamespace: 'openplay' })) };
    expect(codeOf(() => mapSnapshotToPlayerRecords(open, 'synthetic-fixture', { acceptedProviderNamespace: 'openplay' }))).toBe('real_data_blocked');
  });

  it('leaves provider players without a position out of the mapped set, but still fails synthetic snapshots', () => {
    const inputs = validInputs();
    const noPosition = { ...inputs, positionRecords: inputs.positionRecords.slice(1) };
    expect(codeOf(() => mapSnapshotToPlayerRecords(noPosition))).toBe('snapshot_inconsistent');
    const open = { ...noPosition, observations: noPosition.observations.map((o) => ({ ...o, sourceNamespace: 'openplay' })) };
    const mapped = mapSnapshotToPlayerRecords(open, 'provider-data', { acceptedProviderNamespace: 'openplay', providerAggregates: NO_OWNED_ROWS });
    expect(mapped.players.length).toBe(inputs.statRows.length - 1);
  });

  it('refuses mixed provider namespaces even when one of them is approved', () => {
    const inputs = validInputs();
    const mixed = { ...inputs, observations: inputs.observations.map((o, i) => ({ ...o, sourceNamespace: i === 0 ? 'fpl' : 'openplay' })) };
    expect(codeOf(() => mapSnapshotToPlayerRecords(mixed, 'provider-data', { acceptedProviderNamespace: 'openplay' }))).toBe('real_data_blocked');
  });

  it('refuses observations outside the synthetic namespace as real-data input', () => {
    const inputs = validInputs();
    inputs.observations[0] = { ...(inputs.observations[0] as ObservationInput), sourceNamespace: 'openplay-real' };
    expect(codeOf(() => mapSnapshotToPlayerRecords(inputs))).toBe('real_data_blocked');
  });

  it('refuses a value that cites no source record', () => {
    const inputs = validInputs();
    inputs.observations[1] = observation(P1, 'key_passes', 12, []);
    expect(codeOf(() => mapSnapshotToPlayerRecords(inputs))).toBe('snapshot_inconsistent');
  });

  it('refuses minutes that disagree with the stat row', () => {
    const inputs = validInputs();
    inputs.statRows[0] = { playerId: P1, minutes: 1700, positionGroup: 'MID' };
    expect(codeOf(() => mapSnapshotToPlayerRecords(inputs))).toBe('snapshot_inconsistent');
  });

  it('refuses a position record from another season', () => {
    const inputs = validInputs();
    inputs.positionRecords[0] = { id: POS_1, sourceRowKey: `position:${P1}:2026-27`, rawValue: 'AMC' };
    expect(codeOf(() => mapSnapshotToPlayerRecords(inputs))).toBe('snapshot_inconsistent');
  });

  it('refuses a player with no position record', () => {
    const inputs = validInputs();
    inputs.positionRecords = inputs.positionRecords.slice(0, 1);
    expect(codeOf(() => mapSnapshotToPlayerRecords(inputs))).toBe('snapshot_inconsistent');
  });

  it('refuses a season the engine does not support', () => {
    expect(codeOf(() => mapSnapshotToPlayerRecords({ ...validInputs(), seasonCode: '2024-25' }))).toBe(
      'snapshot_inconsistent',
    );
  });

  it('refuses a citation to a record of another snapshot (mixed inputs)', () => {
    const inputs = validInputs();
    const foreign = '39999999-9999-4999-8999-999999999999';
    inputs.observations[1] = observation(P1, 'key_passes', 12, [foreign]);
    expect(codeOf(() => mapSnapshotToPlayerRecords(inputs))).toBe('snapshot_inconsistent');
  });

  it('refuses a position record that does not belong to the snapshot', () => {
    const inputs = validInputs();
    inputs.snapshotSourceRecordIds = inputs.snapshotSourceRecordIds.filter((id) => id !== POS_2);
    expect(codeOf(() => mapSnapshotToPlayerRecords(inputs))).toBe('snapshot_inconsistent');
  });
});
