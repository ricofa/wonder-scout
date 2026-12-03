import { z } from 'zod';

/**
 * Watchlist read contracts. An entry keeps the role, snapshot and as-of date of the run it was saved from; the score is
 * the one stored with that run and is never recomputed. Player details are read from the run's dossier, not stored here.
 */

/** Longest note the API accepts, in characters. The browser uses the same limit for its counter. */
export const MAX_NOTE_LENGTH = 500;

export const WatchlistEntrySchema = z.strictObject({
  entryId: z.uuid(),
  runId: z.uuid(),
  playerId: z.uuid(),
  roleId: z.string(),
  snapshotId: z.uuid(),
  snapshotAsOf: z.string(),
  note: z.string().nullable(),
  savedAt: z.string(),
});
export type WatchlistEntry = z.infer<typeof WatchlistEntrySchema>;

export const WatchlistPageSchema = z.strictObject({
  entries: z.array(WatchlistEntrySchema),
  total: z.int().nonnegative(),
  limit: z.int(),
  offset: z.int(),
});
export type WatchlistPage = z.infer<typeof WatchlistPageSchema>;
