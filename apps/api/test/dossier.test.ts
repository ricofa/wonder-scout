import { randomUUID } from 'node:crypto';
import { listAttemptsForRun } from '@wonderscout/db';
import { PlayerDossierSchema, RunStatusSchema } from '@wonderscout/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, registerAccount, runBody, waitForAssessment, type Account, type Harness } from './harness.js';

type Envelope<T> = { data: T; request_id: string };
type ErrorEnvelope = { error: { code: string; message: string }; request_id: string };

describe('player dossier (read-only)', () => {
  let h: Harness;
  let alice: Account;
  let bob: Account;
  let runId: string;
  let playerId: string;

  beforeAll(async () => {
    h = await createHarness();
    alice = await registerAccount(h, 'Alice');
    bob = await registerAccount(h, 'Bob');
    const res = await call(h, 'POST', '/api/scouting/runs', {
      cookie: alice.cookie,
      body: runBody(h.snapshot.snapshot.id, `dossier-${randomUUID()}`),
    });
    expect([200, 202]).toContain(res.status);
    runId = ((await res.json()) as Envelope<{ runId: string }>).data.runId;
    await waitForAssessment(h, alice.cookie, runId);
    const candidates = (await (
      await call(h, 'GET', `/api/scouting/runs/${runId}/candidates`, { cookie: alice.cookie })
    ).json()) as Envelope<Array<{ playerId: string }>>;
    playerId = candidates.data[0]?.playerId ?? '';
    expect(playerId).toMatch(/^[0-9a-f-]{36}$/);
  }, 180_000);

  afterAll(async () => {
    await h.close();
  });

  it('returns the candidate with run context and season-scoped history', async () => {
    const res = await call(h, 'GET', `/api/scouting/runs/${runId}/players/${playerId}`, { cookie: alice.cookie });
    expect(res.status).toBe(200);
    const dossier = PlayerDossierSchema.parse(((await res.json()) as Envelope<unknown>).data);
    expect(dossier.run.runId).toBe(runId);
    expect(dossier.candidate.playerId).toBe(playerId);
    expect(dossier.candidate.displayName).not.toBeNull();
    // The row for the run's own season and snapshot agrees with the team on the candidate view.
    const own = dossier.historicalSeasons.find((row) => row.snapshotId === dossier.run.snapshotId);
    expect(own?.seasonCode).toBe(dossier.run.season);
    expect(own?.teamName ?? null).toBe(dossier.candidate.teamName);
  });

  it('shows team on the run candidates list, from the stored stat row', async () => {
    const res = await call(h, 'GET', `/api/scouting/runs/${runId}/candidates`, { cookie: alice.cookie });
    const body = (await res.json()) as Envelope<Array<{ teamName: string | null }>>;
    expect(body.data.every((c) => c.teamName === null || c.teamName.length > 0)).toBe(true);
  });

  it('does not start an Agent attempt or change the stored assessment', async () => {
    const before = await listAttemptsForRun(h.db, runId);
    for (let i = 0; i < 2; i += 1) {
      const res = await call(h, 'GET', `/api/scouting/runs/${runId}/players/${playerId}`, { cookie: alice.cookie });
      expect(res.status).toBe(200);
    }
    const after = await listAttemptsForRun(h.db, runId);
    expect(after.length).toBe(before.length);
    const status = RunStatusSchema.parse(
      ((await (await call(h, 'GET', `/api/scouting/runs/${runId}`, { cookie: alice.cookie })).json()) as Envelope<unknown>).data,
    );
    expect(status.assessmentState).toBe('stored');
  });

  it('answers 404 for a player who is not a candidate of this run', async () => {
    const res = await call(h, 'GET', `/api/scouting/runs/${runId}/players/${randomUUID()}`, { cookie: alice.cookie });
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorEnvelope).error.code).toBe('not_found');
  });

  it('hides another user’s run behind the same 404', async () => {
    const res = await call(h, 'GET', `/api/scouting/runs/${runId}/players/${playerId}`, { cookie: bob.cookie });
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorEnvelope).error.code).toBe('not_found');
  });

  it('treats a malformed player id as not found, like other malformed ids', async () => {
    const res = await call(h, 'GET', `/api/scouting/runs/${runId}/players/not-a-uuid`, { cookie: alice.cookie });
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorEnvelope).error.code).toBe('not_found');
  });

  it('requires a session', async () => {
    const res = await call(h, 'GET', `/api/scouting/runs/${runId}/players/${playerId}`);
    expect(res.status).toBe(401);
  });
});
