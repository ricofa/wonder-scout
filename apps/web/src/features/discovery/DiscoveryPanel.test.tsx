import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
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

/** A candidate in the shape the API really returns (name, club, and the stored evidence references). */
function candidateRow(overrides: Record<string, unknown> = {}) {
  return {
    playerId: PLAYER_ID,
    displayName: 'Sample Forward',
    teamName: 'Sample FC',
    position: 'AMC',
    minutes: 1200,
    age: 22,
    evidence: {
      positionSourceRecordId: 'rec-position-1',
      dobEvidenceRef: 'dob-ref-1',
      minutes: {
        sourceNamespace: 'provider-test',
        aggregation: { formula: 'sum', aggregationPolicy: 'per-match', calculationVersion: '1', metricVersion: 1 },
        sourceRecordIds: ['match-1', 'match-2'],
        matchRowCount: 2,
      },
    },
    ...overrides,
  };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data, request_id: 'req-1' }), { status, headers: { 'content-type': 'application/json' } });
}

let bodies: unknown[] = [];
let assessmentBodies: unknown[] = [];
/** The assessment route's answer for the next call: a validated result, or a 503 when the feature is off. */
let assessmentReply: 'validated' | 'disabled' = 'validated';
/** The catalog the next call returns. Tests replace it to cover other snapshots. */
let catalogBody: CatalogResponse = catalog;
/** The discovery answer for the next call. Tests replace it to cover other shapes. */
let discoveryBody: unknown = null;

function defaultDiscoveryBody() {
  return {
    snapshotId: SNAPSHOT_ID,
    season: '2025-26',
    minimumMinutes: 900,
    dataProvenance: 'provider-data',
    candidates: [candidateRow()],
    exclusions: [{ playerId: 'p-2', code: 'below_minimum_minutes' }],
    abstentions: [{ playerId: 'p-3', outcome: 'insufficient_evidence', code: 'dob_unverified', metricKey: null, detail: 'no dob' }],
  };
}

beforeEach(() => {
  bodies = [];
  assessmentBodies = [];
  assessmentReply = 'validated';
  catalogBody = catalog;
  discoveryBody = null;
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
          candidates: [{ playerId: PLAYER_ID, rank: 1, fitScore: null, summary: 'Stored summary.', claims: [] }],
          limitations: [],
          methodologyRefs: [],
          comparisons: [],
        },
        reasons: [],
      });
    }
    if (url.includes('/api/scouting/discovery') && init?.method === 'POST') {
      bodies.push(JSON.parse(String(init.body)));
      return json(discoveryBody ?? defaultDiscoveryBody());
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

/** Toggles a pitch position. Each pitch button's name starts with its code and includes the position word. */
async function pickPosition(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(await screen.findByRole('button', { name }));
}

describe('DiscoveryPanel (position-first)', () => {
  it('requires a position, then sends the default 900-minute floor and shows provider provenance', async () => {
    const user = userEvent.setup();
    renderPanel();
    const find = await screen.findByRole('button', { name: 'Find players' });
    expect(find).toBeDisabled();

    await pickPosition(user, /Attacking midfielder/);
    await user.click(find);

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ snapshotId: SNAPSHOT_ID, season: '2025-26', families: ['AMF'], minutes: 900, evaluationDate: '2026-05-31' });
    expect(await screen.findByText(/Provider data\. Not validated for scoring\./)).toBeInTheDocument();
  });

  it('shows the canonical name, club, position, age and minutes of each valid candidate', async () => {
    const user = userEvent.setup();
    renderPanel();
    await pickPosition(user, /Attacking midfielder/);
    await user.click(screen.getByRole('button', { name: 'Find players' }));

    const row = (await screen.findByText('Sample Forward')).closest('tr');
    expect(row).not.toBeNull();
    const cells = within(row!);
    expect(cells.getByText('Sample FC')).toBeInTheDocument();
    expect(cells.getByText('AMC')).toBeInTheDocument();
    expect(cells.getByText('22')).toBeInTheDocument();
    expect(cells.getByText('1200')).toBeInTheDocument();
    // The raw player identifier is not shown in the results table; it stays in the technical details.
    expect(within(screen.getByRole('table')).queryByText(PLAYER_ID)).not.toBeInTheDocument();
  });

  it('explains excluded and unverified players in plain words, not as raw codes', async () => {
    const user = userEvent.setup();
    renderPanel();
    await pickPosition(user, /Attacking midfielder/);
    await user.click(screen.getByRole('button', { name: 'Find players' }));

    expect(await screen.findByText(/Date of birth is not verified, so age cannot be checked\./)).toBeInTheDocument();
    expect(screen.getByText(/below the minimum minutes/)).toBeInTheDocument();
  });

  it('shows a clear message when the response does not match the contract, instead of a generic failure', async () => {
    const user = userEvent.setup();
    discoveryBody = { ...defaultDiscoveryBody(), candidates: [{ playerId: PLAYER_ID, position: 'AMC', minutes: 1, age: 20, unexpected: true }] };
    renderPanel();
    await pickPosition(user, /Attacking midfielder/);
    await user.click(screen.getByRole('button', { name: 'Find players' }));

    expect(await screen.findByText(/did not match the expected format/)).toBeInTheDocument();
    expect(screen.queryByText('Discovery could not run. Check the criteria and try again.')).not.toBeInTheDocument();
  });

  it('runs the AI assessment only on click, sends the brief and the default 3-candidate limit, and shows the stored result once', async () => {
    const user = userEvent.setup();
    renderPanel();
    await pickPosition(user, /Attacking midfielder/);
    await user.type(screen.getByLabelText('Scouting brief'), 'Creative forward for the half-spaces');
    expect(assessmentBodies).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Run AI assessment' }));

    expect(await screen.findByText('AI assessment stored.')).toBeInTheDocument();
    expect(screen.getByText('Stored summary.')).toBeInTheDocument();
    expect(assessmentBodies).toHaveLength(1);
    expect(assessmentBodies[0]).toMatchObject({
      brief: 'Creative forward for the half-spaces',
      candidateLimit: 3,
      discovery: { families: ['AMF'], minutes: 900, snapshotId: SNAPSHOT_ID },
    });
    // The assessment is a separate action: it does not fire the discovery list request on its own.
    expect(bodies).toHaveLength(0);
  });

  it('sends a 5-candidate limit when the user chooses 5, and never changes the discovery request', async () => {
    const user = userEvent.setup();
    renderPanel();
    await pickPosition(user, /Attacking midfielder/);
    await user.type(screen.getByLabelText('Scouting brief'), 'Creative forward for the half-spaces');
    await user.click(screen.getByRole('radio', { name: '5' }));
    await user.click(screen.getByRole('button', { name: 'Run AI assessment' }));

    await waitFor(() => expect(assessmentBodies).toHaveLength(1));
    expect(assessmentBodies[0]).toMatchObject({ candidateLimit: 5 });
  });

  it('keeps the assessment button disabled until a position is chosen', async () => {
    renderPanel();
    expect(await screen.findByRole('button', { name: 'Run AI assessment' })).toBeDisabled();
  });

  it('exposes position and minutes as pressed or checked controls, not native checkboxes or radios', async () => {
    const user = userEvent.setup();
    renderPanel();
    const forward = await screen.findByRole('button', { name: /Forward/ });
    expect(forward).toHaveAttribute('aria-pressed', 'false');
    await user.click(forward);
    expect(forward).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('radio', { name: /900 · default/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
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
    await pickPosition(user, /Attacking midfielder/);
    await user.click(screen.getByRole('button', { name: 'Find players' }));
    expect(await screen.findByText('Choose a season with available data.')).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
    expect(assessmentBodies).toHaveLength(0);
  });

  it('shows a disabled-feature message and does not retry the paid call', async () => {
    const user = userEvent.setup();
    assessmentReply = 'disabled';
    renderPanel();
    await pickPosition(user, /Attacking midfielder/);
    await user.type(screen.getByLabelText('Scouting brief'), 'Creative forward for the half-spaces');
    await user.click(screen.getByRole('button', { name: 'Run AI assessment' }));

    expect(await screen.findByText('AI assessment is not enabled on this server.')).toBeInTheDocument();
    expect(assessmentBodies).toHaveLength(1);
  });
});
