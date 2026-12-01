import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, listRunCandidates, type DbHandle } from '@wonderscout/db';
import { openDb, testDatabaseUrl } from './helpers.js';
import { runScouting, type ScoutingRequest } from '../src/service.js';
import { ScoutingServiceError } from '../src/errors.js';
import type { ScoutingContext } from '../src/context.js';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '../src/synthetic/snapshot-builder.js';

/** Concurrent identical and conflicting requests: one run per key, and every caller sees that one run. */

let handle: DbHandle;
let ctx: ScoutingContext;
let built: BuiltSnapshot;

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  const user = await createUser(handle.db, { authSubject: 'concurrency-user', displayName: 'Concurrency' });
  ctx = { userId: user.id };
  built = await buildSyntheticSnapshot(handle.db, {
    label: 'concurrency',
    season: '2025-26',
    playersPerPosition: 40,
    seed: 5,
    unobservedAssistsIndex: 3,
  });
});

afterAll(async () => {
  await handle.close();
});

function request(overrides: Partial<ScoutingRequest> = {}): ScoutingRequest {
  return {
    snapshotId: built.snapshot.id,
    season: '2025-26',
    roleId: 'advanced-playmaker',
    evaluationDate: '2026-06-30',
    ageMin: 16,
    ageMax: 25,
    limit: 5,
    ...overrides,
  };
}

async function runsWithKey(key: string): Promise<number> {
  const rows = await handle.pool.query('SELECT id FROM scouting_runs WHERE idempotency_key = $1', [key]);
  return rows.rowCount ?? 0;
}

describe('concurrent identical requests with the same key', () => {
  it('creates exactly one run and every successful caller receives that run', async () => {
    const key = 'concurrent-same';
    const outcomes = await Promise.allSettled(
      Array.from({ length: 4 }, () => runScouting(handle.db, ctx, request({ idempotencyKey: key }))),
    );
    const fulfilled = outcomes.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
    const rejected = outcomes.flatMap((o) => (o.status === 'rejected' ? [o.reason] : []));

    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    expect(new Set(fulfilled.map((r) => r.runId)).size).toBe(1);
    expect(fulfilled.filter((r) => r.created).length).toBe(1);
    for (const error of rejected) {
      expect(error).toBeInstanceOf(ScoutingServiceError);
      expect((error as ScoutingServiceError).code).toBe('idempotency_in_progress');
    }
    expect(await runsWithKey(key)).toBe(1);

    const winner = fulfilled[0]?.runId as string;
    const candidates = await listRunCandidates(handle.db, winner);
    const ranks = candidates.map((c) => c.rank).sort((a, b) => a - b);
    expect(ranks).toEqual(candidates.map((_, i) => i + 1));
  });
});

describe('concurrent conflicting requests with the same key', () => {
  it('lets exactly one request define the key and rejects the rest, with no second run', async () => {
    const key = 'concurrent-conflict';
    const outcomes = await Promise.allSettled([
      runScouting(handle.db, ctx, request({ idempotencyKey: key, ageMax: 25 })),
      runScouting(handle.db, ctx, request({ idempotencyKey: key, ageMax: 23 })),
    ]);
    const fulfilled = outcomes.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
    const rejected = outcomes.flatMap((o) => (o.status === 'rejected' ? [o.reason] : []));

    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    expect(new Set(fulfilled.map((r) => r.runId)).size).toBe(1);
    for (const error of rejected) {
      expect(['idempotency_conflict', 'idempotency_in_progress']).toContain((error as ScoutingServiceError).code);
    }
    expect(await runsWithKey(key)).toBe(1);
  });

  it('keeps refusing a reused key with a different request after the first run completed', async () => {
    const key = 'concurrent-conflict';
    const error = await runScouting(handle.db, ctx, request({ idempotencyKey: key, ageMax: 22 })).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((error as ScoutingServiceError).code).toBe('idempotency_conflict');
    expect(await runsWithKey(key)).toBe(1);
  });
});
