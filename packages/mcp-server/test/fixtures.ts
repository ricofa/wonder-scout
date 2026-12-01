import { createUser, type Db, type DbHandle } from '@wonderscout/db';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '@wonderscout/scouting-service';
import { openDb, resetAndMigrate } from './helpers.js';

export interface FixtureWorld {
  handle: DbHandle;
  db: Db;
  userId: string;
  /** Active, synthetic. The default snapshot for every tool. */
  main: BuiltSnapshot;
  /** Synthetic but not yet active. Must be refused. */
  staging: BuiltSnapshot;
  /** Active, but its source is a real feed. Must be refused and never chosen by default. Built last on purpose. */
  real: BuiltSnapshot;
}

/** Resets the test database and seeds one user plus three snapshots covering the boundary cases. */
export async function seedFixtureWorld(url: string): Promise<FixtureWorld> {
  await resetAndMigrate(url);
  const handle = openDb(url);
  const user = await createUser(handle.db, { authSubject: 'mcp-test-user', displayName: 'MCP test user' });
  const main = await buildSyntheticSnapshot(handle.db, {
    label: 'mcp-main',
    season: '2025-26',
    playersPerPosition: 3,
    seed: 201,
    unobservedAssistsIndex: 0,
  });
  const staging = await buildSyntheticSnapshot(handle.db, {
    label: 'mcp-staging',
    season: '2025-26',
    playersPerPosition: 2,
    seed: 202,
    finalStatus: 'staging',
  });
  const real = await buildSyntheticSnapshot(handle.db, {
    label: 'mcp-real',
    season: '2025-26',
    playersPerPosition: 2,
    seed: 203,
    source: { name: 'Real league feed', uri: 'urn:openplay:real', rightsStatus: 'restricted' },
  });
  return { handle, db: handle.db, userId: user.id, main, staging, real };
}
