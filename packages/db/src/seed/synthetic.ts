import { createHash } from 'node:crypto';

/**
 * Deterministic, clearly fictional fixture (TDD §3.1 Gate A). Names, teams, IDs and DOB values are invented.
 * The same seed always yields byte-identical JSON, so the checksum (and the idempotent import) is stable.
 * This file must never contain real FPL/OpenPlay data.
 */

export const SYNTHETIC_SEED = 20261130;
export const SYNTHETIC_SOURCE = {
  name: 'synthetic-gate-a-fixture',
  uri: 'urn:wonderscout:synthetic:gate-a',
  owner: 'WonderScout synthetic fixture generator',
  attribution: 'Fictional data generated for Gate A development and tests',
  rightsStatus: 'permitted' as const,
};
/**
 * v2 adds the engine contract that v1 lacked: a position source record per player and season, engine position codes,
 * and the AMC metrics the advanced-playmaker role requires. v1 snapshots are left untouched and stay in the database.
 */
export const SYNTHETIC_IMPORT_VERSION = 'synthetic-v2';
export const SYNTHETIC_DOB_REF = 'synthetic-fixture:dob-v1';
/** Must equal the scouting-service POSITION_SOURCE_FILE; a regression test pins the two together. */
export const SYNTHETIC_POSITION_SOURCE_FILE = 'synthetic-positions';
/** Metric keys required by the advanced-playmaker role (scouting-engine). */
export const SYNTHETIC_AMC_METRIC_KEYS = ['key_passes', 'big_chances_created', 'assists', 'through_balls'] as const;

export const SYNTHETIC_SEASONS = [
  { code: '2025-26', startDate: '2025-08-15', endDate: '2026-05-24', dataAsOf: '2026-05-24' },
  { code: '2026-27', startDate: '2026-08-14', endDate: null, dataAsOf: '2026-11-30' },
] as const;

export const SYNTHETIC_TEAMS = ['Synthetic FC Alpha', 'Synthetic FC Beta', 'Synthetic FC Gamma', 'Synthetic FC Delta'] as const;

type Position = 'GK' | 'DEF' | 'MID' | 'FWD';

/** Engine position code written to the position source record for each position group. */
export const SYNTHETIC_POSITION_CODE: Record<Position, string> = { GK: 'GK', DEF: 'CB', MID: 'AMC', FWD: 'FWL' };

export interface SyntheticPlayer {
  key: string;
  displayName: string;
  positionGroup: Position;
  positionCode: string;
  teamName: string;
  birthDate: string | null;
  dobStatus: 'verified' | 'unverified_source_value' | 'missing';
  fullTime: boolean;
}

export interface SyntheticStat {
  playerKey: string;
  seasonCode: string;
  minutes: number;
  goals: number;
  xgSum: number;
  passesCompleted: number;
  passesAttempted: number;
  tackles: number;
  keyPasses: number;
  bigChancesCreated: number;
  assists: number;
  throughBalls: number;
}

/** Small, fixed-state PRNG (mulberry32). Pure and portable across runtimes. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The trailing MID block is appended (not inserted) so the v1 players keep their keys and identities.
// The advanced-playmaker role needs at least 20 comparable peers per metric, so the AMC pool is 6 + 30 = 36.
// `fullTime` players always have a verified DOB and at least 900 minutes, so the peer pool survives the eligibility filters.
const POSITION_PLAN: { position: Position; count: number; fullTime?: boolean }[] = [
  { position: 'GK', count: 2 },
  { position: 'DEF', count: 6 },
  { position: 'MID', count: 6 },
  { position: 'FWD', count: 6 },
  { position: 'MID', count: 30, fullTime: true },
];

function birthDateFor(rng: () => number): string {
  // Years 2003 to 2010 inclusive, which spans the default [18, 23] age filter boundary for 2026-27.
  const year = 2003 + Math.floor(rng() * 8);
  const month = 1 + Math.floor(rng() * 12);
  const day = 1 + Math.floor(rng() * 28);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Builds the full synthetic fixture. Pure function: no I/O, no clock, no environment. */
export function buildSyntheticFixture() {
  const rng = createRng(SYNTHETIC_SEED);
  const players: SyntheticPlayer[] = [];
  let n = 0;
  for (const plan of POSITION_PLAN) {
    for (let i = 0; i < plan.count; i++) {
      n += 1;
      const key = `SYN-${String(n).padStart(3, '0')}`;
      const roll = rng();
      // Most DOBs are verified in the fixture; a few are unverified or missing to exercise eligibility failures.
      const drawn: SyntheticPlayer['dobStatus'] = roll < 0.8 ? 'verified' : roll < 0.9 ? 'unverified_source_value' : 'missing';
      const dobStatus = plan.fullTime ? 'verified' : drawn;
      players.push({
        key,
        displayName: `Synthetic Player ${String(n).padStart(3, '0')}`,
        positionGroup: plan.position,
        positionCode: SYNTHETIC_POSITION_CODE[plan.position],
        teamName: SYNTHETIC_TEAMS[Math.floor(rng() * SYNTHETIC_TEAMS.length)] ?? SYNTHETIC_TEAMS[0],
        birthDate: dobStatus === 'verified' ? birthDateFor(rng) : null,
        dobStatus,
        fullTime: plan.fullTime === true,
      });
    }
  }

  const stats: SyntheticStat[] = [];
  for (const season of SYNTHETIC_SEASONS) {
    for (const p of players) {
      const drawnMinutes = Math.floor(rng() * 3001);
      const minutes = p.fullTime ? Math.max(900, drawnMinutes) : drawnMinutes;
      const attempted = 20 + Math.floor(rng() * 60);
      stats.push({
        playerKey: p.key,
        seasonCode: season.code,
        minutes,
        goals: Math.floor(rng() * 8),
        xgSum: Math.round(rng() * 900) / 100,
        passesCompleted: Math.floor(attempted * (0.6 + rng() * 0.3)),
        passesAttempted: attempted,
        tackles: Math.floor(rng() * 40),
        keyPasses: Math.floor(rng() * 60),
        bigChancesCreated: Math.floor(rng() * 20),
        assists: Math.floor(rng() * 12),
        throughBalls: Math.floor(rng() * 30),
      });
    }
  }

  return { players, stats };
}

export function fixtureChecksum(fixture: ReturnType<typeof buildSyntheticFixture>): string {
  return createHash('sha256').update(JSON.stringify(fixture)).digest('hex');
}
