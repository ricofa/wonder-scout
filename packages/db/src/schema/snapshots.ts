import { sql } from 'drizzle-orm';
import { check, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { dataSources, players, seasons, teams } from './identity.js';
import { positionGroup, snapshotStatus } from './enums.js';

/**
 * An immutable import of one season from one source (TDD §3.2, §3.4).
 * Idempotent by (source, season, checksum, import_version): reimporting the same content cannot duplicate rows.
 * Once `active`, rows that reference it cannot change (enforced by a trigger in the custom migration).
 */
export const dataSnapshots = pgTable(
  'data_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'restrict' }),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => dataSources.id, { onDelete: 'restrict' }),
    sourceChecksum: text('source_checksum').notNull(),
    importVersion: text('import_version').notNull(),
    // Data as-of date. Current-season evaluation defaults to this, not to wall-clock time (TDD §3.5).
    dataAsOf: date('data_as_of').notNull(),
    status: snapshotStatus('status').notNull().default('staging'),
    coverageReportHash: text('coverage_report_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    // Activation evidence (reviewer, scopes, gates, approved capabilities). Null for synthetic fixtures. Enforced in code.
    activationEvidence: jsonb('activation_evidence'),
  },
  (t) => [
    uniqueIndex('data_snapshots_idempotency_uq').on(t.sourceId, t.seasonId, t.sourceChecksum, t.importVersion),
    index('data_snapshots_season_status_idx').on(t.seasonId, t.status),
    check(
      'data_snapshots_active_has_activation_time',
      sql`${t.status} <> 'active' OR ${t.activatedAt} IS NOT NULL`,
    ),
  ],
);

/**
 * Append-only record of each activation review an active snapshot has superseded. Written by a trigger when the evidence
 * of an active snapshot is amended; never updated or deleted.
 */
export const snapshotActivationHistory = pgTable('snapshot_activation_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  snapshotId: uuid('snapshot_id')
    .notNull()
    .references(() => dataSnapshots.id, { onDelete: 'restrict' }),
  activatedAt: timestamp('activated_at', { withTimezone: true }),
  supersededAt: timestamp('superseded_at', { withTimezone: true }).notNull().defaultNow(),
  activationEvidence: jsonb('activation_evidence').notNull(),
});

/** Evidence pointer to an original source row. Full raw storage only when rights permit (TDD §3.4). */
export const sourceRecords = pgTable(
  'source_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    snapshotId: uuid('snapshot_id')
      .notNull()
      .references(() => dataSnapshots.id, { onDelete: 'restrict' }),
    sourceFile: text('source_file').notNull(),
    sourceRowKey: text('source_row_key').notNull(),
    contentChecksum: text('content_checksum').notNull(),
    referenceLocator: text('reference_locator').notNull(),
    // Unverified or raw values kept as evidence (for example an FPL DOB string). Never used for eligibility.
    rawValue: text('raw_value'),
  },
  (t) => [uniqueIndex('source_records_row_uq').on(t.snapshotId, t.sourceRowKey)],
);

/**
 * Season-level player facts per snapshot. Metrics live in metric_observations (EAV ledger) so that
 * source-specific metrics never share columns. This table holds identity-level context only.
 */
export const playerSeasonStats = pgTable(
  'player_season_stats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'restrict' }),
    snapshotId: uuid('snapshot_id')
      .notNull()
      .references(() => dataSnapshots.id, { onDelete: 'restrict' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'restrict' }),
    positionGroup: positionGroup('position_group'),
    // Original source label (for example 'AMR'), kept beside the coarse group. Null for sources without exact positions.
    exactPosition: text('exact_position'),
    // Minutes are never null for a row that exists: null would hide whether a player played (TDD §3.4).
    minutes: integer('minutes').notNull(),
  },
  (t) => [
    uniqueIndex('player_season_stats_snapshot_uq').on(t.playerId, t.seasonId, t.snapshotId),
    index('player_season_stats_scope_idx').on(t.seasonId, t.snapshotId, t.positionGroup),
    check('player_season_stats_minutes_nonnegative', sql`${t.minutes} >= 0`),
  ],
);
