import {
  findDataSourceById,
  findSeasonById,
  findSnapshotById,
  listSnapshotsByStatus,
  type DataSnapshot,
  type DataSource,
  type Db,
} from '@wonderscout/db';
import type { SeasonCode } from '@wonderscout/scouting-engine';
import { isSeasonCode } from './constants.js';
import { ScoutingServiceError } from './errors.js';
import { assertSnapshotActive, assertSyntheticSource } from './guards.js';
import { loadSnapshotInputs } from './loader.js';
import { mapSnapshotToPlayerRecords, type MappedSnapshot, type SnapshotInputs } from './mapping.js';

/**
 * Read-only views of validated synthetic snapshots. Shared by the scoring path (`runScouting`) and the MCP read
 * tools, so every consumer passes the same boundary: active, synthetic source, supported season, consistent rows.
 * Nothing in this module writes, and nothing here runs the engine.
 */

export interface ValidatedSnapshot {
  snapshot: DataSnapshot;
  source: DataSource;
  seasonCode: SeasonCode;
}

export interface LoadedSnapshot extends ValidatedSnapshot {
  inputs: SnapshotInputs;
  mapped: MappedSnapshot;
}

/**
 * Loads one snapshot and applies every boundary guard, in the same order the scoring path uses:
 * exists, active, source exists, synthetic source, season supported.
 */
export async function loadValidatedSnapshot(db: Db, snapshotId: string): Promise<ValidatedSnapshot> {
  const snapshot = await findSnapshotById(db, snapshotId);
  if (!snapshot) {
    throw new ScoutingServiceError('snapshot_not_found', `snapshot ${snapshotId} does not exist`);
  }
  assertSnapshotActive(snapshot);

  const source = await findDataSourceById(db, snapshot.sourceId);
  if (!source) {
    throw new ScoutingServiceError('snapshot_inconsistent', `snapshot ${snapshot.id} references a missing source`);
  }
  assertSyntheticSource(source);

  const season = await findSeasonById(db, snapshot.seasonId);
  if (!season || !isSeasonCode(season.code)) {
    throw new ScoutingServiceError('snapshot_inconsistent', `snapshot ${snapshot.id} has an unsupported season`);
  }
  return { snapshot, source, seasonCode: season.code };
}

/** Full validated load: boundary guards, rows read through the repositories, and the pure mapping. */
export async function loadMappedSnapshot(db: Db, snapshotId: string): Promise<LoadedSnapshot> {
  const validated = await loadValidatedSnapshot(db, snapshotId);
  const inputs = await loadSnapshotInputs(db, validated.snapshot, validated.seasonCode);
  const mapped = mapSnapshotToPlayerRecords(inputs);
  return { ...validated, inputs, mapped };
}

/**
 * Active snapshots whose source passes the synthetic check, newest activation first. Real-data snapshots are
 * silently left out of the list: they are not an error for the caller, just not something this layer exposes.
 */
export async function listSyntheticActiveSnapshots(db: Db): Promise<DataSnapshot[]> {
  const active = await listSnapshotsByStatus(db, 'active');
  const result: DataSnapshot[] = [];
  for (const snapshot of active) {
    const source = await findDataSourceById(db, snapshot.sourceId);
    if (source && isSyntheticSource(source)) result.push(snapshot);
  }
  return result;
}

function isSyntheticSource(source: DataSource): boolean {
  try {
    assertSyntheticSource(source);
    return true;
  } catch {
    return false;
  }
}
