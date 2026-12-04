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
let assessmentBodies: unknown[] = [];
/** The assessment route's answer for the next call: a validated result, or a 503 when the feature is off. */
let assessmentReply: 'validated' | 'disabled' = 'validated';
/** The catalog the next call returns. Tests replace it to cover other snapshots. */
let catalogBody: CatalogResponse = catalog;

beforeEach(() => {
  bodies = [];
  assessmentBodies = [];
  assessmentReply = 'validated';
  catalogBody = catalog;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/api/scouting/catalog')) return json(catalogBody);
    if (url.includes('/api/scouting/discovery/assessments') && init?.method === 'POST') {
      assessmentBodies.push(JSON.parse(String(init.body)));
      if (assessmentReply === 'disabled') {
        return new Response(JSON.stringify({ error: { code: 'discovery_assessment_disabled', message: 'off' }, request_id: 'req-1' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      return json({
        runId: '00000000-0000-4000-8000-0000000000d1',
        engineOutcome: 'candidates_found',
        status: 'validated',
        replayed: false,
        assessment: {
          verdict: 'candidates_found',
          candidates: [{ playerId: PLAYER_ID, rank: 1, fitScore: null, summary: 'Stored summary.', claims: [], }],
          limitations: [],
          methodologyRefs: [],
          comparisons: [],
        },
        reasons: [],
      });
    }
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

  it('runs the AI assessment only on click, sends the brief, and shows the stored result once', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('checkbox', { name: /Attacking midfielder/ }));
    await user.type(screen.getByLabelText('Scouting brief (for the AI assessment)'), 'Creative forward for the half-spaces');
    expect(assessmentBodies).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Run AI assessment' }));

    expect(await screen.findByText('AI assessment stored.')).toBeInTheDocument();
    expect(screen.getByText('Stored summary.')).toBeInTheDocument();
    expect(assessmentBodies).toHaveLength(1);
    expect(assessmentBodies[0]).toMatchObject({
      brief: 'Creative forward for the half-spaces',
      discovery: { families: ['AMF'], minutes: 900, snapshotId: SNAPSHOT_ID },
    });
    // The assessment is a separate action: it does not fire the discovery list request on its own.
    expect(bodies).toHaveLength(0);
  });

  it('keeps the assessment button disabled until a position is chosen', async () => {
    renderPanel();
    expect(await screen.findByRole('button', { name: 'Run AI assessment' })).toBeDisabled();
  });

  it('defaults to provider data, shows its source and date, and shows no synthetic banner', async () => {
    renderPanel();
    expect(await screen.findByText('Provider data (not validated for scoring)')).toBeInTheDocument();
    expect(screen.getByText('2026-05-31')).toBeInTheDocument();
    expect(screen.queryByText(/Synthetic demo data — not real player statistics/)).not.toBeInTheDocument();
  });

  it('shows the synthetic banner only when the selected snapshot is synthetic', async () => {
    catalogBody = {
      ...catalog,
      discovery: {
        ...catalog.discovery,
        seasons: [{ ...catalog.discovery.seasons[0]!, season: '2024-25', label: '2024/25', snapshot: { snapshotId: SNAPSHOT_ID, dataAsOf: '2025-05-31', provenance: 'synthetic-fixture' } }],
      },
    };
    renderPanel();
    expect(await screen.findByText(/Synthetic demo data — not real player statistics/)).toBeInTheDocument();
    expect(screen.getByText('Synthetic demo data')).toBeInTheDocument();
  });

  it('never falls back to another source: with no available season it sends nothing and says so', async () => {
    const user = userEvent.setup();
    catalogBody = {
      ...catalog,
      discovery: {
        ...catalog.discovery,
        seasons: [{ ...catalog.discovery.seasons[0]!, snapshot: null, available: false, reasonCode: 'no_active_snapshot', reason: 'No active snapshot.' }],
      },
    };
    renderPanel();
    expect(await screen.findByText(/No season has available data for position discovery/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Attacking midfielder/ }));
    await user.click(screen.getByRole('button', { name: 'Find players' }));
    expect(await screen.findByText('Choose a season with available data.')).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
    expect(assessmentBodies).toHaveLength(0);
  });

  it('shows a disabled-feature message and does not retry the paid call', async () => {
    const user = userEvent.setup();
    assessmentReply = 'disabled';
    renderPanel();
    await user.click(await screen.findByRole('checkbox', { name: /Attacking midfielder/ }));
    await user.type(screen.getByLabelText('Scouting brief (for the AI assessment)'), 'Creative forward for the half-spaces');
    await user.click(screen.getByRole('button', { name: 'Run AI assessment' }));

    expect(await screen.findByText('AI assessment is not enabled on this server.')).toBeInTheDocument();
    expect(assessmentBodies).toHaveLength(1);
  });
});
