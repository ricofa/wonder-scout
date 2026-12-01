import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, type DbHandle } from '@wonderscout/db';
import { openDb, testDatabaseUrl } from './helpers.js';
import { runScouting, type ScoutingRequest } from '../src/service.js';
import { getRunForPrincipal, listRunsForPrincipal } from '../src/queries.js';
import { ScoutingServiceError } from '../src/errors.js';
import type { ScoutingContext } from '../src/context.js';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '../src/synthetic/snapshot-builder.js';

/** Authorization: the principal comes from context, and each persisted run is visible only to its owner. */

let handle: DbHandle;
let alice: ScoutingContext;
let bob: ScoutingContext;
let built: BuiltSnapshot;
let aliceRunId: string;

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

async function runCount(): Promise<number> {
  const rows = await handle.pool.query('SELECT id FROM scouting_runs');
  return rows.rowCount ?? 0;
}

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  alice = { userId: (await createUser(handle.db, { authSubject: 'authz-alice', displayName: 'Alice' })).id };
  bob = { userId: (await createUser(handle.db, { authSubject: 'authz-bob', displayName: 'Bob' })).id };
  built = await buildSyntheticSnapshot(handle.db, {
    label: 'authz',
    season: '2025-26',
    playersPerPosition: 40,
    seed: 9,
    unobservedAssistsIndex: 3,
  });
  const run = await runScouting(handle.db, alice, request({ idempotencyKey: 'alice-run' }));
  aliceRunId = run.runId;
});

afterAll(async () => {
  await handle.close();
});

describe('principal comes from trusted context', () => {
  it('ignores a userId smuggled into the request and writes the run for the context principal', async () => {
    const smuggled = { ...request({ idempotencyKey: 'smuggled' }), userId: alice.userId } as unknown as ScoutingRequest;
    const result = await runScouting(handle.db, bob, smuggled);
    const row = await handle.pool.query<{ user_id: string }>('SELECT user_id FROM scouting_runs WHERE id = $1', [result.runId]);
    expect(row.rows[0]?.user_id).toBe(bob.userId);
  });

  it('refuses a principal that is not a user and writes nothing', async () => {
    const before = await runCount();
    const ghost: ScoutingContext = { userId: '00000000-0000-4000-8000-00000000dead' };
    const error = await runScouting(handle.db, ghost, request({ idempotencyKey: 'ghost' })).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((error as ScoutingServiceError).code).toBe('principal_not_found');
    expect(await runCount()).toBe(before);
  });

  it('refuses a malformed principal id', async () => {
    const error = await runScouting(handle.db, { userId: 'not-a-uuid' }, request()).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((error as ScoutingServiceError).code).toBe('principal_not_found');
  });
});

describe('ownership on persisted runs', () => {
  it('lets the owner read their run with its candidates', async () => {
    const detail = await getRunForPrincipal(handle.db, alice, aliceRunId);
    expect(detail.run.runId).toBe(aliceRunId);
    expect(detail.candidates.length).toBeGreaterThan(0);
  });

  it('reports another user’s run as not found, not as forbidden', async () => {
    const error = await getRunForPrincipal(handle.db, bob, aliceRunId).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((error as ScoutingServiceError).code).toBe('run_not_found');
  });

  it('reports a malformed run id as not found', async () => {
    const error = await getRunForPrincipal(handle.db, alice, 'nope').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((error as ScoutingServiceError).code).toBe('run_not_found');
  });

  it('lists only the principal’s own runs', async () => {
    expect((await listRunsForPrincipal(handle.db, bob)).map((r) => r.runId)).not.toContain(aliceRunId);
    expect((await listRunsForPrincipal(handle.db, alice)).map((r) => r.runId)).toContain(aliceRunId);
  });

  it('rejects an out-of-range list limit', async () => {
    const error = await listRunsForPrincipal(handle.db, alice, { limit: 0 }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((error as ScoutingServiceError).code).toBe('request_invalid');
  });
});

describe('read interface stays read-only', () => {
  it('queries.ts contains no write path and does not run the engine', () => {
    const source = readFileSync(new URL('../src/queries.ts', import.meta.url), 'utf8');
    for (const forbidden of ['runScouting', 'persistRun', 'createRun', 'addCandidates', 'completeRun', 'evaluateScouting', 'insert(', 'update(', 'delete(']) {
      expect(source).not.toContain(forbidden);
    }
  });
});
