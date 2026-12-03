import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@wonderscout/db';
import { CatalogResponseSchema } from '@wonderscout/shared';
import { resetAndMigrate, testDatabaseUrl } from './helpers.js';
import { call, createHarness, registerAccount, type Account, type Harness } from './harness.js';

type Envelope<T> = { data: T; request_id: string };

/**
 * TD-08 endpoint test. The catalog serves the most recently activated synthetic 2025-26 snapshot, so a thin snapshot in
 * the shared `_test` database would change what every other catalog test sees. This file therefore gets its own
 * database: created here, migrated here, and dropped in afterAll. Nothing it writes reaches `wonderscout_test`.
 */
const ISOLATED_DB = `wonderscout_coverage_${randomUUID().replace(/-/g, '').slice(0, 12)}_test`;
const ISOLATED_DB_PATTERN = /^wonderscout_coverage_[0-9a-f]{12}_test$/;

/** Only this exact shape may be created or dropped. Anything else (including the dev database) is refused. */
function assertIsolatedName(name: string): void {
  if (!ISOLATED_DB_PATTERN.test(name)) throw new Error(`refusing database operation on "${name}"`);
}

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

describe('catalog availability for a season with too little peer data (endpoint)', () => {
  let h: Harness;
  let account: Account;
  let catalog: ReturnType<typeof CatalogResponseSchema.parse>;
  let isolatedUrl: string;
  let created = false;

  beforeAll(async () => {
    const sharedUrl = testDatabaseUrl();
    assertIsolatedName(ISOLATED_DB);
    isolatedUrl = withDatabase(sharedUrl, ISOLATED_DB);
    const admin = createDb(withDatabase(sharedUrl, 'postgres'), { max: 1 });
    try {
      await admin.pool.query(`CREATE DATABASE "${ISOLATED_DB}"`);
      created = true;
    } finally {
      await admin.close();
    }
    await resetAndMigrate(isolatedUrl);

    // Three players per position: far below the engine's minimumPeerCount of 20, so the coverage check must fail.
    h = await createHarness({ databaseUrl: isolatedUrl, playersPerPosition: 3 });
    account = await registerAccount(h, 'CoverageAlice');
    const res = await call(h, 'GET', '/api/scouting/catalog', { cookie: account.cookie });
    expect(res.status).toBe(200);
    catalog = CatalogResponseSchema.parse(((await res.json()) as Envelope<unknown>).data);
  }, 120_000);

  afterAll(async () => {
    if (h) await h.close();
    if (created) {
      assertIsolatedName(ISOLATED_DB);
      const admin = createDb(withDatabase(testDatabaseUrl(), 'postgres'), { max: 1 });
      try {
        await admin.pool.query(`DROP DATABASE IF EXISTS "${ISOLATED_DB}" WITH (FORCE)`);
      } finally {
        await admin.close();
      }
    }
  }, 120_000);

  it('serves the thin synthetic snapshot as the 2025/26 season, so the verdict comes from its data', () => {
    const season = catalog.seasons.find((s) => s.code === '2025-26');
    expect(season?.snapshot?.snapshotId).toBe(h.snapshot.snapshot.id);
    expect(season?.snapshot?.provenance).toBe('synthetic');
  });

  it('reports advanced-playmaker unavailable for 2025/26 with the insufficient_coverage reason and no digits', () => {
    const role = catalog.roles.find((r) => r.id === 'advanced-playmaker');
    const current = role?.availability.find((a) => a.season === '2025-26');
    expect(current).toMatchObject({ available: false, reasonCode: 'insufficient_coverage' });
    expect(current?.reason).toEqual(expect.any(String));
    expect(current?.reason?.length ?? 0).toBeGreaterThan(0);
    expect(current?.reason ?? '').not.toMatch(/\d/);
  });

  it('keeps the role thresholds unchanged, so the coverage verdict cannot come from a relaxed rule', () => {
    const role = catalog.roles.find((r) => r.id === 'advanced-playmaker');
    expect(role?.minimumMinutes).toBe(900);
    expect(role?.minimumPeerCount).toBe(20);
  });

  it('still reports 2026/27 as not supported for the role, independent of the thin snapshot', () => {
    const role = catalog.roles.find((r) => r.id === 'advanced-playmaker');
    const next = role?.availability.find((a) => a.season === '2026-27');
    expect(next).toMatchObject({ available: false, reasonCode: 'season_not_supported' });
  });
});
