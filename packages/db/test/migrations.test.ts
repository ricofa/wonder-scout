import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';

const EXPECTED_TABLES = [
  'auth_account',
  'auth_rate_limit',
  'auth_session',
  'auth_user',
  'auth_verification',
  'data_snapshots',
  'data_sources',
  'metric_definitions',
  'metric_evidence_sources',
  'metric_observations',
  'player_external_ids',
  'player_season_stats',
  'players',
  'scouting_assessment_attempts',
  'scouting_assessments',
  'scouting_candidates',
  'scouting_runs',
  'seasons',
  'snapshot_activation_history',
  'source_records',
  'teams',
  'users',
  'watchlist_entries',
];

describe('migrations on a clean database', () => {
  let handle: DbHandle;
  beforeAll(() => {
    handle = openDb(testDatabaseUrl());
  });
  afterAll(async () => {
    await handle.close();
  });

  it('creates every planned table (TDD §3.4)', async () => {
    const rows = await handle.db.execute<{ table_name: string }>(sql`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name`);
    const names = rows.rows.map((r) => r.table_name).filter((n) => n !== '__drizzle_migrations');
    expect(names).toEqual(EXPECTED_TABLES);
  });

  it('records every migration, including the custom immutability migration', async () => {
    const rows = await handle.db.execute<{ count: number }>(sql`
      SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations`);
    expect(rows.rows[0]?.count).toBe(12);
  });

  it('adds the nullable methodology knowledge base version to assessments without touching run versions', async () => {
    const rows = await handle.db.execute<{ column_name: string; is_nullable: string }>(sql`
      SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_name = 'scouting_assessments' AND column_name = 'methodology_kb_version'`);
    expect(rows.rows).toEqual([{ column_name: 'methodology_kb_version', is_nullable: 'YES' }]);
  });

  it('installs the immutability triggers', async () => {
    const rows = await handle.db.execute<{ tgname: string }>(sql`
      SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname`);
    const names = rows.rows.map((r) => r.tgname);
    expect(names).toEqual(
      expect.arrayContaining([
        'data_snapshots_immutable_when_active',
        'source_records_immutable_when_active',
        'player_season_stats_immutable_when_active',
        'metric_observations_immutable_when_active',
        'scouting_runs_immutable_when_final',
        'scouting_candidates_immutable_when_final',
      ]),
    );
  });
});
