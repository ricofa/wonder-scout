import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, registerAccount, type Account, type Harness } from './harness.js';

type Envelope<T> = { data: T; request_id: string };

/** Fake data only: the runner is a fake, so no model, MCP or database run happens behind these routes. */
const validBody = {
  discovery: {
    snapshotId: '00000000-0000-4000-8000-000000000001',
    season: '2025-26',
    families: ['FW'],
    evaluationDate: '2026-06-30',
    ageMin: 16,
    ageMax: 25,
  },
  brief: 'Find forwards for a review shortlist',
};

describe('discovery-based AI assessment API (fake runner)', () => {
  let h: Harness;
  let alice: Account;

  beforeAll(async () => {
    h = await createHarness();
    alice = await registerAccount(h, 'DiscoveryAssessAlice');
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  it('requires a session and never calls the runner', async () => {
    const before = h.discoveryCalls.length;
    const res = await call(h, 'POST', '/api/scouting/discovery/assessments', { body: validBody });
    expect(res.status).toBe(401);
    expect(h.discoveryCalls.length).toBe(before);
  });

  it('rejects an unknown family or an idempotency key, before any run', async () => {
    const before = h.discoveryCalls.length;
    const badFamily = await call(h, 'POST', '/api/scouting/discovery/assessments', {
      cookie: alice.cookie,
      body: { ...validBody, discovery: { ...validBody.discovery, families: ['XX'] } },
    });
    const withKey = await call(h, 'POST', '/api/scouting/discovery/assessments', {
      cookie: alice.cookie,
      body: { ...validBody, idempotencyKey: 'not-allowed' },
    });
    for (const res of [badFamily, withKey]) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
    expect(h.discoveryCalls.length).toBe(before);
  });

  it('runs for the signed-in principal and returns the stored result', async () => {
    const res = await call(h, 'POST', '/api/scouting/discovery/assessments', { cookie: alice.cookie, body: validBody });
    expect(res.status).toBe(200);
    const body = ((await res.json()) as Envelope<{ runId: string; status: string; engineOutcome: string }>).data;
    expect(body.status).toBe('abstained');
    expect(body.engineOutcome).toBe('candidates_found');

    const last = h.discoveryCalls.at(-1);
    expect(last?.userId).toBe(alice.userId);
    expect(last?.input).toMatchObject({ brief: validBody.brief, discovery: { families: ['FW'] } });
  });

  it('defaults the candidate limit to 3, forwards 5 when asked, and rejects any other value before a run', async () => {
    const defaulted = await call(h, 'POST', '/api/scouting/discovery/assessments', { cookie: alice.cookie, body: validBody });
    expect(defaulted.status).toBe(200);
    expect(h.discoveryCalls.at(-1)?.input).toMatchObject({ candidateLimit: 3 });

    const five = await call(h, 'POST', '/api/scouting/discovery/assessments', { cookie: alice.cookie, body: { ...validBody, candidateLimit: 5 } });
    expect(five.status).toBe(200);
    expect(h.discoveryCalls.at(-1)?.input).toMatchObject({ candidateLimit: 5 });

    const before = h.discoveryCalls.length;
    const four = await call(h, 'POST', '/api/scouting/discovery/assessments', { cookie: alice.cookie, body: { ...validBody, candidateLimit: 4 } });
    expect(four.status).toBeGreaterThanOrEqual(400);
    expect(four.status).toBeLessThan(500);
    expect(h.discoveryCalls.length).toBe(before);
  });
});
