import {
  findAssessmentForRun,
  findRunById,
  findSeasonById,
  listAttemptsForRun,
  listPlayerSeasonStatsForPlayers,
  listPlayerSeasonStatsHistory,
  listPlayersByIds,
  listRunCandidates,
  listRunsForUser,
  listTeamsByIds,
  type Db,
  type ScoutingAssessment,
  type ScoutingCandidate,
  type ScoutingRun,
} from '@wonderscout/db';
import {
  VerifiedAssessmentSchema,
  checkStoredAssessment,
  computeMeasuredComparisons,
  type AbstentionReason,
  type CheckableCandidate,
  type EngineMetricValue,
  type MeasuredComparison,
  type Normalization,
} from '@wonderscout/shared';
import { requirePrincipal, isUuid, type ScoutingContext } from './context.js';
import { ScoutingServiceError } from './errors.js';
import { listSyntheticActiveSnapshots } from './read-model.js';

/**
 * Read-only scouting queries for the future MCP and API layers. This module never writes and never runs the engine.
 * Every query takes the trusted principal and returns only that principal's runs. A run owned by someone else is
 * reported as not found, so the existence of other users' runs is not revealed.
 */

/** The criteria a run was created with, read back from the stored filters. Null for runs without them. */
export interface RunCriteria {
  ageMin: number;
  ageMax: number;
  minMinutes: number | null;
  limit: number;
  brief: string | null;
}

export interface RunSummary {
  runId: string;
  snapshotId: string;
  /** Season code of the run's snapshot, for example 2025-26. */
  season: string | null;
  criteria: RunCriteria | null;
  /** Null for a discovery run, which has no role. */
  roleId: string | null;
  evaluationDate: string;
  runStatus: ScoutingRun['runStatus'];
  scoutingOutcome: ScoutingRun['scoutingOutcome'];
  createdAt: Date;
  completedAt: Date | null;
}

export interface CandidateView {
  rank: number;
  playerId: string;
  /** Display name from the player record. Null only if the player row is missing (never a fabricated name). */
  displayName: string | null;
  /** Team of the run's season and snapshot, from the stored stat row. Null when no row records a team. */
  teamName: string | null;
  /** Age at the run's evaluation date, from the engine output. Null when the run output does not carry it. */
  age: number | null;
  /** Modal position from the engine evidence. Null when absent. */
  position: string | null;
  /** Minutes from the engine evidence. Null when absent. */
  minutesPlayed: number | null;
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
  const seasonCodes = new Map<string, string | null>();
  const summaries: RunSummary[] = [];
  for (const row of rows) {
    if (!seasonCodes.has(row.seasonId)) {
      seasonCodes.set(row.seasonId, (await findSeasonById(db, row.seasonId))?.code ?? null);
    }
    summaries.push(toSummary(row, seasonCodes.get(row.seasonId) ?? null));
  }
  return summaries;
}

export async function getRunForPrincipal(db: Db, ctx: ScoutingContext, runId: string): Promise<RunDetail> {
  await requirePrincipal(db, ctx);
  const run = isUuid(runId) ? await findRunById(db, runId) : undefined;
  if (!run || run.userId !== ctx.userId) {
    throw new ScoutingServiceError('run_not_found', 'no run with that id is visible to this principal');
  }
  const candidates = await listRunCandidates(db, run.id);
  const playerIds = candidates.map((c) => c.playerId);
  const players = await listPlayersByIds(db, playerIds);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const teams = await teamNamesOf(db, { seasonId: run.seasonId, snapshotId: run.snapshotId, playerIds });
  const ages = engineAges(run.result);
  const season = await findSeasonById(db, run.seasonId);
  return {
    run: toSummary(run, season?.code ?? null),
    candidates: candidates.map((row) => toCandidateView(row, names, ages, teams)),
  };
}

/** Team names of the given players in one run's season and snapshot. A player with no team row gets no entry. */
async function teamNamesOf(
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

/** The Dossier context of one candidate: the run's own candidate view plus season-scoped history. */
export interface PlayerDossier {
  run: RunSummary;
  candidate: CandidateView;
  historicalSeasons: HistoricalSeasonView[];
}

export interface HistoricalSeasonView {
  seasonCode: string;
  snapshotId: string;
  teamName: string | null;
  positionGroup: 'GK' | 'DEF' | 'MID' | 'FWD' | null;
  minutes: number;
}

/**
 * One candidate of a run, with season-scoped history. History comes from the run's own snapshot and from active
 * synthetic snapshots; each row keeps its season and snapshot and is never pooled or trended. Read-only: this never
 * runs the Agent, the engine or a model.
 */
export async function getPlayerDossierForPrincipal(
  db: Db,
  ctx: ScoutingContext,
  runId: string,
  playerId: string,
): Promise<PlayerDossier> {
  const detail = await getRunForPrincipal(db, ctx, runId);
  const candidate = detail.candidates.find((c) => c.playerId === playerId);
  if (!candidate) {
    throw new ScoutingServiceError('candidate_not_found', 'this player is not a candidate of this run');
  }

  const snapshotIds = new Set<string>([detail.run.snapshotId]);
  for (const snapshot of await listSyntheticActiveSnapshots(db)) snapshotIds.add(snapshot.id);
  const rows = await listPlayerSeasonStatsHistory(db, { playerId, snapshotIds: [...snapshotIds] });

  const seasonCodes = new Map<string, string>();
  const teamIds = [...new Set(rows.map((r) => r.teamId).filter((id): id is string => id !== null))];
  const teams = new Map((await listTeamsByIds(db, teamIds)).map((t) => [t.id, t.canonicalName]));
  const historicalSeasons: HistoricalSeasonView[] = [];
  for (const row of rows) {
    if (!seasonCodes.has(row.seasonId)) {
      const season = await findSeasonById(db, row.seasonId);
      if (!season) continue;
      seasonCodes.set(row.seasonId, season.code);
    }
    historicalSeasons.push({
      seasonCode: seasonCodes.get(row.seasonId) ?? '',
      snapshotId: row.snapshotId,
      teamName: row.teamId === null ? null : (teams.get(row.teamId) ?? null),
      positionGroup: row.positionGroup,
      minutes: row.minutes,
    });
  }
  historicalSeasons.sort((a, b) => a.seasonCode.localeCompare(b.seasonCode) || a.snapshotId.localeCompare(b.snapshotId));
  return { run: detail.run, candidate, historicalSeasons };
}

function criteriaOf(filters: unknown): RunCriteria | null {
  if (typeof filters !== 'object' || filters === null) return null;
  const f = filters as Record<string, unknown>;
  if (typeof f['ageMin'] !== 'number' || typeof f['ageMax'] !== 'number' || typeof f['limit'] !== 'number') return null;
  return {
    ageMin: f['ageMin'],
    ageMax: f['ageMax'],
    minMinutes: typeof f['minMinutes'] === 'number' ? f['minMinutes'] : null,
    limit: f['limit'],
    brief: typeof f['brief'] === 'string' ? f['brief'] : null,
  };
}

/** Ages come from the stored engine output, the only place the run's age-at-evaluation is recorded. */
function engineAges(result: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const candidates = (result as { run?: { candidates?: unknown } } | null)?.run?.candidates;
  if (!Array.isArray(candidates)) return out;
  for (const c of candidates as { playerId?: unknown; age?: unknown }[]) {
    if (typeof c.playerId === 'string' && typeof c.age === 'number') out.set(c.playerId, c.age);
  }
  return out;
}

function toSummary(run: ScoutingRun, season: string | null = null): RunSummary {
  return {
    runId: run.id,
    snapshotId: run.snapshotId,
    season,
    criteria: criteriaOf(run.filters),
    roleId: run.roleId,
    evaluationDate: run.evaluationDate,
    runStatus: run.runStatus,
    scoutingOutcome: run.scoutingOutcome,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
  };
}

function toCandidateView(
  row: ScoutingCandidate,
  names: Map<string, string>,
  ages: Map<string, number>,
  teams: Map<string, string>,
): CandidateView {
  const evidence = Array.isArray(row.evidence) ? (row.evidence as { position?: unknown; minutesPlayed?: unknown }[]) : [];
  const first = evidence[0];
  return {
    rank: row.rank,
    playerId: row.playerId,
    displayName: names.get(row.playerId) ?? null,
    teamName: teams.get(row.playerId) ?? null,
    age: ages.get(row.playerId) ?? null,
    position: typeof first?.position === 'string' ? first.position : null,
    minutesPlayed: typeof first?.minutesPlayed === 'number' ? first.minutesPlayed : null,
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
  /** A validated row stored before measured comparisons existed. Read-only label; nothing is rewritten. */
  legacy: boolean;
  /** Reasons the current text rules would refuse the stored text. Empty when it passes, and for abstained rows. */
  currentRuleFindings: AbstentionReason[];
}

export interface RunStatusView {
  run: RunSummary;
  /** `pending`: the engine finished and no Agent attempt has started. `running`: an attempt holds the lease. */
  assessmentState: AssessmentState;
  /** Measured comparisons from the engine evidence, whatever the Agent outcome. Empty when the shortlist has no comparable metric. */
  measuredComparisons: MeasuredComparison[];
  assessment: AssessmentView | null;
}

/** Engine values of one candidate, read from its stored evidence. Malformed entries are skipped, never guessed. */
function engineValuesOf(evidence: unknown): EngineMetricValue[] {
  if (!Array.isArray(evidence)) return [];
  const out: EngineMetricValue[] = [];
  for (const e of evidence as { metricKey?: unknown; normalization?: unknown; normalizedValue?: unknown }[]) {
    if (typeof e?.metricKey !== 'string') continue;
    if (e.normalization !== 'per90' && e.normalization !== 'rate_passthrough') continue;
    if (typeof e.normalizedValue !== 'number') continue;
    out.push({ metricKey: e.metricKey, normalization: e.normalization as Normalization, normalizedValue: e.normalizedValue });
  }
  return out;
}

function checkableCandidatesOf(candidates: readonly CandidateView[]): CheckableCandidate[] {
  return candidates.map((c) => ({ playerId: c.playerId, age: c.age, values: engineValuesOf(c.evidence) }));
}

export function measuredComparisonsOf(candidates: readonly CandidateView[]): MeasuredComparison[] {
  return computeMeasuredComparisons(
    candidates.map((c) => ({ playerId: c.playerId, values: engineValuesOf(c.evidence) })),
  );
}

function toAssessmentView(row: ScoutingAssessment, candidates: readonly CandidateView[]): AssessmentView {
  const raw = row.status === 'validated' && row.assessment !== null && typeof row.assessment === 'object' ? row.assessment : null;
  const parsed = raw === null ? null : VerifiedAssessmentSchema.safeParse(raw);
  const legacy = raw !== null && typeof raw === 'object' && !('comparisons' in raw);
  const currentRuleFindings =
    parsed === null || !parsed.success ? [] : checkStoredAssessment(parsed.data, checkableCandidatesOf(candidates));
  return {
    status: row.status,
    modelId: row.modelId,
    methodologyKbVersion: row.methodologyKbVersion,
    toolCallCount: row.toolCallCount,
    assessment: row.assessment,
    reasons: row.reasons,
    createdAt: row.createdAt,
    legacy,
    currentRuleFindings,
  };
}

/** Status of one owned run, including the Agent phase. Read-only; other users' runs are reported as not found. */
export async function getRunStatusForPrincipal(db: Db, ctx: ScoutingContext, runId: string): Promise<RunStatusView> {
  const detail = await getRunForPrincipal(db, ctx, runId);
  const measuredComparisons = measuredComparisonsOf(detail.candidates);
  const stored = await findAssessmentForRun(db, detail.run.runId);
  if (stored) {
    return {
      run: detail.run,
      assessmentState: 'stored',
      measuredComparisons,
      assessment: toAssessmentView(stored, detail.candidates),
    };
  }
  const attempts = await listAttemptsForRun(db, detail.run.runId);
  const running = attempts.some((a) => a.status === 'running');
  return {
    run: detail.run,
    assessmentState: running ? 'running' : 'pending',
    measuredComparisons,
    assessment: null,
  };
}

/** The stored assessment of one owned run, or null while the Agent phase has not stored one. */
export async function getAssessmentForPrincipal(db: Db, ctx: ScoutingContext, runId: string): Promise<AssessmentView | null> {
  const detail = await getRunForPrincipal(db, ctx, runId);
  const stored = await findAssessmentForRun(db, runId);
  return stored ? toAssessmentView(stored, detail.candidates) : null;
}
