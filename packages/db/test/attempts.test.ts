import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf, resetSeedAndOpen, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';
import {
  LeaseLostError,
  claimAssessmentAttempt,
  createRun,
  createUser,
  finalizeAssessmentAttempt,
  listAttemptsForRun,
  releaseAssessmentAttempt,
  renewAssessmentLease,
} from '../src/repositories/index.js';
import { dataSnapshots, scoutingAssessmentAttempts, scoutingAssessments, scoutingRuns } from '../src/schema/index.js';

/** Assessment attempts: single-flight claims, lease expiry, owner-checked writes. */
describe('assessment attempts (single-flight, leases, owner tokens)', () => {
  let handle: DbHandle;
  let snapshotId: string;
  let seasonId: string;
  let userId: string;

  beforeAll(async () => {
    handle = await resetSeedAndOpen(testDatabaseUrl());
    const [snapshot] = await handle.db.select().from(dataSnapshots).limit(1);
    if (!snapshot) throw new Error('seeded database has no snapshot');
    snapshotId = snapshot.id;
    seasonId = snapshot.seasonId;
    userId = (await createUser(handle.db, { authSubject: 'attempts-user', displayName: 'Attempts' })).id;
  });

  afterAll(async () => {
    await handle.close();
  });

  async function completedEngineRun(): Promise<string> {
    const run = await createRun(handle.db, {
      userId,
      snapshotId,
      seasonId,
      evaluationDate: '2026-06-30',
      filters: {},
      roleId: 'advanced-playmaker',
      scorerVersion: 'test',
      kbVersion: 'test',
      runStatus: 'completed',
      scoutingOutcome: 'candidates_found',
      completedAt: new Date(),
    });
    return run.id;
  }

  const abstained = (runId: string) => ({
    runId,
    status: 'abstained' as const,
    modelId: 'scripted',
    toolCallCount: 0,
    assessment: null,
    reasons: [{ code: 'missing_methodology', message: 'test' }],
  });

  it('four concurrent claims for one run: exactly one claimed, the rest busy, no second attempt row', async () => {
    const runId = await completedEngineRun();
    const claims = await Promise.all(
      Array.from({ length: 4 }, () => claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 })),
    );
    expect(claims.filter((c) => c.kind === 'claimed')).toHaveLength(1);
    expect(claims.filter((c) => c.kind === 'busy')).toHaveLength(3);
    expect(await listAttemptsForRun(handle.db, runId)).toHaveLength(1);
  });

  it('an expired running attempt is superseded and the next claim gets the next attempt number', async () => {
    const runId = await completedEngineRun();
    const first = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 });
    if (first.kind !== 'claimed') throw new Error('first claim must succeed');
    // Simulate a crashed worker: its lease ran out.
    await handle.db
      .update(scoutingAssessmentAttempts)
      .set({ leaseExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(scoutingAssessmentAttempts.id, first.attempt.id));

    const second = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 });
    expect(second.kind).toBe('claimed');
    const attempts = await listAttemptsForRun(handle.db, runId);
    expect(attempts.map((a) => [a.attemptNumber, a.status])).toEqual([
      [1, 'superseded'],
      [2, 'running'],
    ]);
  });

  it('a superseded owner cannot renew or finalize, and writes no assessment', async () => {
    const runId = await completedEngineRun();
    const stale = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 });
    if (stale.kind !== 'claimed') throw new Error('claim must succeed');
    await handle.db
      .update(scoutingAssessmentAttempts)
      .set({ leaseExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(scoutingAssessmentAttempts.id, stale.attempt.id));
    const fresh = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 });
    expect(fresh.kind).toBe('claimed');

    expect(await renewAssessmentLease(handle.db, { attemptId: stale.attempt.id, ownerToken: stale.attempt.ownerToken, leaseMs: 60_000 })).toBe(false);
    await expect(
      finalizeAssessmentAttempt(handle.db, { attemptId: stale.attempt.id, ownerToken: stale.attempt.ownerToken, assessment: abstained(runId) }),
    ).rejects.toBeInstanceOf(LeaseLostError);
    expect(await handle.db.select().from(scoutingAssessments).where(eq(scoutingAssessments.runId, runId))).toHaveLength(0);
  });

  it('the live owner finalizes once; afterwards claims return the stored assessment and no attempt is created', async () => {
    const runId = await completedEngineRun();
    const claim = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 });
    if (claim.kind !== 'claimed') throw new Error('claim must succeed');
    expect(await renewAssessmentLease(handle.db, { attemptId: claim.attempt.id, ownerToken: claim.attempt.ownerToken, leaseMs: 60_000 })).toBe(true);

    const stored = await finalizeAssessmentAttempt(handle.db, {
      attemptId: claim.attempt.id,
      ownerToken: claim.attempt.ownerToken,
      assessment: abstained(runId),
    });
    expect(stored.attemptId).toBe(claim.attempt.id);

    const again = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 });
    expect(again.kind).toBe('stored');
    expect((await listAttemptsForRun(handle.db, runId)).map((a) => a.status)).toEqual(['completed']);
  });

  it('a released attempt lets the next request claim immediately, and a released owner cannot finalize', async () => {
    const runId = await completedEngineRun();
    const failed = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 });
    if (failed.kind !== 'claimed') throw new Error('claim must succeed');
    expect(await releaseAssessmentAttempt(handle.db, { attemptId: failed.attempt.id, ownerToken: failed.attempt.ownerToken })).toBe(true);
    await expect(
      finalizeAssessmentAttempt(handle.db, { attemptId: failed.attempt.id, ownerToken: failed.attempt.ownerToken, assessment: abstained(runId) }),
    ).rejects.toBeInstanceOf(LeaseLostError);

    const retry = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 });
    expect(retry.kind).toBe('claimed');
    expect((await listAttemptsForRun(handle.db, runId)).map((a) => [a.attemptNumber, a.status])).toEqual([
      [1, 'released'],
      [2, 'running'],
    ]);
  });

  it('a running attempt must have no finish time and a finished attempt must have one', async () => {
    const runId = await completedEngineRun();
    const claim = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 60_000 });
    if (claim.kind !== 'claimed') throw new Error('claim must succeed');
    const error = await errorOf(() =>
      handle.db
        .update(scoutingAssessmentAttempts)
        .set({ finishedAt: new Date() })
        .where(eq(scoutingAssessmentAttempts.id, claim.attempt.id)),
    );
    expect(error?.message).toMatch(/scouting_assessment_attempts_finish_matches_status/);
  });

  it('run rows of a finalized run stay immutable (the attempt layer does not weaken the trigger)', async () => {
    const runId = await completedEngineRun();
    const error = await errorOf(() => handle.db.update(scoutingRuns).set({ kbVersion: 'changed' }).where(eq(scoutingRuns.id, runId)));
    expect(error?.message).toMatch(/finalized and immutable/);
  });
});

