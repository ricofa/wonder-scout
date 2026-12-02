import { defineConfig, devices } from '@playwright/test';

// The smoke tests need two services running: the Hono API (see README startup commands) and this Vite dev server.
// Set PLAYWRIGHT_BASE_URL to reuse a running server; otherwise the dev server below is started.
const baseURL = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://localhost:5173';

export default defineConfig({
  testDir: './e2e',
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
  webServer: {
    command: 'pnpm exec vite --strictPort --port 5173',
    url: baseURL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
