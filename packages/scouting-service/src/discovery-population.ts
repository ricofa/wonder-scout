import { ENGINE_PROVENANCE, PROVIDER_PROVENANCE, type DiscoveryPlayer, type PlayerDataProvenance } from '@wonderscout/scouting-engine';
import type { Db } from '@wonderscout/db';
import { listExternalIdsForPlayers, listSourceRecords } from '@wonderscout/db';
import { MINUTES_METRIC_KEY, PROVIDER_MATCH_FILES, SYNTHETIC_NAMESPACE } from './constants.js';
import { ScoutingServiceError } from './errors.js';
import { loadSnapshotInputs } from './loader.js';
import { dobFor, indexSnapshot, type ObservationInput, type SnapshotInputs } from './mapping.js';
import { dataProvenanceFor, loadValidatedSnapshot } from './read-model.js';

/**
 * Discovery's read model. Season totals on provider data are aggregates: minutes cites every match row the player
 * contributed, and the stored aggregation rule is carried with it. Scoring keeps the single-record mapper. This module
 * never cites one match row as evidence for a season total.
 */

export interface MinutesEvidence {
  sourceNamespace: string;
  aggregation: { formula: string; aggregationPolicy: string | undefined; calculationVersion: string; metricVersion: number };
  /** Every contributing source record, sorted. */
  sourceRecordIds: readonly string[];
  /** How many provider match rows the total was built from (0 for synthetic fixtures). */
  matchRowCount: number;
}

export interface DiscoveryPopulationPlayer extends DiscoveryPlayer {
  positionSourceRecordId: string;
  dobEvidenceRef: string | null;
  minutesEvidence: MinutesEvidence;
}

export interface MatchRowRef {
  id: string;
  sourceFile: string;
  sourceRowKey: string;
}

export interface ExternalIdRef {
  playerId: string;
  externalId: string;
  sourceNamespace: string;
}

function fail(message: string): never {
  throw new ScoutingServiceError('snapshot_inconsistent', message);
}

/** The single namespace every observation shares, or undefined when none or several are present. */
function uniformNamespace(observations: readonly ObservationInput[]): string | undefined {
  const namespaces = new Set(observations.map((o) => o.sourceNamespace));
  return namespaces.size === 1 ? [...namespaces][0] : undefined;
}

/** Builds the discovery population from one snapshot's rows. Pure: no database access. */
export function buildDiscoveryPopulation(
  input: SnapshotInputs,
  provenance: PlayerDataProvenance,
  matchRows: readonly MatchRowRef[],
  externalIds: readonly ExternalIdRef[],
): DiscoveryPopulationPlayer[] {
  let namespace: string | undefined;
  if (provenance === PROVIDER_PROVENANCE) {
    namespace = uniformNamespace(input.observations);
    if (namespace === undefined || namespace === SYNTHETIC_NAMESPACE) {
      throw new ScoutingServiceError('real_data_blocked', 'provider observations must share one non-synthetic namespace');
    }
  } else if (provenance !== ENGINE_PROVENANCE) {
    throw new ScoutingServiceError('real_data_blocked', `unknown provenance ${String(provenance)}`);
  }
  const index = indexSnapshot(input, provenance, { acceptedProviderNamespace: namespace });
  const snapshotRecords = new Set(input.snapshotSourceRecordIds);
  const out: DiscoveryPopulationPlayer[] = [];

  for (const playerId of [...index.statByPlayer.keys()].sort()) {
    const stat = index.statByPlayer.get(playerId);
    const player = index.playerById.get(playerId);
    if (!stat) fail(`unreachable: stat row for ${playerId} vanished`);
    if (!player) fail(`player ${playerId} has a stat row but no player record`);

    const minutes = index.observationsByPlayer.get(playerId)?.get(MINUTES_METRIC_KEY);
    if (!minutes) fail(`player ${playerId} has no minutes observation`);
    if (minutes.value === null) fail(`player ${playerId} has unobserved minutes; a stat row requires minutes`);
    if (minutes.value !== stat.minutes) fail(`player ${playerId}: minutes observation ${minutes.value} differs from stat row ${stat.minutes}`);

    const position = index.positionByPlayer.get(playerId);
    if (!position) {
      if (provenance === PROVIDER_PROVENANCE) continue; // no exact position, so no family; excluded, not fatal
      fail(`player ${playerId} has no position record in this snapshot`);
    }

    const cited = [...minutes.sourceRecordIds].sort();
    for (const id of cited) if (!snapshotRecords.has(id)) fail(`minutes cites record ${id} outside the snapshot`);
    const ownedMatchIds = provenance === PROVIDER_PROVENANCE ? ownedMatchRows(playerId, matchRows, externalIds, namespace) : [];
    if (ownedMatchIds.length > 0) {
      if (cited.length !== ownedMatchIds.length || cited.some((id, i) => id !== ownedMatchIds[i])) {
        fail(`player ${playerId}: minutes cites ${cited.length} of ${ownedMatchIds.length} match rows; a season total must cite all of them`);
      }
    } else if (cited.length !== 1) {
      fail(`player ${playerId}: metric ${MINUTES_METRIC_KEY} must cite exactly one source record`);
    }

    out.push({
      playerId,
      season: index.season,
      position: position.code,
      minutes: { value: stat.minutes },
      dob: dobFor(player),
      positionSourceRecordId: position.sourceRecordId,
      dobEvidenceRef: player.dobVerificationStatus === 'verified' ? player.dobSourceRef : null,
      minutesEvidence: {
        sourceNamespace: minutes.sourceNamespace,
        aggregation: {
          formula: minutes.formula,
          aggregationPolicy: minutes.aggregationPolicy,
          calculationVersion: minutes.calculationVersion,
          metricVersion: minutes.metricVersion,
        },
        sourceRecordIds: cited,
        matchRowCount: ownedMatchIds.length,
      },
    });
  }
  return out;
}

function ownedMatchRows(playerId: string, matchRows: readonly MatchRowRef[], externalIds: readonly ExternalIdRef[], namespace: string | undefined): string[] {
  const keys = externalIds.filter((e) => e.playerId === playerId && e.sourceNamespace === namespace).map((e) => `${e.externalId}:`);
  if (keys.length === 0) return [];
  return matchRows
    .filter((r) => (PROVIDER_MATCH_FILES as readonly string[]).includes(r.sourceFile) && keys.some((k) => r.sourceRowKey.startsWith(k)))
    .map((r) => r.id)
    .sort();
}

/** Loads a snapshot through the capability gate and builds its discovery population. */
export async function loadDiscoveryPopulation(db: Db, snapshotId: string, capability: string) {
  const validated = await loadValidatedSnapshot(db, snapshotId, capability);
  const dataProvenance = dataProvenanceFor(validated.source);
  const inputs = await loadSnapshotInputs(db, validated.snapshot, validated.seasonCode, dataProvenance);
  let matchRows: MatchRowRef[] = [];
  let externalIds: ExternalIdRef[] = [];
  if (dataProvenance === PROVIDER_PROVENANCE) {
    const playerIds = inputs.statRows.map((r) => r.playerId);
    const files = await Promise.all(PROVIDER_MATCH_FILES.map((f) => listSourceRecords(db, { snapshotId, sourceFile: f })));
    matchRows = files.flat().map((r) => ({ id: r.id, sourceFile: r.sourceFile, sourceRowKey: r.sourceRowKey }));
    externalIds = await listExternalIdsForPlayers(db, { seasonId: validated.snapshot.seasonId, playerIds });
  }
  const players = buildDiscoveryPopulation(inputs, dataProvenance, matchRows, externalIds);
  return { ...validated, inputs, players, dataProvenance };
}
