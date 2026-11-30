import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';

const EXPECTED_TABLES = [
  'data_snapshots',
  'data_sources',
  'metric_definitions',
  'metric_evidence_sources',
  'metric_observations',
  'player_external_ids',
  'player_season_stats',
  'players',
  'scouting_candidates',
  'scouting_runs',
  'seasons',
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

  it('records both migrations, including the custom immutability migration', async () => {
    const rows = await handle.db.execute<{ count: number }>(sql`
      SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations`);
    expect(rows.rows[0]?.count).toBe(2);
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
