import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb, resetAndMigrate, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';
import {
  SYNTHETIC_NAMESPACE,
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
    expect(afterFirst.players).toBe(20);
    expect(afterFirst.stats).toBe(40);
    expect(afterFirst.source_records).toBe(40);
    expect(afterFirst.observations).toBe(40 * 6);
    expect(afterFirst.watchlist).toBe(1);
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
