import { defineConfig, devices } from '@playwright/test';

// Automated browser tests run against the no-cost Hono harness on port 3100 (apps/api/test/bruno-harness), never the
// normal API on port 3000. The harness uses the isolated `_test` database and its test-only authentication limits
// (API_SIGN_UP_MAX_ATTEMPTS and API_SIGN_IN_MAX_ATTEMPTS default to 1000 there). The normal API keeps its production
// limits, and nothing here writes rate-limit overrides to .env. Set PLAYWRIGHT_BASE_URL to reuse a running web server.
// The harness needs TEST_DATABASE_URL (a `_test` database that already has the schema; `pnpm test` migrates it).
const baseURL = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://localhost:5173';
const HARNESS_API = 'http://localhost:3100';

export default defineConfig({
  testDir: './e2e',
  // Integration specs run only against the no-cost harness; see playwright.integration.config.ts.
  testIgnore: ['integration/**'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm --filter @wonderscout/api run bruno:harness',
      url: `${HARNESS_API}/__harness/stats`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: 'pnpm exec vite --strictPort --port 5173',
      url: baseURL,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { VITE_API_BASE_URL: HARNESS_API },
    },
  ],
});
