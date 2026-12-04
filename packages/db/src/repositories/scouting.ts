import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  scoutingAssessmentAttempts,
  scoutingAssessments,
  scoutingCandidates,
  scoutingRuns,
  watchlistEntries,
} from '../schema/index.js';
import { one, required } from './util.js';

export type ScoutingRun = typeof scoutingRuns.$inferSelect;

/** A run that can still transition. Completed and failed runs are final; the database trigger enforces that too. */
const NON_FINAL_RUN_STATUSES = ['created', 'running'] as const;
export type ScoutingCandidate = typeof scoutingCandidates.$inferSelect;
export type WatchlistEntry = typeof watchlistEntries.$inferSelect;

/** Run insert values without the lease columns: a lease is always taken through `lease`, on the database clock. */
export type RunInsertInput = Omit<typeof scoutingRuns.$inferInsert, 'leaseOwner' | 'leaseExpiresAt'>;
export interface RunLeaseInput {
  owner: string;
  leaseMs: number;
}

export async function createRun(db: Db, input: RunInsertInput & { lease?: RunLeaseInput | undefined }): Promise<ScoutingRun> {
  const { lease, ...values } = input;
  return one(
    await db
      .insert(scoutingRuns)
      .values({
        ...values,
        leaseOwner: lease?.owner ?? null,
        leaseExpiresAt: lease ? leaseUntil(lease.leaseMs) : null,
      })
      .returning(),
    'createRun',
  );
}

/**
 * Lease expiry is computed on the database clock (`now()`), so workers on different hosts agree on expiry.
 * `leaseMs` is bound as a number and multiplied by one millisecond.
 */
export function leaseUntil(leaseMs: number) {
  return sql`now() + (${leaseMs}::double precision * interval '1 millisecond')`;
}

/** Thrown when a worker's lease is no longer held (expired and taken over, or released). Nothing was written. */
export class LeaseLostError extends Error {
  constructor(readonly target: string) {
    super(`lease lost for ${target}`);
    this.name = 'LeaseLostError';
  }
}

/** Finalizes a run without candidates (used for runs whose result is a deterministic outcome only). */
export async function completeRun(
  db: Db,
  input: {
    runId: string;
    scoutingOutcome: NonNullable<ScoutingRun['scoutingOutcome']>;
    result: unknown;
  },
): Promise<ScoutingRun> {
  return one(
    await db
      .update(scoutingRuns)
      .set({
        runStatus: 'completed',
        scoutingOutcome: input.scoutingOutcome,
        result: input.result,
        completedAt: new Date(),
        leaseOwner: null,
        leaseExpiresAt: null,
      })
      .where(and(eq(scoutingRuns.id, input.runId), inArray(scoutingRuns.runStatus, NON_FINAL_RUN_STATUSES)))
      .returning(),
    `scouting run ${input.runId} is not in a non-final state`,
  );
}

/**
 * Engine-phase finalization in ONE transaction: the run row is locked, the caller's lease is verified (owner match,
 * unexpired), stale candidates from a previous owner are removed, the new candidates are written, and the run is
 * completed. Any mismatch throws LeaseLostError and writes nothing, so a stale worker cannot overwrite a takeover.
 */
export async function finalizeRunWithCandidates(
  db: Db,
  input: {
    runId: string;
    leaseOwner: string;
    candidates: (typeof scoutingCandidates.$inferInsert)[];
    scoutingOutcome: NonNullable<ScoutingRun['scoutingOutcome']>;
    result: unknown;
  },
): Promise<ScoutingRun> {
  return db.transaction(async (tx) => {
    const [held] = await tx
      .select({ id: scoutingRuns.id })
      .from(scoutingRuns)
      .where(
        and(
          eq(scoutingRuns.id, input.runId),
          eq(scoutingRuns.runStatus, 'created'),
          eq(scoutingRuns.leaseOwner, input.leaseOwner),
          sql`${scoutingRuns.leaseExpiresAt} > now()`,
        ),
      )
      .for('update');
    if (!held) throw new LeaseLostError(`scouting run ${input.runId}`);

    await tx.delete(scoutingCandidates).where(eq(scoutingCandidates.runId, input.runId));
    if (input.candidates.length > 0) await tx.insert(scoutingCandidates).values(input.candidates);
    return one(
      await tx
        .update(scoutingRuns)
        .set({
          runStatus: 'completed',
          scoutingOutcome: input.scoutingOutcome,
          result: input.result,
          completedAt: sql`now()`,
          leaseOwner: null,
          leaseExpiresAt: null,
        })
        .where(eq(scoutingRuns.id, input.runId))
        .returning(),
      `scouting run ${input.runId} finalization`,
    );
  });
}

/**
 * Takes over a `created` run whose lease expired (or was never set or was released). The run_id is kept:
 * the caller reruns the deterministic engine and finalizes under the new owner. Returns undefined when the lease
 * is still held by a live worker.
 */
export async function takeOverStaleRun(
  db: Db,
  input: { runId: string; leaseOwner: string; leaseMs: number },
): Promise<ScoutingRun | undefined> {
  const [row] = await db
    .update(scoutingRuns)
    .set({ leaseOwner: input.leaseOwner, leaseExpiresAt: leaseUntil(input.leaseMs) })
    .where(
      and(
        eq(scoutingRuns.id, input.runId),
        eq(scoutingRuns.runStatus, 'created'),
        sql`(${scoutingRuns.leaseExpiresAt} IS NULL OR ${scoutingRuns.leaseExpiresAt} <= now())`,
      ),
    )
    .returning();
  return row;
}

/**
 * Releases the engine lease after a failed engine phase, so the next request with the same key can take the run
 * over immediately. The run stays `created`; it is never burned. Only the lease owner can release it.
 */
export async function releaseRunLease(db: Db, input: { runId: string; leaseOwner: string }): Promise<void> {
  await db
    .update(scoutingRuns)
    .set({ leaseOwner: null, leaseExpiresAt: null })
    .where(
      and(
        eq(scoutingRuns.id, input.runId),
        eq(scoutingRuns.runStatus, 'created'),
        eq(scoutingRuns.leaseOwner, input.leaseOwner),
      ),
    );
}

/**
 * Marks a `created` run failed. Returns undefined when the run was already finalized, so a failure report
 * never masks the original error or overwrites a completed run.
 */
export async function failRun(db: Db, input: { runId: string; errors: unknown }): Promise<ScoutingRun | undefined> {
  const [row] = await db
    .update(scoutingRuns)
    .set({ runStatus: 'failed', errors: input.errors, completedAt: new Date(), leaseOwner: null, leaseExpiresAt: null })
    .where(and(eq(scoutingRuns.id, input.runId), inArray(scoutingRuns.runStatus, NON_FINAL_RUN_STATUSES)))
    .returning();
  return row;
}

/** Code stored in `errors` for runs recovered after a crash. */
export const ORPHANED_RUN_CODE = 'orphaned_created_run';

/**
 * Fails the owner's keyless `created` runs whose lease has expired. Keyed runs are never failed here: a retry with
 * the same idempotency key takes them over (same run_id), so a crash cannot leave a key permanently burned.
 * The lease condition in the WHERE clause makes this safe against a live worker: a held lease is never matched.
 */
export async function recoverOrphanedRuns(db: Db, input: { userId: string; recoveredAt: Date }): Promise<string[]> {
  const rows = await db
    .update(scoutingRuns)
    .set({
      runStatus: 'failed',
      errors: { code: ORPHANED_RUN_CODE, message: 'run was left in created state and its lease expired' },
      completedAt: input.recoveredAt,
      leaseOwner: null,
      leaseExpiresAt: null,
    })
    .where(
      and(
        eq(scoutingRuns.userId, input.userId),
        eq(scoutingRuns.runStatus, 'created'),
        sql`${scoutingRuns.idempotencyKey} IS NULL`,
        sql`(${scoutingRuns.leaseExpiresAt} IS NULL OR ${scoutingRuns.leaseExpiresAt} <= now())`,
      ),
    )
    .returning({ id: scoutingRuns.id });
  return rows.map((r) => r.id);
}

export type ScoutingAssessment = typeof scoutingAssessments.$inferSelect;

export async function findAssessmentForRun(db: Db, runId: string): Promise<ScoutingAssessment | undefined> {
  const [row] = await db.select().from(scoutingAssessments).where(eq(scoutingAssessments.runId, runId)).limit(1);
  return row;
}

/**
 * Stores one assessment per run. A second writer for the same run gets the existing row back (`created: false`),
 * so concurrent interpretations of one run cannot produce two stored results.
 */
export async function insertAssessment(
  db: Db,
  input: typeof scoutingAssessments.$inferInsert,
): Promise<{ assessment: ScoutingAssessment; created: boolean }> {
  const inserted = await db
    .insert(scoutingAssessments)
    .values(input)
    .onConflictDoNothing({ target: scoutingAssessments.runId })
    .returning();
  if (inserted[0]) return { assessment: inserted[0], created: true };
  return { assessment: required(await findAssessmentForRun(db, input.runId), 'scouting assessment'), created: false };
}

/** Returns the existing run for a (user, idempotency key) pair, or undefined. */
export async function findRunByIdempotencyKey(
  db: Db,
  input: { userId: string; idempotencyKey: string },
): Promise<ScoutingRun | undefined> {
  const [row] = await db
    .select()
    .from(scoutingRuns)
    .where(and(eq(scoutingRuns.userId, input.userId), eq(scoutingRuns.idempotencyKey, input.idempotencyKey)))
    .limit(1);
  return row;
}

export async function addCandidates(db: Db, rows: (typeof scoutingCandidates.$inferInsert)[]): Promise<ScoutingCandidate[]> {
  if (rows.length === 0) return [];
  return db.insert(scoutingCandidates).values(rows).returning();
}

export async function listRunCandidates(db: Db, runId: string): Promise<ScoutingCandidate[]> {
  return db.select().from(scoutingCandidates).where(eq(scoutingCandidates.runId, runId)).orderBy(scoutingCandidates.rank);
}

/** Raised when a discovery run is saved to the watchlist. The watchlist is role-based; discovery has no role. */
export class DiscoveryRunWatchlistError extends Error {
  constructor(readonly runId: string) {
    super(`discovery run ${runId} cannot be saved to the watchlist`);
    this.name = 'DiscoveryRunWatchlistError';
  }
}

/**
 * Saves a candidate to the owner's watchlist. Saving is idempotent for the same (user, player, run, role) and
 * keeps the run's snapshot pin; it never re-scores the candidate.
 */
export async function saveToWatchlist(
  db: Db,
  input: typeof watchlistEntries.$inferInsert,
): Promise<{ entry: WatchlistEntry; created: boolean }> {
  // A discovery run has no role and no fit score: it is not a shortlist, so it cannot be saved to the watchlist.
  const run = await findRunById(db, input.runId);
  if (run?.runType === 'discovery') throw new DiscoveryRunWatchlistError(input.runId);
  const inserted = await db
    .insert(watchlistEntries)
    .values(input)
    .onConflictDoNothing({
      target: [watchlistEntries.userId, watchlistEntries.playerId, watchlistEntries.runId, watchlistEntries.roleId],
    })
    .returning();
  const created = inserted[0];
  if (created) return { entry: created, created: true };

  const [existing] = await db
    .select()
    .from(watchlistEntries)
    .where(
      and(
        eq(watchlistEntries.userId, input.userId),
        eq(watchlistEntries.playerId, input.playerId),
        eq(watchlistEntries.runId, input.runId),
        eq(watchlistEntries.roleId, input.roleId),
      ),
    )
    .limit(1);
  return { entry: required(existing, 'watchlist conflict target'), created: false };
}

/** Owner-scoped listing, newest first. Other users' entries are never returned. */
export async function listWatchlist(db: Db, userId: string): Promise<WatchlistEntry[]> {
  return db
    .select()
    .from(watchlistEntries)
    .where(eq(watchlistEntries.userId, userId))
    .orderBy(desc(watchlistEntries.savedAt));
}

/**
 * Claims an idempotency key by inserting the run row. The partial unique index on (user, key) decides the winner:
 * a concurrent insert with the same key waits for the first, then inserts nothing and reports `claimed: false`.
 */
export async function claimRunByIdempotencyKey(
  db: Db,
  input: RunInsertInput & { idempotencyKey: string; lease?: RunLeaseInput | undefined },
): Promise<{ run: ScoutingRun; claimed: true } | { run: undefined; claimed: false }> {
  const { lease, ...values } = input;
  const inserted = await db
    .insert(scoutingRuns)
    .values({
      ...values,
      leaseOwner: lease?.owner ?? null,
      leaseExpiresAt: lease ? leaseUntil(lease.leaseMs) : null,
    })
    .onConflictDoNothing({
      target: [scoutingRuns.userId, scoutingRuns.idempotencyKey],
      where: sql`${scoutingRuns.idempotencyKey} IS NOT NULL`,
    })
    .returning();
  const run = inserted[0];
  return run ? { run, claimed: true } : { run: undefined, claimed: false };
}

export async function findRunById(db: Db, runId: string): Promise<ScoutingRun | undefined> {
  const [row] = await db.select().from(scoutingRuns).where(eq(scoutingRuns.id, runId)).limit(1);
  return row;
}

/** Runs owned by one user, newest first. Read-only. */
export async function listRunsForUser(db: Db, input: { userId: string; limit: number }): Promise<ScoutingRun[]> {
  return db
    .select()
    .from(scoutingRuns)
    .where(eq(scoutingRuns.userId, input.userId))
    .orderBy(desc(scoutingRuns.createdAt))
    .limit(input.limit);
}

export type ScoutingAssessmentAttempt = typeof scoutingAssessmentAttempts.$inferSelect;

export type AssessmentClaim =
  | { kind: 'claimed'; attempt: ScoutingAssessmentAttempt }
  | { kind: 'stored'; assessment: ScoutingAssessment }
  | { kind: 'busy' };

/**
 * Claims the right to run the Agent for one run. Single-flight by construction:
 *  1. the run row is locked, serializing every attempt transition for that run;
 *  2. a running attempt whose lease expired is marked `superseded` (its owner can no longer write);
 *  3. a stored assessment wins: the caller replays it and no attempt is created;
 *  4. otherwise a new `running` attempt is inserted. The partial unique index allows only one running attempt per
 *     run, so a live owner makes this return `busy` and the caller reports in_progress without a model call.
 */
export async function claimAssessmentAttempt(
  db: Db,
  input: { runId: string; ownerToken: string; leaseMs: number },
): Promise<AssessmentClaim> {
  return db.transaction(async (tx) => {
    await tx.select({ id: scoutingRuns.id }).from(scoutingRuns).where(eq(scoutingRuns.id, input.runId)).for('update');

    await tx
      .update(scoutingAssessmentAttempts)
      .set({ status: 'superseded', finishedAt: sql`now()` })
      .where(
        and(
          eq(scoutingAssessmentAttempts.runId, input.runId),
          eq(scoutingAssessmentAttempts.status, 'running'),
          sql`${scoutingAssessmentAttempts.leaseExpiresAt} <= now()`,
        ),
      );

    const [stored] = await tx.select().from(scoutingAssessments).where(eq(scoutingAssessments.runId, input.runId)).limit(1);
    if (stored) return { kind: 'stored', assessment: stored };

    const inserted = await tx
      .insert(scoutingAssessmentAttempts)
      .values({
        runId: input.runId,
        attemptNumber: sql`(SELECT coalesce(max(${scoutingAssessmentAttempts.attemptNumber}), 0) + 1 FROM ${scoutingAssessmentAttempts} WHERE ${scoutingAssessmentAttempts.runId} = ${input.runId})`,
        ownerToken: input.ownerToken,
        leaseExpiresAt: leaseUntil(input.leaseMs),
        lastHeartbeatAt: sql`now()`,
      })
      .onConflictDoNothing()
      .returning();
    const attempt = inserted[0];
    return attempt ? { kind: 'claimed', attempt } : { kind: 'busy' };
  });
}

/** Records the Lens trace id of an attempt. Each attempt has its own trace; this never reuses another attempt's id. */
export async function setAttemptTraceId(db: Db, input: { attemptId: string; ownerToken: string; traceId: string }): Promise<void> {
  await db
    .update(scoutingAssessmentAttempts)
    .set({ traceId: input.traceId })
    .where(
      and(
        eq(scoutingAssessmentAttempts.id, input.attemptId),
        eq(scoutingAssessmentAttempts.ownerToken, input.ownerToken),
      ),
    );
}

/**
 * Renews the lease of a running attempt. Returns false when the caller no longer owns it (superseded, released, or
 * expired). The caller must then stop and must not write an assessment.
 */
export async function renewAssessmentLease(
  db: Db,
  input: { attemptId: string; ownerToken: string; leaseMs: number },
): Promise<boolean> {
  const rows = await db
    .update(scoutingAssessmentAttempts)
    .set({ leaseExpiresAt: leaseUntil(input.leaseMs), lastHeartbeatAt: sql`now()` })
    .where(
      and(
        eq(scoutingAssessmentAttempts.id, input.attemptId),
        eq(scoutingAssessmentAttempts.ownerToken, input.ownerToken),
        eq(scoutingAssessmentAttempts.status, 'running'),
        sql`${scoutingAssessmentAttempts.leaseExpiresAt} > now()`,
      ),
    )
    .returning({ id: scoutingAssessmentAttempts.id });
  return rows.length === 1;
}

/**
 * Stores the assessment and completes the attempt in ONE transaction, only if the caller still holds a live lease.
 * The run row is locked first (same order as claimAssessmentAttempt). Throws LeaseLostError and writes nothing
 * when the lease is gone, so a stale worker's result is discarded.
 */
export async function finalizeAssessmentAttempt(
  db: Db,
  input: {
    attemptId: string;
    ownerToken: string;
    assessment: Omit<typeof scoutingAssessments.$inferInsert, 'attemptId'>;
  },
): Promise<ScoutingAssessment> {
  return db.transaction(async (tx) => {
    const [attempt] = await tx
      .select({ runId: scoutingAssessmentAttempts.runId })
      .from(scoutingAssessmentAttempts)
      .where(eq(scoutingAssessmentAttempts.id, input.attemptId))
      .limit(1);
    if (!attempt) throw new LeaseLostError(`assessment attempt ${input.attemptId}`);
    await tx.select({ id: scoutingRuns.id }).from(scoutingRuns).where(eq(scoutingRuns.id, attempt.runId)).for('update');

    const [held] = await tx
      .select({ id: scoutingAssessmentAttempts.id })
      .from(scoutingAssessmentAttempts)
      .where(
        and(
          eq(scoutingAssessmentAttempts.id, input.attemptId),
          eq(scoutingAssessmentAttempts.ownerToken, input.ownerToken),
          eq(scoutingAssessmentAttempts.status, 'running'),
          sql`${scoutingAssessmentAttempts.leaseExpiresAt} > now()`,
        ),
      )
      .for('update');
    if (!held) throw new LeaseLostError(`assessment attempt ${input.attemptId}`);

    const inserted = await tx
      .insert(scoutingAssessments)
      .values({ ...input.assessment, attemptId: input.attemptId })
      .onConflictDoNothing({ target: scoutingAssessments.runId })
      .returning();
    const assessment = inserted[0];
    if (!assessment) throw new Error(`run ${attempt.runId} already has an assessment under a live attempt`);

    await tx
      .update(scoutingAssessmentAttempts)
      .set({ status: 'completed', finishedAt: sql`now()` })
      .where(eq(scoutingAssessmentAttempts.id, input.attemptId));
    return assessment;
  });
}

/**
 * Ends a running attempt without an assessment (error, timeout, cancellation, lost lease). The next request can claim
 * at once. Returns false when the caller no longer owned the attempt; nothing else changes.
 */
export async function releaseAssessmentAttempt(
  db: Db,
  input: { attemptId: string; ownerToken: string },
): Promise<boolean> {
  const rows = await db
    .update(scoutingAssessmentAttempts)
    .set({ status: 'released', finishedAt: sql`now()` })
    .where(
      and(
        eq(scoutingAssessmentAttempts.id, input.attemptId),
        eq(scoutingAssessmentAttempts.ownerToken, input.ownerToken),
        eq(scoutingAssessmentAttempts.status, 'running'),
      ),
    )
    .returning({ id: scoutingAssessmentAttempts.id });
  return rows.length === 1;
}

/** Lists attempts for a run, oldest first. Used by tests and by Lens correlation checks. */
export async function listAttemptsForRun(db: Db, runId: string): Promise<ScoutingAssessmentAttempt[]> {
  return db
    .select()
    .from(scoutingAssessmentAttempts)
    .where(eq(scoutingAssessmentAttempts.runId, runId))
    .orderBy(scoutingAssessmentAttempts.attemptNumber);
}

/** Owner-scoped lookup of one saved entry. Another user's entry is indistinguishable from a missing one. */
export async function findWatchlistEntryForUser(
  db: Db,
  input: { userId: string; entryId: string },
): Promise<WatchlistEntry | undefined> {
  const [row] = await db
    .select()
    .from(watchlistEntries)
    .where(and(eq(watchlistEntries.id, input.entryId), eq(watchlistEntries.userId, input.userId)))
    .limit(1);
  return row;
}

/** One page of the owner's entries, newest first. `total` counts all of the owner's entries for the same page. */
export async function listWatchlistPage(
  db: Db,
  input: { userId: string; limit: number; offset: number },
): Promise<{ entries: WatchlistEntry[]; total: number }> {
  const [entries, [count]] = await Promise.all([
    db
      .select()
      .from(watchlistEntries)
      .where(eq(watchlistEntries.userId, input.userId))
      .orderBy(desc(watchlistEntries.savedAt), desc(watchlistEntries.id))
      .limit(input.limit)
      .offset(input.offset),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(watchlistEntries)
      .where(eq(watchlistEntries.userId, input.userId)),
  ]);
  return { entries, total: count?.total ?? 0 };
}

/** Replaces the note of an owner's entry. Returns undefined when the entry is not the owner's. */
export async function updateWatchlistNote(
  db: Db,
  input: { userId: string; entryId: string; note: string | null },
): Promise<WatchlistEntry | undefined> {
  const [row] = await db
    .update(watchlistEntries)
    .set({ note: input.note })
    .where(and(eq(watchlistEntries.id, input.entryId), eq(watchlistEntries.userId, input.userId)))
    .returning();
  return row;
}

/** Deletes an owner's entry. Returns false when there was nothing of the owner's to delete. */
export async function deleteWatchlistEntry(db: Db, input: { userId: string; entryId: string }): Promise<boolean> {
  const rows = await db
    .delete(watchlistEntries)
    .where(and(eq(watchlistEntries.id, input.entryId), eq(watchlistEntries.userId, input.userId)))
    .returning({ id: watchlistEntries.id });
  return rows.length > 0;
}
