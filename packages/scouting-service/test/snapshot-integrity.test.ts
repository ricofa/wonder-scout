import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, type DbHandle } from '@wonderscout/db';
import { openDb, testDatabaseUrl } from './helpers.js';
import { runScouting } from '../src/service.js';
import type { ScoutingContext } from '../src/context.js';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '../src/synthetic/snapshot-builder.js';
import { ScoutingServiceError } from '../src/errors.js';

/** Snapshot consistency: every input and every citation of a run belongs to the one snapshot being scored. */

let handle: DbHandle;
let ctx: ScoutingContext;
let first: BuiltSnapshot;

async function runCount(): Promise<number> {
  const rows = await handle.pool.query('SELECT id FROM scouting_runs');
  return rows.rowCount ?? 0;
}

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  ctx = { userId: (await createUser(handle.db, { authSubject: 'integrity-user', displayName: 'Integrity' })).id };
  first = await buildSyntheticSnapshot(handle.db, {
    label: 'integrity-a',
    season: '2025-26',
    playersPerPosition: 40,
    seed: 3,
    unobservedAssistsIndex: 3,
  });
});

afterAll(async () => {
  await handle.close();
});

describe('mixed snapshots', () => {
  it('refuses a snapshot whose evidence cites a source record of another snapshot, and persists nothing', async () => {
    const foreignRecordId = [...first.statRecordIdByPlayer.values()][0] as string;
    const second = await buildSyntheticSnapshot(handle.db, {
      label: 'integrity-b',
      season: '2025-26',
      playersPerPosition: 40,
      seed: 4,
      unobservedAssistsIndex: 3,
      foreignEvidenceRecordId: foreignRecordId,
    });

    const before = await runCount();
    const error = await runScouting(handle.db, ctx, {
      snapshotId: second.snapshot.id,
      season: '2025-26',
      roleId: 'advanced-playmaker',
      evaluationDate: '2026-06-30',
      ageMin: 16,
      ageMax: 25,
      limit: 5,
      idempotencyKey: 'mixed-snapshot',
    }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ScoutingServiceError);
    expect((error as ScoutingServiceError).code).toBe('snapshot_inconsistent');
    expect(await runCount()).toBe(before);
  });
});
