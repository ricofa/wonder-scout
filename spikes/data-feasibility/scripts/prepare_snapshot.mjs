// Permission-gated preparation of pinned FPL/OpenPlay files. Dry-run by default; staging writes only.
// Uses the existing DuckDB spike dependency. Never downloads data, activates snapshots, or invokes a model.
import { readFile } from 'node:fs/promises';
import { withVerifiedFiles, PreparationError } from './verified-files.mjs';
import { parseArgs } from 'node:util';

async function main() {
  const { values } = parseArgs({ options: {
    manifest: { type: 'string' }, root: { type: 'string' }, permission: { type: 'string' },
    write: { type: 'boolean', default: false }, 'database-name': { type: 'string' },
  } });
  // Fail before even accessing the manifest or importing data libraries when no review has been supplied.
  if (!values.permission) throw new PreparationError('B1: --permission must identify an existing documented source-rights review');
  if (!values.manifest || !values.root) throw new PreparationError('--manifest and --root are required');
  const { requireSourcePermission, manifestChecksum, prepareFpl, prepareOpenPlay, ingestPreparedSnapshot, OPENPLAY_METRICS, digest } = await import('../../../packages/db/dist/ingestion/index.js');
  let manifest, permission;
  try {
    manifest = JSON.parse(await readFile(values.manifest, 'utf8'));
    permission = JSON.parse(await readFile(values.permission, 'utf8'));
  } catch { throw new PreparationError('source manifest or permission review is unreadable JSON'); }
  try { requireSourcePermission(manifest, permission, values.write ? ['processing', 'temporary_storage', 'storage'] : ['processing', 'temporary_storage']); }
  catch { throw new PreparationError('B1: permission scope or source manifest not approved'); }
  if (values.write && (!values['database-name'] || !process.env.REAL_DATA_DATABASE_URL)) throw new PreparationError('writes require explicit --database-name and REAL_DATA_DATABASE_URL; no default database is used');
  if (values.write) {
    const target = new URL(process.env.REAL_DATA_DATABASE_URL);
    if (decodeURIComponent(target.pathname.slice(1)) !== values['database-name']) throw new PreparationError('explicit database target does not match configured database');
  }
  const { prepared, seasonCoverage } = await withVerifiedFiles(manifest, permission, values.root, async (paths) => {
    // Decode only after processing permission and every source checksum passed.
    const { DuckDBInstance } = await import('@duckdb/node-api');
    const instance = await DuckDBInstance.create(':memory:');
    const con = await instance.connect();
    const q = (value) => `'${value.replace(/'/g, "''")}'`;
    async function rows(sql) {
      const result = await con.run(sql);
      const names = result.columnNames();
      return (await result.getRowsJS()).map((row) => Object.fromEntries(names.map((name, i) => [name, typeof row[i] === 'bigint' ? row[i].toString() : row[i]])));
    }
    function identifier(value, label) {
      if (value === null || value === undefined || String(value).trim() === '' || ['null', 'undefined', 'None'].includes(String(value))) throw new PreparationError(`missing source identifier ${label}`);
      if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new PreparationError(`invalid source identifier ${label}`);
      return String(value);
    }
    function number(value, label) {
      if (value === null || value === undefined || String(value).trim() === '') throw new PreparationError(`missing numeric source field ${label}`);
      const result = Number(value);
      if (!Number.isSafeInteger(result)) throw new PreparationError(`invalid numeric source field ${label}`);
      return result;
    }
    let prepared;
    let seasonCoverage;
    try {
      if (manifest.source === 'fpl') {
        if (!paths['players_raw.csv'] || !paths['gws/merged_gw.csv']) throw new PreparationError('FPL manifest requires players_raw.csv and gws/merged_gw.csv');
        const roster = await rows(`SELECT *, to_json(source_row)::VARCHAR AS __source_row_json FROM read_csv_auto(${q(paths['players_raw.csv'])}, all_varchar=true) AS source_row`);
        const fixtures = await rows(`SELECT *, to_json(source_row)::VARCHAR AS __source_row_json FROM read_csv_auto(${q(paths['gws/merged_gw.csv'])}, all_varchar=true) AS source_row`);
        const [coverage] = await rows(`SELECT max(substr(kickoff_time,1,10)) AS as_of, count(DISTINCT GW) AS gameweeks FROM read_csv_auto(${q(paths['gws/merged_gw.csv'])}, all_varchar=true) WHERE TRY_CAST(minutes AS INTEGER)>0`);
        if (coverage.as_of !== manifest.dataAsOf) throw new PreparationError('manifest data-as-of differs from played source fixtures');
        seasonCoverage = { playedGameweeks: number(coverage.gameweeks, 'gameweeks'), assumedSeasonGameweeks: 38, tacticalScoring: false };
        prepared = prepareFpl(manifest, roster.map((r) => ({
          sourceRowChecksum: digest(r.__source_row_json), id: number(r.id, 'id'), code: identifier(r.code, 'code'), firstName: r.first_name, secondName: r.second_name,
          birthDate: r.birth_date, position: [null, 'GK', 'DEF', 'MID', 'FWD'][number(r.element_type, 'element_type')],
          seasonTotals: { minutes: number(r.minutes, 'minutes'), goals: number(r.goals_scored, 'goals'), assists: number(r.assists, 'assists') },
        })), fixtures.map((r) => ({
          sourceRowChecksum: digest(r.__source_row_json), kickoffDate: String(r.kickoff_time ?? '').slice(0,10), element: number(r.element, 'element'), gameweek: number(r.GW, 'GW'), fixture: number(r.fixture, 'fixture'), team: identifier(r.team, 'team'),
          minutes: number(r.minutes, 'minutes'), goals: number(r.goals_scored, 'goals'), assists: number(r.assists, 'assists'),
        })));
      } else {
        if (manifest.season !== '2025-26') throw new PreparationError('OpenPlay has no 2026-27 tactical data');
        if (!paths['player_match_stats.parquet'] || !paths['matches.parquet']) throw new PreparationError('OpenPlay manifest requires player_match_stats.parquet and matches.parquet');
        const calendar = await rows(`SELECT CAST(match_id AS VARCHAR) AS match_id, strftime(date,'%Y-%m-%d') AS match_date FROM read_parquet(${q(paths['matches.parquet'])}) WHERE comp='eng' AND CAST(season AS VARCHAR)='2526'`);
        const calendarById = new Map();
        for (const match of calendar) {
        match.match_id = identifier(match.match_id, 'calendar match_id');
          if (calendarById.has(match.match_id)) throw new PreparationError('duplicate source calendar match');
          if (match.match_date < '2025-07-01' || match.match_date > manifest.dataAsOf) throw new PreparationError('source calendar date outside snapshot season/as-of');
          calendarById.set(match.match_id, match.match_date);
        }
        if ([...calendarById.values()].sort().at(-1) !== manifest.dataAsOf) throw new PreparationError('manifest data-as-of differs from season matches');
        seasonCoverage = { matches: calendar.length, tacticalScoring: false };
        const matches = await rows(`SELECT *, to_json(source_row)::VARCHAR AS __source_row_json FROM read_parquet(${q(paths['player_match_stats.parquet'])}) AS source_row WHERE comp='eng' AND CAST(season AS VARCHAR)='2526'`);
        for (const r of matches) if (!calendarById.has(identifier(r.match_id, 'match_id'))) throw new PreparationError('source statistics reference an unknown or out-of-scope calendar match');
        prepared = prepareOpenPlay(manifest, matches.map((r) => ({
          sourceRowChecksum: digest(r.__source_row_json), playerId: identifier(r.player_id, 'player_id'), player: r.player, matchId: identifier(r.match_id, 'match_id'), matchDate: calendarById.get(String(r.match_id)), competition: r.comp, season: manifest.season,
          played: r.played, position: r.position, team: identifier(r.team_id, 'team_id'), minutes: number(r.minutes_played, 'minutes_played'),
          metrics: Object.fromEntries(OPENPLAY_METRICS.map((key) => [key, r[key] === null ? null : number(r[key], key)])),
        })));
      }

    } finally { con.closeSync(); instance.closeSync(); }
    return { prepared, seasonCoverage };
  });
  const report = {
    source: manifest.source, season: manifest.season, dataAsOf: manifest.dataAsOf,
    manifestChecksum: manifestChecksum(manifest), contentChecksum: prepared.contentChecksum,
    mode: prepared.mode, players: prepared.players.length, duplicatesRemoved: prepared.duplicatesRemoved,
    dobVerifiedByAdapter: 0, gateB: 'not_approved', seasonCoverage,
  };
  if (values.write) {
    const { createDb } = await import('../../../packages/db/dist/index.js');
    const handle = createDb(process.env.REAL_DATA_DATABASE_URL);
    try {
      const actual = (await handle.pool.query('SELECT current_database() AS name')).rows[0].name;
      if (actual !== values['database-name']) throw new PreparationError('connected database differs from explicit target');
      const result = await ingestPreparedSnapshot(handle.db, prepared, permission);
      Object.assign(report, { database: actual, snapshotId: result.snapshot.id, status: result.snapshot.status, created: result.created });
    } finally { await handle.close(); }
  }
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  // Never expose driver SQL/parameters, connection strings, or decoded player rows in operator errors.
  const message = error instanceof PreparationError ? error.message : 'source preparation failed; inspect permissions, pinned files and explicit database target';
  console.error(message);
  process.exitCode = 1;
});
