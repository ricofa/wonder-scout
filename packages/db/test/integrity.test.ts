import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf, openDb, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';
import {
  addPlayerSeasonStats,
  addSourceRecords,
  completeRun,
  countSnapshotRows,
  createPlayer,
  createRun,
  createSnapshotIdempotent,
  createUser,
  defineMetric,
  findPlayerByExternalId,
  findPlayerById,
  linkExternalId,
  listEvidenceSourceIds,
  listRunCandidates,
  listSnapshotScope,
  listWatchlist,
  markPlayerDobUnverified,
  recordObservation,
  saveToWatchlist,
  transitionSnapshot,
  upsertDataSource,
  upsertSeason,
  upsertTeam,
  verifyPlayerDob,
  addCandidates,
} from '../src/repositories/index.js';
import { dataSnapshots, scoutingRuns, playerSeasonStats } from '../src/schema/index.js';

/**
 * Repository-level behaviour and integrity: CRUD, provenance, snapshot immutability, owner-scoped watchlists.
 * Every test creates its own season, source and snapshot so files and tests do not depend on each other.
 */
describe('repositories and integrity', () => {
  let handle: DbHandle;
  const suffix = () => randomUUID().slice(0, 8);

  beforeAll(() => {
    handle = openDb(testDatabaseUrl());
  });
  afterAll(async () => {
    await handle.close();
  });

  async function fixture() {
    const s = suffix();
    const db = handle.db;
    const season = await upsertSeason(db, { code: `I-${s}`, startDate: '2031-08-01' });
    const source = await upsertDataSource(db, {
      name: `integrity-${s}`,
      uri: 'urn:test:integrity',
      rightsStatus: 'permitted',
    });
    const created = await createSnapshotIdempotent(db, {
      seasonId: season.id,
      sourceId: source.id,
      sourceChecksum: `chk-${s}`,
      importVersion: 'v1',
      dataAsOf: '2031-08-02',
    });
    return { season, source, snapshot: created.snapshot, suffix: s };
  }

  describe('players and DOB verification', () => {
    it('creates a player with DOB missing by default', async () => {
      const player = await createPlayer(handle.db, { displayName: `Synthetic Player ${suffix()}` });
      expect(player.dobVerificationStatus).toBe('missing');
      expect(player.birthDate).toBeNull();
    });

    it('verifies a DOB only with evidence, then stores it', async () => {
      const player = await createPlayer(handle.db, { displayName: `Synthetic Player ${suffix()}` });
      await expect(
        verifyPlayerDob(handle.db, { playerId: player.id, birthDate: '2006-03-01', dobSourceRef: '  ' }),
      ).rejects.toThrow(/dobSourceRef/);

      const verified = await verifyPlayerDob(handle.db, {
        playerId: player.id,
        birthDate: '2006-03-01',
        dobSourceRef: 'evidence:test-1',
      });
      expect(verified.dobVerificationStatus).toBe('verified');
      expect(verified.birthDate).toBe('2006-03-01');
    });

    it('clears the birth date when a DOB is downgraded to unverified', async () => {
      const player = await createPlayer(handle.db, { displayName: `Synthetic Player ${suffix()}` });
      await verifyPlayerDob(handle.db, { playerId: player.id, birthDate: '2007-05-05', dobSourceRef: 'evidence:x' });
      const downgraded = await markPlayerDobUnverified(handle.db, {
        playerId: player.id,
        status: 'unverified_source_value',
      });
      expect(downgraded.birthDate).toBeNull();
      expect(downgraded.dobSourceRef).toBeNull();
    });
  });

  describe('identity crosswalk', () => {
    it('resolves a source key only within its own season', async () => {
      const f = await fixture();
      const player = await createPlayer(handle.db, { displayName: `Synthetic Player ${f.suffix}` });
      const nextSeason = await upsertSeason(handle.db, { code: `I-next-${f.suffix}`, startDate: '2032-08-01' });
      const externalId = `key-${f.suffix}`;
      await linkExternalId(handle.db, {
        playerId: player.id,
        seasonId: f.season.id,
        sourceNamespace: 'integrity',
        externalId,
        matchStatus: 'unique_match',
      });

      const hit = await findPlayerByExternalId(handle.db, { sourceNamespace: 'integrity', externalId, seasonId: f.season.id });
      expect(hit?.id).toBe(player.id);
      const miss = await findPlayerByExternalId(handle.db, { sourceNamespace: 'integrity', externalId, seasonId: nextSeason.id });
      expect(miss).toBeUndefined();
    });
  });

  describe('snapshots', () => {
    it('is idempotent: the same checksum returns the existing snapshot', async () => {
      const f = await fixture();
      const again = await createSnapshotIdempotent(handle.db, {
        seasonId: f.season.id,
        sourceId: f.source.id,
        sourceChecksum: `chk-${f.suffix}`,
        importVersion: 'v1',
        dataAsOf: '2031-08-02',
      });
      expect(again.created).toBe(false);
      expect(again.snapshot.id).toBe(f.snapshot.id);
    });

    it('follows staging -> validated -> active and refuses illegal moves', async () => {
      const f = await fixture();
      await expect(transitionSnapshot(handle.db, { snapshotId: f.snapshot.id, to: 'active' })).rejects.toThrow(
        /illegal snapshot transition staging -> active/,
      );
      await transitionSnapshot(handle.db, { snapshotId: f.snapshot.id, to: 'validated' });
      const active = await transitionSnapshot(handle.db, { snapshotId: f.snapshot.id, to: 'active' });
      expect(active.status).toBe('active');
      expect(active.activatedAt).not.toBeNull();
      await expect(transitionSnapshot(handle.db, { snapshotId: f.snapshot.id, to: 'staging' })).rejects.toThrow(
        /illegal snapshot transition active -> staging/,
      );
    });

    it('makes an active snapshot immutable at the database level', async () => {
      const f = await fixture();
      await transitionSnapshot(handle.db, { snapshotId: f.snapshot.id, to: 'validated' });
      await transitionSnapshot(handle.db, { snapshotId: f.snapshot.id, to: 'active' });

      const update = await errorOf(() =>
        handle.db.update(dataSnapshots).set({ importVersion: 'tampered' }).where(eq(dataSnapshots.id, f.snapshot.id)),
      );
      expect(update?.message).toContain('is active and immutable');

      const remove = await errorOf(() => handle.db.delete(dataSnapshots).where(eq(dataSnapshots.id, f.snapshot.id)));
      expect(remove?.message).toContain('is active and cannot be deleted');

      const late = await createPlayer(handle.db, { displayName: `Late ${f.suffix}` });
      const stat = await errorOf(() =>
        addPlayerSeasonStats(handle.db, [
          { playerId: late.id, seasonId: f.season.id, snapshotId: f.snapshot.id, minutes: 90 },
        ]),
      );
      expect(stat?.message).toContain('targets active snapshot');
    });

    it('keeps two snapshots of one season separate: no mixing of latest and pinned data', async () => {
      const f = await fixture();
      const player = await createPlayer(handle.db, { displayName: `Mix ${f.suffix}` });
      const second = await createSnapshotIdempotent(handle.db, {
        seasonId: f.season.id,
        sourceId: f.source.id,
        sourceChecksum: `chk2-${f.suffix}`,
        importVersion: 'v2',
        dataAsOf: '2031-09-01',
      });

      await addPlayerSeasonStats(handle.db, [
        { playerId: player.id, seasonId: f.season.id, snapshotId: f.snapshot.id, minutes: 100 },
      ]);
      await addPlayerSeasonStats(handle.db, [
        { playerId: player.id, seasonId: f.season.id, snapshotId: second.snapshot.id, minutes: 900 },
      ]);

      expect(await countSnapshotRows(handle.db, f.snapshot.id)).toBe(1);
      const scope = await listSnapshotScope(handle.db, { seasonId: f.season.id, snapshotId: f.snapshot.id });
      expect(scope.map((r) => r.minutes)).toEqual([100]);
    });

    it('rejects one player twice in the same snapshot', async () => {
      const f = await fixture();
      const player = await createPlayer(handle.db, { displayName: `Dup ${f.suffix}` });
      await addPlayerSeasonStats(handle.db, [
        { playerId: player.id, seasonId: f.season.id, snapshotId: f.snapshot.id, minutes: 10 },
      ]);
      const err = await errorOf(() =>
        addPlayerSeasonStats(handle.db, [
          { playerId: player.id, seasonId: f.season.id, snapshotId: f.snapshot.id, minutes: 20 },
        ]),
      );
      expect(err?.message).toContain('player_season_stats_snapshot_uq');
    });
  });

  describe('provenance (metric evidence)', () => {
    it('links an observation to every source row it cites', async () => {
      const f = await fixture();
      const player = await createPlayer(handle.db, { displayName: `Prov ${f.suffix}` });
      const rows = await addSourceRecords(handle.db, [
        { snapshotId: f.snapshot.id, sourceFile: 'a.csv', sourceRowKey: 'r1', contentChecksum: 'c1', referenceLocator: 'a.csv#1' },
        { snapshotId: f.snapshot.id, sourceFile: 'a.csv', sourceRowKey: 'r2', contentChecksum: 'c2', referenceLocator: 'a.csv#2' },
      ]);
      const metric = await defineMetric(handle.db, {
        sourceNamespace: 'integrity',
        metricKey: `total-${f.suffix}`,
        version: 1,
        unit: 'count',
        formula: 'sum',
        aggregationPolicy: 'sum',
        sourceMapping: 'a.csv',
      });
      const obs = await recordObservation(handle.db, {
        observation: {
          playerId: player.id,
          snapshotId: f.snapshot.id,
          metricDefinitionId: metric.id,
          value: 2,
          calculationVersion: 'v1',
        },
        sourceRecordIds: rows.map((r) => r.id),
      });
      const linked = await listEvidenceSourceIds(handle.db, obs.id);
      expect(linked.sort()).toEqual(rows.map((r) => r.id).sort());
    });

    it('refuses an observed value with no source rows', async () => {
      const f = await fixture();
      const player = await createPlayer(handle.db, { displayName: `NoSrc ${f.suffix}` });
      const metric = await defineMetric(handle.db, {
        sourceNamespace: 'integrity',
        metricKey: `nosrc-${f.suffix}`,
        version: 1,
        unit: 'count',
        formula: 'x',
        aggregationPolicy: 'sum',
        sourceMapping: 'x',
      });
      await expect(
        recordObservation(handle.db, {
          observation: { playerId: player.id, snapshotId: f.snapshot.id, metricDefinitionId: metric.id, value: 1, calculationVersion: 'v1' },
          sourceRecordIds: [],
        }),
      ).rejects.toThrow(/must cite at least one source record/);
    });

    it('refuses a missing observation that still cites sources', async () => {
      const f = await fixture();
      const player = await createPlayer(handle.db, { displayName: `Missing ${f.suffix}` });
      const [src] = await addSourceRecords(handle.db, [
        { snapshotId: f.snapshot.id, sourceFile: 'b.csv', sourceRowKey: 'r9', contentChecksum: 'c9', referenceLocator: 'b#9' },
      ]);
      const metric = await defineMetric(handle.db, {
        sourceNamespace: 'integrity',
        metricKey: `missing-${f.suffix}`,
        version: 1,
        unit: 'per90',
        formula: 'x',
        aggregationPolicy: 'derived',
        sourceMapping: 'x',
      });
      await expect(
        recordObservation(handle.db, {
          observation: {
            playerId: player.id,
            snapshotId: f.snapshot.id,
            metricDefinitionId: metric.id,
            value: null,
            nullReason: 'insufficient_minutes',
            calculationVersion: 'v1',
          },
          sourceRecordIds: [src!.id],
        }),
      ).rejects.toThrow(/must not cite source records/);
    });
  });

  describe('scouting runs and watchlists', () => {
    async function completedRun() {
      const f = await fixture();
      const user = await createUser(handle.db, { authSubject: `user-${f.suffix}`, displayName: 'Owner' });
      const run = await createRun(handle.db, {
        userId: user.id,
        snapshotId: f.snapshot.id,
        seasonId: f.season.id,
        evaluationDate: '2031-08-02',
        filters: { ageMin: 18, ageMax: 23 },
        roleId: 'role-a',
        scorerVersion: 'scorer-1',
        kbVersion: 'kb-1',
        idempotencyKey: `run-${f.suffix}`,
      });
      return { f, user, run };
    }

    it('freezes a completed run: no update, no candidate changes afterwards', async () => {
      const { f, user, run } = await completedRun();
      const player = await createPlayer(handle.db, { displayName: `Cand ${f.suffix}` });
      await addCandidates(handle.db, [
        { runId: run.id, playerId: player.id, rank: 1, fitScore: null, coverage: {}, evidence: {} },
      ]);
      await completeRun(handle.db, { runId: run.id, scoutingOutcome: 'candidates_found', result: { n: 1 } });

      const update = await errorOf(() =>
        handle.db.update(scoutingRuns).set({ roleId: 'changed' }).where(eq(scoutingRuns.id, run.id)),
      );
      expect(update?.message).toContain('is finalized and immutable');

      const addLate = await errorOf(() =>
        addCandidates(handle.db, [
          { runId: run.id, playerId: player.id, rank: 2, fitScore: null, coverage: {}, evidence: {} },
        ]),
      );
      expect(addLate?.message).toContain('targets finalized run');

      const candidates = await listRunCandidates(handle.db, run.id);
      expect(candidates.map((c) => c.rank)).toEqual([1]);
      expect(user.id).toBeTruthy();
    });

    it('saves to the watchlist idempotently and preserves the run pin', async () => {
      const { f, user, run } = await completedRun();
      const player = await createPlayer(handle.db, { displayName: `Save ${f.suffix}` });
      const input = {
        userId: user.id,
        playerId: player.id,
        runId: run.id,
        roleId: 'role-a',
        snapshotId: f.snapshot.id,
        snapshotAsOf: '2031-08-02',
        note: 'first',
      };
      const first = await saveToWatchlist(handle.db, input);
      const second = await saveToWatchlist(handle.db, { ...input, note: 'second' });
      expect(first.created).toBe(true);
      expect(second.created).toBe(false);
      expect(second.entry.id).toBe(first.entry.id);
      expect(second.entry.note).toBe('first');
      expect(second.entry.snapshotId).toBe(f.snapshot.id);
    });

    it('lists the watchlist only for its owner', async () => {
      const { f, user, run } = await completedRun();
      const other = await createUser(handle.db, { authSubject: `other-${f.suffix}`, displayName: 'Other' });
      const player = await createPlayer(handle.db, { displayName: `Own ${f.suffix}` });
      await saveToWatchlist(handle.db, {
        userId: user.id,
        playerId: player.id,
        runId: run.id,
        roleId: 'role-a',
        snapshotId: f.snapshot.id,
        snapshotAsOf: '2031-08-02',
      });
      expect((await listWatchlist(handle.db, user.id)).length).toBe(1);
      expect(await listWatchlist(handle.db, other.id)).toEqual([]);
    });
  });

  it('keeps the team name as a display value, not a key', async () => {
    const name = `Team ${suffix()}`;
    const a = await upsertTeam(handle.db, name);
    const b = await upsertTeam(handle.db, name);
    expect(b.id).toBe(a.id);
  });

  it('finds a player by id after creation', async () => {
    const player = await createPlayer(handle.db, { displayName: `Find ${suffix()}` });
    expect((await findPlayerById(handle.db, player.id))?.displayName).toContain('Find');
  });

  it('inserts season stats rows through the typed schema', async () => {
    const f = await fixture();
    const player = await createPlayer(handle.db, { displayName: `Typed ${f.suffix}` });
    await addPlayerSeasonStats(handle.db, [
      { playerId: player.id, seasonId: f.season.id, snapshotId: f.snapshot.id, minutes: 0 },
    ]);
    const rows = await handle.db.select().from(playerSeasonStats).where(eq(playerSeasonStats.playerId, player.id));
    expect(rows[0]?.minutes).toBe(0);
  });
});
