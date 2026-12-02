import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Live model tests run only through `pnpm test:live` with WONDERSCOUT_LIVE_TESTS=1.
    exclude: ['test/live/**'],
    globalSetup: ['test/global-setup.ts'],
    // Every integration file shares one database; run them sequentially to avoid cross-file interference.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
