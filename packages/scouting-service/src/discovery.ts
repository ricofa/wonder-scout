import type { Db } from '@wonderscout/db';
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
  const candidates: DiscoveredCandidate[] = output.candidates.map((c) => {
    const source = byId.get(c.playerId);
    if (!source) throw new ScoutingServiceError('snapshot_inconsistent', `candidate ${c.playerId} has no population record`);
    return {
      ...c,
      evidence: { positionSourceRecordId: source.positionSourceRecordId, dobEvidenceRef: source.dobEvidenceRef, minutes: source.minutesEvidence },
    };
  });
  return { ...output, candidates, snapshotId: loaded.snapshot.id, season: loaded.seasonCode, minimumMinutes, dataProvenance: loaded.dataProvenance };
}
