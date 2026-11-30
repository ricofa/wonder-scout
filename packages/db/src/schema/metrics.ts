import { sql } from 'drizzle-orm';
import { check, index, integer, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { dataSnapshots, sourceRecords } from './snapshots.js';
import { players } from './identity.js';

/**
 * Versioned metric catalogue. Source-specific names are kept apart: the same label from two sources is two rows
 * (for example `assists` from OpenPlay and FPL), never merged (data-contracts §3).
 */
export const metricDefinitions = pgTable(
  'metric_definitions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceNamespace: text('source_namespace').notNull(),
    metricKey: text('metric_key').notNull(),
    version: integer('version').notNull(),
    unit: text('unit').notNull(),
    // Formula or counting rule as text. Required so that an observation can be audited later.
    formula: text('formula').notNull(),
    aggregationPolicy: text('aggregation_policy').notNull(),
    sourceMapping: text('source_mapping').notNull(),
  },
  (t) => [
    uniqueIndex('metric_definitions_key_version_uq').on(t.sourceNamespace, t.metricKey, t.version),
    check('metric_definitions_unit_allowed', sql`${t.unit} IN ('count', 'minutes', 'ratio', 'per90', 'percentile', 'score')`),
  ],
);

/**
 * Evidence ledger. Stores both raw and derived values (totals, per-90, percentiles) with the calculation version.
 * `value IS NULL` means "not observed" and must carry a reason; NULL is never written as 0 (TDD §3.4).
 */
export const metricObservations = pgTable(
  'metric_observations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    snapshotId: uuid('snapshot_id')
      .notNull()
      .references(() => dataSnapshots.id, { onDelete: 'restrict' }),
    metricDefinitionId: uuid('metric_definition_id')
      .notNull()
      .references(() => metricDefinitions.id, { onDelete: 'restrict' }),
    value: numeric('value', { precision: 16, scale: 4, mode: 'number' }),
    nullReason: text('null_reason'),
    calculationVersion: text('calculation_version').notNull(),
    referenceGroupKey: text('reference_group_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('metric_observations_natural_uq').on(
      t.playerId,
      t.snapshotId,
      t.metricDefinitionId,
      t.calculationVersion,
    ),
    index('metric_observations_snapshot_idx').on(t.snapshotId, t.metricDefinitionId),
    check(
      'metric_observations_null_has_reason',
      sql`(${t.value} IS NULL) = (${t.nullReason} IS NOT NULL)`,
    ),
  ],
);

/** Lineage bridge: one derived observation can cite many source rows (TDD §3.4 evidence rule). */
export const metricEvidenceSources = pgTable(
  'metric_evidence_sources',
  {
    metricObservationId: uuid('metric_observation_id')
      .notNull()
      .references(() => metricObservations.id, { onDelete: 'cascade' }),
    sourceRecordId: uuid('source_record_id')
      .notNull()
      .references(() => sourceRecords.id, { onDelete: 'restrict' }),
  },
  (t) => [primaryKey({ columns: [t.metricObservationId, t.sourceRecordId] })],
);
