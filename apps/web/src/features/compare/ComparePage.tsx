import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type RoleCatalog } from '@wonderscout/shared';
import { ArrowLeft } from 'lucide-react';
import { type ReactNode } from 'react';
import { Alert } from '../../components/ui/alert';
import { Card } from '../../components/ui/card';
import { useCatalogQuery, fetchRunCandidates, fetchRunStatus, scoutingKeys } from '../scouting/scouting-api';
import { formatMeasure, formatSeasonCode } from '../scouting/labels';
import { BASIS_LABEL, buildComparison, MAX_COMPARE, selectCandidates, type ComparisonModel, type MetricRow } from './compare-model';
import { bestIndexes, wrapLabel } from './compare-view';

/** Series colours from the design system, with a dash pattern so each player is also distinguishable without colour. */
const SERIES = [
  { color: '#10B981', dash: undefined, name: 'Solid' },
  { color: '#60A5FA', dash: '6 4', name: 'Dashed' },
  { color: '#F59E0B', dash: '2 3', name: 'Dotted' },
] as const;

export function ComparePage({ runId, playerIds }: { runId: string | undefined; playerIds: string[] }) {
  if (runId === undefined) {
    return (
      <CompareShell>
        <Alert tone="info">
          <p>
            Choose up to three players in a shortlist, then open Compare. Players are compared within one investigation, so a
            run is needed.
          </p>
        </Alert>
        <Link to="/discover" className="text-sm font-medium underline-offset-4 hover:underline">
          Go to Discover
        </Link>
      </CompareShell>
    );
  }
  return <CompareForRun runId={runId} playerIds={playerIds} />;
}

function CompareForRun({ runId, playerIds }: { runId: string; playerIds: string[] }) {
  const status = useQuery({ queryKey: scoutingKeys.run(runId), queryFn: () => fetchRunStatus(runId) });
  const completed = status.data?.run.runStatus === 'completed';
  const candidates = useQuery({
    queryKey: scoutingKeys.candidates(runId),
    queryFn: () => fetchRunCandidates(runId),
    enabled: completed,
  });
  const catalog = useCatalogQuery();

  if (status.isPending) return <CompareShell><p role="status" className="text-sm text-muted-foreground">Loading comparison…</p></CompareShell>;
  if (status.isError) {
    return (
      <CompareShell>
        <Alert tone="error">
          <p>This investigation could not be loaded, so the comparison is not available.</p>
        </Alert>
      </CompareShell>
    );
  }
  if (!completed) {
    return (
      <CompareShell>
        <Alert tone="info">
          <p>The shortlist is not ready yet. Comparison is available once the investigation has completed.</p>
        </Alert>
        <BackToShortlist runId={runId} />
      </CompareShell>
    );
  }
  if (candidates.isPending || catalog.isPending) {
    return <CompareShell><p role="status" className="text-sm text-muted-foreground">Loading candidates…</p></CompareShell>;
  }
  if (candidates.isError) {
    return (
      <CompareShell>
        <Alert tone="error" className="flex flex-col gap-2">
          <p>The candidates could not be loaded for comparison.</p>
          <button type="button" className="w-fit underline" onClick={() => void candidates.refetch()}>
            Try again
          </button>
        </Alert>
      </CompareShell>
    );
  }

  const role: RoleCatalog | undefined = catalog.data?.roles.find((r) => r.id === status.data.run.roleId);
  const labels = new Map((role?.metrics ?? []).map((m) => [m.key, { label: m.label, direction: m.direction }]));
  const { selected, unknown } = selectCandidates(candidates.data, playerIds.slice(0, MAX_COMPARE));

  return (
    <CompareShell title="Compare">
      <p className="text-sm text-muted-foreground">
        {role?.label ?? 'Role'} · {formatSeasonCode(status.data.run.season)} · Synthetic demo data · Up to {MAX_COMPARE} players
      </p>
      {unknown.length > 0 ? (
        <Alert tone="error">
          <p>
            {unknown.length === 1 ? 'One selected player is' : `${unknown.length} selected players are`} not a candidate of this
            investigation and {unknown.length === 1 ? 'is' : 'are'} left out.
          </p>
        </Alert>
      ) : null}
      {selected.length < 2 ? (
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="text-lg font-semibold">Select at least two players</h2>
          <p className="text-sm">
            {selected.length === 0
              ? 'No players are selected for comparison.'
              : 'Only one player is selected. A comparison needs at least two.'}{' '}
            Use the Compare checkboxes on the shortlist to select up to {MAX_COMPARE} players.
          </p>
          <BackToShortlist runId={runId} />
        </Card>
      ) : (
        <ComparisonView runId={runId} model={buildComparison(selected, labels)} />
      )}
    </CompareShell>
  );
}

export function ComparisonView({ runId, model }: { runId: string; model: ComparisonModel }) {
  return (
    <>
      {model.warnings.length > 0 ? (
        <Alert tone="info">
          <div className="flex flex-col gap-1">
            <p className="font-medium">Some measures are not compared</p>
            <ul className="list-disc pl-5 text-sm">
              {model.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
        </Alert>
      ) : null}

      <RadarSection model={model} />

      <section aria-labelledby="compare-table-heading">
        <Card className="flex flex-col gap-3 p-4 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="compare-table-heading" className="text-lg font-semibold">
              Side by side
            </h2>
            <BackToShortlist runId={runId} />
          </div>
          <p className="text-sm text-muted-foreground">
            A value is compared only when every selected player has it on the same basis and population. N/A means no stored
            value. The best comparable value is marked Best; ties share the mark.
          </p>
          <PercentileScale />
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[36rem] text-left text-sm">
              <caption className="sr-only">Measured values for the selected players</caption>
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Metric</th>
                  {model.players.map((player, index) => (
                    <th
                      scope="col"
                      key={player.playerId}
                      className="border-t-4 px-3 py-2 font-medium"
                      style={{ borderTopColor: SERIES[index]?.color }}
                    >
                      <Link
                        to="/players/$playerId"
                        params={{ playerId: player.playerId }}
                        search={{ runId }}
                        className="normal-case tracking-normal text-foreground underline-offset-4 hover:underline"
                      >
                        {player.displayName ?? 'Name unavailable'}
                      </Link>
                      <span className="ml-1 text-muted-foreground">({SERIES[index]?.name})</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-border">
                  <th scope="row" className="px-3 py-2 font-medium">Minutes</th>
                  {model.players.map((player) => (
                    <td key={player.playerId} className="px-3 py-2 tabular-nums">{formatMeasure(player.minutesPlayed, 0)}</td>
                  ))}
                </tr>
                <tr className="border-t border-border">
                  <th scope="row" className="px-3 py-2 font-medium">Fit</th>
                  {model.players.map((player) => (
                    <td key={player.playerId} className="px-3 py-2 tabular-nums">
                      {player.fitScore === null ? 'N/A' : formatMeasure(player.fitScore, 2)}
                    </td>
                  ))}
                </tr>
                {model.metrics.map((row) => (
                  <MetricTableRow key={row.metricKey} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </section>
    </>
  );
}

/** Scale for the percentile bars: a visible 0 to 100 axis, so the bar lengths can be read. */
function PercentileScale() {
  return (
    <div aria-hidden="true" className="flex items-center gap-3 text-xs text-muted-foreground">
      <span className="w-24 shrink-0 text-right">Percentile</span>
      <div className="relative h-5 w-full max-w-xs">
        <span className="absolute inset-x-0 top-2 h-px bg-border" />
        <span className="absolute left-0 top-0 tabular-nums">0</span>
        <span className="absolute left-1/2 top-0 -translate-x-1/2 tabular-nums">50</span>
        <span className="absolute right-0 top-0 tabular-nums">100</span>
      </div>
    </div>
  );
}

/** Compact percentile bar for one player. Decorative: the percentile is written next to it. */
function PercentileBar({ percentile, color }: { percentile: number; color: string | undefined }) {
  const pct = Math.max(0, Math.min(100, percentile));
  return (
    <span aria-hidden="true" className="mt-1 block h-1.5 w-full max-w-[9rem] overflow-hidden rounded-full bg-muted">
      <span className="block h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
    </span>
  );
}

function MetricTableRow({ row }: { row: MetricRow }) {
  const best = bestIndexes(row);
  return (
    <tr className="border-t border-border align-top">
      <th scope="row" className="max-w-[14rem] break-words px-3 py-2 text-left font-medium">
        {row.label}
        <span className="block text-xs font-normal text-muted-foreground">
          {row.issue !== null
            ? 'Not compared'
            : row.direction === null
              ? 'Direction not defined'
              : row.direction === 'higher'
                ? 'Higher is better'
                : 'Lower is better'}
          {row.basis !== null ? ` · ${BASIS_LABEL[row.basis]}` : ''}
          {row.peerCount !== null ? ` · ${row.peerCount} peers` : ''}
        </span>
      </th>
      {row.cells.map((cell, index) => (
        <td key={index} className={`px-3 py-2 tabular-nums ${best.has(index) ? 'bg-primary/10' : ''}`}>
          <span className="flex items-center gap-2">
            <span className={best.has(index) ? 'font-semibold' : undefined}>{formatMeasure(cell.value, 2)}</span>
            {best.has(index) ? (
              <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                Best
              </span>
            ) : null}
          </span>
          {cell.percentile !== null ? (
            <>
              <PercentileBar percentile={cell.percentile} color={SERIES[index]?.color} />
              <span className="block text-xs text-muted-foreground">
                {`P${formatMeasure(cell.percentile, 0)}`}
                {row.peerCount === null && cell.peerCount !== null ? ` of ${cell.peerCount}` : ''}
                {cell.minutesPlayed !== null ? ` · ${formatMeasure(cell.minutesPlayed, 0)} min` : ''}
              </span>
            </>
          ) : null}
        </td>
      ))}
    </tr>
  );
}

/** Radar geometry: a wide viewBox leaves room for the axis labels, which are wrapped and anchored away from the chart. */
const RADAR = { width: 480, height: 400, cx: 240, cy: 200, radius: 130, labelRadius: 1.18 } as const;
const RINGS = [25, 50, 75, 100] as const;

/** Radar of comparable percentiles only. It is drawn when the model finds at least three shared axes; otherwise the reason is shown. */
function RadarSection({ model }: { model: ComparisonModel }) {
  const n = model.radarAxes.length;
  return (
    <section aria-labelledby="radar-heading">
      <Card className="flex flex-col gap-3 p-4 md:p-6">
        <h2 id="radar-heading" className="text-lg font-semibold">
          Percentile profile
        </h2>
        {model.radarReason !== null ? (
          <p className="text-sm">{model.radarReason} The side-by-side table below has the full values.</p>
        ) : (
          <figure className="flex flex-col items-center gap-4 md:flex-row md:items-start">
            <svg
              role="img"
              aria-labelledby="radar-title radar-desc"
              viewBox={`0 0 ${RADAR.width} ${RADAR.height}`}
              className="h-auto w-full max-w-md shrink-0 md:w-[28rem]"
            >
              <title id="radar-title">Percentile profile of the selected players</title>
              <desc id="radar-desc">
                {`Each axis is a metric compared on the same basis: ${model.radarAxes.map((m) => m.label).join(', ')}. Values are percentiles from 0 to 100 within the shared peer group. The table shows the exact values.`}
              </desc>
              {RINGS.map((level) => (
                <polygon
                  key={level}
                  points={model.radarAxes.map((_, i) => pointString(i, n, level / 100)).join(' ')}
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity={level === 100 ? 0.3 : 0.12}
                />
              ))}
              {model.radarAxes.map((axis, i) => {
                const [x, y] = point(i, n, 1);
                const [lx, ly] = point(i, n, RADAR.labelRadius);
                const anchor = Math.cos(angleOf(i, n)) > 0.2 ? 'start' : Math.cos(angleOf(i, n)) < -0.2 ? 'end' : 'middle';
                const lines = wrapLabel(axis.label);
                const top = ly - ((lines.length - 1) * 13) / 2;
                return (
                  <g key={axis.metricKey}>
                    <line x1={RADAR.cx} y1={RADAR.cy} x2={x} y2={y} stroke="currentColor" strokeOpacity="0.25" />
                    <text textAnchor={anchor} className="fill-current text-[11px]">
                      {lines.map((line, li) => (
                        <tspan key={li} x={lx} y={top + li * 13} dominantBaseline="middle">
                          {li < lines.length - 1 ? `${line} ` : line}
                        </tspan>
                      ))}
                    </text>
                  </g>
                );
              })}
              {RINGS.map((level) => (
                <text
                  key={`ring-${level}`}
                  x={RADAR.cx + 4}
                  y={RADAR.cy - (RADAR.radius * level) / 100 + 3}
                  className="fill-current text-[9px] opacity-60"
                >
                  {level}
                </text>
              ))}
              {model.players.map((player, pi) => {
                const series = SERIES[pi] ?? SERIES[0];
                const points = model.radarAxes
                  .map((axis, i) => {
                    const pct = axis.cells[pi]?.percentile ?? 0;
                    return pointString(i, n, Math.max(0, Math.min(100, pct)) / 100);
                  })
                  .join(' ');
                return (
                  <polygon
                    key={player.playerId}
                    points={points}
                    fill={series.color}
                    fillOpacity="0.12"
                    stroke={series.color}
                    strokeWidth="2"
                    strokeDasharray={series.dash}
                  />
                );
              })}
            </svg>
            <ul className="flex flex-col gap-1 text-sm">
              {model.players.map((player, pi) => (
                <li key={player.playerId} className="flex items-center gap-2">
                  <span aria-hidden="true" className="inline-block h-0.5 w-6" style={{ backgroundColor: SERIES[pi]?.color }} />
                  <span>
                    {player.displayName ?? 'Name unavailable'} ({SERIES[pi]?.name.toLowerCase()} line)
                  </span>
                </li>
              ))}
            </ul>
          </figure>
        )}
      </Card>
    </section>
  );
}

function angleOf(i: number, n: number): number {
  return -Math.PI / 2 + (2 * Math.PI * i) / n;
}

/** Point on the radar for axis `i` of `n` at radius fraction `r` (0 = centre, 1 = edge). Axis 0 starts at the top. */
function point(i: number, n: number, r: number): [number, number] {
  const angle = angleOf(i, n);
  return [RADAR.cx + RADAR.radius * r * Math.cos(angle), RADAR.cy + RADAR.radius * r * Math.sin(angle)];
}

function pointString(i: number, n: number, r: number): string {
  const [x, y] = point(i, n, r);
  return `${x.toFixed(1)},${y.toFixed(1)}`;
}

function BackToShortlist({ runId }: { runId: string }) {
  return (
    <Link
      to="/scouting/$runId"
      params={{ runId }}
      className="inline-flex w-fit items-center gap-1 text-sm font-medium underline-offset-4 hover:underline"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      Back to shortlist
    </Link>
  );
}

function CompareShell({ title = 'Compare', children }: { title?: string; children: ReactNode }) {
  return (
    <section aria-labelledby="compare-heading" className="mx-auto flex max-w-6xl flex-col gap-6">
      <h1 id="compare-heading" className="text-[1.75rem] font-semibold leading-9 tracking-tight">
        {title}
      </h1>
      {children}
    </section>
  );
}

