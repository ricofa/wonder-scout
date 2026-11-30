import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { dataSnapshots } from './snapshots.js';
import { players, seasons, users } from './identity.js';
import { runStatus, scoutingOutcome } from './enums.js';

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
    roleId: text('role_id').notNull(),
    scorerVersion: text('scorer_version').notNull(),
    kbVersion: text('kb_version').notNull(),
    runStatus: runStatus('run_status').notNull().default('created'),
    scoutingOutcome: scoutingOutcome('scouting_outcome'),
    traceId: text('trace_id'),
    idempotencyKey: text('idempotency_key'),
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
    check(
      'scouting_runs_completed_has_outcome',
      sql`${t.runStatus} <> 'completed' OR ${t.scoutingOutcome} IS NOT NULL`,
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
    fitScore: integer('fit_score'),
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
