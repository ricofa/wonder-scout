import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetSeedAndOpen, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';
import {
  addCandidates,
  createRun,
  createUser,
  DiscoveryRunWatchlistError,
  saveToWatchlist,
} from '../src/repositories/index.js';
import { dataSnapshots, players } from '../src/schema/index.js';

/** Run types (Prompt 24C): tactical runs name a role; discovery runs have no role and no fit score. */
describe('run types and discovery invariants', () => {
  let handle: DbHandle;
  let snapshotId: string;
  let seasonId: string;
  let userId: string;
  let playerId: string;

  beforeAll(async () => {
    handle = await resetSeedAndOpen(testDatabaseUrl());
    const [snapshot] = await handle.db.select().from(dataSnapshots).limit(1);
    if (!snapshot) throw new Error('seeded database has no snapshot');
    snapshotId = snapshot.id;
    seasonId = snapshot.seasonId;
    userId = (await createUser(handle.db, { authSubject: 'run-types-user', displayName: 'Run types' })).id;
    const [player] = await handle.db.select().from(players).limit(1);
    if (!player) throw new Error('seeded database has no player');
    playerId = player.id;
  });

  afterAll(async () => {
    await handle.close();
  });

  const base = () => ({
    userId,
    snapshotId,
    seasonId,
    evaluationDate: '2026-06-30',
    filters: {},
    scorerVersion: 'test',
    kbVersion: 'test',
  });

  const candidate = (runId: string, fitScore: number | null) => ({
    runId,
    playerId,
    rank: 1,
    fitScore,
    coverage: {},
    evidence: [],
  });

  it('defaults to a tactical run and accepts a role', async () => {
    const run = await createRun(handle.db, { ...base(), roleId: 'advanced-playmaker' });
    expect(run.runType).toBe('tactical');
    expect(run.roleId).toBe('advanced-playmaker');
  });

  it('refuses a tactical run without a role', async () => {
    await expect(createRun(handle.db, { ...base(), runType: 'tactical', roleId: null })).rejects.toThrow();
  });

  it('refuses a discovery run that names a role', async () => {
    await expect(createRun(handle.db, { ...base(), runType: 'discovery', roleId: 'inside-forward' })).rejects.toThrow();
  });

  it('accepts a discovery run with no role', async () => {
    const run = await createRun(handle.db, { ...base(), runType: 'discovery', roleId: null });
    expect(run.runType).toBe('discovery');
    expect(run.roleId).toBeNull();
  });

  it('refuses a fit score on a discovery candidate and accepts a null one', async () => {
    const run = await createRun(handle.db, { ...base(), runType: 'discovery', roleId: null });
    const refused = await addCandidates(handle.db, [candidate(run.id, 42.5)]).then(
      () => undefined,
      (error: { cause?: { message?: string } } & Error) => error.cause?.message ?? error.message,
    );
    expect(refused).toMatch(/cannot carry a fit score/);
    const [row] = await addCandidates(handle.db, [candidate(run.id, null)]);
    expect(row?.fitScore).toBeNull();
  });

  it('refuses to save a discovery run to the role-based watchlist', async () => {
    const run = await createRun(handle.db, { ...base(), runType: 'discovery', roleId: null });
    await expect(
      saveToWatchlist(handle.db, {
        userId,
        playerId,
        runId: run.id,
        roleId: 'inside-forward',
        snapshotId,
        snapshotAsOf: '2026-06-30',
      }),
    ).rejects.toBeInstanceOf(DiscoveryRunWatchlistError);
  });
});
