import { randomUUID } from 'node:crypto';
import { listAttemptsForRun } from '@wonderscout/db';
import { RunSummarySchema, WatchlistEntrySchema, WatchlistPageSchema } from '@wonderscout/shared';
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, registerAccount, runBody, waitForAssessment, type Account, type Harness } from './harness.js';

/**
 * Contract checks for the Watchlist and History screens: the real responses must parse against the shared schemas the
 * browser uses. Reads and watchlist edits never start an investigation, so attempt counts must not change.
 */

type Envelope<T> = { data: T; request_id: string };

describe('watchlist and history contracts', () => {
  let h: Harness;
  let alice: Account;
  let runId: string;
  let playerId: string;

  beforeAll(async () => {
    h = await createHarness();
    alice = await registerAccount(h, 'Alice');
    const res = await call(h, 'POST', '/api/scouting/runs', {
      cookie: alice.cookie,
      body: runBody(h.snapshot.snapshot.id, `contract-${randomUUID()}`),
    });
    runId = ((await res.json()) as Envelope<{ runId: string }>).data.runId;
    await waitForAssessment(h, alice.cookie, runId);
    const candidates = (await (await call(h, 'GET', `/api/scouting/runs/${runId}/candidates`, { cookie: alice.cookie })).json()) as Envelope<
      Array<{ playerId: string }>
    >;
    playerId = candidates.data[0]?.playerId ?? '';
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  it('serves the watchlist lifecycle in the shapes the browser parses', async () => {
    const attemptsBefore = await listAttemptsForRun(h.db, runId);

    const saved = await call(h, 'POST', '/api/watchlist', { cookie: alice.cookie, body: { runId, playerId } });
    expect(saved.status).toBe(201);
    const entry = WatchlistEntrySchema.parse(((await saved.json()) as Envelope<unknown>).data);

    const page = await call(h, 'GET', '/api/watchlist?limit=20&offset=0', { cookie: alice.cookie });
    const parsedPage = WatchlistPageSchema.parse(((await page.json()) as Envelope<unknown>).data);
    expect(parsedPage.total).toBe(1);
    expect(parsedPage.entries[0]?.entryId).toBe(entry.entryId);

    const noted = await call(h, 'PATCH', `/api/watchlist/${entry.entryId}`, { cookie: alice.cookie, body: { note: 'Check fitness' } });
    expect(WatchlistEntrySchema.parse(((await noted.json()) as Envelope<unknown>).data).note).toBe('Check fitness');

    const cleared = await call(h, 'PATCH', `/api/watchlist/${entry.entryId}`, { cookie: alice.cookie, body: { note: null } });
    expect(WatchlistEntrySchema.parse(((await cleared.json()) as Envelope<unknown>).data).note).toBeNull();

    const removed = await call(h, 'DELETE', `/api/watchlist/${entry.entryId}`, { cookie: alice.cookie });
    expect(removed.status).toBe(204);
    expect(await removed.text()).toBe('');

    expect(await listAttemptsForRun(h.db, runId)).toEqual(attemptsBefore);
  });

  it('serves the run list that History parses, without starting an investigation', async () => {
    const attemptsBefore = await listAttemptsForRun(h.db, runId);
    const list = await call(h, 'GET', '/api/scouting/runs?limit=100', { cookie: alice.cookie });
    expect(list.status).toBe(200);
    const runs = z.array(RunSummarySchema).parse(((await list.json()) as Envelope<unknown>).data);
    expect(runs.some((run) => run.runId === runId)).toBe(true);
    expect(await listAttemptsForRun(h.db, runId)).toEqual(attemptsBefore);
  });
});
