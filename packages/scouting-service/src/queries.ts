import {
  findAssessmentForRun,
  findRunById,
  listAttemptsForRun,
  listRunCandidates,
  listRunsForUser,
  type Db,
  type ScoutingAssessment,
  type ScoutingCandidate,
  type ScoutingRun,
} from '@wonderscout/db';
import { requirePrincipal, isUuid, type ScoutingContext } from './context.js';
import { ScoutingServiceError } from './errors.js';

/**
 * Read-only scouting queries for the future MCP and API layers. This module never writes and never runs the engine.
 * Every query takes the trusted principal and returns only that principal's runs. A run owned by someone else is
 * reported as not found, so the existence of other users' runs is not revealed.
 */

export interface RunSummary {
  runId: string;
  snapshotId: string;
  roleId: string;
  evaluationDate: string;
  runStatus: ScoutingRun['runStatus'];
  scoutingOutcome: ScoutingRun['scoutingOutcome'];
  createdAt: Date;
  completedAt: Date | null;
}

export interface CandidateView {
  rank: number;
  playerId: string;
  fitScore: number | null;
  evidence: unknown;
  coverage: unknown;
}

export interface RunDetail {
  run: RunSummary;
  candidates: CandidateView[];
}

const MAX_LIST_LIMIT = 100;

export async function listRunsForPrincipal(
  db: Db,
  ctx: ScoutingContext,
  options: { limit?: number } = {},
): Promise<RunSummary[]> {
  await requirePrincipal(db, ctx);
  const limit = options.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT) {
    throw new ScoutingServiceError('request_invalid', `limit must be an integer from 1 to ${MAX_LIST_LIMIT}`);
  }
  const rows = await listRunsForUser(db, { userId: ctx.userId, limit });
  return rows.map(toSummary);
}

export async function getRunForPrincipal(db: Db, ctx: ScoutingContext, runId: string): Promise<RunDetail> {
  await requirePrincipal(db, ctx);
  const run = isUuid(runId) ? await findRunById(db, runId) : undefined;
  if (!run || run.userId !== ctx.userId) {
    throw new ScoutingServiceError('run_not_found', 'no run with that id is visible to this principal');
  }
  const candidates = await listRunCandidates(db, run.id);
  return { run: toSummary(run), candidates: candidates.map(toCandidateView) };
}

function toSummary(run: ScoutingRun): RunSummary {
  return {
    runId: run.id,
    snapshotId: run.snapshotId,
    roleId: run.roleId,
    evaluationDate: run.evaluationDate,
    runStatus: run.runStatus,
    scoutingOutcome: run.scoutingOutcome,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
  };
}

function toCandidateView(row: ScoutingCandidate): CandidateView {
  return {
    rank: row.rank,
    playerId: row.playerId,
    fitScore: row.fitScore,
    evidence: row.evidence,
    coverage: row.coverage,
  };
}

export type AssessmentState = 'pending' | 'running' | 'stored';

export interface AssessmentView {
  status: 'validated' | 'abstained' | 'failed';
  modelId: string;
  methodologyKbVersion: string | null;
  toolCallCount: number;
  /** The verified assessment. Present only when `status` is `validated`. */
  assessment: unknown;
  reasons: unknown;
  createdAt: Date;
}

export interface RunStatusView {
  run: RunSummary;
  /** `pending`: the engine finished and no Agent attempt has started. `running`: an attempt holds the lease. */
  assessmentState: AssessmentState;
  assessment: AssessmentView | null;
}

function toAssessmentView(row: ScoutingAssessment): AssessmentView {
  return {
    status: row.status,
    modelId: row.modelId,
    methodologyKbVersion: row.methodologyKbVersion,
    toolCallCount: row.toolCallCount,
    assessment: row.assessment,
    reasons: row.reasons,
    createdAt: row.createdAt,
  };
}

/** Status of one owned run, including the Agent phase. Read-only; other users' runs are reported as not found. */
export async function getRunStatusForPrincipal(db: Db, ctx: ScoutingContext, runId: string): Promise<RunStatusView> {
  const detail = await getRunForPrincipal(db, ctx, runId);
  const stored = await findAssessmentForRun(db, detail.run.runId);
  if (stored) {
    return { run: detail.run, assessmentState: 'stored', assessment: toAssessmentView(stored) };
  }
  const attempts = await listAttemptsForRun(db, detail.run.runId);
  const running = attempts.some((a) => a.status === 'running');
  return { run: detail.run, assessmentState: running ? 'running' : 'pending', assessment: null };
}

/** The stored assessment of one owned run, or null while the Agent phase has not stored one. */
export async function getAssessmentForPrincipal(db: Db, ctx: ScoutingContext, runId: string): Promise<AssessmentView | null> {
  await getRunForPrincipal(db, ctx, runId);
  const stored = await findAssessmentForRun(db, runId);
  return stored ? toAssessmentView(stored) : null;
}
