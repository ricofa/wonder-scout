import type { CandidateView, EvidenceRef } from '@wonderscout/shared';
import { humanizeMetricKey } from '../scouting/metric-label';

/**
 * Pure comparison model for up to three candidates of one run. Values and percentiles come only from the stored engine
 * evidence; nothing is scored here. A metric is compared only when every selected player has an observed value on the
 * same basis (per-90 or rate as delivered), the same reference population (peer count) and the same direction.
 * Everything else is reported with a reason, never zero-filled.
 */

export const MAX_COMPARE = 3;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Route search for Compare: the run and the selected players. Invalid parts are dropped, never guessed. */
export interface CompareSearch {
  runId?: string;
  players: string[];
}

/** Accepts a comma-separated list. Keeps UUIDs only, removes duplicates, and clamps to the first three. */
export function parsePlayerIds(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const id = part.trim().toLowerCase();
    if (!UUID.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length === MAX_COMPARE) break;
  }
  return out;
}

export function parseRunId(raw: unknown): string | undefined {
  return typeof raw === 'string' && UUID.test(raw) ? raw.toLowerCase() : undefined;
}

export function parseCompareSearch(search: Record<string, unknown>): CompareSearch {
  const runId = parseRunId(search['runId']);
  const players = parsePlayerIds(search['players']);
  return runId === undefined ? { players } : { runId, players };
}

export type MetricIssue = 'missing' | 'mixed_basis' | 'population_mismatch' | 'direction_mismatch';

export interface MetricCell {
  /** Observed value from the engine evidence, or null when this player has no evidence for the metric. */
  value: number | null;
  rawValue: number | null;
  percentile: number | null;
  peerCount: number | null;
  minutesPlayed: number | null;
}

export interface MetricRow {
  metricKey: string;
  label: string;
  direction: 'higher' | 'lower' | null;
  /** Shared basis when comparable; null when the players disagree or the evidence is missing. */
  basis: EvidenceRef['normalization'] | null;
  /** Shared peer count when comparable. */
  peerCount: number | null;
  /** One cell per selected player, in selection order. */
  cells: MetricCell[];
  issue: MetricIssue | null;
}

export interface ComparisonModel {
  players: CandidateView[];
  metrics: MetricRow[];
  /** Metrics comparable across every selected player. The radar draws only these. */
  radarAxes: MetricRow[];
  /** Why the radar is omitted, or null when it is drawn. */
  radarReason: string | null;
  warnings: string[];
}

export const BASIS_LABEL: Record<EvidenceRef['normalization'], string> = {
  per90: 'per 90 min',
  rate_passthrough: 'rate as delivered',
};

const ISSUE_TEXT: Record<MetricIssue, string> = {
  missing: 'missing for at least one player',
  mixed_basis: 'on different bases (per 90 and rate)',
  population_mismatch: 'against different reference populations',
  direction_mismatch: 'with different directions of preference',
};

/** Selects candidates in the order of `ids`, keeping only players who are in this run. Unknown ids are reported. */
export function selectCandidates(
  candidates: readonly CandidateView[],
  ids: readonly string[],
): { selected: CandidateView[]; unknown: string[] } {
  const byId = new Map(candidates.map((c) => [c.playerId, c]));
  const selected: CandidateView[] = [];
  const unknown: string[] = [];
  for (const id of ids) {
    const candidate = byId.get(id);
    if (candidate) selected.push(candidate);
    else unknown.push(id);
  }
  return { selected, unknown };
}

/** Evidence entries of one candidate for one metric. A candidate may list a metric more than once, which is malformed. */
function evidenceFor(candidate: CandidateView, metricKey: string): EvidenceRef | undefined {
  return candidate.evidence.find((e) => e.metricKey === metricKey);
}

/**
 * Builds the comparison. `labels` maps a metric key to its catalog label and direction; a missing label falls back to a
 * readable form of the key (see humanizeMetricKey), never to an invented name.
 */
export function buildComparison(
  players: readonly CandidateView[],
  labels: ReadonlyMap<string, { label: string; direction: 'higher' | 'lower' }>,
): ComparisonModel {
  const warnings: string[] = [];
  const metricKeys = orderedMetricKeys(players, labels);

  // Season of the evidence must match across the selection; mixing seasons is not a valid comparison.
  const seasons = new Set(players.flatMap((p) => p.evidence.map((e) => e.season)));
  if (seasons.size > 1) warnings.push('The selected players have evidence from different seasons, so values are not compared.');

  const metrics: MetricRow[] = metricKeys.map((metricKey) => {
    const meta = labels.get(metricKey);
    const cells: MetricCell[] = players.map((p) => {
      const e = evidenceFor(p, metricKey);
      if (!e) return { value: null, rawValue: null, percentile: null, peerCount: null, minutesPlayed: null };
      return {
        value: finiteOrNull(e.normalizedValue),
        rawValue: finiteOrNull(e.rawValue),
        percentile: finiteOrNull(e.percentile),
        peerCount: Number.isInteger(e.peerCount) ? e.peerCount : null,
        minutesPlayed: finiteOrNull(e.minutesPlayed),
      };
    });
    const entries = players.map((p) => evidenceFor(p, metricKey));
    const present = entries.filter((e): e is EvidenceRef => e !== undefined);

    let issue: MetricIssue | null = null;
    if (present.length !== players.length) issue = 'missing';
    else if (new Set(present.map((e) => e.normalization)).size > 1) issue = 'mixed_basis';
    else if (new Set(present.map((e) => e.peerCount)).size > 1) issue = 'population_mismatch';
    else if (new Set(present.map((e) => e.direction)).size > 1) issue = 'direction_mismatch';

    const first = present[0];
    const direction = issue === null ? (meta?.direction ?? first?.direction ?? null) : null;
    if (issue !== null) warnings.push(`${meta?.label ?? humanizeMetricKey(metricKey)} is not compared: ${ISSUE_TEXT[issue]}.`);
    return {
      metricKey,
      label: meta?.label ?? humanizeMetricKey(metricKey),
      direction,
      basis: issue === null ? (first?.normalization ?? null) : null,
      peerCount: issue === null ? (first?.peerCount ?? null) : null,
      cells,
      issue,
    };
  });

  const comparable = metrics.filter(
    (m) => m.issue === null && m.cells.every((c) => c.percentile !== null),
  );
  let radarReason: string | null = null;
  if (players.length < 2) radarReason = 'Select at least two players to compare.';
  else if (seasons.size > 1) radarReason = 'The radar is not drawn because the selected players have different seasons.';
  else if (comparable.length < 3) {
    radarReason = `The radar needs at least three metrics that every selected player has on the same basis and population; ${comparable.length} qualify.`;
  }

  return {
    players: [...players],
    metrics,
    radarAxes: radarReason === null ? comparable : [],
    radarReason,
    warnings,
  };
}

/** Metric keys in first-seen order across the selection, so the table order is stable and follows the role catalog. */
function orderedMetricKeys(
  players: readonly CandidateView[],
  labels: ReadonlyMap<string, { label: string; direction: 'higher' | 'lower' }>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of labels.keys()) {
    if (players.some((p) => p.evidence.some((e) => e.metricKey === key)) && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  for (const p of players) {
    for (const e of p.evidence) {
      if (!seen.has(e.metricKey)) {
        seen.add(e.metricKey);
        out.push(e.metricKey);
      }
    }
  }
  return out;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
