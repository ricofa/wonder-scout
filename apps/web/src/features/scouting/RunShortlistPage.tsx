import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type CandidateView, type RoleCatalog, type RunStatus } from '@wonderscout/shared';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useMemo, useRef } from 'react';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { fetchRunCandidates, fetchRunStatus, scoutingKeys, useCatalogQuery } from './scouting-api';
import { AssessmentPanel } from './AssessmentPanel';
import { CandidateTable } from './CandidateList';
import { isNetworkFailure, isRunNotVisible, isSessionExpired, pollDelayMs, pollFailureMessage } from './scouting-logic';
import { usePollWindow } from './poll-window';
import { MAX_COMPARE } from '../compare/compare-model';
import { formatDate, formatMeasure, formatSeasonCode, outcomeLabel, RUN_STATUS_LABEL } from './labels';

interface RunShortlistPageProps {
  runId: string;
  /** Players chosen for comparison, from the URL. At most three; the Compare route checks them against the run. */
  selectedIds: string[];
  onSelectedChange: (ids: string[]) => void;
}

export function RunShortlistPage({ runId, selectedIds, onSelectedChange }: RunShortlistPageProps) {
  const catalog = useCatalogQuery();
  // The polling window starts when this page opens (or when the person asks to check again), not when the run began.
  const windowStartedAt = useRef(Date.now());
  const headingRef = useRef<HTMLHeadingElement>(null);

  const statusQuery = useQuery({
    queryKey: scoutingKeys.run(runId),
    queryFn: () => fetchRunStatus(runId),
    // Transient network errors are retried by the query, bounded. Auth, visibility and validation are not.
    retry: (count, error) => isNetworkFailure(error) && count < 2,
    refetchInterval: (query) => pollDelayMs(query.state.data, windowStartedAt.current, Date.now()),
  });

  const status = statusQuery.data;
  const ready = status?.run.runStatus === 'completed' || status?.run.runStatus === 'failed';
  const { stillWaiting, restart: restartWindow } = usePollWindow(status, windowStartedAt, ready);
  const candidatesQuery = useQuery({
    queryKey: scoutingKeys.candidates(runId),
    queryFn: () => fetchRunCandidates(runId),
    enabled: status?.run.runStatus === 'completed',
  });

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const roleById = useMemo(
    () => new Map<string, RoleCatalog>((catalog.data?.roles ?? []).map((role) => [role.id, role])),
    [catalog.data],
  );

  if (statusQuery.isPending) {
    return <PageShell headingRef={headingRef} title="Investigation"><p role="status" className="text-sm text-muted-foreground">Loading investigation…</p></PageShell>;
  }

  if (statusQuery.isError && !status) {
    const expired = isSessionExpired(statusQuery.error);
    const hidden = isRunNotVisible(statusQuery.error);
    return (
      <PageShell headingRef={headingRef} title="Investigation">
        <Alert tone="error" className="flex flex-col gap-3">
          <p>{pollFailureMessage(statusQuery.error)}</p>
          <div className="flex flex-wrap gap-2">
            {expired ? (
              <Link to="/login" className="inline-flex h-10 items-center rounded-md border border-border px-4 text-sm font-medium hover:bg-accent">
                Sign in again
              </Link>
            ) : hidden ? (
              <Link to="/discover" className="inline-flex h-10 items-center rounded-md border border-border px-4 text-sm font-medium hover:bg-accent">
                Back to Discover
              </Link>
            ) : (
              <Button variant="outline" onClick={() => void statusQuery.refetch()}>
                Try again
              </Button>
            )}
          </div>
        </Alert>
      </PageShell>
    );
  }

  if (!status) return null;
  // A discovery run has no role: there is no role metric set to show.
  const role = status.run.roleId === null ? undefined : roleById.get(status.run.roleId);
  const metricLabels = new Map((role?.metrics ?? []).map((metric) => [metric.key, metric.label]));
  const candidates: CandidateView[] = candidatesQuery.data ?? [];
  const criteria = status.run.criteria;

  return (
    <PageShell headingRef={headingRef} title={role?.label ?? 'Investigation'}>
      <p className="text-sm text-muted-foreground">
        {formatSeasonCode(status.run.season)} · Ages {criteria?.ageMin ?? 'N/A'}–{criteria?.ageMax ?? 'N/A'} · Evaluated as of{' '}
        {formatDate(status.run.evaluationDate)} on synthetic demo data · Up to {criteria?.limit ?? 'N/A'} candidates
      </p>

      {criteria?.brief ? (
        <Card className="p-4">
          <h2 className="text-sm font-semibold">Scouting brief</h2>
          <p className="mt-1 text-sm">{criteria.brief}</p>
        </Card>
      ) : null}

      {statusQuery.isError ? (
        <Alert tone="error" className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <p>{pollFailureMessage(statusQuery.error)} The last known state is shown.</p>
          <Button variant="outline" onClick={() => void statusQuery.refetch()}>
            Try again
          </Button>
        </Alert>
      ) : null}

      <StatusSummary status={status} />

      {!ready ? (
        <Card className="flex flex-col gap-3 p-4">
          <div aria-busy="true" role="progressbar" aria-label="Investigation in progress" className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
          </div>
          <p className="text-sm text-muted-foreground">
            WonderScout is ranking candidates. This page updates automatically and can be left open or reloaded.
          </p>
          {stillWaiting ? (
            <Alert tone="info" className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
              <p>This is taking longer than usual. Results will appear here when they are ready.</p>
              <Button
                variant="outline"
                onClick={() => {
                  restartWindow();
                  void statusQuery.refetch();
                }}
              >
                <RefreshCw aria-hidden="true" />
                Check again
              </Button>
            </Alert>
          ) : null}
        </Card>
      ) : null}

      {status.run.runStatus === 'failed' ? (
        <Alert tone="error">
          <p>This investigation failed before a result was produced. No candidates are shown. Start a new investigation from Discover.</p>
        </Alert>
      ) : null}

      {status.run.runStatus === 'completed' ? (
        <CandidateTable
          runId={runId}
          selectedIds={selectedIds}
          onToggleSelect={(playerId) => onSelectedChange(toggleSelection(selectedIds, playerId))}
          candidates={candidates}
          limit={criteria?.limit ?? null}
          outcome={status.run.scoutingOutcome}
          loading={candidatesQuery.isPending}
          error={candidatesQuery.isError}
          onRetry={() => void candidatesQuery.refetch()}
        />
      ) : null}

      {status.run.runStatus === 'completed' ? (
        <AssessmentPanel status={status} candidates={candidates} metricLabels={metricLabels} />
      ) : null}
    </PageShell>
  );
}

/** Adds or removes one player. A fourth player is refused, so the selection never exceeds the comparison limit. */
export function toggleSelection(current: readonly string[], playerId: string): string[] {
  if (current.includes(playerId)) return current.filter((id) => id !== playerId);
  if (current.length >= MAX_COMPARE) return [...current];
  return [...current, playerId];
}

function PageShell({
  headingRef,
  title,
  children,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby="shortlist-heading" className="mx-auto flex max-w-6xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link to="/discover" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft aria-hidden="true" className="size-4" />
          Discover
        </Link>
        <h1 id="shortlist-heading" ref={headingRef} tabIndex={-1} className="text-[1.75rem] font-semibold leading-9 tracking-tight focus:outline-none">
          {title}
        </h1>
      </div>
      {children}
    </section>
  );
}

/** The three separate fields. Execution, scouting outcome and assessment are never merged into one word. */
function StatusSummary({ status }: { status: RunStatus }) {
  const assessmentText =
    status.assessmentState === 'stored'
      ? status.assessment?.status === 'validated'
        ? 'Stored'
        : status.assessment?.status === 'abstained'
          ? 'Stored, no claim made'
          : 'Stored, failed'
      : status.assessmentState === 'running'
        ? 'Being written'
        : 'Pending';
  return (
    <div role="status">
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-lg border border-border p-3">
          <dt className="text-muted-foreground">Investigation</dt>
          <dd className="font-medium">{RUN_STATUS_LABEL[status.run.runStatus]}</dd>
        </div>
        <div className="rounded-lg border border-border p-3">
          <dt className="text-muted-foreground">Scouting result</dt>
          <dd className="font-medium">{outcomeLabel(status.run.scoutingOutcome)}</dd>
        </div>
        <div className="rounded-lg border border-border p-3">
          <dt className="text-muted-foreground">AI assessment</dt>
          <dd className="font-medium">{assessmentText}</dd>
        </div>
      </dl>
    </div>
  );
}
