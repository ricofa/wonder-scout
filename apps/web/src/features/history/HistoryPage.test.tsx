import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HistoryPage, HISTORY_LIMIT } from './HistoryPage';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, search: _search, ...rest }: { children: React.ReactNode; to: string; params?: Record<string, string>; search?: unknown; className?: string }) => (
    <a href={params ? to.replace('$runId', params['runId'] ?? '') : to} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('../scouting/scouting-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scouting/scouting-api')>();
  return { ...actual, useCatalogQuery: () => ({ data: { roles: [{ id: 'inside_forward', label: 'Inside forward' }] } }) };
});

const RUN = '11111111-1111-4111-8111-111111111111';

function run(index: number, overrides: Record<string, unknown> = {}) {
  return {
    runId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    snapshotId: '44444444-4444-4444-8444-444444444444',
    season: '2025-26',
    criteria: { ageMin: 18, ageMax: 23, minMinutes: null, limit: 5, brief: 'Young creative forward' },
    roleId: 'inside_forward',
    evaluationDate: '2026-05-31',
    runStatus: 'completed',
    scoutingOutcome: 'candidates_found',
    createdAt: '2026-12-01T09:00:00.000Z',
    completedAt: '2026-12-01T09:05:00.000Z',
    ...overrides,
  };
}

function stubRuns(runs: unknown[] | 'error') {
  const fetchMock = vi.fn(async () => {
    if (runs === 'error') return new Response(JSON.stringify({ error: { code: 'internal_error', message: 'x' }, request_id: 'r' }), { status: 500 });
    return new Response(JSON.stringify({ data: runs, request_id: 'r' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <HistoryPage />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('HistoryPage', () => {
  it('lists previous investigations with role, season, brief, status and outcome', async () => {
    stubRuns([run(1)]);
    renderPage();
    const list = await screen.findByRole('list', { name: 'Previous investigations' });
    expect(list).toHaveTextContent('Inside forward');
    expect(list).toHaveTextContent('2025/26');
    expect(list).toHaveTextContent('Young creative forward');
    expect(list).toHaveTextContent('Completed');
    expect(list).toHaveTextContent('Candidates found');
  });

  it('reopens an investigation through the read-only shortlist link', async () => {
    stubRuns([run(1, { runId: RUN })]);
    renderPage();
    const link = await screen.findByRole('link', { name: /Open/ });
    expect(link).toHaveAttribute('href', `/scouting/${RUN}`);
  });

  it('reads the run list only and never starts a run', async () => {
    const fetchMock = stubRuns([run(1)]);
    renderPage();
    await screen.findByRole('list', { name: 'Previous investigations' });
    const methods = fetchMock.mock.calls.map((call) => ((call as unknown[])[1] as RequestInit | undefined)?.method ?? 'GET');
    expect(methods.every((method) => method === 'GET')).toBe(true);
  });

  it('shows an empty state with a route to Discover', async () => {
    stubRuns([]);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'No investigations yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Discover' })).toHaveAttribute('href', '/discover');
  });

  it('states when the list is capped at the most recent runs', async () => {
    stubRuns(Array.from({ length: HISTORY_LIMIT }, (_, i) => run(i + 1)));
    renderPage();
    expect(await screen.findByText(/Showing the 100 most recent investigations/)).toBeInTheDocument();
  });

  it('shows an error when the list cannot be loaded', async () => {
    stubRuns('error');
    renderPage();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
