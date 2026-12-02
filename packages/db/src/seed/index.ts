import { createHash } from 'node:crypto';
import type { Db } from '../client.js';
import {
  createPlayer,
  createSnapshotIdempotent,
  createUser,
  findUserByAuthSubject,
  defineMetric,
  addPlayerSeasonStats,
  addSourceRecords,
  addCandidates,
  createRun,
  completeRun,
  findPlayerByExternalId,
  linkExternalId,
  recordObservation,
  saveToWatchlist,
  transitionSnapshot,
  upsertDataSource,
  upsertSeason,
  upsertTeam,
  verifyPlayerDob,
  markPlayerDobUnverified,
} from '../repositories/index.js';
import { metricDefinitions, scoutingCandidates, scoutingRuns } from '../schema/index.js';
import { eq, and } from 'drizzle-orm';
import {
  SYNTHETIC_DOB_REF,
  SYNTHETIC_IMPORT_VERSION,
  SYNTHETIC_POSITION_CODE,
  SYNTHETIC_POSITION_SOURCE_FILE,
  SYNTHETIC_SEASONS,
  SYNTHETIC_SOURCE,
  SYNTHETIC_TEAMS,
  buildSyntheticFixture,
  fixtureChecksum,
} from './synthetic.js';

export * from './synthetic.js';

export interface SeedReport {
  checksum: string;
  seasons: number;
  players: number;
  snapshotsCreated: number;
  snapshotsSkipped: number;
  demoRunCreated: boolean;
}

export const SYNTHETIC_NAMESPACE = 'synthetic-fixture';
const DEMO_SUBJECT = 'synthetic-demo-user';
/**
 * Legacy demo run `synthetic-demo-run-v1` (v1 2026-27 snapshot) is kept as history. It is never deleted or recreated,
 * and this key does not match it, so the seed creates the v2 demo below once and only once.
 * Current demo run: on the v2 2025-26 snapshot, a season the scoreable advanced-playmaker role supports.
 */
const DEMO_RUN_KEY = 'synthetic-demo-run-v2';

const METRICS = [
  { metricKey: 'minutes', unit: 'minutes', formula: 'sum(minutes)', aggregationPolicy: 'sum' },
  { metricKey: 'goals', unit: 'count', formula: 'sum(goals)', aggregationPolicy: 'sum' },
  { metricKey: 'xg', unit: 'score', formula: 'sum(xg)', aggregationPolicy: 'sum' },
  { metricKey: 'goals_per90', unit: 'per90', formula: 'goals / minutes * 90', aggregationPolicy: 'derived' },
  { metricKey: 'pass_completion', unit: 'ratio', formula: 'passes_completed / passes_attempted', aggregationPolicy: 'derived' },
  { metricKey: 'tackles', unit: 'count', formula: 'sum(tackles)', aggregationPolicy: 'sum' },
  // advanced-playmaker (AMC) metrics; v2 snapshots carry them for AMC players only.
  { metricKey: 'key_passes', unit: 'count', formula: 'sum(key_passes)', aggregationPolicy: 'sum' },
  { metricKey: 'big_chances_created', unit: 'count', formula: 'sum(big_chances_created)', aggregationPolicy: 'sum' },
  { metricKey: 'assists', unit: 'count', formula: 'sum(assists)', aggregationPolicy: 'sum' },
  { metricKey: 'through_balls', unit: 'count', formula: 'sum(through_balls)', aggregationPolicy: 'sum' },
] as const;

/**
 * Seeds the synthetic Gate A dataset. Re-running with the same fixture is a no-op for snapshots
 * (idempotent by checksum). The snapshot is activated only after every row is written.
 */
export async function seedSynthetic(db: Db): Promise<SeedReport> {
  const fixture = buildSyntheticFixture();
  const checksum = fixtureChecksum(fixture);

  const source = await upsertDataSource(db, {
    ...SYNTHETIC_SOURCE,
    checkedAt: new Date('2026-11-30T00:00:00Z'),
  });
  const seasons = new Map<string, { id: string }>();
  for (const s of SYNTHETIC_SEASONS) {
    const row = await upsertSeason(db, { code: s.code, startDate: s.startDate, endDate: s.endDate });
    seasons.set(s.code, row);
  }
  const teamIds = new Map<string, string>();
  for (const name of SYNTHETIC_TEAMS) {
    teamIds.set(name, (await upsertTeam(db, name)).id);
  }
  const metricIds = new Map<string, string>();
  for (const m of METRICS) {
    const existing = await db
      .select()
      .from(metricDefinitions)
      .where(and(eq(metricDefinitions.sourceNamespace, SYNTHETIC_NAMESPACE), eq(metricDefinitions.metricKey, m.metricKey), eq(metricDefinitions.version, 1)))
      .limit(1);
    const row = existing[0] ?? (await defineMetric(db, { ...m, sourceNamespace: SYNTHETIC_NAMESPACE, version: 1, sourceMapping: 'synthetic stats.json' }));
    metricIds.set(m.metricKey, row.id);
  }

  // Players: identity is keyed by the synthetic external key in the 2025-26 season.
  const firstSeason = seasons.get(SYNTHETIC_SEASONS[0].code)!;
  const playerIds = new Map<string, string>();
  for (const p of fixture.players) {
    let player = await findPlayerByExternalId(db, { sourceNamespace: SYNTHETIC_NAMESPACE, externalId: p.key, seasonId: firstSeason.id });
    if (!player) {
      player = await createPlayer(db, { displayName: p.displayName });
      await linkExternalId(db, {
        playerId: player.id,
        seasonId: firstSeason.id,
        sourceNamespace: SYNTHETIC_NAMESPACE,
        externalId: p.key,
        matchStatus: 'unique_match',
      });
    }
    if (p.dobStatus === 'verified' && p.birthDate) {
      await verifyPlayerDob(db, { playerId: player.id, birthDate: p.birthDate, dobSourceRef: SYNTHETIC_DOB_REF });
    } else {
      await markPlayerDobUnverified(db, { playerId: player.id, status: p.dobStatus === 'missing' ? 'missing' : 'unverified_source_value' });
    }
    playerIds.set(p.key, player.id);
  }

  let snapshotsCreated = 0;
  let snapshotsSkipped = 0;
  const activeSnapshotByCode = new Map<string, string>();

  for (const s of SYNTHETIC_SEASONS) {
    const season = seasons.get(s.code)!;
    const { snapshot, created } = await createSnapshotIdempotent(db, {
      seasonId: season.id,
      sourceId: source.id,
      sourceChecksum: checksum,
      importVersion: SYNTHETIC_IMPORT_VERSION,
      dataAsOf: s.dataAsOf,
    });
    if (!created) {
      snapshotsSkipped += 1;
      if (snapshot.status === 'active') {
        activeSnapshotByCode.set(s.code, snapshot.id);
        continue;
      }
      if (snapshot.status !== 'staging') {
        throw new Error(`snapshot ${snapshot.id} exists in status ${snapshot.status}; refusing to re-import`);
      }
    } else {
      snapshotsCreated += 1;
    }

    try {
      const seasonStats = fixture.stats.filter((st) => st.seasonCode === s.code);
      // One stat record and one position record per player-season. Position rows key on the internal player id,
      // matching POSITION_ROW_KEY_PATTERN in scouting-service.
      const rows = await addSourceRecords(db, [
        ...seasonStats.map((st) => ({
          snapshotId: snapshot.id,
          sourceFile: 'synthetic/stats.json',
          sourceRowKey: `${s.code}:${st.playerKey}`,
          contentChecksum: createHash('sha256').update(JSON.stringify(st)).digest('hex'),
          referenceLocator: `synthetic/stats.json#${s.code}/${st.playerKey}`,
          rawValue: null,
        })),
        ...fixture.players.map((p) => ({
          snapshotId: snapshot.id,
          sourceFile: SYNTHETIC_POSITION_SOURCE_FILE,
          sourceRowKey: `position:${playerIds.get(p.key)!}:${s.code}`,
          contentChecksum: createHash('sha256')
            .update(JSON.stringify({ key: p.key, code: p.positionCode, season: s.code }))
            .digest('hex'),
          referenceLocator: `synthetic/positions.json#${s.code}/${p.key}`,
          // The engine position code is read from rawValue (scouting-service loader).
          rawValue: p.positionCode,
        })),
      ]);
      const recordByKey = new Map(rows.map((r) => [r.sourceRowKey, r.id]));

      await addPlayerSeasonStats(
        db,
        seasonStats.map((st) => ({
          playerId: playerIds.get(st.playerKey)!,
          seasonId: season.id,
          snapshotId: snapshot.id,
          teamId: teamIds.get(fixture.players.find((p) => p.key === st.playerKey)!.teamName)!,
          positionGroup: fixture.players.find((p) => p.key === st.playerKey)!.positionGroup,
          minutes: st.minutes,
        })),
      );

      for (const st of seasonStats) {
        const playerId = playerIds.get(st.playerKey)!;
        const sourceRecordId = recordByKey.get(`${s.code}:${st.playerKey}`)!;
        const base = { playerId, snapshotId: snapshot.id, calculationVersion: 'synthetic-seed-v1' };
        const observe = (metricKey: (typeof METRICS)[number]['metricKey'], value: number | null, nullReason: string | null) =>
          recordObservation(db, {
            observation: {
              ...base,
              metricDefinitionId: metricIds.get(metricKey)!,
              value,
              nullReason,
            },
            sourceRecordIds: value === null ? [] : [sourceRecordId],
          });

        await observe('minutes', st.minutes, null);
        await observe('goals', st.goals, null);
        await observe('xg', st.xgSum, null);
        await observe('tackles', st.tackles, null);
        await observe(
          'goals_per90',
          st.minutes > 0 ? Math.round((st.goals / st.minutes) * 90 * 10000) / 10000 : null,
          st.minutes > 0 ? null : 'insufficient_minutes',
        );
        await observe('pass_completion', st.passesCompleted / st.passesAttempted, null);

        // The AMC metric set is required for the advanced-playmaker role; only AMC players carry it.
        const player = fixture.players.find((p) => p.key === st.playerKey)!;
        if (player.positionCode === SYNTHETIC_POSITION_CODE.MID) {
          await observe('key_passes', st.keyPasses, null);
          await observe('big_chances_created', st.bigChancesCreated, null);
          await observe('assists', st.assists, null);
          await observe('through_balls', st.throughBalls, null);
        }
      }

      await transitionSnapshot(db, { snapshotId: snapshot.id, to: 'validated' });
      await transitionSnapshot(db, { snapshotId: snapshot.id, to: 'active' });
      activeSnapshotByCode.set(s.code, snapshot.id);
    } catch (error) {
      await transitionSnapshot(db, { snapshotId: snapshot.id, to: 'rejected' }).catch(() => undefined);
      throw error;
    }
  }

  const demoRunCreated = await seedDemoRun(db, {
    snapshotId: activeSnapshotByCode.get('2025-26')!,
    seasonId: seasons.get('2025-26')!.id,
    checksum,
    playerIds,
    fixture,
  });

  return {
    checksum,
    seasons: seasons.size,
    players: playerIds.size,
    snapshotsCreated,
    snapshotsSkipped,
    demoRunCreated,
  };
}

async function seedDemoRun(
  db: Db,
  input: {
    snapshotId: string;
    seasonId: string;
    checksum: string;
    playerIds: Map<string, string>;
    fixture: ReturnType<typeof buildSyntheticFixture>;
  },
): Promise<boolean> {
  const user = await ensureDemoUser(db);
  const existing = await db
    .select({ id: scoutingRuns.id })
    .from(scoutingRuns)
    .where(and(eq(scoutingRuns.userId, user.id), eq(scoutingRuns.idempotencyKey, DEMO_RUN_KEY)))
    .limit(1);
  if (existing[0]) return false;

  const run = await createRun(db, {
    userId: user.id,
    snapshotId: input.snapshotId,
    seasonId: input.seasonId,
    evaluationDate: '2026-11-30',
    filters: { ageMin: 18, ageMax: 23, note: 'synthetic demo; not scorer output' },
    roleId: 'synthetic-role-a',
    scorerVersion: 'synthetic-seed-v1',
    kbVersion: 'synthetic-seed-v1',
    idempotencyKey: DEMO_RUN_KEY,
    runStatus: 'running',
  });

  // Demo candidates: the first verified-DOB players in fixture order. Scores are null: this is seed data, not scoring.
  const verified = input.fixture.players.filter((p) => p.dobStatus === 'verified').slice(0, 3);
  const candidateRows: (typeof scoutingCandidates.$inferInsert)[] = verified.map((p, index) => ({
    runId: run.id,
    playerId: input.playerIds.get(p.key)!,
    rank: index + 1,
    fitScore: null,
    coverage: { status: 'not_scored', reason: 'synthetic seed' },
    evidence: { source: 'synthetic-fixture', playerKey: p.key },
  }));
  await addCandidates(db, candidateRows);
  await completeRun(db, {
    runId: run.id,
    scoutingOutcome: 'candidates_found',
    result: { candidateCount: candidateRows.length, checksum: input.checksum },
  });

  const first = candidateRows[0];
  if (first) {
    await saveToWatchlist(db, {
      userId: user.id,
      playerId: first.playerId,
      runId: run.id,
      roleId: 'synthetic-role-a',
      snapshotId: input.snapshotId,
      snapshotAsOf: '2026-11-30',
      note: 'synthetic watchlist entry',
    });
  }
  return true;
}

async function ensureDemoUser(db: Db) {
  const existing = await findUserByAuthSubject(db, DEMO_SUBJECT);
  if (existing) return existing;
  return createUser(db, { authSubject: DEMO_SUBJECT, displayName: 'Synthetic demo user' });
}
