import type { DobRecord, MetricInput, PlayerRecord, ScoutingQuery, SeasonCode, SourceId } from '../../src/index.js';

/**
 * Synthetic fixtures only. Identifiers use the `syn-` prefix; no real player, club or DOB is represented here.
 * Golden expectations are derived by hand in the test files, not by running the engine.
 */

export const EVAL_DATE = '2026-05-24';

export const BASE_QUERY: ScoutingQuery = {
  season: '2025-26',
  roleId: 'advanced-playmaker',
  evaluationDate: EVAL_DATE,
  ageMin: 18,
  ageMax: 23,
  limit: 5,
};

export const AP_METRICS = ['key_passes', 'big_chances_created', 'assists', 'through_balls'] as const;
export const IF_METRICS = ['shots', 'goals', 'big_chances', 'dribbles'] as const;

export function verifiedDob(isoDate = '2005-06-01', tag = 'dob'): DobRecord {
  return { status: 'verified', isoDate, sourceRecordId: `src:${tag}` };
}

interface PlayerOptions {
  playerId: string;
  position: string;
  metrics: Readonly<Record<string, number | null>>;
  season?: SeasonCode;
  source?: SourceId;
  minutes?: number | null;
  dob?: DobRecord;
}

/** Builds a valid synthetic player. Every metric and the minutes value carry a source record id, as the engine requires. */
export function syntheticPlayer(options: PlayerOptions): PlayerRecord {
  const source: SourceId = options.source ?? 'openplay';
  const metrics: Record<string, MetricInput> = {};
  for (const [key, value] of Object.entries(options.metrics)) {
    metrics[key] = { value, source, sourceRecordId: `src:${options.playerId}:${key}` };
  }
  return {
    provenance: 'synthetic-fixture',
    playerId: options.playerId,
    season: options.season ?? '2025-26',
    position: options.position,
    source,
    minutes: {
      value: options.minutes === undefined ? 900 : options.minutes,
      sourceRecordId: `src:${options.playerId}:minutes`,
    },
    dob: options.dob ?? verifiedDob('2005-06-01', options.playerId),
    metrics,
  };
}

function id(prefix: string, index: number): string {
  return `${prefix}-${String(index).padStart(2, '0')}`;
}

/**
 * Golden pool: 20 AMC players, 900 minutes each, every AP metric equal to the index i (1..20).
 * Per-90 equals i/10. Percentile of i among these 20 is (i - 0.5) * 5, so fitScore(i) = (i - 0.5) * 5.
 */
export function amcGoldenPool(count = 20): PlayerRecord[] {
  return Array.from({ length: count }, (_, index) => {
    const i = index + 1;
    const metrics = Object.fromEntries(AP_METRICS.map((key) => [key, i]));
    return syntheticPlayer({ playerId: id('syn-amc', i), position: 'AMC', metrics });
  });
}

/** 20 FWL players with every IF metric equal to i and 900 minutes. Same percentile structure as the AMC golden pool. */
export function fwlGoldenPool(count = 20): PlayerRecord[] {
  return Array.from({ length: count }, (_, index) => {
    const i = index + 1;
    const metrics = Object.fromEntries(IF_METRICS.map((key) => [key, i]));
    return syntheticPlayer({ playerId: id('syn-fwl', i), position: 'FWL', metrics });
  });
}

/**
 * 20 AMC players with identical per-90 values (exactly 1.0 per 90 minutes).
 * Players 01-10 play 900 minutes (count 10); players 11-20 play 1800 minutes (count 20).
 */
export function amcTiedPool(): PlayerRecord[] {
  return Array.from({ length: 20 }, (_, index) => {
    const i = index + 1;
    const minutes = i <= 10 ? 900 : 1800;
    const count = i <= 10 ? 10 : 20;
    const metrics = Object.fromEntries(AP_METRICS.map((key) => [key, count]));
    return syntheticPlayer({ playerId: id('syn-amc-tie', i), position: 'AMC', metrics, minutes });
  });
}

const GENERATED_POSITIONS = ['AMC', 'AMR', 'AML', 'ML', 'MR', 'FWL', 'FWR', 'DMC'] as const;
const GENERATED_METRICS = [...AP_METRICS, ...IF_METRICS] as const;

/** Small deterministic PRNG (mulberry32). Same seed, same sequence, on every platform. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Random but reproducible synthetic pool with realistic gaps: some missing DOB, some null minutes,
 * some null metrics, and both seasons. Used for invariant checks, not for golden values.
 */
export function generatedPool(seed: number, count: number): PlayerRecord[] {
  const rnd = mulberry32(seed);
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)] as T;
  const pad = (n: number): string => String(n).padStart(2, '0');

  return Array.from({ length: count }, (_, index) => {
    const season: SeasonCode = rnd() < 0.85 ? '2025-26' : '2026-27';
    const minutes = rnd() < 0.05 ? null : Math.floor(rnd() * 3200);
    const dob: DobRecord =
      rnd() < 0.9
        ? verifiedDob(`${1999 + Math.floor(rnd() * 12)}-${pad(1 + Math.floor(rnd() * 12))}-${pad(1 + Math.floor(rnd() * 28))}`)
        : { status: 'missing', sourceRecordId: null };
    const metrics = Object.fromEntries(
      GENERATED_METRICS.map((key) => [key, rnd() < 0.08 ? null : Math.floor(rnd() * 40)]),
    );
    return syntheticPlayer({
      playerId: `syn-gen-${seed}-${String(index).padStart(3, '0')}`,
      position: pick(GENERATED_POSITIONS),
      metrics,
      season,
      minutes,
      dob,
    });
  });
}
