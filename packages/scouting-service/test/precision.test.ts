import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addCandidates, createRun, createUser, type DbHandle } from '@wonderscout/db';
import { openDb, testDatabaseUrl } from './helpers.js';
import { runScouting } from '../src/service.js';
import type { ScoutingContext } from '../src/context.js';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '../src/synthetic/snapshot-builder.js';

/** Score precision: the canonical 2-decimal fit score survives the round trip through numeric(5,2). */

let handle: DbHandle;
let ctx: ScoutingContext;
let built: BuiltSnapshot;

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  const user = await createUser(handle.db, { authSubject: 'precision-user', displayName: 'Precision' });
  ctx = { userId: user.id };
  built = await buildSyntheticSnapshot(handle.db, {
    label: 'precision',
    season: '2025-26',
    playersPerPosition: 40,
    seed: 11,
    unobservedAssistsIndex: 3,
  });
});

afterAll(async () => {
  await handle.close();
});

describe('fit score precision', () => {
  it('stores each candidate score exactly as the engine computed it, to two decimals', async () => {
    const result = await runScouting(handle.db, ctx, {
      snapshotId: built.snapshot.id,
      season: '2025-26',
      roleId: 'advanced-playmaker',
      evaluationDate: '2026-06-30',
      ageMin: 16,
      ageMax: 25,
      limit: 5,
      idempotencyKey: 'precision-run',
    });
    const stored = await handle.pool.query<{ rank: number; v: string }>(
      'SELECT rank, fit_score::text AS v FROM scouting_candidates WHERE run_id = $1 ORDER BY rank',
      [result.runId],
    );
    const expected = result.result.run.candidates.map((c) => ({ rank: c.rank, v: c.fitScore.toFixed(2) }));
    expect(stored.rows.length).toBeGreaterThan(0);
    expect(stored.rows).toEqual(expected);
  });

  it('keeps two-decimal boundary values exact in the column type', async () => {
    const run = await createRun(handle.db, {
      userId: ctx.userId,
      snapshotId: built.snapshot.id,
      seasonId: built.seasonId,
      evaluationDate: '2026-06-30',
      filters: {},
      roleId: 'advanced-playmaker',
      scorerVersion: 'precision-test',
      kbVersion: 'precision-test',
    });
    const values = [0, 0.05, 99.99, 100];
    await addCandidates(
      handle.db,
      values.map((fitScore, i) => ({
        runId: run.id,
        playerId: built.playerIds[i] as string,
        rank: i + 1,
        fitScore,
        coverage: {},
        evidence: [],
      })),
    );
    const rows = await handle.pool.query<{ v: string }>(
      'SELECT fit_score::text AS v FROM scouting_candidates WHERE run_id = $1 ORDER BY rank',
      [run.id],
    );
    expect(rows.rows.map((r) => r.v)).toEqual(['0.00', '0.05', '99.99', '100.00']);
  });
});
