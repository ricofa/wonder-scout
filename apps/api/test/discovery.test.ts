import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DiscoveryResultSchema } from '@wonderscout/shared';
import { call, createHarness, registerAccount, type Account, type Harness } from './harness.js';

type Envelope<T> = { data: T; request_id: string };

describe('position-first discovery API', () => {
  let h: Harness;
  let alice: Account;

  beforeAll(async () => {
    h = await createHarness();
    alice = await registerAccount(h, 'DiscoveryAlice');
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  it('requires a session', async () => {
    const res = await call(h, 'POST', '/api/scouting/discovery', { body: {} });
    expect(res.status).toBe(401);
  });

  it('rejects an invalid body with a request error, not a server error', async () => {
    const res = await call(h, 'POST', '/api/scouting/discovery', { cookie: alice.cookie, body: { families: ['XX'] } });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it('returns a result the shared contract accepts for a signed-in principal (Prompt 25E regression)', async () => {
    const res = await call(h, 'POST', '/api/scouting/discovery', {
      cookie: alice.cookie,
      body: { snapshotId: h.snapshot.snapshot.id, season: '2025-26', families: ['FW', 'AMF'], evaluationDate: '2026-06-30', ageMin: 16, ageMax: 25, minutes: 450 },
    });
    expect(res.status).toBe(200);
    const data = ((await res.json()) as Envelope<unknown>).data;
    const parsed = DiscoveryResultSchema.safeParse(data);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.candidates.length).toBeGreaterThan(0);
      expect(parsed.data.minimumMinutes).toBe(450);
    }
  });

  it('refuses a snapshot that does not exist', async () => {
    const res = await call(h, 'POST', '/api/scouting/discovery', {
      cookie: alice.cookie,
      body: { snapshotId: '00000000-0000-4000-8000-000000000000', season: '2025-26', families: ['FW'], evaluationDate: '2026-06-30', ageMin: 16, ageMax: 25 },
    });
    expect(res.status).toBe(404);
    expect(DiscoveryResultSchema.safeParse(((await res.json()) as Envelope<unknown>).data).success).toBe(false);
  });
});
