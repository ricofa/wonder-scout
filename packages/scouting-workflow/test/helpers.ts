import { createDb, runMigrations, type DbHandle } from '@wonderscout/db';

/**
 * Integration tests run only against a database whose name ends with `_test`. The schema is dropped and recreated
 * by the global setup, so pointing these tests at a dev or production database must be impossible.
 */
export function testDatabaseUrl(): string {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) {
    throw new Error('TEST_DATABASE_URL is not set. Point it at a dedicated database whose name ends with _test.');
  }
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`refusing to run integration tests against "${dbName}": name must end with _test`);
  }
  return url;
}

export async function resetAndMigrate(url: string): Promise<void> {
  const handle = createDb(url, { max: 1 });
  try {
    // Drop the migration ledger too, otherwise the migrator sees old entries and skips them.
    await handle.pool.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
    await handle.pool.query('DROP SCHEMA IF EXISTS public CASCADE');
    await handle.pool.query('CREATE SCHEMA public');
  } finally {
    await handle.close();
  }
  await runMigrations(url);
}

export function openDb(url: string): DbHandle {
  return createDb(url, { max: 4 });
}

/** Runs an action and returns the error it raised, or undefined if it succeeded. */
export async function errorOf(action: () => Promise<unknown>): Promise<Error | undefined> {
  try {
    await action();
    return undefined;
  } catch (error) {
    if (!(error instanceof Error)) return new Error(String(error));
    const cause = (error as { cause?: unknown }).cause;
    const causeText = cause instanceof Error ? ` | ${cause.message}` : '';
    return new Error(`${error.message}${causeText}`);
  }
}
