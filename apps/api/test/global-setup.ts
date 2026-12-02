import { resetAndMigrate, testDatabaseUrl } from './helpers.js';

/** Runs once before all test files: clean test database, migrations applied. */
export default async function setup(): Promise<void> {
  await resetAndMigrate(testDatabaseUrl());
}
