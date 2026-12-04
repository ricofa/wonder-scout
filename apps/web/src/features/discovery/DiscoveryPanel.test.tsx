import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CatalogResponse } from '@wonderscout/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscoveryPanel } from './DiscoveryPanel';

const SNAPSHOT_ID = '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e70';
const PLAYER_ID = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

const catalog: CatalogResponse = {
  discovery: {
    families: ['GK', 'CB', 'FB', 'DMF', 'CMF', 'AMF', 'RWF', 'LWF', 'FW'],
    minutesPresets: [450, 900, 1350],
    defaultMinutes: 900,
    customMinutesMax: 10000,
    seasons: [
      {
        season: '2025-26',
        label: '2025/26',
        snapshot: { snapshotId: SNAPSHOT_ID, dataAsOf: '2026-05-31', provenance: 'provider-data' },
        available: true,
        reasonCode: 'available',
        reason: 'Discovery can run on 2025/26.',
        tacticalScoring: [],
      },
    ],
  },
  ageBounds: { min: 16, max: 25, defaultMin: 18, defaultMax: 23 },
  candidateLimits: [3, 4, 5],
  briefBounds: { min: 10, max: 300 },
  seasons: [],
  positions: [],
  roles: [],
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data, request_id: 'req-1' }), { status, headers: { 'content-type': 'application/json' } });
}

let bodies: unknown[] = [];

beforeEach(() => {
  bodies = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/api/scouting/catalog')) return json(catalog);
    if (url.includes('/api/scouting/discovery') && init?.method === 'POST') {
      bodies.push(JSON.parse(String(init.body)));
      return json({
        snapshotId: SNAPSHOT_ID,
        season: '2025-26',
        minimumMinutes: 900,
        dataProvenance: 'provider-data',
        candidates: [{ playerId: PLAYER_ID, position: 'AMC', minutes: 1200, age: 22 }],
        exclusions: [{ playerId: 'p-2', code: 'below_minimum_minutes' }],
        abstentions: [],
      });
    }
    return json({}, 404);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DiscoveryPanel />
    </QueryClientProvider>,
  );
}

describe('DiscoveryPanel (position-first)', () => {
  it('requires a position, then sends the default 900-minute floor and shows provider provenance', async () => {
    const user = userEvent.setup();
    renderPanel();
    const find = await screen.findByRole('button', { name: 'Find players' });
    expect(find).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: /Attacking midfielder/ }));
    await user.click(find);

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ snapshotId: SNAPSHOT_ID, season: '2025-26', families: ['AMF'], minutes: 900, evaluationDate: '2026-05-31' });
    expect(await screen.findByText(/Provider data\. Not validated for scoring\./)).toBeInTheDocument();
    expect(screen.getByText(PLAYER_ID)).toBeInTheDocument();
    expect(screen.getByText('AMC')).toBeInTheDocument();
  });
});
