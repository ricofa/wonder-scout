import { Link } from '@tanstack/react-router';
import { type CandidateView } from '@wonderscout/shared';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { MAX_COMPARE } from '../compare/compare-model';
import { WatchlistSaveButton } from '../watchlist/WatchlistSaveButton';
import { formatMeasure } from './labels';

/**
 * The ranked shortlist. Desktop shows a table; narrow widths show one compact card per candidate. Both render the same
 * engine values in the same order, from the same array, so the two views cannot disagree.
 */
export function CandidateTable({
  runId,
  candidates,
  limit,
  outcome,
  loading,
  error,
  onRetry,
  selectedIds,
  onToggleSelect,
}: {
  runId: string;
  candidates: CandidateView[];
  limit: number | null;
  outcome: 'candidates_found' | 'insufficient_evidence' | 'role_not_supported' | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  selectedIds: readonly string[];
  onToggleSelect: (playerId: string) => void;
}) {
  const selectionFull = selectedIds.length >= MAX_COMPARE;
  if (loading) return <p role="status" className="text-sm text-muted-foreground">Loading candidates…</p>;
  if (error) {
    return (
      <Alert tone="error" className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <p>The candidates could not be loaded. The investigation itself is unaffected.</p>
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </Alert>
    );
  }

  if (candidates.length === 0) {
    const message =
      outcome === 'role_not_supported'
        ? 'This role is not supported by the engine for this data snapshot, so no candidates were ranked.'
        : 'No candidate met the evidence requirements for this role. This is a genuine result, not an error.';
    return (
      <Card className="flex flex-col gap-2 p-4">
        <h2 className="text-lg font-semibold">No candidates</h2>
        <p className="text-sm">{message}</p>
      </Card>
    );
  }

  const countText =
    limit !== null && candidates.length < limit
      ? `${candidates.length} of up to ${limit} requested candidates met the criteria.`
      : `${candidates.length} candidate${candidates.length === 1 ? '' : 's'} ranked.`;

  return (
    <section aria-labelledby="shortlist-table-heading" className="flex flex-col gap-3">
      <div>
        <h2 id="shortlist-table-heading" className="text-lg font-semibold">
          Shortlist
        </h2>
        <p className="text-sm text-muted-foreground">
          {countText}
          {candidates.length < 3 ? ' Fewer than three candidates met these criteria.' : ''} Measured by the engine; fit
          is a ranking aid, not a probability.
        </p>
        <p className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <span>
            {selectedIds.length} of {MAX_COMPARE} selected for comparison.
          </span>
          {selectedIds.length > 0 ? (
            <Link
              to="/compare"
              search={{ runId, players: selectedIds.join(',') }}
              className="font-medium underline-offset-4 hover:underline"
            >
              Compare selected
            </Link>
          ) : null}
        </p>
      </div>

      <div className="hidden overflow-x-auto rounded-lg border border-border md:block">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <caption className="sr-only">Ranked candidates with measured facts</caption>
          <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Compare</th>
              <th scope="col" className="px-3 py-2 font-medium">Rank</th>
              <th scope="col" className="px-3 py-2 font-medium">Player</th>
              <th scope="col" className="px-3 py-2 font-medium">Age</th>
              <th scope="col" className="px-3 py-2 font-medium">Position</th>
              <th scope="col" className="px-3 py-2 font-medium">Minutes</th>
              <th scope="col" className="px-3 py-2 font-medium">Fit</th>
              <th scope="col" className="px-3 py-2 font-medium">Coverage</th>
              <th scope="col" className="px-3 py-2 font-medium">Watchlist</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((candidate) => (
              <tr key={candidate.playerId} className="border-t border-border">
                <td className="px-3 py-3">
                  <CompareCheckbox
                    candidate={candidate}
                    checked={selectedIds.includes(candidate.playerId)}
                    disabled={selectionFull && !selectedIds.includes(candidate.playerId)}
                    onToggle={onToggleSelect}
                  />
                </td>
                <td className="px-3 py-3 tabular-nums">{candidate.rank}</td>
                <td className="max-w-[16rem] break-words px-3 py-3 font-medium">
                  <DossierLink runId={runId} candidate={candidate} />
                </td>
                <td className="px-3 py-3 tabular-nums">{formatMeasure(candidate.age, 0)}</td>
                <td className="px-3 py-3">{candidate.position ?? 'N/A'}</td>
                <td className="px-3 py-3 tabular-nums">{formatMeasure(candidate.minutesPlayed, 0)}</td>
                <td className="px-3 py-3">
                  <FitScore value={candidate.fitScore} />
                </td>
                <td className="px-3 py-3 text-muted-foreground">{coverageText(candidate)}</td>
                <td className="px-3 py-3">
                  <WatchlistSaveButton runId={runId} playerId={candidate.playerId} name={candidate.displayName ?? 'this candidate'} compact />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ol aria-label="Ranked candidates with measured facts" className="flex flex-col gap-3 md:hidden">
        {candidates.map((candidate) => (
          <li key={candidate.playerId} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col">
                <span className="text-sm tabular-nums text-muted-foreground">Rank {candidate.rank}</span>
                <p className="min-w-0 break-words font-medium [overflow-wrap:anywhere]">
                  <DossierLink runId={runId} candidate={candidate} />
                </p>
              </div>
              <CompareCheckbox
                candidate={candidate}
                checked={selectedIds.includes(candidate.playerId)}
                disabled={selectionFull && !selectedIds.includes(candidate.playerId)}
                onToggle={onToggleSelect}
              />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Age</dt>
                <dd className="tabular-nums">{formatMeasure(candidate.age, 0)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Position</dt>
                <dd>{candidate.position ?? 'N/A'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Minutes</dt>
                <dd className="tabular-nums">{formatMeasure(candidate.minutesPlayed, 0)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Fit</dt>
                <dd>
                  <FitScore value={candidate.fitScore} />
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-muted-foreground">Coverage</dt>
                <dd className="text-muted-foreground">{coverageText(candidate)}</dd>
              </div>
            </dl>
            <WatchlistSaveButton runId={runId} playerId={candidate.playerId} name={candidate.displayName ?? 'this candidate'} compact />
          </li>
        ))}
      </ol>
    </section>
  );
}

function DossierLink({ runId, candidate }: { runId: string; candidate: CandidateView }) {
  return (
    <Link
      to="/players/$playerId"
      params={{ playerId: candidate.playerId }}
      search={{ runId }}
      className="break-words underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {candidate.displayName ?? 'Name unavailable'}
    </Link>
  );
}

function CompareCheckbox({
  candidate,
  checked,
  disabled,
  onToggle,
}: {
  candidate: CandidateView;
  checked: boolean;
  disabled: boolean;
  onToggle: (playerId: string) => void;
}) {
  const name = candidate.displayName ?? 'this candidate';
  return (
    <label className="inline-flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={checked}
        disabled={disabled}
        onChange={() => onToggle(candidate.playerId)}
      />
      <span className="sr-only md:not-sr-only">{disabled ? `Compare, limit reached` : 'Compare'}</span>
      <span className="sr-only">{`Compare ${name}`}</span>
    </label>
  );
}

function FitScore({ value }: { value: number | null }) {
  if (value === null) return <span>N/A</span>;
  const width = Math.max(0, Math.min(100, value));
  return (
    <span className="flex items-center gap-2">
      <span className="tabular-nums">{formatMeasure(value, 2)}</span>
      <span aria-hidden="true" className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
        <span className="block h-full bg-primary" style={{ width: `${width}%` }} />
      </span>
    </span>
  );
}

/** Summarises what the engine measured for this candidate. Reads defensively: an unexpected shape is shown as N/A. */
export function coverageText(candidate: CandidateView): string {
  const coverage = candidate.coverage;
  if (typeof coverage !== 'object' || coverage === null) return 'N/A';
  const record = coverage as { metricKeys?: unknown; peerCounts?: unknown };
  const metricCount = Array.isArray(record.metricKeys) ? record.metricKeys.length : null;
  const peers = Array.isArray(record.peerCounts)
    ? record.peerCounts
        .map((entry) => (typeof entry === 'object' && entry !== null ? (entry as { peerCount?: unknown }).peerCount : undefined))
        .filter((value): value is number => typeof value === 'number')
    : [];
  if (metricCount === null) return 'N/A';
  if (peers.length === 0) return `${metricCount} metrics`;
  const min = Math.min(...peers);
  const max = Math.max(...peers);
  return `${metricCount} metrics · ${min === max ? min : `${min}–${max}`} peers`;
}
