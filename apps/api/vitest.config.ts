import { defineConfig } from 'vitest/config';

/**
 * API integration tests run against a REAL PostgreSQL given by
 * TEST_DATABASE_URL (its public schema is wiped and rebuilt from the baseline
 * migration before the run). Without it the suites are skipped.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    // One shared database: run files one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
