import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

// Accounts use the reserved example.test domain with a unique suffix. Passwords are generated per run in memory and
// are never written to disk.
function newAccount() {
  const id = randomUUID().slice(0, 8);
  return {
    name: `E2E ${id}`,
    email: `e2e-${Date.now()}-${id}@example.test`,
    password: `Aa1-${randomUUID()}`,
  };
}

async function registerThroughUi(page: Page, account: ReturnType<typeof newAccount>) {
  await page.goto('/register');
  await page.getByLabel('Name').fill(account.name);
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/discover$/);
}

async function signOutThroughUi(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test.describe('signed-out access', () => {
  test('a protected route redirects to login', async ({ page }) => {
    await page.goto('/discover');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});

test.describe('auth flow against the real API', () => {
  test('register lands on Discover with the synthetic-data notice', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    await expect(page.getByRole('heading', { name: 'Discover talent.' })).toBeVisible();
    await expect(page.getByRole('note')).toContainText('Synthetic demo data — not real player statistics.');
  });

  test('a signed-in user stays signed in after reload', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    await page.reload();
    await expect(page).toHaveURL(/\/discover$/);
    await expect(page.getByRole('heading', { name: 'Discover talent.' })).toBeVisible();
  });

  test('logout clears the session and protected routes redirect again', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    await signOutThroughUi(page);
    await page.goto('/discover');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('an expired or invalid session cookie is treated as signed out', async ({ page, context }) => {
    await registerThroughUi(page, newAccount());
    // Replace the real session cookie with a token the server does not recognise (what an expired session looks like).
    await context.clearCookies();
    await context.addCookies([
      { name: 'better-auth.session_token', value: 'expired-token.invalidsignature', url: 'http://localhost:5173' },
    ]);
    await page.goto('/discover');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('a wrong password shows an error and does not sign in', async ({ page }) => {
    const account = newAccount();
    await registerThroughUi(page, account);
    await signOutThroughUi(page);

    await page.getByLabel('Email').fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill('wrong-password-value');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByRole('alert')).toContainText('Email or password is incorrect.');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('login with the right password reaches Discover', async ({ page }) => {
    const account = newAccount();
    await registerThroughUi(page, account);
    await signOutThroughUi(page);

    await page.getByLabel('Email').fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/discover$/);
  });
});

test.describe('theme', () => {
  test('theme switch persists across reload', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);

    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    await expect(page.locator('html')).toHaveClass(/\blight\b/);

    await page.reload();
    await expect(page.locator('html')).toHaveClass(/\blight\b/);
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  });
});

test.describe('responsive layout', () => {
  for (const width of [375, 768, 1024, 1440]) {
    test(`no page-level horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await registerThroughUi(page, newAccount());
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

test.describe('sidebar toggle at desktop width', () => {
  test('a collapsed sidebar does not leave a content offset on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerThroughUi(page, newAccount());
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByRole('heading', { name: 'Discover talent.' })).toBeVisible();
    // The content padding animates (transition-[padding]), so poll until it settles instead of reading mid-transition.
    const readLayout = () =>
      page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        mainLeft: Math.round(document.querySelector('main')!.getBoundingClientRect().left),
      }));
    await expect.poll(readLayout).toMatchObject({ overflow: expect.any(Number), mainLeft: expect.any(Number) });
    await expect.poll(async () => (await readLayout()).mainLeft).toBeLessThanOrEqual(24);
    expect((await readLayout()).overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('password field and invalid state', () => {
  test('the visibility toggle reveals and re-masks the password', async ({ page }) => {
    await page.goto('/login');
    const password = page.getByLabel('Password', { exact: true });
    const toggle = page.getByRole('button', { name: 'Show password' });
    await expect(password).toHaveAttribute('type', 'password');
    await toggle.click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    await expect(password).toHaveAttribute('type', 'password');
  });

  test('an empty sign-in marks invalid fields and links their error text', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const email = page.getByLabel('Email');
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    const describedBy = await email.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    await expect(page.locator(`[id="${describedBy}"]`)).not.toBeEmpty();
  });

  test('the toggle shows a visible focus ring when reached by keyboard', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Password', { exact: true }).focus();
    await page.keyboard.press('Tab');
    const toggle = page.getByRole('button', { name: 'Show password' });
    await expect(toggle).toBeFocused();
    const shadow = await toggle.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(shadow).not.toBe('none');
  });
});

test.describe('contrast in both themes', () => {
  for (const theme of ['dark', 'light'] as const) {
    test(`login has no contrast violations in ${theme} theme`, async ({ page }) => {
      await page.goto('/login');
      if (theme === 'light') {
        await page.getByRole('button', { name: 'Switch to light theme' }).click();
        await expect(page.locator('html')).toHaveClass(/\blight\b/);
      }
      const results = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.length} node(s)`)).toEqual([]);
    });

    test(`application shell has no contrast violations in ${theme} theme`, async ({ page }) => {
      await registerThroughUi(page, newAccount());
      if (theme === 'light') {
        await page.getByRole('button', { name: 'Switch to light theme' }).click();
        await expect(page.locator('html')).toHaveClass(/\blight\b/);
      }
      const results = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.length} node(s)`)).toEqual([]);
    });
  }
});

test.describe('accessibility', () => {
  test('login page has no serious or critical axe violations', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(blocking.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  test('Discover has no serious or critical axe violations', async ({ page }) => {
    await registerThroughUi(page, newAccount());
    const results = await new AxeBuilder({ page }).analyze();
    const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(blocking.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
