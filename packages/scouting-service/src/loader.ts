import {
  listExternalIdsForPlayers,
  listPlayersByIds,
  listSnapshotObservations,
  listSnapshotScope,
  listSourceRecords,
  playerExternalIds,
  type DataSnapshot,
  type Db,
} from '@wonderscout/db';
import { ENGINE_PROVENANCE, PROVIDER_PROVENANCE, type PlayerDataProvenance } from '@wonderscout/scouting-engine';
import { IDENTITY_CONTEXT_FILE, POSITION_SOURCE_FILE } from './constants.js';
import type { ObservationInput, PositionRecordInput, SnapshotInputs, StatRowInput } from './mapping.js';

/**
 * Reads one snapshot's rows through the db repositories and shapes them as the pure mapping expects.
 * Read-only: nothing here writes, and nothing here decides eligibility (that belongs to the guards and the engine).
 */
export async function loadSnapshotInputs(
  db: Db,
  snapshot: Pick<DataSnapshot, 'id' | 'seasonId'>,
  seasonCode: string,
  provenance: PlayerDataProvenance = ENGINE_PROVENANCE,
): Promise<SnapshotInputs> {
  const statRows = await listSnapshotScope(db, { seasonId: snapshot.seasonId, snapshotId: snapshot.id });
  const playerIds = statRows.map((row) => row.playerId);

  const [players, observations, positionRows, allRecords, externalIds] = await Promise.all([
    listPlayersByIds(db, playerIds),
    listSnapshotObservations(db, snapshot.id),
    provenance === PROVIDER_PROVENANCE
      ? listSourceRecords(db, { snapshotId: snapshot.id, sourceFile: IDENTITY_CONTEXT_FILE })
      : listSourceRecords(db, { snapshotId: snapshot.id, sourceFile: POSITION_SOURCE_FILE }),
    listSourceRecords(db, { snapshotId: snapshot.id }),
    provenance === PROVIDER_PROVENANCE ? listExternalIdsForPlayers(db, { seasonId: snapshot.seasonId, playerIds }) : Promise.resolve([]),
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
    aggregationPolicy: o.aggregationPolicy,
    calculationVersion: o.calculationVersion,
    value: o.value,
    nullReason: o.nullReason,
    sourceRecordIds: o.sourceRecordIds,
  }));
  const positionRecords: PositionRecordInput[] =
    provenance === PROVIDER_PROVENANCE
      ? providerPositionRecords(positionRows, externalIds)
      : positionRows.map((r) => ({ id: r.id, sourceRowKey: r.sourceRowKey, rawValue: r.rawValue }));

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

/**
 * Provider positions come from each player's identity-context record (`context:<externalId>`, whose payload carries the
 * exact label). Each record is cited by its own source record id and tied to the player through the season's external id.
 */
function providerPositionRecords(
  contextRows: readonly { id: string; sourceRowKey: string; rawValue: string | null }[],
  externalIds: readonly { playerId: string; externalId: string }[],
): PositionRecordInput[] {
  const playerByExternal = new Map(externalIds.map((e) => [e.externalId, e.playerId]));
  const out: PositionRecordInput[] = [];
  for (const row of contextRows) {
    const externalId = row.sourceRowKey.startsWith('context:') ? row.sourceRowKey.slice('context:'.length) : null;
    const playerId = externalId === null ? undefined : playerByExternal.get(externalId);
    if (playerId === undefined || row.rawValue === null) continue;
    const payload = JSON.parse(row.rawValue) as { position?: unknown };
    if (typeof payload.position !== 'string' || payload.position.trim() === '') continue;
    out.push({ id: row.id, sourceRowKey: row.sourceRowKey, rawValue: payload.position, playerId });
  }
  return out;
}
