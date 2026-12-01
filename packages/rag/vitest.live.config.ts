import { defineConfig } from 'vitest/config';

// Opt-in live tests: real Qdrant and the local embedding model. Run with RAG_LIVE_TESTS=1 only.
export default defineConfig({
  test: {
    include: ['test/live/**/*.live.test.ts'],
    fileParallelism: false,
    testTimeout: 240_000,
    hookTimeout: 240_000,
  },
});
