import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { dataSnapshots } from './snapshots.js';
import { players, seasons, users } from './identity.js';
import { assessmentAttemptStatus, assessmentStatus, runStatus, scoutingOutcome } from './enums.js';

/**
 * One deterministic scouting execution pinned to one snapshot (TDD §3.4, §4).
 * `run_status` tracks execution; `scouting_outcome` is set only on completed runs.
 * Finalized runs are immutable: enforced by the trigger in the custom migration.
 */
export const scoutingRuns = pgTable(
  'scouting_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    snapshotId: uuid('snapshot_id')
      .notNull()
      .references(() => dataSnapshots.id, { onDelete: 'restrict' }),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'restrict' }),
    evaluationDate: text('evaluation_date').notNull(),
    filters: jsonb('filters').notNull(),
    /** Tactical runs name their role. Discovery runs have no role (null) and never carry a fit score. */
    roleId: text('role_id'),
    /** `tactical`: role-scored run. `discovery`: position-first run, no role and no fit score. */
    runType: text('run_type', { enum: ['tactical', 'discovery'] }).notNull().default('tactical'),
    scorerVersion: text('scorer_version').notNull(),
    kbVersion: text('kb_version').notNull(),
    runStatus: runStatus('run_status').notNull().default('created'),
    scoutingOutcome: scoutingOutcome('scouting_outcome'),
    traceId: text('trace_id'),
    idempotencyKey: text('idempotency_key'),
    /**
     * Engine-phase lease. Held by the worker writing the run's candidates; only that owner can complete it, and an
     * expired lease lets the next request with the same key take the run over (same run_id). Not used once final.
     */
    leaseOwner: uuid('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    result: jsonb('result'),
    errors: jsonb('errors'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('scouting_runs_idempotency_uq')
      .on(t.userId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    check(
      'scouting_runs_outcome_only_when_completed',
      sql`${t.scoutingOutcome} IS NULL OR ${t.runStatus} = 'completed'`,
    ),
    check('scouting_runs_run_type_valid', sql`${t.runType} IN ('tactical', 'discovery')`),
    check(
      'scouting_runs_type_role_invariant',
      sql`(${t.runType} = 'tactical' AND ${t.roleId} IS NOT NULL) OR (${t.runType} = 'discovery' AND ${t.roleId} IS NULL)`,
    ),
    check(
      'scouting_runs_completed_has_outcome',
      sql`${t.runStatus} <> 'completed' OR ${t.scoutingOutcome} IS NOT NULL`,
    ),
  ],
);

/**
 * One attempt by one worker to interpret a run with the Agent. At most one attempt per run is `running` (partial
 * unique index), so concurrent requests cannot start two model invocations. Only the owner token holder can renew
 * the lease or store the assessment; a stale owner whose lease expired is `superseded` and its writes are refused.
 */
export const scoutingAssessmentAttempts = pgTable(
  'scouting_assessment_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => scoutingRuns.id, { onDelete: 'restrict' }),
    attemptNumber: integer('attempt_number').notNull(),
    ownerToken: uuid('owner_token').notNull(),
    status: assessmentAttemptStatus('status').notNull().default('running'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }).notNull(),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }).notNull(),
    /** Lens trace id of this attempt's workflow span. Each attempt is its own trace; the run id ties them together. */
    traceId: text('trace_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('scouting_assessment_attempts_run_number_uq').on(t.runId, t.attemptNumber),
    uniqueIndex('scouting_assessment_attempts_one_running_uq')
      .on(t.runId)
      .where(sql`${t.status} = 'running'`),
    check('scouting_assessment_attempts_number_positive', sql`${t.attemptNumber} >= 1`),
    check(
      'scouting_assessment_attempts_finish_matches_status',
      sql`(${t.status} = 'running') = (${t.finishedAt} IS NULL)`,
    ),
  ],
);

/**
 * Ranked candidates of a run. `fit_score` is NULL when data is insufficient; NULL is never 0 (TDD §3.4).
 */
export const scoutingCandidates = pgTable(
  'scouting_candidates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => scoutingRuns.id, { onDelete: 'restrict' }),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    rank: integer('rank').notNull(),
    // numeric(5,2): the engine's canonical 2-decimal score (0.00..100.00), stored without rounding.
    fitScore: numeric('fit_score', { precision: 5, scale: 2, mode: 'number' }),
    coverage: jsonb('coverage').notNull(),
    evidence: jsonb('evidence').notNull(),
  },
  (t) => [
    uniqueIndex('scouting_candidates_run_player_uq').on(t.runId, t.playerId),
    index('scouting_candidates_run_rank_idx').on(t.runId, t.rank),
    check('scouting_candidates_rank_positive', sql`${t.rank} >= 1`),
    check(
      'scouting_candidates_fit_score_range',
      sql`${t.fitScore} IS NULL OR (${t.fitScore} >= 0 AND ${t.fitScore} <= 100)`,
    ),
  ],
);

/**
 * Saved candidates. Saving preserves the original run result: the row pins snapshot and run, never re-scores.
 */
export const watchlistEntries = pgTable(
  'watchlist_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => scoutingRuns.id, { onDelete: 'restrict' }),
    roleId: text('role_id').notNull(),
    snapshotId: uuid('snapshot_id')
      .notNull()
      .references(() => dataSnapshots.id, { onDelete: 'restrict' }),
    snapshotAsOf: text('snapshot_as_of').notNull(),
    note: text('note'),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('watchlist_entries_user_player_run_role_uq').on(t.userId, t.playerId, t.runId, t.roleId),
    index('watchlist_entries_user_saved_idx').on(t.userId, t.savedAt.desc()),
  ],
);

/**
 * The Agent's interpretation of one completed run, stored once per run. `validated` rows carry the assessment
 * that passed every evidence check; `abstained` and `failed` rows carry only the reasons (never unverified text).
 */
export const scoutingAssessments = pgTable(
  'scouting_assessments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => scoutingRuns.id, { onDelete: 'restrict' }),
    status: assessmentStatus('status').notNull(),
    modelId: text('model_id').notNull(),
    /**
     * The methodology knowledge base version the cited passages were retrieved from. Kept separate from the run's
     * scoring version (`scouting_runs.kb_version`). Null when no methodology was retrieved for the run.
     */
    methodologyKbVersion: text('methodology_kb_version'),
    /** The attempt whose owner token stored this row. Null for rows written before attempts existed. */
    attemptId: uuid('attempt_id').references(() => scoutingAssessmentAttempts.id, { onDelete: 'restrict' }),
    toolCallCount: integer('tool_call_count').notNull().default(0),
    assessment: jsonb('assessment'),
    reasons: jsonb('reasons').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('scouting_assessments_run_uq').on(t.runId),
    check('scouting_assessments_tool_calls_range', sql`${t.toolCallCount} >= 0 AND ${t.toolCallCount} <= 5`),
    check(
      'scouting_assessments_payload_matches_status',
      sql`(${t.status} = 'validated') = (${t.assessment} IS NOT NULL)`,
    ),
  ],
);
