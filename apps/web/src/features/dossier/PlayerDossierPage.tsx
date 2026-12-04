import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type RoleCatalog, VerifiedAssessmentSchema, type PlayerDossier, type RunStatus } from '@wonderscout/shared';
import { ArrowLeft } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { Alert } from '../../components/ui/alert';
import { Card } from '../../components/ui/card';
import { useCatalogQuery, fetchRunStatus, scoutingKeys, usePlayerDossierQuery } from '../scouting/scouting-api';
import { BASIS_LABEL } from '../compare/compare-model';
import { formatDate, formatMeasure, formatSeasonCode } from '../scouting/labels';
import { humanizeMetricKey } from '../scouting/metric-label';
import { WatchlistSaveButton } from '../watchlist/WatchlistSaveButton';
import { DeepScoutPanel } from './DeepScoutPanel';

/**
 * Player dossier for one candidate of one run. Everything shown is stored: engine evidence from the dossier, and the
 * stored AI assessment from the run status. Opening this page never starts an assessment or a model call.
 */
export function PlayerDossierPage({ runId, playerId }: { runId: string; playerId: string }) {
  const dossier = usePlayerDossierQuery(runId, playerId);
  const status = useQuery({ queryKey: scoutingKeys.run(runId), queryFn: () => fetchRunStatus(runId) });
  const catalog = useCatalogQuery();

  if (dossier.isPending || status.isPending) {
    return (
      <DossierShell runId={runId}>
        <p role="status" className="text-sm text-muted-foreground">Loading dossier…</p>
      </DossierShell>
    );
  }
  if (dossier.isError || status.isError) {
    return (
      <DossierShell runId={runId}>
        <Alert tone="error">
          <p>This dossier could not be loaded. Return to the shortlist and try again.</p>
        </Alert>
      </DossierShell>
    );
  }

  const role: RoleCatalog | undefined = catalog.data?.roles.find((r) => r.id === dossier.data.run.roleId);
  const labels = new Map((role?.metrics ?? []).map((m) => [m.key, m.label]));
  return (
    <DossierShell runId={runId} title={dossier.data.candidate.displayName ?? 'Name unavailable'}>
      <DossierBody dossier={dossier.data} status={status.data} metricLabels={labels} roleLabel={role?.label ?? null} />
    </DossierShell>
  );
}

function DossierBody({
  dossier,
  status,
  metricLabels,
  roleLabel,
}: {
  dossier: PlayerDossier;
  status: RunStatus;
  metricLabels: ReadonlyMap<string, string>;
  roleLabel: string | null;
}) {
  const c = dossier.candidate;
  const evidence = useMemo(() => [...c.evidence].sort((a, b) => a.metricKey.localeCompare(b.metricKey)), [c.evidence]);
  const seasonCodes = [...new Set(evidence.map((e) => e.season))];
  const minutesText = c.minutesPlayed === null ? 'N/A' : `${formatMeasure(c.minutesPlayed, 0)} min`;

  return (
    <>
      <p className="text-sm text-muted-foreground">
        Rank {c.rank} in {roleLabel ?? 'this role'} · {c.teamName ?? 'Team N/A'} · {formatSeasonCode(dossier.run.season)} ·
        Evaluated as of {formatDate(dossier.run.evaluationDate)} · Synthetic demo data
      </p>
      <div>
        <WatchlistSaveButton runId={dossier.run.runId} playerId={c.playerId} name={c.displayName ?? 'this player'} />
      </div>

      <Section id="dossier-facts" title="Measured facts" description="Stored engine values. Missing values are shown as N/A, never as zero.">
        <p className="text-sm">
          Age {formatMeasure(c.age, 0)} · Position {c.position ?? 'N/A'} · Minutes {minutesText} · Fit{' '}
          {c.fitScore === null ? 'N/A' : formatMeasure(c.fitScore, 2)}
        </p>
        <p className="text-xs text-muted-foreground">Fit is a ranking aid from the engine, not a probability.</p>
        {evidence.length === 0 ? (
          <Alert tone="info">
            <p>No measured metrics were recorded for this player in this run, so there is no evidence to show.</p>
          </Alert>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <caption className="sr-only">Measured evidence for this player</caption>
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Metric</th>
                  <th scope="col" className="px-3 py-2 font-medium">Value</th>
                  <th scope="col" className="px-3 py-2 font-medium">Percentile</th>
                  <th scope="col" className="px-3 py-2 font-medium">Peers</th>
                  <th scope="col" className="px-3 py-2 font-medium">Minutes</th>
                  <th scope="col" className="px-3 py-2 font-medium">Basis</th>
                </tr>
              </thead>
              <tbody>
                {evidence.map((e) => (
                  <tr key={e.metricKey} className="border-t border-border">
                    <th scope="row" className="max-w-[16rem] break-words px-3 py-2 text-left font-medium">
                      {metricLabels.get(e.metricKey) ?? humanizeMetricKey(e.metricKey)}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {e.direction === 'higher' ? 'Higher is better' : 'Lower is better'}
                      </span>
                    </th>
                    <td className="px-3 py-2 tabular-nums">{formatMeasure(e.normalizedValue, 2)}</td>
                    <td className="px-3 py-2 tabular-nums">{formatMeasure(e.percentile, 0)}</td>
                    <td className="px-3 py-2 tabular-nums">{formatMeasure(e.peerCount, 0)}</td>
                    <td className="px-3 py-2 tabular-nums">{formatMeasure(e.minutesPlayed, 0)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{BASIS_LABEL[e.normalization]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {seasonCodes.length > 1 ? (
          <p className="text-xs text-muted-foreground">Evidence spans more than one season: {seasonCodes.join(', ')}.</p>
        ) : null}
      </Section>

      <Section id="dossier-assessment" title="AI assessment for this player" description="Interpretation written from the measured facts above. Labelled as AI content.">
        <PlayerAssessment status={status} playerId={c.playerId} />
      </Section>

      <DeepScoutPanel runId={dossier.run.runId} playerId={c.playerId} />

      <Section id="dossier-history" title="Historical seasons" description="Stored values per season. Each row stands alone; no trend is drawn.">
        {dossier.historicalSeasons.length === 0 ? (
          <p className="text-sm text-muted-foreground">No other stored seasons were found for this player.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[28rem] text-left text-sm">
              <caption className="sr-only">Stored seasons for this player</caption>
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Season</th>
                  <th scope="col" className="px-3 py-2 font-medium">Team</th>
                  <th scope="col" className="px-3 py-2 font-medium">Position</th>
                  <th scope="col" className="px-3 py-2 font-medium">Minutes</th>
                </tr>
              </thead>
              <tbody>
                {dossier.historicalSeasons.map((row) => (
                  <tr key={`${row.seasonCode}-${row.snapshotId}`} className="border-t border-border">
                    <td className="px-3 py-2">{formatSeasonCode(row.seasonCode)}</td>
                    <td className="px-3 py-2">{row.teamName ?? 'N/A'}</td>
                    <td className="px-3 py-2">{row.positionGroup ?? 'N/A'}</td>
                    <td className="px-3 py-2 tabular-nums">{formatMeasure(row.minutes, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section id="dossier-notice" title="Data notice" description="">
        <p className="text-sm">
          All data in this release is synthetic demo data. Values are for product evaluation and are not real player records.
        </p>
      </Section>
    </>
  );
}

/** Shows only what was stored for this player. Abstained, failed, legacy and rule-refused text are each labelled. */
function PlayerAssessment({ status, playerId }: { status: RunStatus; playerId: string }) {
  if (status.assessmentState === 'pending' || status.assessmentState === 'running') {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {status.assessmentState === 'running' ? 'The AI assessment is being written.' : 'The AI assessment has not started yet.'}
      </p>
    );
  }
  const stored = status.assessment;
  if (stored === null) return <p className="text-sm text-muted-foreground">No AI assessment is stored for this run.</p>;
  if (stored.status === 'failed') return <p className="text-sm">The stored AI assessment failed its checks. No text is shown.</p>;
  if (stored.status === 'abstained') return <p className="text-sm">The AI assessment made no claim for this run.</p>;

  const parsed = VerifiedAssessmentSchema.safeParse(stored.assessment);
  if (!parsed.success) return <p className="text-sm">The stored assessment could not be read, so no text is shown.</p>;
  const entry = parsed.data.candidates.find((candidate) => candidate.playerId === playerId);
  return (
    <div className="flex flex-col gap-3 text-sm">
      {stored.legacy ? (
        <Alert tone="info">
          <p>Written before measured comparisons were stored for this run. It is shown as stored and was not revalidated.</p>
        </Alert>
      ) : null}
      {stored.currentRuleFindings.length > 0 ? (
        <details className="rounded-lg border border-border p-3">
          <summary className="cursor-pointer font-medium">Current text rules would refuse this stored text</summary>
          <ul className="mt-2 list-disc pl-5">
            {stored.currentRuleFindings.map((finding, index) => (
              <li key={`${finding.code}-${index}`}>{finding.message}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {entry === undefined ? (
        <p>The stored assessment makes no claim about this player.</p>
      ) : (
        <>
          <p>{entry.summary}</p>
          {entry.claims.length > 0 ? (
            <ul className="list-disc pl-5">
              {entry.claims.map((claim) => (
                <li key={`${claim.metricKey}-${claim.sourceRecordId}`}>
                  {claim.metricKey}: <span className="tabular-nums">{formatMeasure(claim.value, 2)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      {parsed.data.limitations.length > 0 ? (
        <div>
          <h3 className="font-medium">Limitations</h3>
          <ul className="list-disc pl-5">
            {parsed.data.limitations.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {parsed.data.methodologyRefs.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Methodology sources cited: {parsed.data.methodologyRefs.length}. Statistical evidence is shown above, not cited.
        </p>
      ) : null}
    </div>
  );
}

function Section({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <Card className="flex flex-col gap-3 p-4 md:p-6">
        <div>
          <h2 id={id} className="text-lg font-semibold">
            {title}
          </h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {children}
      </Card>
    </section>
  );
}

function DossierShell({ runId, title, children }: { runId: string; title?: string; children?: ReactNode }) {
  return (
    <section aria-labelledby="dossier-heading" className="mx-auto flex max-w-6xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link
          to="/scouting/$runId"
          params={{ runId }}
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Shortlist
        </Link>
        <h1 id="dossier-heading" tabIndex={-1} className="text-[1.75rem] font-semibold leading-9 tracking-tight [overflow-wrap:anywhere]">
          {title ?? 'Player dossier'}
        </h1>
      </div>
      {children}
    </section>
  );
}
