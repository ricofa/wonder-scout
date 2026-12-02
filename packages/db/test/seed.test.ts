import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb, resetAndMigrate, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';
import {
  SYNTHETIC_NAMESPACE,
  SYNTHETIC_POSITION_SOURCE_FILE,
  SYNTHETIC_SEASONS,
  SYNTHETIC_SOURCE,
  buildSyntheticFixture,
  fixtureChecksum,
  seedSynthetic,
} from '../src/seed/index.js';

/**
 * Row counts scoped to the synthetic seed only. The database is shared with other test files, so counts are
 * restricted to the synthetic source, its snapshots, and its external keys.
 */
async function counts(handle: DbHandle) {
  const scope = sql`(SELECT id FROM data_snapshots WHERE source_id = (SELECT id FROM data_sources WHERE name = ${SYNTHETIC_SOURCE.name}))`;
  const rows = await handle.db.execute<{ t: string; n: number }>(sql`
    SELECT 'players' AS t, count(*)::int AS n FROM player_external_ids WHERE source_namespace = ${SYNTHETIC_NAMESPACE}
    UNION ALL SELECT 'snapshots', count(*)::int FROM data_snapshots
      WHERE source_id = (SELECT id FROM data_sources WHERE name = ${SYNTHETIC_SOURCE.name})
    UNION ALL SELECT 'source_records', count(*)::int FROM source_records WHERE snapshot_id IN ${scope}
    UNION ALL SELECT 'stats', count(*)::int FROM player_season_stats WHERE snapshot_id IN ${scope}
    UNION ALL SELECT 'observations', count(*)::int FROM metric_observations WHERE snapshot_id IN ${scope}
    UNION ALL SELECT 'evidence_links', count(*)::int FROM metric_evidence_sources m
      JOIN metric_observations o ON o.id = m.metric_observation_id WHERE o.snapshot_id IN ${scope}
    UNION ALL SELECT 'runs', count(*)::int FROM scouting_runs WHERE snapshot_id IN ${scope}
    UNION ALL SELECT 'watchlist', count(*)::int FROM watchlist_entries WHERE snapshot_id IN ${scope}`);
  return Object.fromEntries(rows.rows.map((r) => [r.t, r.n]));
}

describe('synthetic seed', () => {
  it('is byte-reproducible: the same fixture always has the same checksum', () => {
    const a = buildSyntheticFixture();
    const b = buildSyntheticFixture();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(fixtureChecksum(a)).toBe(fixtureChecksum(b));
  });

  it('contains only clearly fictional identities', () => {
    const fixture = buildSyntheticFixture();
    for (const p of fixture.players) {
      expect(p.displayName.startsWith('Synthetic Player ')).toBe(true);
      expect(p.teamName.startsWith('Synthetic FC ')).toBe(true);
    }
  });

  it('has enough AMC players for the advanced-playmaker peer floor (20)', () => {
    const fixture = buildSyntheticFixture();
    expect(fixture.players.filter((p) => p.positionCode === 'AMC').length).toBeGreaterThanOrEqual(20);
  });

  it('keeps the v1 player keys stable: the first 20 players are SYN-001 to SYN-020', () => {
    const fixture = buildSyntheticFixture();
    const keys = fixture.players.slice(0, 20).map((p) => p.key);
    expect(keys[0]).toBe('SYN-001');
    expect(keys[19]).toBe('SYN-020');
  });

  let handle: DbHandle;
  let first: Awaited<ReturnType<typeof seedSynthetic>>;
  let afterFirst: Record<string, number>;

  beforeAll(async () => {
    // Other files share this database and leave seeded rows behind; this test needs a clean slate.
    await resetAndMigrate(testDatabaseUrl());
    handle = openDb(testDatabaseUrl());
    first = await seedSynthetic(handle.db);
    afterFirst = await counts(handle);
  });
  afterAll(async () => {
    await handle.close();
  });

  it('creates two snapshots, both active, from one checksum', async () => {
    expect(first.snapshotsCreated).toBe(2);
    expect(first.snapshotsSkipped).toBe(0);
    const rows = await handle.db.execute<{ status: string; n: number }>(sql`
      SELECT status::text AS status, count(*)::int AS n FROM data_snapshots
      WHERE source_id = (SELECT id FROM data_sources WHERE name = ${SYNTHETIC_SOURCE.name}) GROUP BY status`);
    expect(rows.rows).toEqual([{ status: 'active', n: 2 }]);
  });

  it('writes the expected row volume for the fixture', () => {
    const fixture = buildSyntheticFixture();
    const seasons = SYNTHETIC_SEASONS.length;
    const amc = fixture.players.filter((p) => p.positionCode === 'AMC').length;
    expect(afterFirst.players).toBe(fixture.players.length);
    expect(afterFirst.stats).toBe(seasons * fixture.players.length);
    // One stat record and one position record per player-season.
    expect(afterFirst.source_records).toBe(seasons * fixture.players.length * 2);
    // Six base metrics per player-season; four AMC metrics for each AMC player-season.
    expect(afterFirst.observations).toBe(seasons * (fixture.players.length * 6 + amc * 4));
    expect(afterFirst.watchlist).toBe(1);
  });

  it('writes a position source record for every player in every snapshot (snapshot completeness)', async () => {
    const fixture = buildSyntheticFixture();
    const rows = await handle.db.execute<{ snapshot_id: string; n: number }>(sql`
      SELECT sr.snapshot_id, count(*)::int AS n FROM source_records sr
      JOIN data_snapshots ds ON ds.id = sr.snapshot_id
      WHERE ds.source_id = (SELECT id FROM data_sources WHERE name = ${SYNTHETIC_SOURCE.name})
        AND sr.source_file = ${SYNTHETIC_POSITION_SOURCE_FILE}
      GROUP BY sr.snapshot_id`);
    expect(rows.rows).toHaveLength(SYNTHETIC_SEASONS.length);
    for (const r of rows.rows) expect(r.n).toBe(fixture.players.length);
  });

  it('every position record row key matches the scouting-service pattern and cites an existing player', async () => {
    const rows = await handle.db.execute<{ row_key: string }>(sql`
      SELECT sr.source_row_key AS row_key FROM source_records sr
      WHERE sr.source_file = ${SYNTHETIC_POSITION_SOURCE_FILE}`);
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const r of rows.rows) {
      expect(r.row_key).toMatch(/^position:[0-9a-f-]{36}:\d{4}-\d{2}$/);
      const playerId = r.row_key.split(':')[1];
      const found = await handle.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM players WHERE id = ${playerId}`);
      expect(found.rows[0]?.n).toBe(1);
    }
  });

  it('creates one demo run on the v2 2025-26 snapshot, the season the scoreable role supports', async () => {
    expect(first.demoRunCreated).toBe(true);
    const rows = await handle.db.execute<{ season: string; n: number }>(sql`
      SELECT se.code AS season, count(*)::int AS n FROM scouting_runs r
      JOIN data_snapshots ds ON ds.id = r.snapshot_id
      JOIN seasons se ON se.id = ds.season_id
      WHERE r.idempotency_key = 'synthetic-demo-run-v2'
      GROUP BY se.code`);
    expect(rows.rows).toEqual([{ season: '2025-26', n: 1 }]);
  });

  it('is idempotent: re-running adds no rows and reports the snapshots as skipped', async () => {
    const second = await seedSynthetic(handle.db);
    expect(second.checksum).toBe(first.checksum);
    expect(second.snapshotsCreated).toBe(0);
    expect(second.snapshotsSkipped).toBe(2);
    expect(second.demoRunCreated).toBe(false);
    expect(await counts(handle)).toEqual(afterFirst);
  });
});
