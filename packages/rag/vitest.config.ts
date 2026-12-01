import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Live Qdrant and embedding tests are opt-in through `pnpm test:live` only.
    exclude: ['test/live/**'],
    testTimeout: 30_000,
  },
});
