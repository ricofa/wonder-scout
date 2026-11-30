import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import { scoutingCandidates, scoutingRuns, watchlistEntries } from '../schema/index.js';
import { one, required } from './util.js';

export type ScoutingRun = typeof scoutingRuns.$inferSelect;
export type ScoutingCandidate = typeof scoutingCandidates.$inferSelect;
export type WatchlistEntry = typeof watchlistEntries.$inferSelect;

export async function createRun(db: Db, input: typeof scoutingRuns.$inferInsert): Promise<ScoutingRun> {
  return one(await db.insert(scoutingRuns).values(input).returning(), 'createRun');
}

/**
 * Finalizes a run. Sets the outcome and freezes the row (the DB trigger blocks later changes).
 * The outcome is only valid for a completed run.
 */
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
      })
      .where(eq(scoutingRuns.id, input.runId))
      .returning(),
    `scouting run ${input.runId}`,
  );
}

export async function failRun(db: Db, input: { runId: string; errors: unknown }): Promise<ScoutingRun> {
  return one(
    await db
      .update(scoutingRuns)
      .set({ runStatus: 'failed', errors: input.errors, completedAt: new Date() })
      .where(eq(scoutingRuns.id, input.runId))
      .returning(),
    `scouting run ${input.runId}`,
  );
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

/**
 * Saves a candidate to the owner's watchlist. Saving is idempotent for the same (user, player, run, role) and
 * keeps the run's snapshot pin; it never re-scores the candidate.
 */
export async function saveToWatchlist(
  db: Db,
  input: typeof watchlistEntries.$inferInsert,
): Promise<{ entry: WatchlistEntry; created: boolean }> {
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
