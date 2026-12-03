import { defineConfig, devices } from '@playwright/test';

// Browser-to-API integration tests. They run against the no-cost Hono API harness on port 3100 (see
// apps/api/test/bruno-harness) and a Vite dev server on port 5174 that points at that harness. No application API
// response is mocked here. Start the harness first; this config never starts it.
const baseURL = 'http://localhost:5174';

export default defineConfig({
  testDir: './e2e/integration',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm exec vite --strictPort --port 5174',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { VITE_API_BASE_URL: 'http://localhost:3100' },
  },
});
