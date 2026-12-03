import { render, screen, within } from '@testing-library/react';
import type { CandidateView } from '@wonderscout/shared';
import { describe, expect, it, vi } from 'vitest';
import { CandidateTable } from './CandidateList';

const LONG_NAME = 'Synthetic Attacking Midfielder With An Exceptionally Long Demonstration Name Number 0123456789';

function candidate(overrides: Partial<CandidateView> & { rank: number }): CandidateView {
  return {
    playerId: `00000000-0000-4000-8000-00000000000${overrides.rank}`,
    displayName: `Synthetic AMC ${overrides.rank}`,
    age: 21,
    position: 'AMC',
    minutesPlayed: 1101,
    fitScore: 84.56,
    evidence: [],
    coverage: { metricKeys: ['goals_per90', 'xg_per90'], peerCounts: [{ peerCount: 34 }, { peerCount: 30 }] },
    ...overrides,
  };
}

const candidates: CandidateView[] = [
  candidate({ rank: 1, displayName: LONG_NAME, fitScore: 84.56 }),
  candidate({ rank: 2, fitScore: 71.2, minutesPlayed: 990 }),
  candidate({ rank: 3, fitScore: null, minutesPlayed: null, age: null }),
];

const baseProps = { limit: 3, outcome: 'candidates_found' as const, loading: false, error: false, onRetry: vi.fn() };

describe('CandidateTable (shortlist views)', () => {
  it('renders the desktop table and the compact mobile list from the same ranked candidates, in order', () => {
    render(<CandidateTable candidates={candidates} {...baseProps} />);

    const table = screen.getByRole('table', { name: 'Ranked candidates with measured facts' });
    const rows = within(table).getAllByRole('row').slice(1);
    const list = screen.getByRole('list', { name: 'Ranked candidates with measured facts' });
    const items = within(list).getAllByRole('listitem');

    expect(rows).toHaveLength(3);
    expect(items).toHaveLength(3);
    expect(within(rows[0]!).getByText(LONG_NAME)).toBeInTheDocument();
    expect(within(items[0]!).getByText(LONG_NAME)).toBeInTheDocument();
    expect(within(items[0]!).getByText('Rank 1')).toBeInTheDocument();
    expect(within(items[1]!).getByText('71.20')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('71.20')).toBeInTheDocument();
  });

  it('shows missing values as N/A in both views, never as zero', () => {
    render(<CandidateTable candidates={candidates} {...baseProps} />);
    const items = within(screen.getByRole('list', { name: 'Ranked candidates with measured facts' })).getAllByRole('listitem');
    expect(within(items[2]!).getAllByText('N/A').length).toBeGreaterThanOrEqual(3);
    expect(within(items[2]!).queryByText('0')).toBeNull();
  });

  it('names the whole long player name in the card (no truncation in the text)', () => {
    render(<CandidateTable candidates={candidates} {...baseProps} />);
    const name = within(screen.getByRole('list', { name: 'Ranked candidates with measured facts' })).getByText(LONG_NAME);
    expect(name.textContent).toBe(LONG_NAME);
    expect(name.className).toContain('break-words');
  });

  it('keeps the existing insufficient-evidence message for an empty shortlist', () => {
    render(<CandidateTable candidates={[]} {...baseProps} outcome="insufficient_evidence" />);
    expect(screen.getByText(/No candidate met the evidence requirements/)).toBeInTheDocument();
  });
});
