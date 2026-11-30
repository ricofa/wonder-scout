import { resetAndMigrate, testDatabaseUrl } from './helpers.js';

/** Runs once before all integration test files: clean database, migrations applied. */
export default async function setup(): Promise<void> {
  await resetAndMigrate(testDatabaseUrl());
}
