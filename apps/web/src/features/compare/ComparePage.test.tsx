import type { CandidateView, EvidenceRef } from '@wonderscout/shared';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildComparison } from './compare-model';
import { ComparisonView } from './ComparePage';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params: _params, search: _search, ...rest }: { children: React.ReactNode; to: string; params?: unknown; search?: unknown; className?: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

const RUN = '20000000-0000-4000-8000-000000000001';
const IDS = ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003'];
const LONG = 'Successful dribbles and progressive carries per 90';

const labels = new Map([
  ['goals_per90', { label: 'Goals per 90', direction: 'higher' as const }],
  ['assists_per90', { label: 'Assists per 90', direction: 'higher' as const }],
  ['dribbles_per90', { label: LONG, direction: 'higher' as const }],
  ['fouls_per90', { label: 'Fouls per 90', direction: 'lower' as const }],
]);

function ev(playerId: string, metricKey: string, value: number, percentile: number): EvidenceRef {
  return {
    type: 'player_stat',
    playerId,
    season: '2025-26',
    position: 'FWD',
    metricKey,
    normalization: 'per90',
    rawValue: value,
    normalizedValue: value,
    sourceRecordId: `src-${playerId.slice(-1)}-${metricKey}`,
    minutesSourceRecordId: `min-${playerId.slice(-1)}`,
    minutesPlayed: 1800,
    direction: labels.get(metricKey)?.direction ?? 'higher',
    percentile,
    peerCount: 40,
  } as EvidenceRef;
}

/** Goals: B and C tie for the best. Assists: all equal, so nothing is best. Fouls (lower is better): A is best. */
const players = [
  {
    playerId: IDS[0]!,
    displayName: 'Alex Morgan',
    evidence: [ev(IDS[0]!, 'goals_per90', 0.2, 20), ev(IDS[0]!, 'assists_per90', 0.3, 30), ev(IDS[0]!, 'dribbles_per90', 1.1, 40), ev(IDS[0]!, 'fouls_per90', 0.4, 60)],
  },
  {
    playerId: IDS[1]!,
    displayName: 'Sam Reyes',
    evidence: [ev(IDS[1]!, 'goals_per90', 0.5, 80), ev(IDS[1]!, 'assists_per90', 0.3, 30), ev(IDS[1]!, 'dribbles_per90', 2.2, 90), ev(IDS[1]!, 'fouls_per90', 0.9, 10)],
  },
  {
    playerId: IDS[2]!,
    displayName: 'Jordan Kim',
    evidence: [ev(IDS[2]!, 'goals_per90', 0.5, 80), ev(IDS[2]!, 'assists_per90', 0.3, 30), ev(IDS[2]!, 'dribbles_per90', 1.0, 35), ev(IDS[2]!, 'fouls_per90', 0.7, 25)],
  },
].map((p, i) => ({ rank: i + 1, displayName: p.displayName, playerId: p.playerId, teamName: 'Team', age: 24, position: 'FWD', minutesPlayed: 1800, fitScore: 70, evidence: p.evidence, coverage: null }) as unknown as CandidateView);

function renderView() {
  return render(<ComparisonView runId={RUN} model={buildComparison(players, labels)} />);
}

function rowFor(name: string) {
  return screen.getByRole('rowheader', { name: new RegExp(`^${name}`) }).closest('tr') as HTMLElement;
}

describe('ComparisonView readability', () => {
  it('marks every tied best value and the single best, and marks nothing when all values are equal', () => {
    renderView();
    const goals = within(rowFor('Goals per 90'));
    expect(goals.getAllByText('Best')).toHaveLength(2);
    const fouls = within(rowFor('Fouls per 90'));
    expect(fouls.getAllByText('Best')).toHaveLength(1);
    expect(fouls.getByText('0.40').closest('td')).toHaveTextContent('Best');
    expect(within(rowFor('Assists per 90')).queryByText('Best')).toBeNull();
  });

  it('draws a compact percentile bar at each player’s percentile, with the scale visible', () => {
    renderView();
    const goals = rowFor('Goals per 90');
    const bars = goals.querySelectorAll('span.rounded-full > span');
    expect(bars).toHaveLength(3);
    expect(bars[1]).toHaveStyle({ width: '80%' });
    expect(screen.getByText('Percentile')).toBeInTheDocument();
  });

  it('wraps a long radar label over several lines instead of one clipped line', () => {
    const { container } = renderView();
    const svg = screen.getByRole('img', { name: /^Percentile profile of the selected players/ });
    const wrapped = Array.from(svg.querySelectorAll('text')).find((t) => t.textContent?.startsWith('Successful'));
    expect(wrapped).toBeDefined();
    expect(wrapped!.querySelectorAll('tspan').length).toBeGreaterThan(1);
    expect(wrapped!.textContent).toBe(LONG);
    expect(container.querySelectorAll('svg polygon').length).toBe(4 + 3);
  });

  it('uses the same player colour for the table header and the radar outline', () => {
    const { container } = renderView();
    const header = screen.getByRole('columnheader', { name: /Alex Morgan/ });
    // The design-system green: jsdom reports the header colour as rgb() and the radar outline as the hex it was given.
    expect(header.style.borderTopColor).toBe('rgb(16, 185, 129)');
    const polygons = Array.from(container.querySelectorAll('svg polygon[stroke]:not([fill="none"])')) as SVGPolygonElement[];
    expect(polygons[0]!.getAttribute('stroke')).toBe('#10B981');
  });
});
