import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf, resetSeedAndOpen, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';
import {
  LeaseLostError,
  ORPHANED_RUN_CODE,
  claimRunByIdempotencyKey,
  completeRun,
  createRun,
  createUser,
  failRun,
  finalizeRunWithCandidates,
  findAssessmentForRun,
  findRunByIdempotencyKey,
  insertAssessment,
  recoverOrphanedRuns,
  releaseRunLease,
  takeOverStaleRun,
} from '../src/repositories/index.js';
import { dataSnapshots, players, scoutingAssessments, scoutingCandidates, scoutingRuns } from '../src/schema/index.js';

/** Stable uuid per worker name: lease owners are uuid columns. */
const ownerId = (name: string) =>
  createHash('md5').update(name).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

const OLD_MS = 60 * 60 * 1000; // one hour: well past any lease used in these tests
const EXPIRED = new Date(Date.now() - OLD_MS);
const LIVE = new Date(Date.now() + OLD_MS);

describe('orphaned run recovery and atomic run transitions', () => {
  let handle: DbHandle;
  let snapshotId: string;
  let seasonId: string;
  let userA: string;
  let userB: string;

  beforeAll(async () => {
    handle = await resetSeedAndOpen(testDatabaseUrl());
    const [snapshot] = await handle.db.select().from(dataSnapshots).limit(1);
    if (!snapshot) throw new Error('seeded database has no snapshot');
    snapshotId = snapshot.id;
    seasonId = snapshot.seasonId;
    userA = (await createUser(handle.db, { authSubject: 'recovery-a', displayName: 'Recovery A' })).id;
    userB = (await createUser(handle.db, { authSubject: 'recovery-b', displayName: 'Recovery B' })).id;
  });

  afterAll(async () => {
    await handle.close();
  });

  /** A created run. `lease` sets the engine lease; omitted means no lease was ever taken (legacy rows). */
  async function newRun(
    userId: string,
    options: { idempotencyKey?: string; lease?: { owner: string; expiresAt: Date } } = {},
  ) {
    const run = await createRun(handle.db, {
      userId,
      snapshotId,
      seasonId,
      evaluationDate: '2026-06-30',
      filters: {},
      roleId: 'advanced-playmaker',
      scorerVersion: 'test',
      kbVersion: 'test',
      idempotencyKey: options.idempotencyKey ?? null,
      lease: options.lease ? { owner: options.lease.owner, leaseMs: options.lease.expiresAt.getTime() - Date.now() } : undefined,
    });
    return run.id;
  }

  async function statusOf(runId: string) {
    const [row] = await handle.db.select().from(scoutingRuns).where(eq(scoutingRuns.id, runId));
    return row;
  }

  it('fails only the owner\'s keyless created runs with no live lease, leaving everything else alone', async () => {
    const staleA = await newRun(userA, { lease: { owner: ownerId('dead-worker'), expiresAt: EXPIRED } });
    const liveA = await newRun(userA, { lease: { owner: ownerId('live-worker'), expiresAt: LIVE } });
    const freshUnleasedA = await newRun(userA);
    const staleKeyedA = await newRun(userA, { idempotencyKey: `keyed-${randomUUID()}`, lease: { owner: ownerId('dead'), expiresAt: EXPIRED } });
    const staleB = await newRun(userB, { lease: { owner: ownerId('dead'), expiresAt: EXPIRED } });
    const completedA = await newRun(userA, { lease: { owner: ownerId('dead'), expiresAt: EXPIRED } });
    await completeRun(handle.db, { runId: completedA, scoutingOutcome: 'insufficient_evidence', result: { ok: true } });

    const recovered = await recoverOrphanedRuns(handle.db, { userId: userA, recoveredAt: new Date() });

    // A keyless created run with no lease at all has no live owner, so it is an orphan too.
    expect([...recovered].sort()).toEqual([staleA, freshUnleasedA].sort());
    const failed = await statusOf(staleA);
    expect(failed?.runStatus).toBe('failed');
    expect(failed?.completedAt).not.toBeNull();
    expect(failed?.errors).toMatchObject({ code: ORPHANED_RUN_CODE });
    expect((await statusOf(liveA))?.runStatus).toBe('created');
    expect((await statusOf(freshUnleasedA))?.runStatus).toBe('failed');
    expect((await statusOf(staleKeyedA))?.runStatus).toBe('created');
    expect((await statusOf(staleB))?.runStatus).toBe('created');
    expect((await statusOf(completedA))?.runStatus).toBe('completed');
  });

  it('a recovered run is final: no completion, no failure rewrite, no direct update', async () => {
    const stale = await newRun(userA, { lease: { owner: ownerId('dead'), expiresAt: EXPIRED } });
    await recoverOrphanedRuns(handle.db, { userId: userA, recoveredAt: new Date() });

    await expect(
      completeRun(handle.db, { runId: stale, scoutingOutcome: 'candidates_found', result: {} }),
    ).rejects.toThrow(/not in a non-final state/);
    expect(await failRun(handle.db, { runId: stale, errors: { code: 'late' } })).toBeUndefined();
    const update = await errorOf(() =>
      handle.db.update(scoutingRuns).set({ runStatus: 'created' }).where(eq(scoutingRuns.id, stale)),
    );
    expect(update?.message).toMatch(/finalized and immutable/);
    expect((await statusOf(stale))?.runStatus).toBe('failed');
  });

  it('a crashed keyed run is taken over by a retry with the same run_id, never burned', async () => {
    const key = `takeover-${randomUUID()}`;
    const crashed = await newRun(userA, { idempotencyKey: key, lease: { owner: ownerId('crashed-worker'), expiresAt: EXPIRED } });
    await recoverOrphanedRuns(handle.db, { userId: userA, recoveredAt: new Date() });
    expect((await statusOf(crashed))?.runStatus).toBe('created');

    const taken = await takeOverStaleRun(handle.db, { runId: crashed, leaseOwner: ownerId('retry-worker'), leaseMs: 60_000 });
    expect(taken?.id).toBe(crashed);
    expect(taken?.leaseOwner).toBe(ownerId('retry-worker'));

    const claim = await claimRunByIdempotencyKey(handle.db, {
      userId: userA,
      snapshotId,
      seasonId,
      evaluationDate: '2026-06-30',
      filters: {},
      roleId: 'advanced-playmaker',
      scorerVersion: 'test',
      kbVersion: 'test',
      idempotencyKey: key,
    });
    expect(claim.claimed).toBe(false);
    expect((await findRunByIdempotencyKey(handle.db, { userId: userA, idempotencyKey: key }))?.id).toBe(crashed);
  });

  it('a live lease cannot be taken over; a released lease can be taken over at once', async () => {
    const runId = await newRun(userA, { idempotencyKey: `live-${randomUUID()}`, lease: { owner: ownerId('live'), expiresAt: LIVE } });
    expect(await takeOverStaleRun(handle.db, { runId, leaseOwner: ownerId('thief'), leaseMs: 60_000 })).toBeUndefined();

    await releaseRunLease(handle.db, { runId, leaseOwner: ownerId('live') });
    expect((await statusOf(runId))?.runStatus).toBe('created');
    expect((await takeOverStaleRun(handle.db, { runId, leaseOwner: ownerId('retry'), leaseMs: 60_000 }))?.leaseOwner).toBe(ownerId('retry'));
  });

  it('a stale owner cannot finalize after its lease was taken over, and writes nothing', async () => {
    const runId = await newRun(userA, { idempotencyKey: `stale-${randomUUID()}`, lease: { owner: ownerId('stale'), expiresAt: EXPIRED } });
    await takeOverStaleRun(handle.db, { runId, leaseOwner: ownerId('fresh'), leaseMs: 60_000 });

    const candidate = {
      runId,
      playerId: (await handle.db.select({ id: players.id }).from(players).limit(1))[0]!.id,
      rank: 1,
      fitScore: 50,
      coverage: {},
      evidence: {},
    };
    await expect(
      finalizeRunWithCandidates(handle.db, { runId, leaseOwner: ownerId('stale'), candidates: [candidate], scoutingOutcome: 'candidates_found', result: {} }),
    ).rejects.toBeInstanceOf(LeaseLostError);
    expect((await statusOf(runId))?.runStatus).toBe('created');
    expect(await handle.db.select().from(scoutingCandidates).where(eq(scoutingCandidates.runId, runId))).toHaveLength(0);

    const done = await finalizeRunWithCandidates(handle.db, {
      runId,
      leaseOwner: ownerId('fresh'),
      candidates: [candidate],
      scoutingOutcome: 'candidates_found',
      result: { by: 'fresh' },
    });
    expect(done.runStatus).toBe('completed');
    expect(done.leaseOwner).toBeNull();
    expect(await handle.db.select().from(scoutingCandidates).where(eq(scoutingCandidates.runId, runId))).toHaveLength(1);
  });

  it('races finalization against recovery: exactly one side wins every time', async () => {
    const outcomes = { completed: 0, recovered: 0 };
    for (let i = 0; i < 12; i += 1) {
      const runId = await newRun(userA, { lease: { owner: ownerId('race'), expiresAt: EXPIRED } });
      const [completion, recovery] = await Promise.allSettled([
        finalizeRunWithCandidates(handle.db, { runId, leaseOwner: ownerId('race'), candidates: [], scoutingOutcome: 'insufficient_evidence', result: { i } }),
        recoverOrphanedRuns(handle.db, { userId: userA, recoveredAt: new Date() }),
      ]);
      const row = await statusOf(runId);
      const recoveredIds = recovery.status === 'fulfilled' ? recovery.value : [];
      const completedWon = completion.status === 'fulfilled';
      expect(completedWon !== recoveredIds.includes(runId)).toBe(true);
      expect(row?.runStatus).toBe(completedWon ? 'completed' : 'failed');
      if (completedWon) outcomes.completed += 1;
      else outcomes.recovered += 1;
    }
    expect(outcomes.completed + outcomes.recovered).toBe(12);
  });

  it('parallel recovery sweeps never fail the same run twice', async () => {
    const ids = await Promise.all(Array.from({ length: 4 }, () => newRun(userA, { lease: { owner: ownerId('dead'), expiresAt: EXPIRED } })));
    const sweeps = await Promise.all(
      Array.from({ length: 5 }, () => recoverOrphanedRuns(handle.db, { userId: userA, recoveredAt: new Date() })),
    );
    const claimed = sweeps.flat().filter((id) => ids.includes(id));
    expect(claimed.sort()).toEqual([...ids].sort());
  });

  it('stores one assessment per run even when writers race', async () => {
    const runId = await newRun(userA);
    await completeRun(handle.db, { runId, scoutingOutcome: 'insufficient_evidence', result: {} });
    const writes = await Promise.all(
      Array.from({ length: 5 }, () =>
        insertAssessment(handle.db, {
          runId,
          status: 'abstained',
          modelId: 'none',
          toolCallCount: 0,
          assessment: null,
          reasons: [{ code: 'insufficient_evidence', message: 'race' }],
        }),
      ),
    );
    expect(writes.filter((w) => w.created)).toHaveLength(1);
    expect(new Set(writes.map((w) => w.assessment.id)).size).toBe(1);
    expect((await findAssessmentForRun(handle.db, runId))?.status).toBe('abstained');
  });

  it('enforces the assessment payload/status pairing and the tool-call ceiling', async () => {
    const runId = await newRun(userA);
    await completeRun(handle.db, { runId, scoutingOutcome: 'candidates_found', result: {} });
    const base = { runId, modelId: 'm', reasons: [] };
    const validatedWithoutPayload = await errorOf(() =>
      handle.db.insert(scoutingAssessments).values({ ...base, status: 'validated', toolCallCount: 1, assessment: null }),
    );
    expect(validatedWithoutPayload).toBeDefined();
    const abstainedWithPayload = await errorOf(() =>
      handle.db.insert(scoutingAssessments).values({ ...base, status: 'abstained', toolCallCount: 1, assessment: {} }),
    );
    expect(abstainedWithPayload).toBeDefined();
    const sixCalls = await errorOf(() =>
      handle.db.insert(scoutingAssessments).values({ ...base, status: 'failed', toolCallCount: 6, assessment: null }),
    );
    expect(sixCalls?.message).toMatch(/tool_calls_range/);
  });
});
