import {
  listPlayersByIds,
  listSnapshotObservations,
  listSnapshotScope,
  listSourceRecords,
  type DataSnapshot,
  type Db,
} from '@wonderscout/db';
import { POSITION_SOURCE_FILE } from './constants.js';
import type { ObservationInput, PositionRecordInput, SnapshotInputs, StatRowInput } from './mapping.js';

/**
 * Reads one snapshot's rows through the db repositories and shapes them as the pure mapping expects.
 * Read-only: nothing here writes, and nothing here decides eligibility (that belongs to the guards and the engine).
 */
export async function loadSnapshotInputs(
  db: Db,
  snapshot: Pick<DataSnapshot, 'id' | 'seasonId'>,
  seasonCode: string,
): Promise<SnapshotInputs> {
  const statRows = await listSnapshotScope(db, { seasonId: snapshot.seasonId, snapshotId: snapshot.id });
  const playerIds = statRows.map((row) => row.playerId);

  const [players, observations, positionRows, allRecords] = await Promise.all([
    listPlayersByIds(db, playerIds),
    listSnapshotObservations(db, snapshot.id),
    listSourceRecords(db, { snapshotId: snapshot.id, sourceFile: POSITION_SOURCE_FILE }),
    listSourceRecords(db, { snapshotId: snapshot.id }),
  ]);

  const stats: StatRowInput[] = statRows.map((row) => ({
    playerId: row.playerId,
    minutes: row.minutes,
    positionGroup: row.positionGroup,
  }));
  const observationInputs: ObservationInput[] = observations.map((o) => ({
    playerId: o.playerId,
    metricKey: o.metricKey,
    sourceNamespace: o.sourceNamespace,
    metricDefinitionId: o.metricDefinitionId,
    metricVersion: o.metricVersion,
    unit: o.unit,
    formula: o.formula,
    calculationVersion: o.calculationVersion,
    value: o.value,
    nullReason: o.nullReason,
    sourceRecordIds: o.sourceRecordIds,
  }));
  const positionRecords: PositionRecordInput[] = positionRows.map((r) => ({
    id: r.id,
    sourceRowKey: r.sourceRowKey,
    rawValue: r.rawValue,
  }));

  return {
    snapshotId: snapshot.id,
    seasonCode,
    snapshotSourceRecordIds: allRecords.map((r) => r.id),
    statRows: stats,
    players: players.map((p) => ({
      id: p.id,
      birthDate: p.birthDate,
      dobVerificationStatus: p.dobVerificationStatus,
      dobSourceRef: p.dobSourceRef,
    })),
    observations: observationInputs,
    positionRecords,
  };
}
