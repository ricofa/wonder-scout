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
import {
  answerFromEvidence,
  hangUntilAborted,
  requestStatsForAllCandidates,
} from './scripted-model.js';

type Envelope<T> = { data: T; request_id: string };

const HAPPY_STEPS = () => [requestStatsForAllCandidates, answerFromEvidence()];

async function startRun(h: Harness, account: Account, key: string) {
  const res = await call(h, 'POST', '/api/scouting/runs', {
    cookie: account.cookie,
    body: runBody(h.snapshot.snapshot.id, key),
  });
  const body = (await res.json()) as Envelope<{ runId: string; status: string }>;
  return { status: res.status, runId: body.data.runId };
}

interface AttemptRow {
  attempt_number: number;
  status: string;
}

async function attemptsOf(h: Harness, runId: string): Promise<AttemptRow[]> {
  const result = await h.pool.query<AttemptRow>(
    'select attempt_number, status from scouting_assessment_attempts where run_id = $1 order by attempt_number',
    [runId],
  );
  return result.rows;
}

async function assessmentCount(h: Harness, runId: string): Promise<number> {
  const result = await h.pool.query<{ count: string }>(
    'select count(*)::text as count from scouting_assessments where run_id = $1',
    [runId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

async function waitUntil(check: () => Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('run recovery over HTTP: timeouts, crashes and same-key retries', () => {
  let h: Harness;
  let alice: Account;

  beforeAll(async () => {
    h = await createHarness();
    alice = await registerAccount(h, 'Recovery');
  }, 120_000);

  afterAll(async () => {
    h.timeoutMs = undefined;
    h.steps = HAPPY_STEPS();
    await h.close();
  });

  it('a timed-out attempt is released, and a same-key retry completes the same run once', async () => {
    const key = `timeout-${randomUUID()}`;
    h.steps = [hangUntilAborted];
    h.timeoutMs = 300;

    const first = await startRun(h, alice, key);
    await waitUntil(async () => (await attemptsOf(h, first.runId)).some((row) => row.status === 'released'), 'release');

    h.timeoutMs = undefined;
    h.steps = HAPPY_STEPS();
    const retry = await startRun(h, alice, key);
    expect(retry.runId).toBe(first.runId);

    await waitForAssessment(h, alice.cookie, first.runId);
    const rows = await attemptsOf(h, first.runId);
    expect(rows.map((row) => row.status)).toEqual(['released', 'completed']);
    expect(await assessmentCount(h, first.runId)).toBe(1);
  }, 150_000);

  it('a crashed attempt with an expired lease is superseded, and the retry completes with one assessment', async () => {
    const key = `crash-${randomUUID()}`;
    h.steps = [hangUntilAborted];
    h.timeoutMs = 300;
    const first = await startRun(h, alice, key);
    await waitUntil(async () => (await attemptsOf(h, first.runId)).some((row) => row.status === 'released'), 'release');

    // Simulate a worker that died mid-run: a running attempt whose lease has already expired.
    const before = await attemptsOf(h, first.runId);
    const nextNumber = Math.max(...before.map((row) => row.attempt_number)) + 1;
    await h.pool.query(
      `insert into scouting_assessment_attempts
         (run_id, attempt_number, owner_token, status, lease_expires_at, last_heartbeat_at)
       values ($1, $2, $3, 'running', now() - interval '1 minute', now() - interval '2 minutes')`,
      [first.runId, nextNumber, randomUUID()],
    );

    h.timeoutMs = undefined;
    h.steps = HAPPY_STEPS();
    const retry = await startRun(h, alice, key);
    expect(retry.runId).toBe(first.runId);
    await waitForAssessment(h, alice.cookie, first.runId);

    const rows = await attemptsOf(h, first.runId);
    expect(rows.filter((row) => row.status === 'running')).toHaveLength(0);
    expect(rows.filter((row) => row.status === 'completed')).toHaveLength(1);
    expect(rows.find((row) => row.attempt_number === nextNumber)?.status).toBe('superseded');
    expect(await assessmentCount(h, first.runId)).toBe(1);
  }, 150_000);

  it('retries after completion replay the stored run without starting another attempt', async () => {
    const key = `replay-${randomUUID()}`;
    h.steps = HAPPY_STEPS();
    h.timeoutMs = undefined;
    const first = await startRun(h, alice, key);
    await waitForAssessment(h, alice.cookie, first.runId);
    const attemptsBefore = (await attemptsOf(h, first.runId)).length;

    const again = await startRun(h, alice, key);
    expect(again.runId).toBe(first.runId);
    expect((await attemptsOf(h, first.runId)).length).toBe(attemptsBefore);
    expect(await assessmentCount(h, first.runId)).toBe(1);
  }, 150_000);
});
