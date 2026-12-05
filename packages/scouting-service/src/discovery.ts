import {
  listPlayerSeasonStatsForPlayers,
  listPlayersByIds,
  listTeamsByIds,
  type Db,
} from '@wonderscout/db';
import { DiscoveryRequestSchema, exactLabelsFor, resolveMinutes, type DiscoveryRequest } from '@wonderscout/shared';
import { discoverCandidates, PROVIDER_PROVENANCE, type DiscoveredPlayer, type DiscoveryOutput } from '@wonderscout/scouting-engine';
import { requirePrincipal, type ScoutingContext } from './context.js';
import { ScoutingServiceError } from './errors.js';
import { DISCOVERY_CAPABILITY } from './constants.js';
import { assertApprovedPopulation } from './guards.js';
import { loadDiscoveryPopulation, type MinutesEvidence } from './discovery-population.js';

/** Gate B capability required to run position-first discovery on any snapshot. */
export { DISCOVERY_CAPABILITY } from './constants.js';

/** One discovered player and the stored records it was built from. */
export interface DiscoveredCandidate extends DiscoveredPlayer {
  displayName: string | null;
  teamName: string | null;
  evidence: {
    positionSourceRecordId: string;
    dobEvidenceRef: string | null;
    minutes: MinutesEvidence;
  };
}

export interface DiscoveryResult extends Omit<DiscoveryOutput, 'candidates'> {
  candidates: DiscoveredCandidate[];
  snapshotId: string;
  season: string;
  minimumMinutes: number;
  /** Source label of every returned row. Never reported as synthetic unless the source is a registered fixture. */
  dataProvenance: string;
}

/**
 * Position-first discovery. Read-only: nothing is persisted and no role is needed. A synthetic snapshot runs as before.
 * A real snapshot runs only with recorded `discovery` activation (see assertCapabilityPermitted).
 */
export async function runDiscovery(db: Db, ctx: ScoutingContext, input: unknown): Promise<DiscoveryResult> {
  await requirePrincipal(db, ctx);
  const parsed = DiscoveryRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new ScoutingServiceError('request_invalid', parsed.error.issues.map((i) => i.message).join('; '));
  }
  const request: DiscoveryRequest = parsed.data;
  const loaded = await loadDiscoveryPopulation(db, request.snapshotId, DISCOVERY_CAPABILITY);
  if (loaded.dataProvenance === PROVIDER_PROVENANCE) assertApprovedPopulation(loaded.snapshot, loaded.inputs.players);
  if (loaded.seasonCode !== request.season) {
    throw new ScoutingServiceError('season_mismatch', `snapshot is for ${loaded.seasonCode}, not ${request.season}`);
  }
  const minimumMinutes = resolveMinutes(request.minutes);
  const output = discoverCandidates(loaded.players, {
    season: loaded.seasonCode,
    positions: exactLabelsFor(request.families),
    evaluationDate: request.evaluationDate,
    ageMin: request.ageMin,
    ageMax: request.ageMax,
    minMinutes: minimumMinutes,
  });
  const byId = new Map(loaded.players.map((p) => [p.playerId, p]));
  const playerIds = output.candidates.map((c) => c.playerId);
  const names = new Map((await listPlayersByIds(db, playerIds)).map((p) => [p.id, p.displayName]));
  const teams = await teamNamesFor(db, { seasonId: loaded.snapshot.seasonId, snapshotId: loaded.snapshot.id, playerIds });
  const candidates: DiscoveredCandidate[] = output.candidates.map((c) => {
    const source = byId.get(c.playerId);
    if (!source) throw new ScoutingServiceError('snapshot_inconsistent', `candidate ${c.playerId} has no population record`);
    return {
      ...c,
      displayName: names.get(c.playerId) ?? null,
      teamName: teams.get(c.playerId) ?? null,
      evidence: { positionSourceRecordId: source.positionSourceRecordId, dobEvidenceRef: source.dobEvidenceRef, minutes: source.minutesEvidence },
    };
  });
  return { ...output, candidates, snapshotId: loaded.snapshot.id, season: loaded.seasonCode, minimumMinutes, dataProvenance: loaded.dataProvenance };
}

/** Team names of the given players in the snapshot's season. A player with no team row gets no entry. */
async function teamNamesFor(
  db: Db,
  input: { seasonId: string; snapshotId: string; playerIds: readonly string[] },
): Promise<Map<string, string>> {
  const rows = await listPlayerSeasonStatsForPlayers(db, input);
  const teamIds = [...new Set(rows.map((r) => r.teamId).filter((id): id is string => id !== null))];
  const teams = new Map((await listTeamsByIds(db, teamIds)).map((t) => [t.id, t.canonicalName]));
  const out = new Map<string, string>();
  for (const row of rows) {
    const name = row.teamId === null ? undefined : teams.get(row.teamId);
    if (name !== undefined && !out.has(row.playerId)) out.set(row.playerId, name);
  }
  return out;
}
