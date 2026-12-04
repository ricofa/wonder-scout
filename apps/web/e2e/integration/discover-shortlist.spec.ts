import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page, test } from '@playwright/test';

/**
 * Browser-to-API integration against the no-cost harness on port 3100: the real Hono app, Better Auth, the isolated
 * `_test` database, the deterministic engine, the Anvia workflow, and ScriptedModel as the Agent.
 *
 * Nothing here mocks an application API response. The one exception is the lost-response test, which forwards the
 * submission to the real API and then drops the reply, to simulate a network interruption. The run is persisted by the
 * real server, and the test checks that recovery does not create another run or call the model again.
 *
 * Every test reads the harness counters before and after, so the expected number of runs and scripted model calls is
 * checked, not assumed. A run is two scripted model calls. An insufficient-evidence run makes none.
 */

const APP = 'http://localhost:5174';
const API = 'http://localhost:3100';
const HARNESS_STATS = 'http://127.0.0.1:3100/__harness/stats';
const ROLE_PLAYMAKER = 'Advanced playmaker';
const ROLE_FORWARD = 'Inside forward';
const CALLS_PER_RUN = 2;

interface HarnessStats {
  modelCalls: number;
  runCount: number;
  agent: string;
}

async function harnessStats(): Promise<HarnessStats> {
  const response = await fetch(HARNESS_STATS);
  if (!response.ok) throw new Error(`harness counters unavailable (${response.status}); start the harness on port 3100`);
  const stats = (await response.json()) as HarnessStats;
  if (stats.agent !== 'ScriptedModel') throw new Error('refusing to run: the harness agent is not ScriptedModel');
  return stats;
}

/**
 * The shortlist can show the engine's candidates before the scripted assessment has made its model calls, so the
 * counters are read only once the expected calls have landed. A timeout here means the calls never arrived.
 */
async function settledStats(before: HarnessStats, expectedCalls: number): Promise<HarnessStats> {
  const deadline = Date.now() + 60_000;
  let stats = await harnessStats();
  while (stats.modelCalls - before.modelCalls < expectedCalls && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    stats = await harnessStats();
  }
  return stats;
}

function newAccount() {
  const id = randomUUID().slice(0, 8);
  return {
    name: `Integration ${id}`,
    email: `integration-${Date.now()}-${id}@example.test`,
    password: `Aa1-${randomUUID()}`,
  };
}

type Account = ReturnType<typeof newAccount>;

async function registerThroughUi(page: Page, account: Account) {
  await page.goto(`${APP}/register`);
  await page.getByLabel('Name').fill(account.name);
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/discover$/);
}

async function signInThroughUi(page: Page, account: Account) {
  await page.goto(`${APP}/login`);
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/discover$/);
}

async function catalogSnapshot(request: APIRequestContext) {
  const response = await request.get(`${API}/api/scouting/catalog`);
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { data: { seasons: { code: string; snapshot: { snapshotId: string } | null }[] } };
  const season = body.data.seasons.find((s) => s.code === '2025-26');
  expect(season?.snapshot, 'the catalog offers a 2025/26 snapshot').not.toBeNull();
  return season!.snapshot!.snapshotId;
}

async function submitPayload(request: APIRequestContext, overrides: Record<string, unknown>) {
  const snapshotId = await catalogSnapshot(request);
  return {
    snapshotId,
    season: '2025-26',
    roleId: 'advanced-playmaker',
    evaluationDate: '2026-06-01',
    ageMin: 18,
    ageMax: 23,
    limit: 3,
    brief: `Integration brief ${randomUUID().slice(0, 8)} for a creative playmaker.`,
    idempotencyKey: randomUUID(),
    ...overrides,
  };
}

async function postRun(request: APIRequestContext, payload: Record<string, unknown>) {
  return request.post(`${API}/api/scouting/runs`, {
    headers: { origin: APP, 'content-type': 'application/json' },
    data: payload,
  });
}

function runIdFrom(url: string) {
  const match = /\/scouting\/([0-9a-f-]{36})$/.exec(url);
  if (!match) throw new Error(`not a shortlist URL: ${url}`);
  return match[1]!;
}

/** Fills the Discover form through the UI and submits it, returning the run id from the resulting URL. */
async function runFromDiscover(page: Page, role: string, brief: string) {
  await page.getByLabel('Role').selectOption({ label: role });
  await page.getByLabel('Scouting brief').fill(brief);
  await page.getByRole('button', { name: 'Run scouting' }).click();
  await expect(page).toHaveURL(/\/scouting\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  return runIdFrom(page.url());
}

function table(page: Page) {
  return page.getByRole('table', { name: 'Ranked candidates with measured facts' });
}

test.describe.configure({ mode: 'serial' });

test.describe('Discover with the actual catalog', () => {
  test('offers only the roles and seasons the server supports, with thresholds from the server', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();

    const role = page.getByLabel('Role');
    await expect(role.getByRole('option', { name: ROLE_PLAYMAKER })).toBeEnabled();
    await expect(role.getByRole('option', { name: ROLE_FORWARD })).toBeEnabled();

    const season = page.getByLabel('Season');
    await expect(season.getByRole('option', { name: '2025/26' })).toBeEnabled();
    await expect(season.getByRole('option', { name: '2026/27 (no data)' })).toBeDisabled();

    const aside = page.getByRole('complementary');
    await expect(aside.getByText('Minimum minutes')).toBeVisible();
    await expect(aside.getByText('900', { exact: true })).toBeVisible();
    await expect(aside.getByText('Comparable players needed per metric')).toBeVisible();
    await expect(aside.getByText('20', { exact: true })).toBeVisible();

    await expect(page.getByRole('button', { name: 'Run scouting' })).toBeDisabled();
  });
});

test.describe('Investigation lifecycle against the harness', () => {
  let owner: Account;
  let runId: string;

  test('a completed investigation shows persisted candidates, measured evidence and a validated assessment', async ({ page }) => {
    owner = newAccount();
    await registerThroughUi(page, owner);
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();

    const before = await harnessStats();
    runId = await runFromDiscover(page, ROLE_PLAYMAKER, 'Integration: creative playmakers who create chances for teammates.');

    await expect(table(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('region', { name: 'AI assessment' }).getByText('Measured values cited').first()).toBeVisible({
      timeout: 60_000,
    });
    const after = await settledStats(before, CALLS_PER_RUN);
    expect(after.runCount - before.runCount, 'one run persisted').toBe(1);
    expect(after.modelCalls - before.modelCalls, 'one run makes its scripted model calls').toBe(CALLS_PER_RUN);

    const candidates = (await (await page.request.get(`${API}/api/scouting/runs/${runId}/candidates`)).json()) as {
      data: { displayName: string; fitScore: number | null }[];
    };
    expect(candidates.data).toHaveLength(3);
    await expect(table(page).getByRole('row')).toHaveCount(4);
    for (const candidate of candidates.data) {
      await expect(table(page).getByText(candidate.displayName, { exact: true })).toBeVisible();
      if (candidate.fitScore !== null) {
        await expect(table(page).getByText(candidate.fitScore.toFixed(2), { exact: true }).first()).toBeVisible();
      }
    }

    const assessmentBody = (await (await page.request.get(`${API}/api/scouting/runs/${runId}/assessment`)).json()) as {
      data: { status: string; assessment: { limitations: string[]; methodologyRefs: { heading: string }[] } | null };
    };
    expect(assessmentBody.data.status).toBe('validated');
    const assessment = page.getByRole('region', { name: 'AI assessment' });
    await expect(assessment.getByText('Measured values cited').first()).toBeVisible();
    const limitation = assessmentBody.data.assessment!.limitations[0]!;
    await expect(assessment.getByText(limitation, { exact: true })).toBeVisible();
    const reference = assessmentBody.data.assessment!.methodologyRefs[0]!.heading;
    await expect(assessment.getByText(reference, { exact: false }).first()).toBeVisible();
  });

  test('reloading the page recovers the same investigation without another run or model call', async ({ page }) => {
    await signInThroughUi(page, owner);
    await page.goto(`${APP}/scouting/${runId}`);

    const before = await harnessStats();
    await expect(table(page)).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await expect(table(page)).toBeVisible({ timeout: 30_000 });
    const after = await harnessStats();
    expect(after.runCount).toBe(before.runCount);
    expect(after.modelCalls).toBe(before.modelCalls);
  });
});

test.describe('Duplicate submission and recovery', () => {
  test('a double click on Run scouting creates exactly one investigation', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();
    await page.getByLabel('Role').selectOption({ label: ROLE_PLAYMAKER });
    await page.getByLabel('Scouting brief').fill('Integration: double click must not duplicate the run.');

    const before = await harnessStats();
    await page.getByRole('button', { name: 'Run scouting' }).dblclick();
    await expect(page).toHaveURL(/\/scouting\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    await expect(table(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('region', { name: 'AI assessment' }).getByText('Measured values cited').first()).toBeVisible({
      timeout: 60_000,
    });
    const after = await settledStats(before, CALLS_PER_RUN);

    expect(after.runCount - before.runCount).toBe(1);
    expect(after.modelCalls - before.modelCalls).toBe(CALLS_PER_RUN);
  });

  test('a lost submission response recovers the persisted run without a second run or model call', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();
    const brief = `Integration: lost response ${randomUUID().slice(0, 8)} must reuse its own run.`;

    // Fault injection: the request reaches the real API, which persists the run. The reply is then dropped, so the
    // browser sees a network failure exactly as it would for an interrupted connection.
    let dropped = false;
    await page.route(`${API}/api/scouting/runs`, async (route) => {
      if (route.request().method() === 'POST' && !dropped) {
        dropped = true;
        await route.fetch();
        await route.abort('connectionreset');
        return;
      }
      await route.fallback();
    });

    const before = await harnessStats();
    const runId = await runFromDiscover(page, ROLE_PLAYMAKER, brief);
    await expect(table(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('region', { name: 'AI assessment' }).getByText('Measured values cited').first()).toBeVisible({
      timeout: 60_000,
    });
    await page.unroute(`${API}/api/scouting/runs`);
    const after = await settledStats(before, CALLS_PER_RUN);

    expect(dropped, 'the first submission was interrupted after reaching the API').toBe(true);
    expect(after.runCount - before.runCount, 'recovery did not create another run').toBe(1);
    expect(after.modelCalls - before.modelCalls, 'recovery did not call the model again').toBe(CALLS_PER_RUN);

    const listed = (await (await page.request.get(`${API}/api/scouting/runs?limit=50`)).json()) as {
      data: { runId: string; criteria: { brief: string | null } | null }[];
    };
    const matching = listed.data.filter((run) => run.criteria?.brief === brief);
    expect(matching.map((run) => run.runId)).toEqual([runId]);
  });
});

test.describe('Honest outcomes', () => {
  test('insufficient evidence is shown as a genuine result, with the engine reason and no model call', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();
    // The Discover form does not expose a minimum-minutes threshold. This run is created through the API with a value
    // no player can meet, so the engine itself reports insufficient evidence. The page then only displays the result.
    const payload = await submitPayload(page.request, { minMinutes: 9000, brief: 'Integration: impossible minutes threshold.' });
    const created = await postRun(page.request, payload);
    expect(created.status()).toBe(202);
    const runId = ((await created.json()) as { data: { runId: string } }).data.runId;

    const before = await harnessStats();
    await page.goto(`${APP}/scouting/${runId}`);
    await expect(page.getByText('No candidate met the evidence requirements for this role.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/too little comparable data/i)).toBeVisible();
    const after = await harnessStats();
    expect(after.modelCalls - before.modelCalls, 'an insufficient-evidence run makes no model call').toBe(0);
    await expect(table(page)).toHaveCount(0);
  });

  test('an unsupported season or invalid age range is refused and creates no run or model call', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();
    const before = await harnessStats();

    const unsupportedSeason = await postRun(page.request, await submitPayload(page.request, { season: '2026-27' }));
    expect(unsupportedSeason.status()).toBeGreaterThanOrEqual(400);

    const invertedAge = await postRun(page.request, await submitPayload(page.request, { ageMin: 24, ageMax: 20 }));
    expect(invertedAge.status()).toBe(400);

    const after = await harnessStats();
    expect(after.runCount).toBe(before.runCount);
    expect(after.modelCalls).toBe(before.modelCalls);
  });

  test('an unregistered role is recorded as role_not_supported with no model call', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();
    const before = await harnessStats();

    // The engine defines an unknown role as a real outcome, not a validation error. The run is persisted and completes
    // with that outcome, and the deterministic assessment makes no model call.
    const created = await postRun(page.request, await submitPayload(page.request, { roleId: 'goalkeeper' }));
    expect(created.status()).toBe(202);
    const runId = ((await created.json()) as { data: { runId: string } }).data.runId;

    await expect
      .poll(async () => {
        const body = (await (await page.request.get(`${API}/api/scouting/runs/${runId}`)).json()) as {
          data: { run: { runStatus: string; scoutingOutcome: string | null } };
        };
        return body.data.run.runStatus === 'completed' ? body.data.run.scoutingOutcome : null;
      }, { timeout: 60_000 })
      .toBe('role_not_supported');

    const after = await harnessStats();
    expect(after.runCount - before.runCount).toBe(1);
    expect(after.modelCalls, 'an unregistered role makes no model call').toBe(before.modelCalls);
  });
});

test.describe('Ownership boundaries', () => {
  test('another account cannot see or open this investigation', async ({ page, browser }) => {
    await registerThroughUi(page, newAccount());
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();
    const runId = await runFromDiscover(page, ROLE_PLAYMAKER, 'Integration: ownership boundary check for another account.');
    await expect(table(page)).toBeVisible({ timeout: 60_000 });

    const otherContext = await browser.newContext();
    const other = await otherContext.newPage();
    try {
      await registerThroughUi(other, newAccount());

      const direct = await other.request.get(`${API}/api/scouting/runs/${runId}`);
      expect(direct.status()).toBe(404);

      await other.goto(`${APP}/scouting/${runId}`);
      await expect(other.getByText('This investigation is not available to your account.')).toBeVisible();
      await expect(table(other)).toHaveCount(0);

      const listed = (await (await other.request.get(`${API}/api/scouting/runs?limit=50`)).json()) as {
        data: { runId: string }[];
      };
      expect(listed.data.map((run) => run.runId)).not.toContain(runId);
    } finally {
      await otherContext.close();
    }
  });

  test('a signed-out browser cannot reach an investigation', async ({ page }) => {
    const runId = randomUUID();
    await page.goto(`${APP}/scouting/${runId}`);
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('Integrated MVP journey', () => {
  test('Discover, Shortlist, Dossier, Compare, Watchlist and History work together with one scripted run', async ({ page }) => {
    const person = newAccount();
    await registerThroughUi(page, person);
    await page.getByRole('tab', { name: 'Tactical scouting' }).click();
    await expect(page.getByText('Synthetic demo data — not real player statistics.')).toBeVisible();

    const before = await harnessStats();
    const journeyRunId = await runFromDiscover(page, ROLE_PLAYMAKER, 'Integration journey: creative playmakers for the MVP walkthrough.');
    await expect(table(page)).toBeVisible({ timeout: 60_000 });
    const candidates = (await (await page.request.get(`${API}/api/scouting/runs/${journeyRunId}/candidates`)).json()) as {
      data: { playerId: string; displayName: string }[];
    };
    const [first, second] = candidates.data;
    expect(first && second, 'the run has at least two candidates').toBeTruthy();

    // Shortlist: save the first candidate and select two for Compare.
    await table(page).getByRole('button', { name: `Save ${first!.displayName}` }).click();
    await expect(table(page).getByRole('row').nth(1).getByRole('status')).toHaveText(/^Saved/);
    await table(page).getByRole('row').nth(1).getByRole('checkbox').check();
    await table(page).getByRole('row').nth(2).getByRole('checkbox').check();
    await page.getByRole('link', { name: 'Compare selected' }).click();
    await expect(page.getByRole('heading', { name: 'Compare', level: 1 })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Measured values for the selected players' })).toBeVisible();

    // Dossier: reached from the shortlist name link; breadcrumb uses a readable label, not the id.
    await page.goto(`${APP}/scouting/${journeyRunId}`);
    await table(page).getByRole('link', { name: first!.displayName }).click();
    await expect(page).toHaveURL(new RegExp(`/players/${first!.playerId}\\?runId=${journeyRunId}`));
    await expect(page.getByRole('heading', { name: first!.displayName, level: 1 })).toBeVisible();
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(crumbs).toContainText('Player');
    await expect(crumbs).not.toContainText(first!.playerId);
    await expect(page.getByText('Saved to watchlist')).toBeVisible();

    // Watchlist: the saved player is listed; reopening the dossier from there works.
    await page.getByRole('link', { name: 'Watchlist' }).click();
    await expect(page.getByRole('heading', { name: 'Watchlist', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: first!.displayName })).toBeVisible();
    await page.getByRole('link', { name: 'Reopen dossier' }).click();
    await expect(page).toHaveURL(new RegExp(`/players/${first!.playerId}`));

    // History: the investigation is listed and reopens the shortlist.
    await page.getByRole('link', { name: 'History' }).click();
    await expect(page.getByRole('heading', { name: 'History', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: /^Open/ }).click();
    await expect(page).toHaveURL(new RegExp(`/scouting/${journeyRunId}$`));
    await expect(table(page)).toBeVisible();

    // Read-only navigation made no model call: the counters show exactly the one run.
    const after = await settledStats(before, CALLS_PER_RUN);
    expect(after.runCount - before.runCount, 'one run persisted for the journey').toBe(1);
    expect(after.modelCalls - before.modelCalls, 'only the run makes model calls').toBe(CALLS_PER_RUN);
    void second;
  });
});
