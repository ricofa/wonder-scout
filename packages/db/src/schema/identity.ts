import { sql } from 'drizzle-orm';
import { check, date, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { dobVerificationStatus, rightsStatus } from './enums.js';

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Opaque subject from the future auth provider. No real auth is implemented in this milestone.
  authSubject: text('auth_subject').notNull().unique(),
  displayName: text('display_name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const seasons = pgTable('seasons', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Season code, for example '2025-26'.
  code: text('code').notNull().unique(),
  competition: text('competition').notNull().default('Premier League'),
  startDate: date('start_date').notNull(),
  // Null while the season is in progress. The evaluation date for a run is stored per run, never implied.
  endDate: date('end_date'),
});

export const teams = pgTable('teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Names are display values, not keys (TDD §3.4).
  canonicalName: text('canonical_name').notNull().unique(),
});

export const players = pgTable(
  'players',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    displayName: text('display_name').notNull(),
    // birth_date is populated only for verified DOBs. Unverified source values are kept in source_records.
    birthDate: date('birth_date'),
    dobVerificationStatus: dobVerificationStatus('dob_verification_status').notNull().default('missing'),
    // Reference to the reviewed evidence that verified the DOB.
    dobSourceRef: text('dob_source_ref'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // A DOB can be used for eligibility only when it is verified and has evidence (TDD §3.5).
    check(
      'players_dob_verified_requires_value_and_ref',
      sql`${t.dobVerificationStatus} <> 'verified' OR (${t.birthDate} IS NOT NULL AND ${t.dobSourceRef} IS NOT NULL)`,
    ),
    // Any non-verified state must not carry a birth date, so no age is inferred from an unverified value.
    check(
      'players_birth_date_only_when_verified',
      sql`${t.birthDate} IS NULL OR ${t.dobVerificationStatus} = 'verified'`,
    ),
  ],
);

export const dataSources = pgTable('data_sources', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  uri: text('uri').notNull(),
  rightsStatus: rightsStatus('rights_status').notNull().default('unknown'),
  attribution: text('attribution'),
  owner: text('owner'),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
});

/**
 * Source-specific external identifiers (TDD §3.4). Keys from different sources are never interchanged:
 * the canonical player row is linked to each source's key through this table, per season.
 */
export const playerExternalIds = pgTable(
  'player_external_ids',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'restrict' }),
    sourceNamespace: text('source_namespace').notNull(),
    externalId: text('external_id').notNull(),
    // Resolved matches are 'unique_match' or 'reviewed_match'. Staged source identities are 'unreviewed_source_identity' (TD-31)
    // until B3 review: they must never be treated as verified links. Unmatched and conflicting identities are never joined (crosswalk rule 7).
    matchStatus: text('match_status').notNull(),
  },
  (t) => [
    uniqueIndex('player_external_ids_source_key_uq').on(t.sourceNamespace, t.externalId, t.seasonId),
    index('player_external_ids_player_idx').on(t.playerId),
    check(
      'player_external_ids_resolved_only',
      sql`${t.matchStatus} IN ('unique_match', 'reviewed_match', 'unreviewed_source_identity')`,
    ),
  ],
);
