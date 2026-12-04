import {
  addPlayerSeasonStats,
  addSourceRecords,
  createPlayer,
  createSnapshotIdempotent,
  defineMetric,
  findMetricDefinition,
  markPlayerDobUnverified,
  recordObservation,
  transitionSnapshot,
  upsertDataSource,
  upsertSeason,
  verifyPlayerDob,
  type Db,
  type DataSnapshot,
} from '@wonderscout/db';
import { POSITION_SOURCE_FILE, SYNTHETIC_NAMESPACE, SYNTHETIC_URI_PREFIX } from '../constants.js';

/**
 * Deterministic synthetic snapshot builder. Every name, id and value is invented; the same options always produce
 * the same values. Used by the synthetic demo and by integration tests. It reads no real player data.
 *
 * Idempotent per (source, season, checksum, import version): when the snapshot already exists, nothing is written
 * and the existing row is returned with empty row lists.
 */

export const CALCULATION_VERSION = 'synthetic-scouting-v1';

export const AMC_METRICS = ['key_passes', 'big_chances_created', 'assists', 'through_balls'] as const;
export const FWL_METRICS = ['shots', 'goals', 'big_chances', 'dribbles'] as const;

export interface FixtureOptions {
  label: string;
  season: '2025-26' | '2026-27';
  playersPerPosition: number;
  seed: number;
  /** Source name and URI. Defaults to a permitted synthetic source. */
  source?: { name: string; uri: string; rightsStatus: 'permitted' | 'restricted' | 'unknown' };
  /** Snapshot status to end at. `active` by default. `staging` leaves it unvalidated. */
  finalStatus?: 'staging' | 'validated' | 'active';
  /** Index of the AMC player whose `assists` observation is recorded as not observed. */
  unobservedAssistsIndex?: number;
  /** Test-only fault injection: cite this record (from another snapshot) as evidence of one AMC `key_passes` value. */
  foreignEvidenceRecordId?: string;
}

export interface BuiltSnapshot {
  snapshot: DataSnapshot;
  seasonId: string;
  playerIds: string[];
  statRecordIdByPlayer: Map<string, string>;
  sourceRecordIds: string[];
}

/** mulberry32: small, deterministic 32-bit PRNG. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEASON_START: Record<FixtureOptions['season'], string> = {
  '2025-26': '2025-08-01',
  '2026-27': '2026-08-01',
};

export async function ensureSeason(db: Db, code: FixtureOptions['season']) {
  return upsertSeason(db, { code, startDate: SEASON_START[code] });
}

/** Namespace of a fictional provider fixture. Provider-shaped fixtures never carry the synthetic namespace. */
export const FIXTURE_PROVIDER_NAMESPACE = 'fictional-provider';

/** Registers the metric definitions used by the fixture once, in the namespace of its source. */
export async function ensureMetricDefinitions(db: Db, keys: readonly string[], namespace: string = SYNTHETIC_NAMESPACE) {
  const out = new Map<string, Awaited<ReturnType<typeof defineMetric>>>();
  for (const key of keys) {
    const existing = await findMetricDefinition(db, { sourceNamespace: namespace, metricKey: key, version: 1 });
    const definition =
      existing ??
      (await defineMetric(db, {
        sourceNamespace: namespace,
        metricKey: key,
        version: 1,
        unit: key === 'minutes' ? 'minutes' : 'count',
        formula: `synthetic count: ${key}`,
        aggregationPolicy: 'sum',
        sourceMapping: 'synthetic-stats',
      }));
    out.set(key, definition);
  }
  return out;
}

const ALL_KEYS = ['minutes', ...AMC_METRICS, ...FWL_METRICS] as const;

export async function buildSyntheticSnapshot(db: Db, options: FixtureOptions): Promise<BuiltSnapshot> {
  const season = await ensureSeason(db, options.season);
  const source =
    options.source ??
    ({
      name: 'synthetic-service-fixture',
      uri: `${SYNTHETIC_URI_PREFIX}service-test`,
      rightsStatus: 'permitted',
    } as const);
  const dataSource = await upsertDataSource(db, {
    name: source.name,
    uri: source.uri,
    rightsStatus: source.rightsStatus,
  });

  const definitions = await ensureMetricDefinitions(db, ALL_KEYS, options.source === undefined ? SYNTHETIC_NAMESPACE : FIXTURE_PROVIDER_NAMESPACE);
  const rand = prng(options.seed);

  const checksum = `checksum-${options.label}-${options.season}`;
  const { snapshot, created } = await createSnapshotIdempotent(db, {
    seasonId: season.id,
    sourceId: dataSource.id,
    sourceChecksum: checksum,
    importVersion: `synthetic-service-${options.label}`,
    dataAsOf: '2026-06-01',
  });
  if (!created) {
    return { snapshot, seasonId: season.id, playerIds: [], statRecordIdByPlayer: new Map(), sourceRecordIds: [] };
  }

  const positions: { playerId: string; code: 'AMC' | 'FWL'; index: number }[] = [];
  const playerIds: string[] = [];
  const playerSpecs: { id: string; code: 'AMC' | 'FWL'; index: number; minutes: number; dob: boolean; dobYear: number }[] = [];

  for (const code of ['AMC', 'FWL'] as const) {
    for (let index = 0; index < options.playersPerPosition; index++) {
      const player = await createPlayer(db, { displayName: `Synthetic ${code} ${options.label} ${index}` });
      playerIds.push(player.id);
      // The player chosen for the missing-evidence scenario is forced eligible on minutes and DOB, so that its
      // missing metric (not an earlier gate) is what the engine reports.
      const forced = code === 'AMC' && index === (options.unobservedAssistsIndex ?? -1);
      const minutesDraw = rand();
      const minutes = forced ? 2000 : minutesDraw < 0.1 ? 500 : 1000 + Math.floor(rand() * 2000);
      const dob = forced || rand() < 0.9;
      const dobYear = 2000 + Math.floor(rand() * 11);
      playerSpecs.push({ id: player.id, code, index, minutes, dob, dobYear });
      positions.push({ playerId: player.id, code, index });
      if (dob) {
        const month = String(1 + Math.floor(rand() * 12)).padStart(2, '0');
        const day = String(1 + Math.floor(rand() * 28)).padStart(2, '0');
        await verifyPlayerDob(db, {
          playerId: player.id,
          birthDate: `${dobYear}-${month}-${day}`,
          dobSourceRef: `evidence:dob-review:${options.label}:${player.id}`,
        });
      } else {
        await markPlayerDobUnverified(db, { playerId: player.id, status: 'unverified_source_value' });
      }
    }
  }

  // Source records: one stats row and one position row per player-season.
  const statsRows = playerSpecs.map((spec) => ({
    snapshotId: snapshot.id,
    sourceFile: 'synthetic-stats',
    sourceRowKey: `stats:${spec.id}:${options.season}`,
    contentChecksum: `stats-${spec.id}`,
    referenceLocator: `synthetic-stats#${spec.id}`,
    rawValue: null,
  }));
  const positionRows = positions.map((p) => ({
    snapshotId: snapshot.id,
    sourceFile: POSITION_SOURCE_FILE,
    sourceRowKey: `position:${p.playerId}:${options.season}`,
    contentChecksum: `position-${p.playerId}`,
    referenceLocator: `synthetic-positions#${p.playerId}`,
    rawValue: p.code,
  }));
  const insertedStats = await addSourceRecords(db, statsRows);
  const insertedPositions = await addSourceRecords(db, positionRows);
  const statRecordIdByPlayer = new Map<string, string>();
  for (const record of insertedStats) {
    const playerId = record.sourceRowKey.split(':')[1];
    if (playerId) statRecordIdByPlayer.set(playerId, record.id);
  }

  await addPlayerSeasonStats(
    db,
    playerSpecs.map((spec) => ({
      playerId: spec.id,
      seasonId: season.id,
      snapshotId: snapshot.id,
      positionGroup: spec.code === 'AMC' ? 'MID' : 'FWD',
      minutes: spec.minutes,
    })),
  );

  // Observations. Each one cites the player's stats source record. Missing values carry a reason and no source.
  for (const spec of playerSpecs) {
    const statId = statRecordIdByPlayer.get(spec.id);
    if (!statId) throw new Error(`fixture: no stats record for ${spec.id}`);
    const metricKeys = spec.code === 'AMC' ? AMC_METRICS : FWL_METRICS;

    await recordObservation(db, {
      observation: {
        playerId: spec.id,
        snapshotId: snapshot.id,
        metricDefinitionId: requireDefinition(definitions, 'minutes').id,
        value: spec.minutes,
        calculationVersion: CALCULATION_VERSION,
      },
      sourceRecordIds: [statId],
    });

    for (const key of metricKeys) {
      const unobserved = key === 'assists' && spec.code === 'AMC' && spec.index === (options.unobservedAssistsIndex ?? -1);
      const value = Math.floor(rand() * (key === 'assists' ? 12 : 60));
      const foreign = key === 'key_passes' && spec.code === 'AMC' && spec.index === 0 ? options.foreignEvidenceRecordId : undefined;
      await recordObservation(db, {
        observation: {
          playerId: spec.id,
          snapshotId: snapshot.id,
          metricDefinitionId: requireDefinition(definitions, key).id,
          value: unobserved ? null : value,
          nullReason: unobserved ? 'not_recorded' : null,
          calculationVersion: CALCULATION_VERSION,
        },
        sourceRecordIds: unobserved ? [] : [foreign ?? statId],
      });
    }
  }

  const target = options.finalStatus ?? 'active';
  let current: DataSnapshot = snapshot;
  if (target !== 'staging') {
    current = await transitionSnapshot(db, {
      snapshotId: snapshot.id,
      to: 'validated',
      coverageReportHash: `coverage-${options.label}`,
    });
  }
  if (target === 'active') {
    current = await transitionSnapshot(db, { snapshotId: snapshot.id, to: 'active' });
  }

  return {
    snapshot: current,
    seasonId: season.id,
    playerIds,
    statRecordIdByPlayer,
    sourceRecordIds: [...insertedStats, ...insertedPositions].map((r) => r.id),
  };
}

function requireDefinition(
  definitions: Map<string, Awaited<ReturnType<typeof defineMetric>>>,
  key: string,
): Awaited<ReturnType<typeof defineMetric>> {
  const definition = definitions.get(key);
  if (!definition) throw new Error(`fixture: no metric definition for ${key}`);
  return definition;
}
