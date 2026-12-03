import { canonical, compare, digest, calendarDate, sealImport, validateManifest, type ImportPlayer, type ImportRow, type PreparedImport, type SourceManifest } from './contracts.js';

export interface FplPlayerRow {
  id: number; code: string; firstName: string; secondName: string;
  birthDate: string | null; position: 'GK' | 'DEF' | 'MID' | 'FWD';
  seasonTotals: { minutes: number; goals: number; assists: number };
  sourceRowChecksum?: string;
}
export interface FplGameweekRow {
  element: number; gameweek: number; fixture: number; team: string;
  kickoffDate: string;
  minutes: number; goals: number; assists: number;
  sourceRowChecksum?: string;
}
export interface OpenPlayRow {
  playerId: string; player: string; matchId: string; competition: string; season: string;
  matchDate: string;
  played: boolean; position: string | null; team: string; minutes: number;
  metrics: Record<string, number | null>;
  sourceRowChecksum?: string;
}
export const OPENPLAY_METRICS = ['key_passes', 'big_chances_created', 'assists', 'through_balls', 'shots', 'goals', 'big_chances', 'dribbles'] as const;
const positions = new Set(['GK', 'DC', 'DL', 'DR', 'DMC', 'DMR', 'DML', 'MC', 'MR', 'ML', 'AMC', 'AMR', 'AML', 'FW', 'FWL', 'FWR', 'Sub']);

function integer(value: number, label: string, minimum = 0): void {
  if (!Number.isSafeInteger(value) || value < minimum) throw new Error(`invalid ${label}`);
}
function text(value: string, label: string): void {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`invalid ${label}`);
}
function row(file: string, key: string, value: unknown): ImportRow {
  const fullRowChecksum = (value as { sourceRowChecksum?: string }).sourceRowChecksum;
  if (fullRowChecksum !== undefined && !/^[a-f0-9]{64}$/.test(fullRowChecksum)) throw new Error('invalid full source-row checksum');
  return { file, key, checksum: fullRowChecksum ?? digest(canonical(value)), locator: `${file}#${key}` };
}
function matchDate(date: string, manifest: SourceManifest): void {
  if (!calendarDate(date) || date < `${manifest.season.slice(0, 4)}-07-01` || date > manifest.dataAsOf) throw new Error('match date outside snapshot season/as-of');
}
function unique<T>(rows: readonly T[], keyFor: (row: T) => string): { rows: T[]; removed: number } {
  const keys = new Map<string, T>();
  for (const item of rows) {
    const key = keyFor(item);
    if (keys.has(key) && canonical(keys.get(key)) !== canonical(item)) throw new Error(`conflicting duplicate: ${key}`);
    keys.set(key, item);
  }
  return { rows: [...keys].sort(([a], [b]) => compare(a, b)).map(([, item]) => item), removed: rows.length - keys.size };
}
function source(manifest: SourceManifest, expected: 'fpl' | 'openplay'): void {
  validateManifest(manifest);
  if (manifest.source !== expected) throw new Error('source manifest does not match adapter');
  for (const path of expected === 'fpl' ? ['players_raw.csv', 'gws/merged_gw.csv'] : ['player_match_stats.parquet']) {
    if (!manifest.files.some((file) => file.path === path)) throw new Error(`manifest missing parsed source file ${path}`);
  }
}
function finish(manifest: SourceManifest, players: ImportPlayer[], duplicatesRemoved: number): PreparedImport {
  for (const p of players) { p.rows.sort((a, b) => compare(a.key, b.key)); p.teams.sort(compare); }
  return sealImport({ manifest: { ...manifest, files: [...manifest.files].sort((a, b) => compare(a.path, b.path)) }, mode: manifest.season === '2026-27' ? 'discovery_only' : 'historical', players: players.sort((a, b) => compare(a.externalId, b.externalId)), duplicatesRemoved });
}

/** Pure adapter: callers must verify the pinned file bytes and processing permission before decoding real rows. */
export function prepareFpl(manifest: SourceManifest, players: readonly FplPlayerRow[], gameweeks: readonly FplGameweekRow[]): PreparedImport {
  source(manifest, 'fpl');
  const byElement = new Map<number, ImportPlayer>();
  const codes = new Set<string>();
  for (const p of players) {
    integer(p.id, 'identity', 1); text(p.code, 'identity');
    if (byElement.has(p.id) || codes.has(p.code)) throw new Error('duplicate FPL identity');
    if (!['GK', 'DEF', 'MID', 'FWD'].includes(p.position)) throw new Error('invalid position');
    text(`${p.firstName} ${p.secondName}`.trim(), 'name');
    const birth = p.birthDate?.trim() ?? '';
    const missing = ['', 'None', 'NULL', 'null'].includes(birth);
    byElement.set(p.id, {
      externalId: p.code, displayName: `${p.firstName} ${p.secondName}`.trim(),
      sourceBirthDate: missing ? null : birth,
      dobStatus: missing ? 'missing' : calendarDate(birth) && birth <= manifest.dataAsOf ? 'unverified_source_value' : 'invalid',
      position: p.position, minutes: 0, teams: [], metrics: { goals: 0, assists: 0 },
      rows: [row('players_raw.csv', `identity:${p.code}`, p)],
    });
    codes.add(p.code);
  }
  const deduped = unique(gameweeks, (r) => `${r.element}:${r.gameweek}:${r.fixture}`);
  for (const r of deduped.rows) {
    matchDate(r.kickoffDate, manifest);
    integer(r.gameweek, 'gameweek', 1); integer(r.fixture, 'fixture', 1);
    if (r.gameweek > 38) throw new Error('invalid gameweek');
    const p = byElement.get(r.element);
    if (!p) throw new Error('gameweek references unknown identity');
    integer(r.minutes, 'minutes'); integer(r.goals, 'goals'); integer(r.assists, 'assists');
    if (r.minutes > 120 || (r.minutes === 0 && (r.goals > 0 || r.assists > 0))) throw new Error('invalid minutes/stat consistency');
    p.minutes += r.minutes;
    p.metrics['goals']! += r.goals; p.metrics['assists']! += r.assists;
    if (!p.teams.includes(r.team)) p.teams.push(r.team);
    p.rows.push(row('gws/merged_gw.csv', `fixture:${r.element}:${r.gameweek}:${r.fixture}`, r));
  }
  for (const p of players) {
    const aggregate = byElement.get(p.id)!;
    for (const key of ['minutes', 'goals', 'assists'] as const) {
      integer(p.seasonTotals?.[key], `season totals ${key}`);
      if (p.seasonTotals[key] !== (key === 'minutes' ? aggregate.minutes : aggregate.metrics[key])) throw new Error(`FPL season totals mismatch for ${key}`);
    }
  }
  return finish(manifest, [...byElement.values()], deduped.removed);
}

/** Match-level totals only. Event-level rows are deliberately not accepted until their duplicate rules are approved. */
export function prepareOpenPlay(manifest: SourceManifest, matches: readonly OpenPlayRow[]): PreparedImport {
  source(manifest, 'openplay');
  if (manifest.season !== '2025-26') throw new Error('OpenPlay tactical data unavailable for 2026-27');
  const deduped = unique(matches, (r) => `${r.competition}:${r.season}:${r.matchId}:${r.playerId}`);
  const players = new Map<string, ImportPlayer>();
  const weights = new Map<string, Map<string, number>>();
  for (const r of deduped.rows) {
    if (r.season !== manifest.season) throw new Error('row season differs from manifest season');
    if (r.competition !== 'eng') throw new Error('row competition is not Premier League');
    matchDate(r.matchDate, manifest);
    text(r.playerId, 'identity'); text(r.player, 'name'); text(r.matchId, 'match');
    if (typeof r.played !== 'boolean') throw new Error('invalid played flag');
    integer(r.minutes, 'minutes');
    if (!r.played && r.minutes !== 0) throw new Error('unplayed row has minutes');
    if (r.position !== null && !positions.has(r.position)) throw new Error('unknown position');
    let p = players.get(r.playerId);
    if (!p) {
      p = { externalId: r.playerId, displayName: r.player, sourceBirthDate: null, dobStatus: 'missing', position: null, minutes: 0, teams: [], metrics: Object.fromEntries(OPENPLAY_METRICS.map((key) => [key, 0])), rows: [] };
      players.set(r.playerId, p); weights.set(r.playerId, new Map());
    } else if (p.displayName !== r.player) throw new Error('identity name differs within source season; review required');
    p.rows.push(row('player_match_stats.parquet', `match:${r.matchId}:${r.playerId}`, r));
    if (!p.teams.includes(r.team)) p.teams.push(r.team);
    if (!r.played) continue;
    p.minutes += r.minutes;
    if (r.position !== null && r.position !== 'Sub') {
      const positionsForPlayer = weights.get(r.playerId)!;
      positionsForPlayer.set(r.position, (positionsForPlayer.get(r.position) ?? 0) + r.minutes);
    }
    for (const key of OPENPLAY_METRICS) {
      const value = r.metrics[key];
      if (value === undefined) throw new Error(`missing metric column ${key}`);
      if (value !== null) integer(value, key);
      p.metrics[key] = value === null || p.metrics[key] === null ? null : p.metrics[key]! + value;
    }
  }
  for (const p of players.values()) {
    p.position = [...weights.get(p.externalId)!].sort(([a, av], [b, bv]) => bv - av || compare(a, b))[0]?.[0] ?? null;
  }
  return finish(manifest, [...players.values()], deduped.removed);
}
