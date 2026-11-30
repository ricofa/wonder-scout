import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf, openDb, testDatabaseUrl } from './helpers.js';
import type { DbHandle } from '../src/client.js';
import {
  dataSnapshots,
  dataSources,
  metricDefinitions,
  metricObservations,
  players,
  playerSeasonStats,
  scoutingCandidates,
  scoutingRuns,
  seasons,
  teams,
  users,
  playerExternalIds,
} from '../src/schema/index.js';

/**
 * Database-level rules (TDD §3.4 "DB constraints"). Each test inserts one invalid row directly, bypassing
 * repositories, and asserts that PostgreSQL refuses it. These are the last line of defence.
 */
describe('database constraints', () => {
  let handle: DbHandle;
  let seasonId: string;
  let sourceId: string;
  let snapshotId: string;
  let userId: string;
  let metricId: string;
  let playerId: string;

  beforeAll(async () => {
    handle = openDb(testDatabaseUrl());
    const suffix = randomUUID().slice(0, 8);
    const [season] = await handle.db
      .insert(seasons)
      .values({ code: `C-${suffix}`, startDate: '2030-08-01' })
      .returning();
    seasonId = season!.id;
    const [source] = await handle.db
      .insert(dataSources)
      .values({ name: `constraints-${suffix}`, uri: 'urn:test', rightsStatus: 'permitted' })
      .returning();
    sourceId = source!.id;
    const [snapshot] = await handle.db
      .insert(dataSnapshots)
      .values({ seasonId, sourceId, sourceChecksum: `c-${suffix}`, importVersion: 'v1', dataAsOf: '2030-08-02' })
      .returning();
    snapshotId = snapshot!.id;
    const [user] = await handle.db
      .insert(users)
      .values({ authSubject: `constraints-user-${suffix}`, displayName: 'Constraint test user' })
      .returning();
    userId = user!.id;
    const [metric] = await handle.db
      .insert(metricDefinitions)
      .values({
        sourceNamespace: 'constraints',
        metricKey: `m-${suffix}`,
        version: 1,
        unit: 'count',
        formula: 'x',
        aggregationPolicy: 'sum',
        sourceMapping: 'test',
      })
      .returning();
    metricId = metric!.id;
    const [player] = await handle.db.insert(players).values({ displayName: 'Constraint Player' }).returning();
    playerId = player!.id;
  });

  afterAll(async () => {
    await handle.close();
  });

  describe('DOB verification (TDD §3.5)', () => {
    it('rejects a verified DOB without an evidence reference', async () => {
      const err = await errorOf(() =>
        handle.db.insert(players).values({
          displayName: 'No Evidence',
          birthDate: '2005-01-01',
          dobVerificationStatus: 'verified',
          dobSourceRef: null,
        }),
      );
      expect(err?.message).toContain('players_dob_verified_requires_value_and_ref');
    });

    it('rejects a birth date on an unverified DOB, so no age can be inferred from it', async () => {
      const err = await errorOf(() =>
        handle.db.insert(players).values({
          displayName: 'Unverified With Date',
          birthDate: '2005-01-01',
          dobVerificationStatus: 'unverified_source_value',
        }),
      );
      expect(err?.message).toContain('players_birth_date_only_when_verified');
    });
  });

  describe('identity crosswalk', () => {
    it('rejects an external key that is not a resolved match', async () => {
      const err = await errorOf(() =>
        handle.db.insert(playerExternalIds).values({
          playerId,
          seasonId,
          sourceNamespace: 'constraints',
          externalId: `pending-${randomUUID()}`,
          matchStatus: 'possible_match',
        }),
      );
      expect(err?.message).toContain('player_external_ids_resolved_only');
    });

    it('rejects a duplicate source key within one season', async () => {
      const externalId = `dup-${randomUUID()}`;
      await handle.db.insert(playerExternalIds).values({
        playerId,
        seasonId,
        sourceNamespace: 'constraints',
        externalId,
        matchStatus: 'unique_match',
      });
      const err = await errorOf(() =>
        handle.db.insert(playerExternalIds).values({
          playerId,
          seasonId,
          sourceNamespace: 'constraints',
          externalId,
          matchStatus: 'unique_match',
        }),
      );
      expect(err?.message).toContain('player_external_ids_source_key_uq');
    });
  });

  describe('snapshots', () => {
    it('rejects an active snapshot without an activation timestamp', async () => {
      const err = await errorOf(() =>
        handle.db.insert(dataSnapshots).values({
          seasonId,
          sourceId,
          sourceChecksum: `active-${randomUUID()}`,
          importVersion: 'v1',
          dataAsOf: '2030-08-02',
          status: 'active',
          activatedAt: null,
        }),
      );
      expect(err?.message).toContain('data_snapshots_active_has_activation_time');
    });

    it('rejects a second snapshot with the same source, season, checksum and import version', async () => {
      const [existing] = await handle.db.select().from(dataSnapshots).where(eq(dataSnapshots.id, snapshotId));
      const err = await errorOf(() =>
        handle.db.insert(dataSnapshots).values({
          seasonId,
          sourceId,
          sourceChecksum: existing!.sourceChecksum,
          importVersion: 'v1',
          dataAsOf: '2030-08-02',
        }),
      );
      expect(err?.message).toContain('data_snapshots_idempotency_uq');
    });
  });

  describe('stats and metrics', () => {
    it('rejects negative minutes', async () => {
      const err = await errorOf(() =>
        handle.db.insert(playerSeasonStats).values({ playerId, seasonId, snapshotId, minutes: -1 }),
      );
      expect(err?.message).toContain('player_season_stats_minutes_nonnegative');
    });

    it('rejects NULL minutes: a row must say how many minutes were played', async () => {
      const err = await errorOf(() =>
        handle.db.execute(sql`INSERT INTO player_season_stats (player_id, season_id, snapshot_id, minutes)
          VALUES (${playerId}, ${seasonId}, ${snapshotId}, NULL)`),
      );
      expect(err?.message).toContain('violates not-null constraint');
    });

    it('rejects an observation that is NULL without a reason', async () => {
      const err = await errorOf(() =>
        handle.db.insert(metricObservations).values({
          playerId,
          snapshotId,
          metricDefinitionId: metricId,
          value: null,
          nullReason: null,
          calculationVersion: 'v1',
        }),
      );
      expect(err?.message).toContain('metric_observations_null_has_reason');
    });

    it('rejects an observation with a value and a null reason at the same time', async () => {
      const err = await errorOf(() =>
        handle.db.insert(metricObservations).values({
          playerId,
          snapshotId,
          metricDefinitionId: metricId,
          value: 0,
          nullReason: 'insufficient_minutes',
          calculationVersion: 'v1',
        }),
      );
      expect(err?.message).toContain('metric_observations_null_has_reason');
    });

    it('stores a real zero as 0, never as NULL', async () => {
      const [row] = await handle.db
        .insert(metricObservations)
        .values({
          playerId,
          snapshotId,
          metricDefinitionId: metricId,
          value: 0,
          nullReason: null,
          calculationVersion: 'zero-check',
        })
        .returning();
      expect(row?.value).toBe(0);
    });

    it('rejects an unknown metric unit', async () => {
      const err = await errorOf(() =>
        handle.db.insert(metricDefinitions).values({
          sourceNamespace: 'constraints',
          metricKey: `bad-${randomUUID()}`,
          version: 1,
          unit: 'bogus',
          formula: 'x',
          aggregationPolicy: 'sum',
          sourceMapping: 'test',
        }),
      );
      expect(err?.message).toContain('metric_definitions_unit_allowed');
    });
  });

  describe('scouting runs and candidates', () => {
    it('rejects a scouting outcome on a run that has not completed', async () => {
      const err = await errorOf(() =>
        handle.db.insert(scoutingRuns).values({
          userId,
          snapshotId,
          seasonId,
          evaluationDate: '2030-08-02',
          filters: {},
          roleId: 'r',
          scorerVersion: 's1',
          kbVersion: 'k1',
          runStatus: 'running',
          scoutingOutcome: 'candidates_found',
        }),
      );
      expect(err?.message).toContain('scouting_runs_outcome_only_when_completed');
    });

    it('rejects a completed run without an outcome', async () => {
      const err = await errorOf(() =>
        handle.db.insert(scoutingRuns).values({
          userId,
          snapshotId,
          seasonId,
          evaluationDate: '2030-08-02',
          filters: {},
          roleId: 'r',
          scorerVersion: 's1',
          kbVersion: 'k1',
          runStatus: 'completed',
          scoutingOutcome: null,
        }),
      );
      expect(err?.message).toContain('scouting_runs_completed_has_outcome');
    });

    it('rejects a fit score outside 0..100', async () => {
      const [run] = await handle.db
        .insert(scoutingRuns)
        .values({
          userId,
          snapshotId,
          seasonId,
          evaluationDate: '2030-08-02',
          filters: {},
          roleId: 'r',
          scorerVersion: 's1',
          kbVersion: 'k1',
        })
        .returning();
      const err = await errorOf(() =>
        handle.db.insert(scoutingCandidates).values({
          runId: run!.id,
          playerId,
          rank: 1,
          fitScore: 101,
          coverage: {},
          evidence: {},
        }),
      );
      expect(err?.message).toContain('scouting_candidates_fit_score_range');
    });

    it('accepts a NULL fit score (NULL is not 0)', async () => {
      const [run] = await handle.db
        .insert(scoutingRuns)
        .values({
          userId,
          snapshotId,
          seasonId,
          evaluationDate: '2030-08-02',
          filters: {},
          roleId: 'r',
          scorerVersion: 's1',
          kbVersion: 'k1',
        })
        .returning();
      const [row] = await handle.db
        .insert(scoutingCandidates)
        .values({ runId: run!.id, playerId, rank: 1, fitScore: null, coverage: {}, evidence: {} })
        .returning();
      expect(row?.fitScore).toBeNull();
    });
  });

  describe('referential integrity', () => {
    it('rejects an observation that points at a missing metric definition', async () => {
      const err = await errorOf(() =>
        handle.db.insert(metricObservations).values({
          playerId,
          snapshotId,
          metricDefinitionId: randomUUID(),
          value: 1,
          calculationVersion: 'v1',
        }),
      );
      expect(err?.message).toContain('violates foreign key constraint');
    });

    it('rejects a team with a duplicate canonical name', async () => {
      const name = `Team ${randomUUID()}`;
      await handle.db.insert(teams).values({ canonicalName: name });
      const err = await errorOf(() => handle.db.insert(teams).values({ canonicalName: name }));
      expect(err?.message).toContain('duplicate key value');
    });
  });
});
