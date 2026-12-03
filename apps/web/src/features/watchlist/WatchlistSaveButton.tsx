import { Check } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { useSaveToWatchlist, useWatchlistIndexQuery, watchlistIndexKey } from './watchlist-api';

/**
 * Saves one candidate of one run to the watchlist. Saving a candidate that is already saved is a no-op on the server
 * (the API answers 200), so this control never creates a duplicate entry.
 */
export function WatchlistSaveButton({
  runId,
  playerId,
  name,
  compact = false,
}: {
  runId: string;
  playerId: string;
  name: string;
  /** Table cells use the short label; the dossier header uses the full one. */
  compact?: boolean;
}) {
  const index = useWatchlistIndexQuery();
  const save = useSaveToWatchlist();
  const saved = index.data?.has(watchlistIndexKey(runId, playerId)) === true;
  const pending = save.isPending;

  if (saved) {
    return (
      <span role="status" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <Check aria-hidden="true" className="size-4" />
        {compact ? 'Saved' : 'Saved to watchlist'}
        <span className="sr-only">{` ${name}`}</span>
      </span>
    );
  }

  const label = pending ? 'Saving…' : compact ? 'Save' : 'Save to watchlist';
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        variant="outline"
        size="sm"
        disabled={pending || index.isPending}
        aria-label={`${label.replace('…', '')} ${name}`}
        onClick={() => save.mutate({ runId, playerId })}
      >
        {label}
      </Button>
      {save.isError ? (
        <span role="alert" className="text-xs text-destructive">
          Could not save. Try again.
        </span>
      ) : null}
    </span>
  );
}
