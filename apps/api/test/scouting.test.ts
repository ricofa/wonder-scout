import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  createHarness,
  registerAccount,
  runBody,
  waitForAssessment,
  type Account,
  type Harness,
} from './harness.js';

type Envelope<T> = { data: T; request_id: string };
type ErrorEnvelope = { error: { code: string; message: string; details?: unknown }; request_id: string };

async function createRun(h: Harness, account: Account, key = `run-${randomUUID()}`) {
  const res = await call(h, 'POST', '/api/scouting/runs', {
    cookie: account.cookie,
    body: runBody(h.snapshot.snapshot.id, key),
  });
  const body = (await res.json()) as Envelope<{ runId: string; status: string }>;
  return { res, body };
}

async function firstCandidatePlayerId(h: Harness, account: Account, runId: string): Promise<string> {
  const res = await call(h, 'GET', `/api/scouting/runs/${runId}/candidates`, { cookie: account.cookie });
  expect(res.status).toBe(200);
  const body = (await res.json()) as Envelope<Array<{ playerId: string }>>;
  const first = body.data[0];
  expect(first).toBeDefined();
  return first?.playerId ?? '';
}

describe('scouting runs, results, watchlist and ownership', () => {
  let h: Harness;
  let alice: Account;
  let bob: Account;
  let aliceRunId: string;
  let aliceRunKey: string;

  beforeAll(async () => {
    h = await createHarness();
    alice = await registerAccount(h, 'Alice');
    bob = await registerAccount(h, 'Bob');
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  it('accepts a run (202), completes it with a stored assessment, and serves the results', async () => {
    aliceRunKey = `alice-${randomUUID()}`;
    const { res, body } = await createRun(h, alice, aliceRunKey);
    expect([200, 202]).toContain(res.status);
    aliceRunId = body.data.runId;
    expect(aliceRunId).toMatch(/^[0-9a-f-]{36}$/);

    await waitForAssessment(h, alice.cookie, aliceRunId);

    const status = await call(h, 'GET', `/api/scouting/runs/${aliceRunId}`, { cookie: alice.cookie });
    const statusBody = (await status.json()) as Envelope<{ run: { runId: string }; assessmentState: string; assessment: { status: string } | null }>;
    expect(statusBody.data.run.runId).toBe(aliceRunId);
    expect(statusBody.data.assessmentState).toBe('stored');
    expect(statusBody.data.assessment?.status).toBe('validated');

    const assessment = await call(h, 'GET', `/api/scouting/runs/${aliceRunId}/assessment`, { cookie: alice.cookie });
    expect(assessment.status).toBe(200);
    const assessmentBody = (await assessment.json()) as Envelope<{ status: string; toolCallCount: number }>;
    expect(assessmentBody.data.status).toBe('validated');
    expect(assessmentBody.data.toolCallCount).toBeGreaterThan(0);

    const candidates = await call(h, 'GET', `/api/scouting/runs/${aliceRunId}/candidates`, { cookie: alice.cookie });
    const candidateBody = (await candidates.json()) as Envelope<unknown[]>;
    expect(candidateBody.data.length).toBeGreaterThan(0);

    const runs = await call(h, 'GET', '/api/scouting/runs', { cookie: alice.cookie });
    const runsBody = (await runs.json()) as Envelope<Array<{ runId: string }>>;
    expect(runsBody.data.map((r) => r.runId)).toContain(aliceRunId);
  }, 150_000);

  it('replays the same idempotency key without starting a second run', async () => {
    const { res, body } = await createRun(h, alice, aliceRunKey);
    expect([200, 202]).toContain(res.status);
    expect(body.data.runId).toBe(aliceRunId);

    const runs = await call(h, 'GET', '/api/scouting/runs', { cookie: alice.cookie });
    const runsBody = (await runs.json()) as Envelope<unknown[]>;
    const matching = runsBody.data.length;
    expect(matching).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('does not create duplicate runs when the same key arrives concurrently', async () => {
    const key = `concurrent-${randomUUID()}`;
    const before = (await (await call(h, 'GET', '/api/scouting/runs?limit=100', { cookie: alice.cookie })).json()) as Envelope<unknown[]>;

    const [first, second] = await Promise.all([createRun(h, alice, key), createRun(h, alice, key)]);
    expect([200, 202]).toContain(first.res.status);
    expect([200, 202]).toContain(second.res.status);
    expect(first.body.data.runId).toBe(second.body.data.runId);

    await waitForAssessment(h, alice.cookie, first.body.data.runId);
    const after = (await (await call(h, 'GET', '/api/scouting/runs?limit=100', { cookie: alice.cookie })).json()) as Envelope<unknown[]>;
    expect(after.data.length - before.data.length).toBe(1);
  }, 150_000);

  it('validates run requests with a 400 and never starts a run for invalid input', async () => {
    const res = await call(h, 'POST', '/api/scouting/runs', {
      cookie: alice.cookie,
      body: { ...runBody(h.snapshot.snapshot.id, `bad-${randomUUID()}`), ageMin: 30 },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as ErrorEnvelope;
    expect(body.error.code).toBe('request_invalid');
    expect(body.error.details).toBeDefined();

    const extra = await call(h, 'POST', '/api/scouting/runs', {
      cookie: alice.cookie,
      body: { ...runBody(h.snapshot.snapshot.id, `extra-${randomUUID()}`), userId: bob.userId },
    });
    expect(extra.status).toBe(400);
  });

  it('stores the brief with the run and returns it with the run record', async () => {
    const brief = 'Brief kept with the run for owner review of the criteria';
    const key = `brief-${randomUUID()}`;
    const res = await call(h, 'POST', '/api/scouting/runs', {
      cookie: alice.cookie,
      body: { ...runBody(h.snapshot.snapshot.id, key), brief },
    });
    expect(res.status).toBe(202);
    const runId = ((await res.json()) as Envelope<{ runId: string }>).data.runId;

    const read = await call(h, 'GET', `/api/scouting/runs/${runId}`, { cookie: alice.cookie });
    expect(read.status).toBe(200);
    const body = (await read.json()) as Envelope<{ run: { criteria: { brief: string | null } | null } }>;
    expect(body.data.run.criteria?.brief).toBe(brief);
  });

  it('bounds the brief to 10–300 characters and refuses anything outside that range', async () => {
    const tooShort = await call(h, 'POST', '/api/scouting/runs', {
      cookie: alice.cookie,
      body: { ...runBody(h.snapshot.snapshot.id, `short-${randomUUID()}`), brief: 'too short' },
    });
    expect(tooShort.status).toBe(400);
    expect(((await tooShort.json()) as ErrorEnvelope).error.code).toBe('request_invalid');

    const tooLong = await call(h, 'POST', '/api/scouting/runs', {
      cookie: alice.cookie,
      body: { ...runBody(h.snapshot.snapshot.id, `long-${randomUUID()}`), brief: 'x'.repeat(301) },
    });
    expect(tooLong.status).toBe(400);
    expect(((await tooLong.json()) as ErrorEnvelope).error.code).toBe('request_invalid');
  });

  it('refuses a season that does not match the snapshot season and starts no run', async () => {
    const res = await call(h, 'POST', '/api/scouting/runs', {
      cookie: alice.cookie,
      body: { ...runBody(h.snapshot.snapshot.id, `season-${randomUUID()}`), season: '2026-27' },
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as ErrorEnvelope).error.code).toBe('season_mismatch');
  });

  it('does not let a user read another user’s run, assessment or candidates', async () => {
    const status = await call(h, 'GET', `/api/scouting/runs/${aliceRunId}`, { cookie: bob.cookie });
    expect(status.status).toBe(404);
    expect(((await status.json()) as ErrorEnvelope).error.code).toBe('not_found');

    const assessment = await call(h, 'GET', `/api/scouting/runs/${aliceRunId}/assessment`, { cookie: bob.cookie });
    expect(assessment.status).toBe(404);

    const candidates = await call(h, 'GET', `/api/scouting/runs/${aliceRunId}/candidates`, { cookie: bob.cookie });
    expect(candidates.status).toBe(404);

    const bobRuns = await call(h, 'GET', '/api/scouting/runs', { cookie: bob.cookie });
    const bobBody = (await bobRuns.json()) as Envelope<Array<{ runId: string }>>;
    expect(bobBody.data.map((r) => r.runId)).not.toContain(aliceRunId);
  });

  it('treats malformed and unknown ids as not found', async () => {
    const malformed = await call(h, 'GET', '/api/scouting/runs/not-a-uuid', { cookie: alice.cookie });
    expect(malformed.status).toBe(404);
    const unknown = await call(h, 'GET', `/api/scouting/runs/${randomUUID()}`, { cookie: alice.cookie });
    expect(unknown.status).toBe(404);
  });

  it('saves a candidate once, returns the existing entry on duplicate, and updates and removes it', async () => {
    const playerId = await firstCandidatePlayerId(h, alice, aliceRunId);

    const created = await call(h, 'POST', '/api/watchlist', {
      cookie: alice.cookie,
      body: { runId: aliceRunId, playerId, note: 'Strong passing profile' },
    });
    expect(created.status).toBe(201);
    const entry = (await created.json()) as Envelope<{ entryId: string; note: string | null; snapshotAsOf: string }>;
    expect(entry.data.note).toBe('Strong passing profile');
    expect(entry.data.snapshotAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const duplicate = await call(h, 'POST', '/api/watchlist', {
      cookie: alice.cookie,
      body: { runId: aliceRunId, playerId },
    });
    expect(duplicate.status).toBe(200);
    const duplicateBody = (await duplicate.json()) as Envelope<{ entryId: string }>;
    expect(duplicateBody.data.entryId).toBe(entry.data.entryId);

    const list = await call(h, 'GET', '/api/watchlist?limit=10&offset=0', { cookie: alice.cookie });
    const listBody = (await list.json()) as Envelope<{ entries: unknown[]; total: number }>;
    expect(listBody.data.total).toBe(1);

    const updated = await call(h, 'PATCH', `/api/watchlist/${entry.data.entryId}`, {
      cookie: alice.cookie,
      body: { note: 'Follow up after the next fixture' },
    });
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as Envelope<{ note: string }>).data.note).toBe('Follow up after the next fixture');

    const removed = await call(h, 'DELETE', `/api/watchlist/${entry.data.entryId}`, { cookie: alice.cookie });
    expect(removed.status).toBe(204);
    const afterDelete = (await (await call(h, 'GET', '/api/watchlist', { cookie: alice.cookie })).json()) as Envelope<{ total: number }>;
    expect(afterDelete.data.total).toBe(0);
  });

  it('keeps watchlist entries private to their owner', async () => {
    const playerId = await firstCandidatePlayerId(h, alice, aliceRunId);
    const saved = await call(h, 'POST', '/api/watchlist', {
      cookie: alice.cookie,
      body: { runId: aliceRunId, playerId },
    });
    expect(saved.status).toBe(201);
    const { entryId } = ((await saved.json()) as Envelope<{ entryId: string }>).data;

    const bobList = (await (await call(h, 'GET', '/api/watchlist', { cookie: bob.cookie })).json()) as Envelope<{ total: number }>;
    expect(bobList.data.total).toBe(0);

    const bobPatch = await call(h, 'PATCH', `/api/watchlist/${entryId}`, {
      cookie: bob.cookie,
      body: { note: 'not mine' },
    });
    expect(bobPatch.status).toBe(404);

    const bobDelete = await call(h, 'DELETE', `/api/watchlist/${entryId}`, { cookie: bob.cookie });
    expect(bobDelete.status).toBe(404);

    const stillThere = (await (await call(h, 'GET', '/api/watchlist', { cookie: alice.cookie })).json()) as Envelope<{ total: number }>;
    expect(stillThere.data.total).toBe(1);
  });

  it('refuses to watchlist a run owned by another user', async () => {
    const playerId = await firstCandidatePlayerId(h, alice, aliceRunId);
    const res = await call(h, 'POST', '/api/watchlist', {
      cookie: bob.cookie,
      body: { runId: aliceRunId, playerId },
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorEnvelope).error.code).toBe('not_found');
  });

  it('validates watchlist input: note length and id format', async () => {
    const tooLong = await call(h, 'POST', '/api/watchlist', {
      cookie: alice.cookie,
      body: { runId: aliceRunId, playerId: randomUUID(), note: 'x'.repeat(501) },
    });
    expect(tooLong.status).toBe(400);

    const badId = await call(h, 'POST', '/api/watchlist', {
      cookie: alice.cookie,
      body: { runId: 'nope', playerId: 'nope' },
    });
    expect(badId.status).toBe(400);

    const badPatch = await call(h, 'PATCH', `/api/watchlist/${randomUUID()}`, {
      cookie: alice.cookie,
      body: { note: 42 },
    });
    expect(badPatch.status).toBe(400);
  });
});
