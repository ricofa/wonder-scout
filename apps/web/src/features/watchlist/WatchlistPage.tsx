import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { MAX_NOTE_LENGTH, type PlayerDossier, type RoleCatalog, type WatchlistEntry } from '@wonderscout/shared';
import { useState } from 'react';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { useCatalogQuery, fetchPlayerDossier, scoutingKeys } from '../scouting/scouting-api';
import { formatDate, formatDateTime, formatMeasure, formatSeasonCode } from '../scouting/labels';
import { WATCHLIST_PAGE_SIZE, fetchWatchlistPage, useRemoveWatchlistEntry, useUpdateWatchlistNote, watchlistKeys } from './watchlist-api';

/**
 * Saved candidates. Each entry keeps the role, snapshot and stored score of the run it was saved from. Player details
 * come from that run's stored dossier; nothing is rescored or re-run when this page opens.
 */
export function WatchlistPage() {
  const [offset, setOffset] = useState(0);
  const page = useQuery({
    queryKey: watchlistKeys.page(WATCHLIST_PAGE_SIZE, offset),
    queryFn: () => fetchWatchlistPage(WATCHLIST_PAGE_SIZE, offset),
  });
  const catalog = useCatalogQuery();
  const entries = page.data?.entries ?? [];
  const details = useQueries({
    queries: entries.map((entry) => ({
      queryKey: scoutingKeys.dossier(entry.runId, entry.playerId),
      queryFn: () => fetchPlayerDossier(entry.runId, entry.playerId),
      retry: 1,
    })),
  });
  const roles = new Map<string, RoleCatalog>((catalog.data?.roles ?? []).map((role) => [role.id, role]));

  return (
    <section aria-labelledby="watchlist-heading" className="mx-auto flex max-w-6xl flex-col gap-6">
      <div>
        <h1 id="watchlist-heading" tabIndex={-1} className="text-[1.75rem] font-semibold leading-9 tracking-tight">
          Watchlist
        </h1>
        <p className="text-sm text-muted-foreground">
          Players you saved from a shortlist or dossier. Scores and snapshots are kept as they were when saved.
        </p>
      </div>

      {page.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">Loading watchlist…</p>
      ) : page.isError ? (
        <Alert tone="error" className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <p>The watchlist could not be loaded.</p>
          <Button variant="outline" onClick={() => void page.refetch()}>
            Try again
          </Button>
        </Alert>
      ) : page.data.total === 0 ? (
        <Card className="flex flex-col gap-2 p-4">
          <h2 className="text-lg font-semibold">No saved players yet</h2>
          <p className="text-sm">
            Save a candidate from a shortlist or a player dossier to keep them here. Earlier investigations are in{' '}
            <Link to="/scouting" className="underline-offset-4 hover:underline">History</Link>.
          </p>
        </Card>
      ) : (
        <>
          <ol aria-label="Saved players" className="flex flex-col gap-3">
            {entries.map((entry, index) => (
              <WatchlistRow
                key={entry.entryId}
                entry={entry}
                detail={details[index]?.data}
                detailFailed={details[index]?.isError === true}
                roleLabel={roles.get(entry.roleId)?.label ?? entry.roleId}
              />
            ))}
          </ol>
          <Pager
            offset={offset}
            total={page.data.total}
            count={entries.length}
            onChange={setOffset}
          />
        </>
      )}
    </section>
  );
}

function WatchlistRow({
  entry,
  detail,
  detailFailed,
  roleLabel,
}: {
  entry: WatchlistEntry;
  detail: PlayerDossier | undefined;
  detailFailed: boolean;
  roleLabel: string;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const name = detail?.candidate.displayName ?? (detailFailed ? 'Details unavailable' : 'Loading player…');
  const titleId = `watchlist-${entry.entryId}`;

  return (
    <li aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id={titleId} className="min-w-0 break-words text-lg font-semibold [overflow-wrap:anywhere]">
          {detail ? (
            <Link
              to="/players/$playerId"
              params={{ playerId: entry.playerId }}
              search={{ runId: entry.runId }}
              className="underline-offset-4 hover:underline"
            >
              {name}
            </Link>
          ) : (
            name
          )}
        </h2>
        <p className="text-sm text-muted-foreground">
          {roleLabel} · {detail ? formatSeasonCode(detail.run.season) : 'Season N/A'} · {detail?.candidate.position ?? 'Position N/A'}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm md:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Fit (stored)</dt>
          <dd className="tabular-nums">{formatMeasure(detail?.candidate.fitScore ?? null, 2)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Saved</dt>
          <dd>{formatDateTime(entry.savedAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Data as of</dt>
          <dd>{formatDate(entry.snapshotAsOf)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Investigation</dt>
          <dd>
            <Link
              to="/scouting/$runId"
              params={{ runId: entry.runId }}
              className="underline-offset-4 hover:underline"
            >
              Open shortlist
            </Link>
          </dd>
        </div>
      </dl>

      <NoteEditor entry={entry} editing={editing} onEditingChange={setEditing} />

      {confirming ? (
        <RemoveConfirm entry={entry} name={name} onDone={() => setConfirming(false)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {detail ? (
            <Link
              to="/players/$playerId"
              params={{ playerId: entry.playerId }}
              search={{ runId: entry.runId }}
              className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-accent"
            >
              Reopen dossier
            </Link>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Remove
          </Button>
        </div>
      )}
    </li>
  );
}

function NoteEditor({
  entry,
  editing,
  onEditingChange,
}: {
  entry: WatchlistEntry;
  editing: boolean;
  onEditingChange: (value: boolean) => void;
}) {
  const [draft, setDraft] = useState(entry.note ?? '');
  const update = useUpdateWatchlistNote();

  if (!editing) {
    return (
      <div className="flex flex-col gap-1 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Note</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft(entry.note ?? '');
              update.reset();
              onEditingChange(true);
            }}
          >
            {entry.note ? 'Edit note' : 'Add note'}
          </Button>
        </div>
        <p className="whitespace-pre-wrap break-words">{entry.note ?? 'No note.'}</p>
        {update.isSuccess ? <p role="status" className="text-xs text-muted-foreground">Note saved.</p> : null}
      </div>
    );
  }

  const trimmed = draft.trim();
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        update.mutate(
          { entryId: entry.entryId, note: trimmed.length === 0 ? null : trimmed },
          { onSuccess: () => onEditingChange(false) },
        );
      }}
    >
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs text-muted-foreground">Note</span>
        <textarea
          value={draft}
          maxLength={MAX_NOTE_LENGTH}
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
          className="rounded-md border border-border bg-background p-2 text-sm"
        />
      </label>
      <p className="text-xs text-muted-foreground">
        {draft.length}/{MAX_NOTE_LENGTH} characters. Leave empty to remove the note.
      </p>
      {update.isError ? (
        <p role="alert" className="text-xs text-destructive">The note could not be saved. Your text is still here.</p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={update.isPending}>
          {update.isPending ? 'Saving…' : 'Save note'}
        </Button>
        <Button variant="outline" size="sm" disabled={update.isPending} onClick={() => onEditingChange(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function RemoveConfirm({ entry, name, onDone }: { entry: WatchlistEntry; name: string; onDone: () => void }) {
  const remove = useRemoveWatchlistEntry();
  return (
    <div role="group" aria-label={`Confirm removal of ${name}`} className="flex flex-col gap-2 rounded-md border border-border p-3">
      <p className="text-sm">Remove {name} from your watchlist? The investigation itself is not changed.</p>
      {remove.isError ? <p role="alert" className="text-xs text-destructive">Could not remove this player. Try again.</p> : null}
      <div className="flex gap-2">
        <Button variant="destructive" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(entry.entryId)}>
          {remove.isPending ? 'Removing…' : 'Remove'}
        </Button>
        <Button variant="outline" size="sm" disabled={remove.isPending} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function Pager({ offset, total, count, onChange }: { offset: number; total: number; count: number; onChange: (offset: number) => void }) {
  if (total <= WATCHLIST_PAGE_SIZE) return null;
  const first = offset + 1;
  const last = offset + count;
  return (
    <nav aria-label="Watchlist pages" className="flex items-center justify-between gap-2 text-sm">
      <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - WATCHLIST_PAGE_SIZE))}>
        Previous
      </Button>
      <span className="text-muted-foreground">
        {first}–{last} of {total}
      </span>
      <Button variant="outline" size="sm" disabled={last >= total} onClick={() => onChange(offset + WATCHLIST_PAGE_SIZE)}>
        Next
      </Button>
    </nav>
  );
}
