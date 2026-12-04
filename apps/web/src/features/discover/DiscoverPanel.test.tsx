import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CatalogResponse } from '@wonderscout/shared';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscoverPanel } from './DiscoverPanel';

const navigate = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  Link: ({ children, ...props }: { children: ReactNode; to: string }) => <a href={props.to}>{children}</a>,
}));

const SNAPSHOT_ID = '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e70';

const catalog: CatalogResponse = {
  discovery: {
    families: ['GK', 'CB', 'FB', 'DMF', 'CMF', 'AMF', 'RWF', 'LWF', 'FW'],
    minutesPresets: [450, 900, 1350],
    defaultMinutes: 900,
    customMinutesMax: 10000,
    seasons: [{ season: '2026-27', label: '2026/27', snapshot: null, available: false, reasonCode: 'no_active_snapshot', reason: 'No active data for 2026/27.', tacticalScoring: [] }],
  },
  ageBounds: { min: 16, max: 25, defaultMin: 18, defaultMax: 23 },
  candidateLimits: [3, 4, 5],
  briefBounds: { min: 10, max: 300 },
  seasons: [
    { code: '2025-26', label: '2025/26', snapshot: { snapshotId: SNAPSHOT_ID, dataAsOf: '2026-05-31', provenance: 'synthetic' } },
    { code: '2026-27', label: '2026/27', snapshot: null },
  ],
  positions: [{ code: 'FWD', roleIds: ['inside-forward'] }],
  roles: [
    {
      id: 'inside-forward',
      version: '1',
      label: 'Inside forward',
      status: 'provisional',
      allowedPositions: ['FWD'],
      minimumMinutes: 900,
      minimumPeerCount: 20,
      metrics: [{ key: 'goals_per90', label: 'Goals per 90', direction: 'higher', weight: 1 }],
      availability: [
        { season: '2025-26', available: true, reasonCode: 'available', reason: 'Available for 2025/26.' },
        { season: '2026-27', available: false, reasonCode: 'no_active_snapshot', reason: 'No active data for 2026/27.' },
      ],
    },
  ],
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data, request_id: 'req-1' }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DiscoverPanel />
    </QueryClientProvider>,
  );
}

let posts: unknown[] = [];
/** Number of upcoming POSTs whose reply is lost: the request is sent, but the browser never gets an answer. */
let dropNextPosts = 0;

beforeEach(() => {
  navigate.mockReset();
  posts = [];
  dropNextPosts = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/api/scouting/catalog')) return json(catalog);
    if (url.includes('/api/scouting/runs') && (init?.method ?? 'GET') === 'GET') return json([]);
    if (url.includes('/api/scouting/runs') && init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      if (dropNextPosts > 0) {
        dropNextPosts -= 1;
        throw new TypeError('Failed to fetch');
      }
      return json({ runId: '9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e', status: 'accepted', statusUrl: '/x' }, 202);
    }
    return json({}, 404);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DiscoverPanel', () => {
  it('states clearly that the data is synthetic', async () => {
    renderPanel();
    expect(screen.getByRole('heading', { name: 'Tactical scouting' })).toBeInTheDocument();
    expect(screen.getByText('Synthetic demo data — not real player statistics.')).toBeInTheDocument();
  });

  it('builds its choices from the server catalog, not hard-coded values', async () => {
    renderPanel();

    expect(await screen.findByRole('option', { name: 'Inside forward' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '2025/26' })).toBeInTheDocument();
    // The league is fixed context, not a choice: shown as text, never offered as an option.
    expect(screen.getByText('Premier League', { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Premier League/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'GK' })).not.toBeInTheDocument();
  });

  it('shows the snapshot data-as-of date from the catalog and marks the season without data', async () => {
    renderPanel();

    expect(await screen.findByText('31 May 2026')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '2026/27 (no data)' })).toBeDisabled();
  });

  it('keeps Run scouting disabled until the form is valid, and sends nothing before that', async () => {
    renderPanel();
    const run = await screen.findByRole('button', { name: 'Run scouting' });

    expect(run).toBeDisabled();
    await userEvent.click(run);
    expect(posts).toHaveLength(0);
  });

  it('enables the action for a valid brief and submits exactly one request on repeated clicks', async () => {
    renderPanel();
    const brief = await screen.findByLabelText('Scouting brief');
    await userEvent.type(brief, 'A quick inside forward who creates chances.');

    const run = screen.getByRole('button', { name: 'Run scouting' });
    await waitFor(() => expect(run).toBeEnabled());
    await userEvent.dblClick(run);

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      snapshotId: SNAPSHOT_ID,
      evaluationDate: '2026-05-31',
      roleId: 'inside-forward',
      limit: 3,
      brief: 'A quick inside forward who creates chances.',
    });
    expect(navigate).toHaveBeenCalledWith({ to: '/scouting/$runId', params: { runId: '9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e' } });
  });

  it('does not let a season without active data be chosen, so no run can be started against it', async () => {
    renderPanel();
    await screen.findByRole('option', { name: 'Inside forward' });

    expect(screen.getByRole('option', { name: '2026/27 (no data)' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Run scouting' })).toBeDisabled();
  });

  it('shows an inverted age range with the shared message', async () => {
    renderPanel();
    const from = await screen.findByLabelText('From');
    await userEvent.clear(from);
    await userEvent.type(from, '24');

    expect(await screen.findByText('The minimum age cannot be above the maximum.')).toBeInTheDocument();
  });

  it('keeps Run scouting disabled, with the server reason shown, when coverage is insufficient for the role', async () => {
    const reason = 'Too few comparable players for this role in 2025/26.';
    const thin: CatalogResponse = {
      ...catalog,
      roles: catalog.roles.map((role) => ({
        ...role,
        availability: role.availability.map((entry) =>
          entry.season === '2025-26'
            ? { season: '2025-26', available: false, reasonCode: 'insufficient_coverage', reason }
            : entry,
        ),
      })),
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/scouting/catalog')) return json(thin);
      if (url.includes('/api/scouting/runs') && (init?.method ?? 'GET') === 'GET') return json([]);
      if (url.includes('/api/scouting/runs') && init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return json({ runId: '9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e', status: 'accepted', statusUrl: '/x' }, 202);
      }
      return json({}, 404);
    });

    renderPanel();
    const brief = await screen.findByLabelText('Scouting brief');
    await userEvent.type(brief, 'A quick inside forward who creates chances.');

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Inside forward (unavailable)' })).toBeDisabled();
    const run = screen.getByRole('button', { name: 'Run scouting' });
    expect(run).toBeDisabled();
    await userEvent.click(run);
    expect(posts).toHaveLength(0);
  });

  it('states that the league is fixed and explains what the brief does and does not change', async () => {
    renderPanel();
    await screen.findByLabelText('Scouting brief');
    expect(screen.getByText('Premier League', { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/fixed for this demo/)).toBeInTheDocument();
    expect(screen.getByText(/does not change the engine ranking/)).toBeInTheDocument();
    expect(screen.getByLabelText('Scouting brief')).toHaveAttribute('placeholder', expect.stringContaining('half-spaces'));
  });

  it('locks every field after an unresolved submission, and the retry resends the same key and payload', async () => {
    dropNextPosts = 3; // The first attempt and both automatic retries lose their replies.
    renderPanel();
    const brief = await screen.findByLabelText('Scouting brief');
    await userEvent.type(brief, 'A quick inside forward who creates chances.');
    await userEvent.click(await screen.findByRole('button', { name: 'Run scouting' }));

    const retry = await screen.findByRole('button', { name: 'Check and retry this investigation' }, { timeout: 10_000 });
    expect(screen.getByText(/could not confirm whether the investigation started/)).toBeInTheDocument();
    for (const label of ['Season', 'Role', 'From', 'To', 'Candidates to return', 'Scouting brief']) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'Run scouting' })).toBeDisabled();

    await userEvent.click(retry);
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));

    // Every attempt, including the retry, carries the identical request body and therefore the identical key.
    expect(posts).toHaveLength(4);
    const first = posts[0];
    for (const attempt of posts) expect(attempt).toEqual(first);
    expect(first).toMatchObject({ idempotencyKey: expect.any(String), brief: 'A quick inside forward who creates chances.' });
    expect(navigate).toHaveBeenCalledWith({ to: '/scouting/$runId', params: { runId: '9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e' } });
  }, 20_000);
});
