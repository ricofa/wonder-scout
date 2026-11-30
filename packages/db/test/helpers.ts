import { sql } from 'drizzle-orm';
import { createDb, type DbHandle } from '../src/client.js';
import { runMigrations } from '../src/scripts/migrate.js';
import { seedSynthetic } from '../src/seed/index.js';

/**
 * Integration tests run only against a database whose name ends with `_test`. The schema is dropped and
 * recreated by the global setup, so pointing these tests at a dev or production database must be impossible.
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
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
    // Drop the migration ledger too (schema "drizzle"). Otherwise the migrator sees old entries and skips them.
    await handle.db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
    await handle.db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
    await handle.db.execute(sql`CREATE SCHEMA public`);
  } finally {
    await handle.close();
  }
  await runMigrations(url);
}

export function openDb(url: string): DbHandle {
  return createDb(url, { max: 4 });
}

export async function resetSeedAndOpen(url: string): Promise<DbHandle> {
  await resetAndMigrate(url);
  const handle = openDb(url);
  await seedSynthetic(handle.db);
  return handle;
}

/**
 * Runs a statement and returns the error it raised, or undefined if it succeeded.
 * Drizzle wraps driver errors as "Failed query: ..."; the PostgreSQL message (which names the violated
 * constraint) sits on `cause`, so both are kept in the returned message.
 */
export async function errorOf(fn: () => Promise<unknown>): Promise<Error | undefined> {
  try {
    await fn();
    return undefined;
  } catch (error) {
    if (!(error instanceof Error)) return new Error(String(error));
    const cause = (error as { cause?: unknown }).cause;
    const causeText = cause instanceof Error ? ` | ${cause.message}` : '';
    return new Error(`${error.message}${causeText}`);
  }
}
