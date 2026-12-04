import { randomUUID } from 'node:crypto';
import {
  createRun,
  finalizeRunWithCandidates,
  findSnapshotById,
  releaseRunLease,
  type Db,
  type ScoutingRun,
} from '@wonderscout/db';
import type { DiscoveryRequest } from '@wonderscout/shared';
import { DiscoveryRequestSchema } from '@wonderscout/shared';
import { requirePrincipal, type ScoutingContext } from './context.js';
import { SCORER_VERSION } from './constants.js';
import { ScoutingServiceError } from './errors.js';
import { runDiscovery, type DiscoveryResult } from './discovery.js';

/** Lease held while a discovery run's candidates are written. Released on failure; a finished run needs none. */
const DISCOVERY_LEASE_MS = 60_000;

/** Stored `result` of a discovery run: what was read and under which provenance. Never a fit score or a ranking. */
export interface DiscoveryRunResultStored {
  kind: 'discovery';
  snapshotId: string;
  season: string;
  dataProvenance: string;
  minimumMinutes: number;
  candidateCount: number;
}

export interface PersistedDiscoveryRun {
  runId: string;
  outcome: 'candidates_found' | 'insufficient_evidence';
  candidateCount: number;
  discovery: DiscoveryResult;
  request: DiscoveryRequest;
}

/**
 * Persists one discovery run: the position-first candidate list of the approved (or synthetic) snapshot, as a run with
 * `run_type = 'discovery'`, no role and null fit scores. Every candidate keeps the position, minutes, age and DOB
 * evidence it was built from. Discovery is read-only up to this point; this is the only write.
 *
 * Each call creates a new run. Discovery runs carry no idempotency key in this milestone.
 */
export async function persistDiscoveryRun(
  db: Db,
  ctx: ScoutingContext,
  input: unknown,
  kbVersion: string,
): Promise<PersistedDiscoveryRun> {
  await requirePrincipal(db, ctx);
  const parsed = DiscoveryRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new ScoutingServiceError('request_invalid', parsed.error.issues.map((i) => i.message).join('; '));
  }
  const request = parsed.data;
  const discovery = await runDiscovery(db, ctx, request);
  const snapshot = await findSnapshotById(db, discovery.snapshotId);
  if (!snapshot) throw new ScoutingServiceError('snapshot_not_found', `snapshot ${discovery.snapshotId} does not exist`);

  const outcome = discovery.candidates.length > 0 ? 'candidates_found' : 'insufficient_evidence';
  const result: DiscoveryRunResultStored = {
    kind: 'discovery',
    snapshotId: discovery.snapshotId,
    season: discovery.season,
    dataProvenance: discovery.dataProvenance,
    minimumMinutes: discovery.minimumMinutes,
    candidateCount: discovery.candidates.length,
  };
  const leaseOwner = randomUUID();
  const run: ScoutingRun = await createRun(db, {
    userId: ctx.userId,
    snapshotId: discovery.snapshotId,
    seasonId: snapshot.seasonId,
    evaluationDate: request.evaluationDate,
    filters: {
      families: request.families,
      minutes: discovery.minimumMinutes,
      ageMin: request.ageMin,
      ageMax: request.ageMax,
      season: discovery.season,
      dataProvenance: discovery.dataProvenance,
    },
    roleId: null,
    runType: 'discovery',
    scorerVersion: SCORER_VERSION,
    kbVersion,
    traceId: null,
    idempotencyKey: null,
    lease: { owner: leaseOwner, leaseMs: DISCOVERY_LEASE_MS },
  });

  try {
    await finalizeRunWithCandidates(db, {
      runId: run.id,
      leaseOwner,
      candidates: discovery.candidates.map((c, index) => ({
        runId: run.id,
        playerId: c.playerId,
        rank: index + 1,
        fitScore: null,
        coverage: {
          position: c.position,
          minutesPlayed: c.minutes,
          age: c.age,
          positionSourceRecordId: c.evidence.positionSourceRecordId,
          minutesSourceRecordIds: [...c.evidence.minutes.sourceRecordIds],
          minutesMatchRowCount: c.evidence.minutes.matchRowCount,
          minutesAggregation: c.evidence.minutes.aggregation,
          dobEvidenceRef: c.evidence.dobEvidenceRef,
        },
        evidence: [],
      })),
      scoutingOutcome: outcome,
      result,
    });
  } catch (error) {
    await releaseRunLease(db, { runId: run.id, leaseOwner });
    throw error;
  }
  return { runId: run.id, outcome, candidateCount: discovery.candidates.length, discovery, request };
}
