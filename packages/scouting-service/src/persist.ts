import {
  claimRunByIdempotencyKey,
  createRun,
  finalizeRunWithCandidates,
  findRunByIdempotencyKey,
  releaseRunLease,
  takeOverStaleRun,
  type Db,
  type ScoutingRun,
} from '@wonderscout/db';
import type {
  ENGINE_CONTRACT_VERSION,
  EvidenceRef,
  ScoutingQuery,
  ScoutingRunOutput,
  ScoredCandidate,
} from '@wonderscout/scouting-engine';
import { SCORER_VERSION } from './constants.js';
import type { MappedSnapshot, MetricDefinitionRef } from './mapping.js';

/** Stored `result` of a run: the engine response plus the versions and metric definitions it was computed under. */
export interface StoredRunResult {
  contractVersion: typeof ENGINE_CONTRACT_VERSION;
  snapshotId: string;
  run: ScoutingRunOutput;
  kbVersion: string;
  metricDefinitions: MetricDefinitionRef[];
}

/** Outcome as stored in the database (see OUTCOME_MAP). */
export type StoredOutcome = NonNullable<ScoutingRun['scoutingOutcome']>;

export interface PersistedRun {
  runId: string;
  created: boolean;
  outcome: StoredOutcome;
  candidateCount: number;
  result: StoredRunResult;
}

export interface PersistInput {
  /** Engine lease owner for this request. Only this owner can finalize the run it holds. */
  leaseOwner: string;
  /** Engine lease length. An expired lease lets another request with the same key take the run over. */
  leaseMs: number;
  userId: string;
  snapshotId: string;
  seasonId: string;
  query: ScoutingQuery;
  filters: Record<string, unknown>;
  kbVersion: string;
  traceId: string | null;
  idempotencyKey: string | null;
  run: ScoutingRunOutput;
  mapped: MappedSnapshot;
  result: StoredRunResult;
}

/**
 * Either this call wrote the run, or the run already existed (completed, or still held by a live lease). The caller
 * decides what an existing run means; this function never reports a stale run as held.
 */
export type PersistOutcome = { kind: 'created'; persisted: PersistedRun } | { kind: 'existing'; run: ScoutingRun };

/** Engine outcome to the database enum. The names differ on purpose: the DB says what was found. */
const OUTCOME_MAP = {
  recommended: 'candidates_found',
  insufficient_evidence: 'insufficient_evidence',
  role_not_supported: 'role_not_supported',
} as const;

/**
 * Claims the run under a lease, then writes its candidates and completion in ONE transaction (see
 * finalizeRunWithCandidates). Concurrency rules:
 *  - a new key claims the run by insert (partial unique index: one winner);
 *  - an existing `created` run whose lease expired is taken over under the SAME run_id; stale candidates are replaced;
 *  - an existing `created` run with a live lease is reported as existing (the caller answers in_progress);
 *  - any failure releases the lease, so a retry can take over at once. The run is never marked failed here, so a
 *    key is never burned by a transient error.
 * Candidate rows are built before any row is written, so a deterministic error leaves no run behind.
 */
export async function persistRun(db: Db, input: PersistInput): Promise<PersistOutcome> {
  const candidateRows = input.run.candidates.map((candidate) => candidateRow(candidate, input.mapped));
  const outcome = OUTCOME_MAP[input.run.outcome];
  const lease = { owner: input.leaseOwner, leaseMs: input.leaseMs };
  const runValues = {
    userId: input.userId,
    snapshotId: input.snapshotId,
    seasonId: input.seasonId,
    evaluationDate: input.query.evaluationDate,
    filters: input.filters,
    roleId: input.query.roleId,
    scorerVersion: SCORER_VERSION,
    kbVersion: input.kbVersion,
    traceId: input.traceId,
    idempotencyKey: input.idempotencyKey,
  };

  let runRow: ScoutingRun;
  if (input.idempotencyKey !== null) {
    const claim = await claimRunByIdempotencyKey(db, { ...runValues, idempotencyKey: input.idempotencyKey, lease });
    if (claim.claimed) {
      runRow = claim.run;
    } else {
      const existing = await findRunByIdempotencyKey(db, { userId: input.userId, idempotencyKey: input.idempotencyKey });
      if (!existing) throw new Error('idempotency claim was refused but no run holds the key');
      if (existing.runStatus !== 'created') return { kind: 'existing', run: existing };
      const taken = await takeOverStaleRun(db, { runId: existing.id, leaseOwner: input.leaseOwner, leaseMs: input.leaseMs });
      if (!taken) {
        // Live lease held by another worker, or it just completed. Report the current row.
        const current = await findRunByIdempotencyKey(db, { userId: input.userId, idempotencyKey: input.idempotencyKey });
        return { kind: 'existing', run: current ?? existing };
      }
      runRow = taken;
    }
  } else {
    runRow = await createRun(db, { ...runValues, lease });
  }

  try {
    await finalizeRunWithCandidates(db, {
      runId: runRow.id,
      leaseOwner: input.leaseOwner,
      candidates: candidateRows.map((row) => ({ ...row, runId: runRow.id })),
      scoutingOutcome: outcome,
      result: input.result,
    });
    return {
      kind: 'created',
      persisted: {
        runId: runRow.id,
        created: true,
        outcome,
        candidateCount: candidateRows.length,
        result: input.result,
      },
    };
  } catch (error) {
    await releaseRunLease(db, { runId: runRow.id, leaseOwner: input.leaseOwner });
    throw error;
  }
}

/**
 * One candidate row. `fit_score` is numeric(5,2), so the engine's canonical 2-decimal value is stored exactly.
 * A value that is not a 2-decimal number is refused here rather than silently rounded.
 */
function candidateRow(candidate: ScoredCandidate, mapped: MappedSnapshot) {
  const provenance = mapped.provenanceByPlayer.get(candidate.playerId);
  if (!provenance) {
    throw new Error(`candidate ${candidate.playerId} has no provenance record`);
  }
  const hundredths = Math.round(candidate.fitScore * 100);
  if (Math.abs(hundredths / 100 - candidate.fitScore) > 1e-9) {
    throw new Error(`candidate ${candidate.playerId} fit score ${candidate.fitScore} is not a 2-decimal value`);
  }
  const evidence: EvidenceRef[] = candidate.evidence;
  return {
    playerId: candidate.playerId,
    rank: candidate.rank,
    fitScore: candidate.fitScore,
    coverage: {
      fitScoreExact: candidate.fitScore,
      position: candidate.position,
      minutesPlayed: candidate.minutesPlayed,
      age: candidate.age,
      metricKeys: evidence.map((e) => e.metricKey),
      peerCounts: evidence.map((e) => ({ metricKey: e.metricKey, peerCount: e.peerCount })),
      positionSourceRecordId: provenance.positionSourceRecordId,
      minutesSourceRecordId: provenance.minutesSourceRecordId,
      dobEvidenceRef: provenance.dobEvidenceRef,
    },
    evidence,
  };
}
