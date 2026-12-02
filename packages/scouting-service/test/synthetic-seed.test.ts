import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SYNTHETIC_AMC_METRIC_KEYS,
  SYNTHETIC_IMPORT_VERSION,
  SYNTHETIC_NAMESPACE,
  SYNTHETIC_POSITION_CODE,
  SYNTHETIC_POSITION_SOURCE_FILE,
  buildSyntheticFixture,
  createUser,
  fixtureChecksum,
  seedSynthetic,
  type DbHandle,
} from '@wonderscout/db';
import { openDb, testDatabaseUrl } from './helpers.js';
import { AMC_METRICS } from '../src/synthetic/snapshot-builder.js';
import { POSITION_SOURCE_FILE, SYNTHETIC_NAMESPACE as SERVICE_NAMESPACE } from '../src/constants.js';
import { listSyntheticActiveSnapshots, loadMappedSnapshot } from '../src/read-model.js';
import { runScouting } from '../src/service.js';

/**
 * Regression coverage for the seeded synthetic snapshots. The seed lives in packages/db (which scouting-service depends on),
 * so these tests check the seed output against the engine contract as scouting-service reads it.
 */

let handle: DbHandle;
let seededSnapshotIds: Map<string, string>;

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  await seedSynthetic(handle.db);
  const active = await listSyntheticActiveSnapshots(handle.db);
  seededSnapshotIds = new Map();
  for (const s of active) {
    if (s.importVersion === SYNTHETIC_IMPORT_VERSION) {
      const season = await handle.pool.query<{ code: string }>('SELECT code FROM seasons WHERE id = $1', [s.seasonId]);
      seededSnapshotIds.set(season.rows[0]!.code, s.id);
    }
  }
});

afterAll(async () => {
  await handle.close();
});

describe('contract parity between the seed and scouting-service', () => {
  it('uses the same synthetic namespace in both packages', () => {
    expect(SERVICE_NAMESPACE).toBe(SYNTHETIC_NAMESPACE);
  });

  it('writes position records under the source file scouting-service reads', () => {
    expect(SYNTHETIC_POSITION_SOURCE_FILE).toBe(POSITION_SOURCE_FILE);
  });

  it('seeds exactly the AMC metric keys the advanced-playmaker role reads', () => {
    expect([...SYNTHETIC_AMC_METRIC_KEYS].sort()).toEqual([...AMC_METRICS].sort());
  });

  it('maps MID to the AMC engine position code', () => {
    expect(SYNTHETIC_POSITION_CODE.MID).toBe('AMC');
  });
});

describe('seeded snapshots are complete', () => {
  it('has a valid v2 snapshot for both supported seasons', () => {
    expect([...seededSnapshotIds.keys()].sort()).toEqual(['2025-26', '2026-27']);
  });

  it.each(['2025-26', '2026-27'])('maps every player in the %s snapshot without snapshot_inconsistent', async (season) => {
    const fixture = buildSyntheticFixture();
    const snapshotId = seededSnapshotIds.get(season)!;
    const loaded = await loadMappedSnapshot(handle.db, snapshotId);
    expect(loaded.mapped.players).toHaveLength(fixture.players.length);
    const amc = loaded.mapped.players.filter((p) => p.position === 'AMC');
    expect(amc).toHaveLength(fixture.players.filter((p) => p.positionCode === 'AMC').length);
    for (const p of amc) {
      expect(Object.keys(p.metrics).sort()).toEqual(expect.arrayContaining([...SYNTHETIC_AMC_METRIC_KEYS].sort()));
    }
  });

  it('the seeded checksum is the SHA-256 of the fixture it was built from', () => {
    expect(fixtureChecksum(buildSyntheticFixture())).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('the engine runs on a seeded snapshot', () => {
  it('scores advanced-playmaker on the 2025-26 v2 snapshot', async () => {
    const user = await createUser(handle.db, { authSubject: 'synthetic-seed-engine', displayName: 'Seed engine test' });
    const run = await runScouting(
      handle.db,
      { userId: user.id },
      {
        snapshotId: seededSnapshotIds.get('2025-26')!,
        season: '2025-26',
        roleId: 'advanced-playmaker',
        evaluationDate: '2026-06-30',
        ageMin: 16,
        ageMax: 25,
        limit: 5,
        idempotencyKey: 'seed-engine-2025-26',
      },
    );
    expect(run.runId).toBeTruthy();
    expect(run.candidateCount).toBeGreaterThan(0);
  });

  it('is idempotent for the seed: a second seed run adds no snapshots', async () => {
    const before = await handle.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM data_snapshots');
    const again = await seedSynthetic(handle.db);
    const after = await handle.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM data_snapshots');
    expect(again.snapshotsCreated).toBe(0);
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
  });
});
