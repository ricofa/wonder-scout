import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Browser, type BrowserContext, type Page, test } from '@playwright/test';

/**
 * Captures the Prompt 18 screenshot set from the real harness (port 3100) and the real web app (port 5174).
 *
 * Labels (also recorded in apps/web/screenshots/prompt-18/README.md):
 *   - "scripted model": the run was produced by the deterministic engine and ScriptedModel, not a paid provider.
 *   - "engine result": the outcome is a real engine verdict created through the API, not a page fixture.
 *   - "fault-injection fixture": the reply to the submission was dropped on purpose; the server did persist the run.
 *
 * The tests reach the page through the real app. They do not mock any application API response.
 */

const APP = 'http://localhost:5174';
const API = 'http://localhost:3100';
const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', '..', 'screenshots', 'prompt-18');
const ROLE_PLAYMAKER = 'Advanced playmaker';
const TABLE = 'Ranked candidates with measured facts';

mkdirSync(OUT, { recursive: true });

function account() {
  const id = randomUUID().slice(0, 8);
  return { name: `Shot ${id}`, email: `shots-${Date.now()}-${id}@example.test`, password: `Aa1-${randomUUID()}` };
}

async function themedContext(browser: Browser, theme: 'dark' | 'light', viewport: { width: number; height: number }) {
  const context = await browser.newContext({ viewport, colorScheme: theme });
  await context.addInitScript((value) => {
    try {
      window.localStorage.setItem('wonderscout.theme', value);
    } catch {
      // Storage unavailable: the app falls back to its default theme.
    }
  }, theme);
  return context;
}

async function register(page: Page, acct: ReturnType<typeof account>) {
  await page.goto(`${APP}/register`);
  await page.getByLabel('Name').fill(acct.name);
  await page.getByLabel('Email').fill(acct.email);
  await page.getByLabel('Password', { exact: true }).fill(acct.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/discover$/);
}

async function snap(page: Page, name: string) {
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
}

async function submitAndWait(page: Page, brief: string) {
  await page.getByLabel('Role').selectOption({ label: ROLE_PLAYMAKER });
  await page.getByLabel('Scouting brief').fill(brief);
  await page.getByRole('button', { name: 'Run scouting' }).click();
  await expect(page).toHaveURL(/\/scouting\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  // The table is hidden at phone width (cards show instead), so wait for the section heading.
  await expect(page.getByRole('heading', { name: 'Shortlist', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('region', { name: 'AI assessment' }).getByText('Measured values cited').first()).toBeVisible({
    timeout: 60_000,
  });
}

async function postRunViaApi(page: Page, extra: Record<string, unknown>) {
  const catalog = (await (await page.request.get(`${API}/api/scouting/catalog`)).json()) as {
    data: { seasons: { code: string; snapshot: { snapshotId: string } | null }[] };
  };
  const snapshotId = catalog.data.seasons.find((s) => s.code === '2025-26')!.snapshot!.snapshotId;
  const created = await page.request.post(`${API}/api/scouting/runs`, {
    headers: { origin: APP, 'content-type': 'application/json' },
    data: {
      snapshotId,
      season: '2025-26',
      roleId: 'advanced-playmaker',
      evaluationDate: '2026-06-01',
      ageMin: 18,
      ageMax: 23,
      limit: 3,
      brief: `Screenshot set brief ${randomUUID().slice(0, 8)} for the Prompt 18 review.`,
      idempotencyKey: randomUUID(),
      ...extra,
    },
  });
  expect(created.status()).toBe(202);
  return ((await created.json()) as { data: { runId: string } }).data.runId;
}

async function openContext(browser: Browser, theme: 'dark' | 'light', width: number, height: number) {
  const context: BrowserContext = await themedContext(browser, theme, { width, height });
  const page = await context.newPage();
  return { context, page };
}

test.describe.configure({ mode: 'serial' });

test('desktop dark: catalog, scripted completed shortlist, engine insufficient evidence', async ({ browser }) => {
  const { context, page } = await openContext(browser, 'dark', 1440, 900);
  try {
    await register(page, account());
    await snap(page, '01-discover-catalog-dark-1440');

    await submitAndWait(page, 'Screenshot: completed shortlist for dark review (scripted model).');
    await snap(page, '02-shortlist-completed-scripted-dark-1440');

    const runId = await postRunViaApi(page, { minMinutes: 9000, brief: 'Screenshot: impossible minutes threshold.' });
    await page.goto(`${APP}/scouting/${runId}`);
    await expect(page.getByText('No candidate met the evidence requirements for this role.')).toBeVisible({ timeout: 30_000 });
    await snap(page, '03-shortlist-insufficient-evidence-engine-result-dark-1440');
  } finally {
    await context.close();
  }
});

test('desktop light: catalog, scripted completed shortlist, role not supported', async ({ browser }) => {
  const { context, page } = await openContext(browser, 'light', 1440, 900);
  try {
    await register(page, account());
    await snap(page, '04-discover-catalog-light-1440');

    await submitAndWait(page, 'Screenshot: completed shortlist for light review (scripted model).');
    await snap(page, '05-shortlist-completed-scripted-light-1440');

    const runId = await postRunViaApi(page, { roleId: 'goalkeeper', brief: 'Screenshot: unregistered role outcome.' });
    await page.goto(`${APP}/scouting/${runId}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await snap(page, '06-shortlist-role-not-supported-engine-result-light-1440');
  } finally {
    await context.close();
  }
});

test('mobile: discover form and completed shortlist at 375px', async ({ browser }) => {
  const { context, page } = await openContext(browser, 'dark', 375, 812);
  try {
    await register(page, account());
    await snap(page, '07-discover-form-mobile-375');

    await submitAndWait(page, 'Screenshot: mobile completed shortlist (scripted model).');
    // Narrow widths show compact cards; the desktop table is hidden, and every card carries the measured fields.
    await expect(page.getByRole('table', { name: TABLE })).toBeHidden();
    const cards = page.getByRole('list', { name: TABLE }).getByRole('listitem');
    expect(await cards.count()).toBeGreaterThan(0);
    await expect(cards.first().getByText(/^Rank 1$/)).toBeVisible();
    await snap(page, '08-shortlist-completed-scripted-mobile-375');

    const horizontal = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(horizontal, 'no horizontal page scroll at phone width').toBeLessThanOrEqual(0);
  } finally {
    await context.close();
  }
});

test('fault-injection fixture: lost submission reply recovered on the same run', async ({ browser }) => {
  const { context, page } = await openContext(browser, 'dark', 1440, 900);
  try {
    await register(page, account());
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
    await submitAndWait(page, 'Screenshot: fault-injection fixture, reply dropped after the server persisted the run.');
    await page.unroute(`${API}/api/scouting/runs`);
    expect(dropped).toBe(true);
    await snap(page, '09-shortlist-lost-reply-recovered-fault-injection-fixture-dark-1440');
  } finally {
    await context.close();
  }
});

test('ownership: another account is refused the investigation', async ({ browser }) => {
  const owner = await openContext(browser, 'dark', 1440, 900);
  let runId: string;
  try {
    await register(owner.page, account());
    runId = await postRunViaApi(owner.page, { brief: 'Screenshot: ownership boundary.' });
  } finally {
    await owner.context.close();
  }
  const other = await openContext(browser, 'dark', 1440, 900);
  try {
    await register(other.page, account());
    await other.page.goto(`${APP}/scouting/${runId}`);
    await expect(other.page.getByText('This investigation is not available to your account.')).toBeVisible();
    await snap(other.page, '10-shortlist-ownership-denied-dark-1440');
  } finally {
    await other.context.close();
  }
});

test('signed-out: login page at phone width', async ({ browser }) => {
  const { context, page } = await openContext(browser, 'light', 375, 812);
  try {
    await page.goto(`${APP}/login`);
    await expect(page.getByLabel('Email')).toBeVisible();
    await snap(page, '11-login-mobile-light-375');
  } finally {
    await context.close();
  }
});

test('ambiguous submission: every submit is dropped, the UI says it could not confirm and no run is created', async ({ browser }) => {
  const { context, page } = await openContext(browser, 'dark', 1440, 900);
  try {
    await register(page, account());
    const before = (await (await page.request.get(`${API}/__harness/stats`)).json()) as { modelCalls: number; runCount: number };
    await page.route(`${API}/api/scouting/runs`, async (route) => {
      if (route.request().method() === 'POST') return route.abort('connectionfailed');
      return route.fallback();
    });
    await page.getByLabel('Role').selectOption({ label: ROLE_PLAYMAKER });
    await page.getByLabel('Scouting brief').fill('Screenshot: technical failure, submission cannot reach the API.');
    await page.getByRole('button', { name: 'Run scouting' }).click();
    await expect(page.getByText('WonderScout could not confirm whether the investigation started. Check and retry; the same request will not create a duplicate.')).toBeVisible({
      timeout: 60_000,
    });
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.screenshot({ path: join(OUT, '13-discover-ambiguous-submit-network-fault-fixture-dark-1440.png'), fullPage: true });
    const after = (await (await page.request.get(`${API}/__harness/stats`)).json()) as { modelCalls: number; runCount: number };
    expect(after.runCount - before.runCount, 'a dropped submission created no run').toBe(0);
    expect(after.modelCalls - before.modelCalls, 'a dropped submission made no model call').toBe(0);
  } finally {
    await context.close();
  }
});
