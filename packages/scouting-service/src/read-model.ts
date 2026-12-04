import {
  findDataSourceById,
  findSeasonById,
  findSnapshotById,
  listSnapshotsByStatus,
  type DataSnapshot,
  type DataSource,
  type Db,
} from '@wonderscout/db';
import { ENGINE_PROVENANCE, PROVIDER_PROVENANCE, type PlayerDataProvenance, type SeasonCode } from '@wonderscout/scouting-engine';
import { ASSESSMENT_CAPABILITY, DISCOVERY_CAPABILITY, isSeasonCode } from './constants.js';
import { ScoutingServiceError } from './errors.js';
import {
  assertApprovedPopulation,
  assertCapabilityPermitted,
  assertSnapshotActive,
  assertSyntheticSource,
  isRegisteredSynthetic,
} from './guards.js';
import { loadSnapshotInputs } from './loader.js';
import { loadProviderAggregateSources } from './aggregate-provenance.js';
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
  /** The real label of the rows: `synthetic-fixture` for registered fixtures, `provider-data` otherwise. */
  dataProvenance: PlayerDataProvenance;
}

/**
 * Loads one snapshot and applies every boundary guard, in the same order the scoring path uses:
 * exists, active, source exists, source permitted for the capability, season supported. Without a capability only
 * registered synthetic sources pass (scoring). With a capability, real sources pass only with recorded activation.
 */
export async function loadValidatedSnapshot(db: Db, snapshotId: string, capability?: string): Promise<ValidatedSnapshot> {
  const snapshot = await findSnapshotById(db, snapshotId);
  if (!snapshot) {
    throw new ScoutingServiceError('snapshot_not_found', `snapshot ${snapshotId} does not exist`);
  }
  assertSnapshotActive(snapshot);

  const source = await findDataSourceById(db, snapshot.sourceId);
  if (!source) {
    throw new ScoutingServiceError('snapshot_inconsistent', `snapshot ${snapshot.id} references a missing source`);
  }
  if (capability === undefined) assertSyntheticSource(source);
  else assertCapabilityPermitted(snapshot, source, capability);

  const season = await findSeasonById(db, snapshot.seasonId);
  if (!season || !isSeasonCode(season.code)) {
    throw new ScoutingServiceError('snapshot_inconsistent', `snapshot ${snapshot.id} has an unsupported season`);
  }
  return { snapshot, source, seasonCode: season.code };
}

/** The provenance a source's data carries: registered synthetic sources are fixtures, everything else is provider data. */
export function dataProvenanceFor(source: DataSource): PlayerDataProvenance {
  return isRegisteredSynthetic(source) ? ENGINE_PROVENANCE : PROVIDER_PROVENANCE;
}

/** The single metric namespace shared by every observation, or undefined when there is none or they are mixed (fail closed). */
function uniformNamespace(observations: readonly { sourceNamespace: string }[]): string | undefined {
  const namespaces = new Set(observations.map((o) => o.sourceNamespace));
  return namespaces.size === 1 ? [...namespaces][0] : undefined;
}

/** Full validated load: boundary guards, rows read through the repositories, and the pure mapping. */
export async function loadMappedSnapshot(db: Db, snapshotId: string, capability?: string): Promise<LoadedSnapshot> {
  const validated = await loadValidatedSnapshot(db, snapshotId, capability);
  const dataProvenance = dataProvenanceFor(validated.source);
  const inputs = await loadSnapshotInputs(db, validated.snapshot, validated.seasonCode, dataProvenance);
  // The capability was checked by loadValidatedSnapshot. Only discovery or assessment on provider data may read a provider namespace.
  const providerReadCapability = capability === DISCOVERY_CAPABILITY || capability === ASSESSMENT_CAPABILITY;
  const acceptedProviderNamespace =
    providerReadCapability && dataProvenance === PROVIDER_PROVENANCE ? uniformNamespace(inputs.observations) : undefined;
  // Provider season totals are checked against the player's own match rows (aggregate provenance, 23I-J / 25B).
  const providerAggregates =
    dataProvenance === PROVIDER_PROVENANCE
      ? await loadProviderAggregateSources(db, snapshotId, validated.snapshot.seasonId, inputs.statRows.map((r) => r.playerId))
      : undefined;
  const mapped = mapSnapshotToPlayerRecords(inputs, dataProvenance, { acceptedProviderNamespace, providerAggregates });
  return { ...validated, inputs, mapped, dataProvenance };
}

/**
 * Guarded read for an Agent assessment (`assessment` capability). Fresh on every call: the verified-DOB population is
 * re-checked against the approved population, so a late DOB change blocks the read rather than leaking into a model
 * call. Synthetic snapshots pass unchanged. Tactical scoring is not reachable through this read.
 */
export async function loadAssessmentSnapshot(db: Db, snapshotId: string): Promise<LoadedSnapshot> {
  const loaded = await loadMappedSnapshot(db, snapshotId, ASSESSMENT_CAPABILITY);
  if (loaded.dataProvenance === PROVIDER_PROVENANCE) assertApprovedPopulation(loaded.snapshot, loaded.inputs.players);
  return loaded;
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
