import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route, test } from '@playwright/test';

/**
 * Discover-to-shortlist journey. The API is stubbed at the network layer, so these tests never reach the database or
 * a model: no paid inference is made. Real-model browser verification is a separate, owner-approved step.
 */

// Must match VITE_API_BASE_URL in playwright.config.ts: the dev server points at the no-cost harness.
const API = 'http://localhost:3100';
// Must match the web origin the config serves (playwright.config.ts). Stubbed CORS answers echo this exact origin.
const APP = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://localhost:5173';
const SNAPSHOT_ID = '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e70';
const RUN_ID = '9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e';
const PLAYER_IDS = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
];
const BRIEF = 'A quick inside forward who creates chances.';
const CHUNK_ID = 'a'.repeat(64);

const catalog = {
  // Required by the strict catalog contract. No position-discovery season here: these tests use the tactical mode.
  discovery: {
    families: ['GK', 'CB', 'FB', 'DMF', 'CMF', 'AMF', 'RWF', 'LWF', 'FW'],
    minutesPresets: [450, 900, 1350],
    defaultMinutes: 900,
    customMinutesMax: 10000,
    seasons: [],
  },
  ageBounds: { min: 16, max: 25, defaultMin: 18, defaultMax: 23 },
  candidateLimits: [3, 4, 5],
  briefBounds: { min: 10, max: 300 },
  seasons: [
    {
      code: '2025-26',
      label: '2025/26',
      snapshot: { snapshotId: SNAPSHOT_ID, dataAsOf: '2026-05-31', provenance: 'synthetic' },
    },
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
      metrics: [
        { key: 'goals_per90', label: 'Goals per 90', direction: 'higher', weight: 1 },
        { key: 'passes_per90', label: 'Passes per 90', direction: 'higher', weight: 1 },
      ],
      availability: [{ season: '2025-26', available: true, reasonCode: 'available', reason: 'Available for 2025/26.' }],
    },
  ],
};

function runSummary(overrides: Record<string, unknown> = {}) {
  return {
    runId: RUN_ID,
    snapshotId: SNAPSHOT_ID,
    season: '2025-26',
    criteria: { ageMin: 18, ageMax: 23, minMinutes: null, limit: 3, brief: BRIEF },
    roleId: 'inside-forward',
    evaluationDate: '2026-05-31',
    runStatus: 'running',
    scoutingOutcome: null,
    createdAt: new Date().toISOString(),
    completedAt: null,
    ...overrides,
  };
}

/** A full RunStatus as the API returns it. The read contract is strict, so every field must be present. */
function runStatus(run: Record<string, unknown>, assessmentState: string, assessment: unknown = null) {
  return {
    run,
    assessmentState,
    measuredComparisons: [],
    assessment:
      assessment === null ? null : { legacy: false, currentRuleFindings: [], ...(assessment as Record<string, unknown>) },
  };
}

const completedRun = runSummary({
  runStatus: 'completed',
  scoutingOutcome: 'candidates_found',
  completedAt: new Date().toISOString(),
});

const candidates = PLAYER_IDS.map((playerId, index) => ({
  rank: index + 1,
  playerId,
  displayName: ['Alex Morgan', 'Sam Reyes', 'Jordan Kim'][index],
  age: 19 + index,
  position: 'FWD',
  teamName: ['Synthetic FC', 'Demo United', 'Test Town'][index],
  minutesPlayed: 1200 + index * 100,
  fitScore: [82.4, 77.1, 71.05][index],
  evidence: [],
  coverage: {
    metricKeys: ['goals_per90', 'passes_per90'],
    peerCounts: [
      { metricKey: 'goals_per90', peerCount: 24 },
      { metricKey: 'passes_per90', peerCount: 26 },
    ],
  },
}));

/** Candidates with engine evidence for the Dossier and Compare journeys. Each metric is on one basis and population. */
const METRICS = [
  { key: 'goals_per90', label: 'Goals per 90', direction: 'higher' },
  { key: 'passes_per90', label: 'Passes per 90', direction: 'higher' },
  { key: 'tackles_per90', label: 'Tackles per 90', direction: 'higher' },
] as const;

function evidenceFor(playerId: string, index: number) {
  return METRICS.map((metric, metricIndex) => ({
    type: 'player_stat',
    playerId,
    season: '2025-26',
    position: 'FWD',
    metricKey: metric.key,
    normalization: 'per90',
    rawValue: 0.4 + index * 0.1 + metricIndex * 0.05,
    normalizedValue: 0.4 + index * 0.1 + metricIndex * 0.05,
    sourceRecordId: `src-${index}-${metric.key}`,
    minutesSourceRecordId: `min-${index}`,
    minutesPlayed: 1200 + index * 100,
    direction: metric.direction,
    percentile: 40 + index * 15 + metricIndex * 5,
    peerCount: 24,
  }));
}

const richCandidates = candidates.map((candidate, index) => ({
  ...candidate,
  evidence: evidenceFor(candidate.playerId, index),
}));

const validatedAssessment = {
  status: 'validated',
  modelId: 'test-model',
  methodologyKbVersion: 'kb-1',
  toolCallCount: 2,
  createdAt: new Date().toISOString(),
  reasons: [],
  assessment: {
    verdict: 'candidates_found',
    candidates: PLAYER_IDS.map((playerId, index) => ({
      playerId,
      rank: index + 1,
      fitScore: candidates[index]?.fitScore ?? null,
      summary: `Summary for candidate ${index + 1}, written from the measured values.`,
      claims: [{ metricKey: 'goals_per90', value: 0.52, sourceRecordId: `rec-${index}` }],
    })),
    limitations: ['Synthetic demo data; results are for testing only.'],
    methodologyRefs: [
      {
        chunkId: CHUNK_ID,
        documentId: 'doc-1',
        documentVersion: '2',
        heading: 'Per-90 normalisation',
        sourceUrls: [],
        usageRights: 'internal',
      },
    ],
  },
};

const abstainedAssessment = {
  status: 'abstained',
  modelId: 'test-model',
  methodologyKbVersion: 'kb-1',
  toolCallCount: 1,
  createdAt: new Date().toISOString(),
  assessment: null,
  reasons: [{ code: 'insufficient_evidence', message: 'The measured evidence was below the requirement.' }],
};

interface ApiState {
  posts: Record<string, unknown>[];
  /** Status responses in order; the last one repeats. */
  statuses: unknown[];
  /** When set, the first POST is dropped at the network layer, but the run is recorded as created. */
  dropFirstPost?: boolean;
  statusHttp?: number;
  visibleRun?: boolean;
  candidatesOverride?: unknown[];
  /** Saved candidates. The stub mutates this list the way the API does. */
  watchlist?: Record<string, unknown>[];
  /** When true, earlier investigations are listed without any submission in this session. */
  historyRuns?: boolean;
}

async function fulfillJson(route: Route, status: number, data: unknown) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    headers: {
      'Access-Control-Allow-Origin': APP,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    },
    body: JSON.stringify({ data, request_id: 'req-e2e' }),
  });
}

async function installApi(page: Page, state: ApiState) {
  let statusIndex = 0;
  let droppedOnce = false;

  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();

    if (method === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': APP,
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Headers': 'content-type',
          'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        },
      });
      return;
    }

    if (url.pathname === '/api/auth/get-session') {
      // Better Auth returns its own body shape, not the {data, request_id} API envelope.
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Credentials': 'true' },
        body: JSON.stringify({
        session: { id: 's1', userId: 'u1', token: 'redacted', expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
        user: {
          id: 'u1',
          name: 'Scout',
          email: 'scout@example.test',
          emailVerified: true,
          image: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        }),
      });
      return;
    }

    if (url.pathname === '/api/scouting/catalog') {
      await fulfillJson(route, 200, catalog);
      return;
    }

    if (url.pathname.startsWith('/api/watchlist')) {
      const entries = (state.watchlist ??= []);
      const entryPath = /^\/api\/watchlist\/([0-9a-f-]{36})$/.exec(url.pathname);
      if (url.pathname === '/api/watchlist' && method === 'GET') {
        await fulfillJson(route, 200, { entries, total: entries.length, limit: 20, offset: 0 });
        return;
      }
      if (url.pathname === '/api/watchlist' && method === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as { runId: string; playerId: string };
        const existing = entries.find((e) => e['playerId'] === body.playerId && e['runId'] === body.runId);
        if (existing) {
          await fulfillJson(route, 200, existing);
          return;
        }
        const entry = {
          entryId: `e0000000-0000-4000-8000-${String(entries.length + 1).padStart(12, '0')}`,
          runId: body.runId,
          playerId: body.playerId,
          roleId: completedRun.roleId,
          snapshotId: SNAPSHOT_ID,
          snapshotAsOf: '2026-05-31',
          note: null,
          savedAt: new Date().toISOString(),
        };
        entries.push(entry);
        await fulfillJson(route, 201, entry);
        return;
      }
      if (entryPath && method === 'PATCH') {
        const body = JSON.parse(request.postData() ?? '{}') as { note: string | null };
        const entry = entries.find((e) => e['entryId'] === entryPath[1]);
        if (!entry) {
          await fulfillJson(route, 404, { error: { code: 'watchlist_entry_not_found', message: 'x' }, request_id: 'r' });
          return;
        }
        entry['note'] = body.note;
        await fulfillJson(route, 200, entry);
        return;
      }
      if (entryPath && method === 'DELETE') {
        const index = entries.findIndex((e) => e['entryId'] === entryPath[1]);
        if (index >= 0) entries.splice(index, 1);
        await route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Credentials': 'true' } });
        return;
      }
    }

    if (url.pathname === '/api/scouting/runs' && method === 'GET') {
      // A run appears in the list once a submission has reached the server, as it would in production.
      const list = state.posts.length > 0 ? [runSummary()] : state.historyRuns === true ? [completedRun] : [];
      await fulfillJson(route, 200, list);
      return;
    }

    if (url.pathname === '/api/scouting/runs' && method === 'POST') {
      state.posts.push(JSON.parse(request.postData() ?? '{}') as Record<string, unknown>);
      if (state.dropFirstPost && !droppedOnce) {
        droppedOnce = true;
        await route.abort('connectionreset');
        return;
      }
      await fulfillJson(route, 202, { runId: RUN_ID, status: 'accepted', statusUrl: `/api/scouting/runs/${RUN_ID}` });
      return;
    }

    if (url.pathname === `/api/scouting/runs/${RUN_ID}` && method === 'GET') {
      if (state.statusHttp !== undefined) {
        await fulfillJson(route, state.statusHttp, { code: 'x' });
        return;
      }
      if (state.visibleRun === false) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Credentials': 'true' },
          body: JSON.stringify({ error: { code: 'run_not_found', message: 'no run' }, request_id: 'r' }),
        });
        return;
      }
      const payload = state.statuses[Math.min(statusIndex, state.statuses.length - 1)];
      statusIndex += 1;
      await fulfillJson(route, 200, payload);
      return;
    }

    if (url.pathname === `/api/scouting/runs/${RUN_ID}/candidates`) {
      await fulfillJson(route, 200, state.candidatesOverride ?? candidates);
      return;
    }

    const dossierMatch = new RegExp(`^/api/scouting/runs/${RUN_ID}/players/([0-9a-f-]{36})$`).exec(url.pathname);
    if (dossierMatch && method === 'GET') {
      // Read-only: the stub records no POST and no assessment write, mirroring the API guarantee.
      const pool = state.candidatesOverride ?? candidates;
      const candidate = pool.find((c) => (c as { playerId: string }).playerId === dossierMatch[1]) as
        | (typeof candidates)[number]
        | undefined;
      if (!candidate) {
        await fulfillJson(route, 404, { error: { code: 'not_found', message: 'resource not found' }, request_id: 'r' });
        return;
      }
      await fulfillJson(route, 200, {
        run: completedRun,
        candidate,
        historicalSeasons: [
          { seasonCode: '2025-26', snapshotId: SNAPSHOT_ID, teamName: candidate.teamName, positionGroup: 'FWD', minutes: candidate.minutesPlayed },
        ],
      });
      return;
    }

    await fulfillJson(route, 404, {});
  });
}

async function signIn(page: Page, state: ApiState) {
  await installApi(page, state);
}

test.describe('Discover', () => {
  test('is built from the catalog and keeps Run disabled until the brief is valid', async ({ page }) => {
    await signIn(page, { posts: [], statuses: [] });
    await page.goto('/discover');
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();

    await expect(page.getByRole('heading', { name: 'Discover talent.' })).toBeVisible();
    await expect(page.getByText('Synthetic demo data — not real player statistics.')).toBeVisible();
    await expect(page.getByRole('option', { name: 'Inside forward' })).toBeAttached();
    // The league is fixed context for this demo: shown as text, not offered as a choice.
    await expect(page.getByText('Premier League', { exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: /Premier League/ })).toHaveCount(0);

    const run = page.getByRole('button', { name: 'Run scouting' });
    await expect(run).toBeDisabled();
    await page.getByLabel('Scouting brief').fill(BRIEF);
    await expect(run).toBeEnabled();
  });

  test('a double click submits exactly once and opens the run', async ({ page }) => {
    const state: ApiState = { posts: [], statuses: [runStatus(completedRun, 'stored', validatedAssessment)] };
    await signIn(page, state);
    await page.goto('/discover');
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();

    await page.getByLabel('Scouting brief').fill(BRIEF);
    await page.getByRole('button', { name: 'Run scouting' }).dblclick();

    await expect(page).toHaveURL(new RegExp(`/scouting/${RUN_ID}$`));
    expect(state.posts).toHaveLength(1);
    expect(state.posts[0]?.['idempotencyKey']).toEqual(expect.any(String));
  });

  test('a dropped response recovers the existing run instead of creating another', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
      dropFirstPost: true,
    };
    await signIn(page, state);
    await page.goto('/discover');
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();

    await page.getByLabel('Scouting brief').fill(BRIEF);
    await page.getByRole('button', { name: 'Run scouting' }).click();

    await expect(page).toHaveURL(new RegExp(`/scouting/${RUN_ID}$`));
    expect(state.posts).toHaveLength(1);
  });
});

test.describe('Shortlist', () => {
  test('polls a running investigation, then shows the ranked shortlist and a separate assessment', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [
        runStatus(runSummary({ runStatus: 'running' }), 'pending'),
        runStatus(completedRun, 'stored', validatedAssessment),
      ],
    };
    await signIn(page, state);
    await page.goto(`/scouting/${RUN_ID}`);

    await expect(page.getByRole('progressbar', { name: 'Investigation in progress' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Inside forward' })).toBeVisible();

    const table = page.getByRole('table', { name: 'Ranked candidates with measured facts' });
    await expect(table).toBeVisible();
    await expect(table.getByRole('row')).toHaveCount(4);
    await expect(table.getByRole('link', { name: 'Alex Morgan' })).toBeVisible();
    await expect(table.getByText('82.40')).toBeVisible();

    const assessment = page.getByRole('region', { name: 'AI assessment' });
    await expect(assessment.getByText('Interpretation written from the measured results above')).toBeVisible();
    // Each candidate cites the same metric, so there are three matches; checking the first is enough here.
    await expect(assessment.getByText('Goals per 90: 0.52').first()).toBeVisible();
    await expect(assessment.getByText('Synthetic demo data; results are for testing only.')).toBeVisible();
  });

  test('keeps execution, scouting outcome and assessment state as separate fields', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(runSummary({ runStatus: 'completed', scoutingOutcome: 'insufficient_evidence' }), 'stored', abstainedAssessment)],
      candidatesOverride: [],
    };
    await signIn(page, state);
    await page.goto(`/scouting/${RUN_ID}`);

    const summary = page.getByRole('status').filter({ hasText: 'Investigation' });
    await expect(summary.getByText('Completed')).toBeVisible();
    await expect(summary.getByText('Insufficient evidence')).toBeVisible();
    await expect(summary.getByText('Stored, no claim made')).toBeVisible();
  });

  test('explains insufficient evidence as a genuine result, not an error', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(runSummary({ runStatus: 'completed', scoutingOutcome: 'insufficient_evidence' }), 'stored', abstainedAssessment)],
      candidatesOverride: [],
    };
    await signIn(page, state);
    await page.goto(`/scouting/${RUN_ID}`);

    await expect(page.getByText('No candidate met the evidence requirements for this role.')).toBeVisible();
    await expect(page.getByText('The measured evidence was below the requirement.')).toBeVisible();
  });

  test('reloading a run resumes it from the run id', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
    };
    await signIn(page, state);
    await page.goto(`/scouting/${RUN_ID}`);
    await expect(page.getByRole('table', { name: 'Ranked candidates with measured facts' })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('table', { name: 'Ranked candidates with measured facts' })).toBeVisible();
  });

  test('an expired session asks the person to sign in again, without exposing details', async ({ page }) => {
    await signIn(page, { posts: [], statuses: [], statusHttp: 401 });
    await page.goto(`/scouting/${RUN_ID}`);

    await expect(page.getByText('Your session has ended. Sign in again to see this investigation.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in again' })).toBeVisible();
  });

  test('a run owned by someone else is shown as not available, the same as a missing run', async ({ page }) => {
    await signIn(page, { posts: [], statuses: [], visibleRun: false });
    await page.goto(`/scouting/${RUN_ID}`);

    await expect(page.getByText('This investigation is not available to your account.')).toBeVisible();
  });

  test('a shortlist has no horizontal page scroll on a phone-width screen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, { posts: [], statuses: [runStatus(completedRun, 'stored', validatedAssessment)] });
    await page.goto(`/scouting/${RUN_ID}`);
    // Phone width shows compact cards; the desktop table is hidden.
    await expect(page.getByRole('list', { name: 'Ranked candidates with measured facts' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Ranked candidates with measured facts' })).toBeHidden();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('the completed shortlist has no WCAG 2.2 AA violations', async ({ page }) => {
    await signIn(page, { posts: [], statuses: [runStatus(completedRun, 'stored', validatedAssessment)] });
    await page.goto(`/scouting/${RUN_ID}`);
    await expect(page.getByRole('table', { name: 'Ranked candidates with measured facts' })).toBeVisible();

    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
    expect(results.violations).toEqual([]);
  });
});

test.describe('Dossier and Compare', () => {
  const [ALEX, SAM, JORDAN] = PLAYER_IDS as [string, string, string];

  test('shortlist selection is kept in the URL and feeds Compare, with at most three players', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
      candidatesOverride: richCandidates,
    };
    await signIn(page, state);
    await page.goto(`/scouting/${RUN_ID}`);

    const table = page.getByRole('table', { name: 'Ranked candidates with measured facts' });
    await table.getByRole('row').nth(1).getByRole('checkbox').check();
    await table.getByRole('row').nth(2).getByRole('checkbox').check();
    await table.getByRole('row').nth(3).getByRole('checkbox').check();
    await expect(page).toHaveURL(new RegExp(`selected=${ALEX}%2C${SAM}%2C${JORDAN}|selected=${ALEX},${SAM},${JORDAN}`));
    await expect(page.getByText('3 of 3 selected for comparison.')).toBeVisible();

    await page.getByRole('link', { name: 'Compare selected' }).click();
    await expect(page).toHaveURL(/\/compare\?/);
    await expect(page.getByRole('heading', { name: 'Compare', level: 1 })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Measured values for the selected players' })).toBeVisible();
    expect(state.posts).toHaveLength(0);
  });

  test('Compare draws the radar and keeps the exact values in the table', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
      candidatesOverride: richCandidates,
    };
    await signIn(page, state);
    await page.goto(`/compare?runId=${RUN_ID}&players=${ALEX},${SAM}`);

    const radar = page.getByRole('img', { name: 'Percentile profile of the selected players' });
    await expect(radar).toBeVisible();
    await expect(radar.locator('polygon:not([fill="none"])')).toHaveCount(2);
    const table = page.getByRole('table', { name: 'Measured values for the selected players' });
    await expect(table.getByRole('rowheader', { name: 'Goals per 90' })).toBeVisible();
    await expect(table.getByText('0.40', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Alex Morgan' }).first()).toHaveAttribute('href', new RegExp(`/players/${ALEX}`));
    await page.screenshot({ path: test.info().outputPath('compare-radar.png'), fullPage: true });
  });

  test('Compare explains a single selection and drops players who are not in the run', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
      candidatesOverride: richCandidates,
    };
    await signIn(page, state);
    await page.goto(`/compare?runId=${RUN_ID}&players=${ALEX},44444444-4444-4444-8444-444444444444`);

    await expect(page.getByText('One selected player is not a candidate of this investigation')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Select at least two players' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Percentile profile of the selected players' })).toHaveCount(0);
  });

  test('Compare without a run asks for a shortlist first', async ({ page }) => {
    await signIn(page, { posts: [], statuses: [] });
    await page.goto('/compare');
    await expect(page.getByText('Choose up to three players in a shortlist')).toBeVisible();
  });

  test('Dossier shows stored facts, the stored assessment for this player and separate history, and makes no model call', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
      candidatesOverride: richCandidates,
    };
    await signIn(page, state);
    await page.goto(`/players/${ALEX}?runId=${RUN_ID}`);

    await expect(page.getByRole('heading', { name: 'Alex Morgan', level: 1 })).toBeVisible();
    const facts = page.getByRole('region', { name: 'Measured facts' });
    await expect(facts.getByRole('row')).toHaveCount(4);
    await expect(facts.getByRole('rowheader', { name: /Goals per 90/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'AI assessment for this player' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Historical seasons' }).getByText('2025/26')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Data notice' })).toBeVisible();
    expect(state.posts).toHaveLength(0);
    await page.screenshot({ path: test.info().outputPath('dossier.png'), fullPage: true });
  });

  test('Dossier for a player who is not in the run shows a not-found state, not a dossier', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
      candidatesOverride: richCandidates,
    };
    await signIn(page, state);
    await page.goto(`/players/44444444-4444-4444-8444-444444444444?runId=${RUN_ID}`);
    await expect(page.getByRole('alert')).toContainText('could not be loaded');
  });

  test('Dossier without a run context explains how to open it', async ({ page }) => {
    await signIn(page, { posts: [], statuses: [] });
    await page.goto(`/players/${ALEX}`);
    await expect(page.getByText('Open a dossier from a shortlist')).toBeVisible();
  });
});

test.describe('Watchlist and History', () => {
  const [ALEX, SAM] = PLAYER_IDS as [string, string];

  test('saves a shortlisted candidate, then edits, removes and reopens it from the Watchlist', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
      candidatesOverride: richCandidates,
      watchlist: [],
    };
    await signIn(page, state);
    await page.goto(`/scouting/${RUN_ID}`);

    await page.getByRole('button', { name: 'Save Alex Morgan' }).click();
    await expect(page.getByRole('button', { name: 'Save Alex Morgan' })).toHaveCount(0);
    await expect(page.getByRole('row').nth(1).getByRole('status')).toHaveText(/^Saved/);
    expect(state.watchlist).toHaveLength(1);

    await page.getByRole('link', { name: 'Watchlist' }).click();
    await expect(page).toHaveURL(/\/watchlist$/);
    await expect(page.getByRole('heading', { name: 'Watchlist', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Alex Morgan' })).toHaveAttribute('href', new RegExp(`/players/${ALEX}`));

    await page.screenshot({ path: test.info().outputPath('watchlist.png'), fullPage: true });
    await page.getByRole('button', { name: 'Add note' }).click();
    await page.getByRole('textbox').fill('Strong in the air.');
    await page.getByRole('button', { name: 'Save note' }).click();
    await expect(page.getByText('Note saved.')).toBeVisible();
    await expect(page.getByText('Strong in the air.')).toBeVisible();

    await page.getByRole('button', { name: 'Remove' }).click();
    const confirm = page.getByRole('group', { name: 'Confirm removal of Alex Morgan' });
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    expect(state.watchlist).toHaveLength(1);
    await page.getByRole('button', { name: 'Remove' }).click();
    await page.getByRole('group', { name: 'Confirm removal of Alex Morgan' }).getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('heading', { name: 'No saved players yet' })).toBeVisible();
    expect(state.watchlist).toHaveLength(0);
    expect(state.posts).toHaveLength(0);
  });

  test('reopens a saved player dossier from the Watchlist and saves another candidate from the dossier', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
      candidatesOverride: richCandidates,
      watchlist: [
        {
          entryId: 'e0000000-0000-4000-8000-000000000001',
          runId: RUN_ID,
          playerId: ALEX,
          roleId: completedRun.roleId,
          snapshotId: SNAPSHOT_ID,
          snapshotAsOf: '2026-05-31',
          note: null,
          savedAt: new Date().toISOString(),
        },
      ],
    };
    await signIn(page, state);
    await page.goto('/watchlist');
    await page.getByRole('link', { name: 'Reopen dossier' }).click();
    await expect(page).toHaveURL(new RegExp(`/players/${ALEX}\\?runId=${RUN_ID}`));
    await expect(page.getByRole('heading', { name: 'Alex Morgan', level: 1 })).toBeVisible();
    // Already saved: the dossier shows the saved state and offers no second save.
    await expect(page.getByText('Saved to watchlist')).toBeVisible();
    await expect(page.getByRole('button', { name: /Save to watchlist/ })).toHaveCount(0);

    await page.goto(`/players/${SAM}?runId=${RUN_ID}`);
    await page.getByRole('button', { name: /Save to watchlist/ }).click();
    await expect(page.getByText('Saved to watchlist')).toBeVisible();
    expect(state.watchlist).toHaveLength(2);
    expect(state.posts).toHaveLength(0);
  });

  test('lists earlier investigations and reopens one read-only, without starting a run', async ({ page }) => {
    const state: ApiState = {
      posts: [],
      statuses: [runStatus(completedRun, 'stored', validatedAssessment)],
      candidatesOverride: richCandidates,
      historyRuns: true,
    };
    await signIn(page, state);
    await page.goto('/scouting');

    await expect(page.getByRole('heading', { name: 'History', level: 1 })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Previous investigations' })).toContainText('Completed');
    await page.screenshot({ path: test.info().outputPath('history.png'), fullPage: true });
    await page.getByRole('link', { name: /^Open/ }).click();
    await expect(page).toHaveURL(new RegExp(`/scouting/${RUN_ID}$`));
    await expect(page.getByRole('table', { name: 'Ranked candidates with measured facts' })).toBeVisible();
    expect(state.posts).toHaveLength(0);
  });
});
