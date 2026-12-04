import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type RoleCatalog, type RunSummary } from '@wonderscout/shared';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { fetchRecentRuns, useCatalogQuery } from '../scouting/scouting-api';
import { formatDateTime, formatSeasonCode, outcomeLabel, RUN_STATUS_LABEL } from '../scouting/labels';

/** The run list API returns at most this many runs, newest first. */
export const HISTORY_LIMIT = 100;

/**
 * Previous investigations. Opening one reads its stored shortlist and never starts a run, an Agent or an assessment.
 * The list API has no offset or filter in this release, so the view shows the most recent runs only.
 */
export function HistoryPage() {
  const runs = useQuery({ queryKey: ['scouting', 'history'], queryFn: () => fetchRecentRuns(HISTORY_LIMIT) });
  const catalog = useCatalogQuery();
  const roles = new Map<string, RoleCatalog>((catalog.data?.roles ?? []).map((role) => [role.id, role]));

  return (
    <section aria-labelledby="history-heading" className="mx-auto flex max-w-6xl flex-col gap-6">
      <div>
        <h1 id="history-heading" tabIndex={-1} className="text-[1.75rem] font-semibold leading-9 tracking-tight">
          History
        </h1>
        <p className="text-sm text-muted-foreground">Your previous investigations, newest first.</p>
      </div>

      {runs.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">Loading investigations…</p>
      ) : runs.isError ? (
        <Alert tone="error" className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <p>Your investigations could not be loaded.</p>
          <Button variant="outline" onClick={() => void runs.refetch()}>
            Try again
          </Button>
        </Alert>
      ) : runs.data.length === 0 ? (
        <Card className="flex flex-col gap-2 p-4">
          <h2 className="text-lg font-semibold">No investigations yet</h2>
          <p className="text-sm">
            Start an investigation from <Link to="/discover" className="underline-offset-4 hover:underline">Discover</Link>.
          </p>
        </Card>
      ) : (
        <>
          <ol aria-label="Previous investigations" className="flex flex-col gap-3">
            {runs.data.map((run) => (
              <HistoryRow key={run.runId} run={run} roleLabel={run.roleId === null ? 'Position discovery' : (roles.get(run.roleId)?.label ?? run.roleId)} />
            ))}
          </ol>
          {runs.data.length >= HISTORY_LIMIT ? (
            <Alert tone="info">
              <p>Showing the {HISTORY_LIMIT} most recent investigations. Older ones are not listed in this release.</p>
            </Alert>
          ) : null}
        </>
      )}
    </section>
  );
}

function HistoryRow({ run, roleLabel }: { run: RunSummary; roleLabel: string }) {
  const brief = run.criteria?.brief ?? null;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-medium break-words [overflow-wrap:anywhere]">{roleLabel}</p>
        <p className="text-sm text-muted-foreground">
          {formatSeasonCode(run.season)} · Created {formatDateTime(run.createdAt)}
        </p>
        {brief ? <p className="line-clamp-2 break-words text-sm">{brief}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-3 md:shrink-0">
        <dl className="flex gap-4 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Status</dt>
            <dd>{RUN_STATUS_LABEL[run.runStatus]}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Outcome</dt>
            <dd>{outcomeLabel(run.scoutingOutcome)}</dd>
          </div>
        </dl>
        <Link
          to="/scouting/$runId"
          params={{ runId: run.runId }}
          className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-accent"
        >
          Open<span className="sr-only"> investigation from {formatDateTime(run.createdAt)}</span>
        </Link>
      </div>
    </li>
  );
}
