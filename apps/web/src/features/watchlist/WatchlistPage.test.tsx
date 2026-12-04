import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WatchlistPage } from './WatchlistPage';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, search: _search, ...rest }: { children: React.ReactNode; to: string; params?: Record<string, string>; search?: unknown; className?: string }) => (
    <a href={params ? to.replace('$runId', params['runId'] ?? '').replace('$playerId', params['playerId'] ?? '') : to} {...rest}>
      {children}
    </a>
  ),
}));

// The role catalog has its own contract tests; here only its label matters, so the hook returns one role.
vi.mock('../scouting/scouting-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scouting/scouting-api')>();
  return {
    ...actual,
    useCatalogQuery: () => ({
      data: { roles: [{ id: 'inside_forward', label: 'Inside forward' }] },
    }),
  };
});

const RUN = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';
const ENTRY_ID = '33333333-3333-4333-8333-333333333333';

function entry(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    entryId: ENTRY_ID,
    runId: RUN,
    playerId: PLAYER,
    roleId: 'inside_forward',
    snapshotId: '44444444-4444-4444-8444-444444444444',
    snapshotAsOf: '2026-05-31T00:00:00.000Z',
    note: 'Watch the left foot.',
    savedAt: '2026-12-03T10:00:00.000Z',
    ...overrides,
  };
}

const dossier = {
  run: {
    runId: RUN,
    snapshotId: '44444444-4444-4444-8444-444444444444',
    season: '2025-26',
    criteria: null,
    roleId: 'inside_forward',
    evaluationDate: '2026-05-31',
    runStatus: 'completed',
    scoutingOutcome: 'candidates_found',
    createdAt: '2026-12-01T09:00:00.000Z',
    completedAt: '2026-12-01T09:05:00.000Z',
  },
  candidate: {
    rank: 1,
    playerId: PLAYER,
    displayName: 'Synthetic Forward',
    teamName: 'Synthetic FC',
    age: 21,
    position: 'FWD',
    minutesPlayed: 1200,
    fitScore: 82.4,
    evidence: [],
    coverage: null,
  },
  historicalSeasons: [],
};

interface Calls {
  patches: unknown[];
  deletes: number;
}

function stubApi(options: { entries: unknown[]; total?: number; dossierFails?: boolean; deleteFails?: boolean }) {
  const calls: Calls = { patches: [], deletes: 0 };
  let entries = options.entries;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = String(url);
      if (path.includes('/api/watchlist/') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as { note: string | null };
        calls.patches.push(body);
        entries = entries.map((e) => ({ ...(e as object), note: body.note }));
        return json({ data: entries[0], request_id: 'r' });
      }
      if (path.includes('/api/watchlist/') && method === 'DELETE') {
        calls.deletes += 1;
        if (options.deleteFails) return json({ error: { code: 'internal_error', message: 'x' }, request_id: 'r' }, 500);
        entries = [];
        return new Response(null, { status: 204 });
      }
      if (path.includes('/api/watchlist')) {
        return json({ data: { entries, total: options.total ?? entries.length, limit: 20, offset: 0 }, request_id: 'r' });
      }
      if (path.includes(`/players/${PLAYER}`)) {
        if (options.dossierFails) return json({ error: { code: 'not_found', message: 'x' }, request_id: 'r' }, 404);
        return json({ data: dossier, request_id: 'r' });
      }
      return json({ error: { code: 'not_found', message: 'x' }, request_id: 'r' }, 404);
    }),
  );
  return calls;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WatchlistPage />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('WatchlistPage', () => {
  it('shows an empty state with a route to History when nothing is saved', async () => {
    stubApi({ entries: [], total: 0 });
    renderPage();
    // The empty state renders only after the mocked fetch resolves; under full-suite load that can exceed the 1s default.
    expect(await screen.findByRole('heading', { name: 'No saved players yet' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'History' })).toHaveAttribute('href', '/scouting');
  });

  it('shows the saved player with role, season, stored fit, snapshot date and reopen links', async () => {
    stubApi({ entries: [entry()] });
    renderPage();
    expect(await screen.findByRole('list', { name: 'Saved players' })).toBeInTheDocument();
    expect(await screen.findByText('Inside forward · 2025/26 · FWD')).toBeInTheDocument();
    expect(screen.getByText('82.40')).toBeInTheDocument();
    expect(screen.getByText('31 May 2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reopen dossier' })).toHaveAttribute('href', `/players/${PLAYER}`);
    expect(screen.getByRole('link', { name: 'Open shortlist' })).toHaveAttribute('href', `/scouting/${RUN}`);
  });

  it('edits a note and saves the trimmed text', async () => {
    const calls = stubApi({ entries: [entry()] });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit note' }));
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: '  Strong in the air.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(calls.patches).toEqual([{ note: 'Strong in the air.' }]));
    expect(await screen.findByText('Note saved.')).toBeInTheDocument();
  });

  it('removes an entry only after confirmation', async () => {
    const calls = stubApi({ entries: [entry()] });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const confirm = screen.getByRole('group', { name: 'Confirm removal of Synthetic Forward' });
    expect(calls.deletes).toBe(0);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(calls.deletes).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Confirm removal of Synthetic Forward' })).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('heading', { name: 'No saved players yet' })).toBeInTheDocument();
    expect(calls.deletes).toBe(1);
  });

  it('keeps the entry and shows a message when removal fails', async () => {
    stubApi({ entries: [entry()], deleteFails: true });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Confirm removal of Synthetic Forward' })).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not remove this player. Try again.');
  });

  it('keeps the entry usable when its dossier cannot be read', async () => {
    stubApi({ entries: [entry()], dossierFails: true });
    renderPage();
    expect(await screen.findByText('Details unavailable', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Reopen dossier' })).toBeNull();
    expect(screen.getByText('Watch the left foot.')).toBeInTheDocument();
  });

  it('shows an error with retry when the list cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'internal_error', message: 'x' }, request_id: 'r' }, 500)));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
