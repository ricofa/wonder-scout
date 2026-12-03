import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WatchlistSaveButton } from './WatchlistSaveButton';

const RUN = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';

const entry = {
  entryId: '33333333-3333-4333-8333-333333333333',
  runId: RUN,
  playerId: PLAYER,
  roleId: 'inside_forward',
  snapshotId: '44444444-4444-4444-8444-444444444444',
  snapshotAsOf: '2026-05-31T00:00:00.000Z',
  note: null,
  savedAt: '2026-12-03T10:00:00.000Z',
};

/** Fakes the watchlist endpoints at the network boundary, so the real client code runs. */
function stubApi(options: { saved: boolean; postFails?: boolean }) {
  let saved = options.saved;
  const posts: unknown[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (String(url).includes('/api/watchlist') && method === 'GET') {
      const entries = saved ? [entry] : [];
      return json({ data: { entries, total: entries.length, limit: 100, offset: 0 }, request_id: 'r' });
    }
    if (String(url).endsWith('/api/watchlist') && method === 'POST') {
      posts.push(JSON.parse(String(init?.body)));
      if (options.postFails) return json({ error: { code: 'internal_error', message: 'x' }, request_id: 'r' }, 500);
      saved = true;
      return json({ data: entry, request_id: 'r' }, 201);
    }
    return json({ error: { code: 'not_found', message: 'nope' }, request_id: 'r' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { posts };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function renderButton() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WatchlistSaveButton runId={RUN} playerId={PLAYER} name="Synthetic AMC" />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('WatchlistSaveButton', () => {
  it('offers to save a candidate that is not yet on the watchlist', async () => {
    stubApi({ saved: false });
    renderButton();
    const button = await screen.findByRole('button', { name: 'Save to watchlist Synthetic AMC' });
    await waitFor(() => expect(button).toBeEnabled());
  });

  it('shows a saved candidate as saved and does not offer a second save', async () => {
    stubApi({ saved: true });
    renderButton();
    expect(await screen.findByText('Saved to watchlist')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save to watchlist/ })).toBeNull();
  });

  it('saves once on click and then shows the saved state', async () => {
    const api = stubApi({ saved: false });
    renderButton();
    const button = await screen.findByRole('button', { name: 'Save to watchlist Synthetic AMC' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByText('Saved to watchlist')).toBeInTheDocument();
    expect(api.posts).toEqual([{ runId: RUN, playerId: PLAYER }]);
  });

  it('reports a failed save and keeps the control available', async () => {
    stubApi({ saved: false, postFails: true });
    renderButton();
    const button = await screen.findByRole('button', { name: 'Save to watchlist Synthetic AMC' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save. Try again.');
    expect(screen.getByRole('button', { name: 'Save to watchlist Synthetic AMC' })).toBeEnabled();
  });
});
