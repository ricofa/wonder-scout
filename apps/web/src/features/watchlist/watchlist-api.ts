import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WatchlistEntrySchema, WatchlistPageSchema, type WatchlistEntry, type WatchlistPage } from '@wonderscout/shared';
import { z } from 'zod';
import { ApiError, apiRequest } from '../../lib/api';

/** User-scoped: the auth flow clears the whole query cache on sign-in, registration and sign-out. */
export const watchlistKeys = {
  all: ['watchlist'] as const,
  page: (limit: number, offset: number) => ['watchlist', 'page', limit, offset] as const,
  index: ['watchlist', 'index'] as const,
};

/** The API caps a page at 100 entries. */
export const WATCHLIST_PAGE_SIZE = 20;
const MAX_PAGE = 100;

function parseContract<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ApiError(502, 'invalid_response', 'The WonderScout API returned an unexpected response.');
  return parsed.data;
}

export async function fetchWatchlistPage(limit: number, offset: number): Promise<WatchlistPage> {
  const raw = await apiRequest<unknown>(`/api/watchlist?limit=${limit}&offset=${offset}`, { retries: 1 });
  return parseContract(WatchlistPageSchema, raw);
}

/** Every saved entry, read page by page. Used only to show which candidates are already saved. */
export async function fetchAllWatchlistEntries(): Promise<WatchlistEntry[]> {
  const entries: WatchlistEntry[] = [];
  for (let offset = 0; ; offset += MAX_PAGE) {
    const page = await fetchWatchlistPage(MAX_PAGE, offset);
    entries.push(...page.entries);
    if (page.entries.length === 0 || entries.length >= page.total) return entries;
  }
}

export async function saveToWatchlist(runId: string, playerId: string): Promise<WatchlistEntry> {
  const raw = await apiRequest<unknown>('/api/watchlist', { method: 'POST', body: { runId, playerId } });
  return parseContract(WatchlistEntrySchema, raw);
}

export async function updateWatchlistNote(entryId: string, note: string | null): Promise<WatchlistEntry> {
  const raw = await apiRequest<unknown>(`/api/watchlist/${entryId}`, { method: 'PATCH', body: { note } });
  return parseContract(WatchlistEntrySchema, raw);
}

export async function removeWatchlistEntry(entryId: string): Promise<void> {
  await apiRequest<void>(`/api/watchlist/${entryId}`, { method: 'DELETE', noContent: true });
}

export function watchlistIndexKey(runId: string, playerId: string): string {
  return `${runId}:${playerId}`;
}

/** Map of saved candidates to their entry, keyed by run and player. */
export function useWatchlistIndexQuery() {
  return useQuery({
    queryKey: watchlistKeys.index,
    queryFn: async () => {
      const entries = await fetchAllWatchlistEntries();
      return new Map(entries.map((entry) => [watchlistIndexKey(entry.runId, entry.playerId), entry] as const));
    },
  });
}

function useInvalidateWatchlist() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: watchlistKeys.all });
}

export function useSaveToWatchlist() {
  const invalidate = useInvalidateWatchlist();
  return useMutation({
    mutationFn: ({ runId, playerId }: { runId: string; playerId: string }) => saveToWatchlist(runId, playerId),
    onSettled: () => void invalidate(),
  });
}

export function useUpdateWatchlistNote() {
  const invalidate = useInvalidateWatchlist();
  return useMutation({
    mutationFn: ({ entryId, note }: { entryId: string; note: string | null }) => updateWatchlistNote(entryId, note),
    onSettled: () => void invalidate(),
  });
}

export function useRemoveWatchlistEntry() {
  const invalidate = useInvalidateWatchlist();
  return useMutation({
    mutationFn: (entryId: string) => removeWatchlistEntry(entryId),
    onSettled: () => void invalidate(),
  });
}
