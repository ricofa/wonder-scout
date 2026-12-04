import {
  deleteWatchlistEntry,
  findRunById,
  findSnapshotById,
  findWatchlistEntryForUser,
  listRunCandidates,
  listWatchlistPage,
  saveToWatchlist,
  updateWatchlistNote,
  type Db,
  type WatchlistEntry,
} from '@wonderscout/db';
import { isUuid, requirePrincipal, type ScoutingContext } from './context.js';
import { ScoutingServiceError } from './errors.js';

/**
 * User-owned watchlist (PRD watchlist rules, TDD §8.3). A save references an existing completed run and a candidate
 * present in it. The role and snapshot come from that run, never from the caller, and the score is never recomputed.
 * Every read and write is scoped to the principal: another user's entry is reported as not found.
 */

export const MAX_NOTE_LENGTH = 500;

export interface WatchlistView {
  entryId: string;
  runId: string;
  playerId: string;
  roleId: string;
  snapshotId: string;
  /** Data as-of date of the snapshot the candidate was scored on. Shown separately from `savedAt`. */
  snapshotAsOf: string;
  note: string | null;
  savedAt: Date;
}

function toView(entry: WatchlistEntry): WatchlistView {
  return {
    entryId: entry.id,
    runId: entry.runId,
    playerId: entry.playerId,
    roleId: entry.roleId,
    snapshotId: entry.snapshotId,
    snapshotAsOf: entry.snapshotAsOf,
    note: entry.note,
    savedAt: entry.savedAt,
  };
}

/** Plain text only: trimmed, length-limited, and returned as data. Rendering escapes it. */
export function normalizeNote(note: string | null | undefined): string | null {
  if (note === undefined || note === null) return null;
  const trimmed = note.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > MAX_NOTE_LENGTH) {
    throw new ScoutingServiceError('note_invalid', `note must be at most ${MAX_NOTE_LENGTH} characters`);
  }
  return trimmed;
}

export async function saveCandidateToWatchlist(
  db: Db,
  ctx: ScoutingContext,
  input: { runId: string; playerId: string; note?: string | null | undefined },
): Promise<{ entry: WatchlistView; created: boolean }> {
  await requirePrincipal(db, ctx);
  if (!isUuid(input.runId) || !isUuid(input.playerId)) {
    throw new ScoutingServiceError('request_invalid', 'runId and playerId must be uuids');
  }
  const note = normalizeNote(input.note);

  const run = await findRunById(db, input.runId);
  if (!run || run.userId !== ctx.userId) {
    throw new ScoutingServiceError('run_not_found', 'no run with that id is visible to this principal');
  }
  if (run.runStatus !== 'completed' || run.scoutingOutcome !== 'candidates_found') {
    throw new ScoutingServiceError('run_not_completed', 'only candidates of a completed run with candidates can be saved');
  }
  // The watchlist is role-based. A discovery run has no role and no fit score, so it is not a shortlist.
  if (run.runType !== 'tactical' || run.roleId === null) {
    throw new ScoutingServiceError('discovery_run_not_saveable', 'discovery runs have no role and cannot be saved to the watchlist');
  }
  const candidates = await listRunCandidates(db, run.id);
  if (!candidates.some((c) => c.playerId === input.playerId)) {
    throw new ScoutingServiceError('candidate_not_found', 'that player is not a candidate of this run');
  }
  const snapshot = await findSnapshotById(db, run.snapshotId);
  if (!snapshot) {
    throw new ScoutingServiceError('snapshot_not_found', 'the run snapshot no longer exists');
  }

  const saved = await saveToWatchlist(db, {
    userId: ctx.userId,
    playerId: input.playerId,
    runId: run.id,
    roleId: run.roleId,
    snapshotId: run.snapshotId,
    snapshotAsOf: snapshot.dataAsOf,
    note,
  });
  return { entry: toView(saved.entry), created: saved.created };
}

export async function listWatchlistForPrincipal(
  db: Db,
  ctx: ScoutingContext,
  options: { limit: number; offset: number },
): Promise<{ entries: WatchlistView[]; total: number }> {
  await requirePrincipal(db, ctx);
  const page = await listWatchlistPage(db, { userId: ctx.userId, limit: options.limit, offset: options.offset });
  return { entries: page.entries.map(toView), total: page.total };
}

export async function updateWatchlistNoteForPrincipal(
  db: Db,
  ctx: ScoutingContext,
  input: { entryId: string; note: string | null | undefined },
): Promise<WatchlistView> {
  await requirePrincipal(db, ctx);
  if (!isUuid(input.entryId)) throw new ScoutingServiceError('request_invalid', 'entryId must be a uuid');
  const note = normalizeNote(input.note);
  const updated = await updateWatchlistNote(db, { userId: ctx.userId, entryId: input.entryId, note });
  if (!updated) throw new ScoutingServiceError('watchlist_entry_not_found', 'no watchlist entry with that id is visible');
  return toView(updated);
}

export async function removeWatchlistEntryForPrincipal(db: Db, ctx: ScoutingContext, entryId: string): Promise<void> {
  await requirePrincipal(db, ctx);
  if (!isUuid(entryId)) throw new ScoutingServiceError('request_invalid', 'entryId must be a uuid');
  const existing = await findWatchlistEntryForUser(db, { userId: ctx.userId, entryId });
  if (!existing) throw new ScoutingServiceError('watchlist_entry_not_found', 'no watchlist entry with that id is visible');
  const removed = await deleteWatchlistEntry(db, { userId: ctx.userId, entryId });
  if (!removed) throw new ScoutingServiceError('watchlist_entry_not_found', 'no watchlist entry with that id is visible');
}
