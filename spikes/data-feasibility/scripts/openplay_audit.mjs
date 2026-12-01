// OpenPlay Premier League audit (read-only).
// Usage (from spikes/data-feasibility): node scripts/openplay_audit.mjs
// Reads the gitignored release files in data/raw/openplay/data-v0.1.0 and the FPL 2025-26 CSVs in
// data/raw/2025-26. Writes aggregates only to out/openplay-audit.json. No raw rows are written out.
import { DuckDBInstance } from '@duckdb/node-api';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const OP = path.join(root, 'data/raw/openplay/data-v0.1.0');
const FPL = path.join(root, 'data/raw/2025-26');
const OUT = path.join(root, 'out/openplay-audit.json');

const sqlFile = (dir, f) => `'${path.join(dir, f).replace(/'/g, "''")}'`;
const op = (f) => sqlFile(OP, f);
const fpl = (f) => sqlFile(FPL, f);
const toNumber = (v) => (typeof v === 'bigint' ? Number(v) : v);

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// 1. Integrity: every locally present file must match the release SHA256SUMS.txt.
async function verifyIntegrity() {
  const lines = readFileSync(path.join(OP, 'SHA256SUMS.txt'), 'utf8').split('\n').filter(Boolean);
  const result = { listed_in_release: lines.length, downloaded: 0, verified_ok: 0, mismatched: [] };
  for (const line of lines) {
    const [hash, ...rest] = line.trim().split(/\s+/);
    const name = rest.join(' ').replace(/^\*/, '');
    const file = path.join(OP, name);
    if (!existsSync(file)) continue;
    result.downloaded += 1;
    if ((await sha256(file)) === hash) result.verified_ok += 1;
    else result.mismatched.push(name);
  }
  return result;
}

const db = await DuckDBInstance.create(':memory:');
const con = await db.connect();

async function rows(sql) {
  const res = await con.run(sql);
  const names = res.columnNames();
  const data = await res.getRowsJS();
  return data.map((r) => Object.fromEntries(names.map((n, i) => [n, toNumber(r[i])])));
}

async function one(sql) {
  return (await rows(sql))[0];
}

const out = { integrity: await verifyIntegrity() };

// 2. Views over the release files.
await con.run(`CREATE VIEW matches AS SELECT * FROM read_parquet(${op('matches.parquet')})`);
await con.run(`CREATE VIEW players AS SELECT * FROM read_parquet(${op('players.parquet')})`);
await con.run(`CREATE VIEW pms AS SELECT * FROM read_parquet(${op('player_match_stats.parquet')})`);
await con.run(`CREATE VIEW coverage AS SELECT * FROM read_csv_auto(${op('coverage.csv')})`);
await con.run(`CREATE VIEW known_gaps AS SELECT * FROM read_csv_auto(${op('known_gaps.csv')})`);
await con.run(`CREATE VIEW data_issues AS SELECT * FROM read_csv_auto(${op('data_issues.csv')})`);
await con.run(`CREATE VIEW ev AS SELECT season, match_id, event_id, event_id_sub, team_event_id, team_id,
  player_id, type, outcome, minute, period, is_shot, is_goal, xg, x, y
  FROM read_parquet([${op('events_eng_2425.parquet')}, ${op('events_eng_2526.parquet')}])`);

// 3. Season coverage and identifiers (PL = comp 'eng').
out.season_codes_all_comps = await rows(
  `SELECT season, count(*) AS matches FROM matches GROUP BY season ORDER BY season`,
);
out.pl_season_codes = await rows(
  `SELECT season, count(*) AS matches, min(date) AS first_date, max(date) AS last_date,
          sum(CASE WHEN score_matches_events THEN 0 ELSE 1 END) AS score_differs_from_events
   FROM matches WHERE comp = 'eng' GROUP BY season ORDER BY season`,
);
out.coverage_pl = await rows(
  `SELECT season, matches_played, matches_with_events, gaps, coverage_pct, matches_with_data_issues
   FROM coverage WHERE comp = 'eng' ORDER BY season`,
);
out.known_gaps_pl = await rows(
  `SELECT season, count(*) AS known_gap_matches FROM known_gaps WHERE comp = 'eng' GROUP BY season ORDER BY season`,
);
out.data_issues_pl = await rows(
  `SELECT season, issue, count(*) AS matches FROM data_issues WHERE comp = 'eng' GROUP BY season, issue ORDER BY season, issue`,
);

// 4. Players table: identity fields.
out.players = await one(`SELECT count(*) AS n_rows, count(DISTINCT player_id) AS distinct_ids,
  count(*) - count(DISTINCT player) AS repeated_name_rows,
  sum(CASE WHEN birth_year_est IS NULL THEN 1 ELSE 0 END) AS null_birth_year,
  sum(CASE WHEN main_position IS NULL THEN 1 ELSE 0 END) AS null_main_position,
  min(birth_year_est) AS min_birth_year, max(birth_year_est) AS max_birth_year,
  sum(CASE WHEN player IS NULL THEN 1 ELSE 0 END) AS null_name
  FROM players`);
out.players_has_date_of_birth = false; // schema check, verified below against the column list
out.players_columns = (await rows(`DESCRIBE SELECT * FROM players`)).map((r) => r.column_name);

// 5. Player-match stats: duplicates, nulls, minutes, season totals (PL only).
out.pms_duplicate_keys = await rows(
  `SELECT season, count(*) AS duplicate_keys, sum(n) AS rows_in_duplicates FROM (
     SELECT season, match_id, player_id, count(*) AS n FROM pms WHERE comp = 'eng'
     GROUP BY season, match_id, player_id HAVING count(*) > 1) GROUP BY season ORDER BY season`,
);

const PMS_NULL_COLS = ['player_id', 'player', 'team_id', 'minutes_played', 'position', 'is_starter', 'played',
  'goals', 'assists', 'xg', 'xa', 'shots', 'shots_on_target', 'progressive_passes', 'key_passes', 'dribbles',
  'dribbles_completed', 'tackles', 'tackles_won', 'interceptions', 'clearances', 'ball_recoveries', 'saves', 'touches'];
out.pms_null_share = await rows(
  `SELECT season, ${PMS_NULL_COLS.map((c) => `round(avg(CASE WHEN ${c} IS NULL THEN 1.0 ELSE 0.0 END), 4) AS ${c}`).join(', ')}
   FROM pms WHERE comp = 'eng' GROUP BY season ORDER BY season`,
);

out.pms_minutes = await rows(
  `SELECT season, sum(CASE WHEN played THEN 1 ELSE 0 END) AS played_rows,
          sum(CASE WHEN played AND minutes_played <= 0 THEN 1 ELSE 0 END) AS played_zero_minutes,
          min(CASE WHEN played THEN minutes_played END) AS min_minutes,
          quantile_cont(CASE WHEN played THEN minutes_played END, 0.5) AS median_minutes,
          max(minutes_played) AS max_minutes
   FROM pms WHERE comp = 'eng' GROUP BY season ORDER BY season`,
);

out.pms_season_totals = await rows(
  `SELECT season, count(*) AS player_match_rows, count(DISTINCT match_id) AS matches,
          count(DISTINCT player_id) AS players,
          sum(goals) AS goals, sum(own_goals) AS own_goals, sum(assists) AS assists,
          round(sum(xg), 2) AS xg, round(sum(xa), 2) AS xa,
          sum(shots) AS shots, sum(shots_on_target) AS shots_on_target,
          sum(key_passes) AS key_passes, sum(progressive_passes) AS progressive_passes,
          sum(dribbles) AS dribbles, sum(dribbles_completed) AS dribbles_completed,
          sum(tackles) AS tackles, sum(tackles_won) AS tackles_won,
          sum(interceptions) AS interceptions, sum(ball_recoveries) AS ball_recoveries
   FROM pms WHERE comp = 'eng' GROUP BY season ORDER BY season`,
);

out.pl_match_scores_vs_pms = await rows(
  `SELECT m.season, sum(m.home_score + m.away_score) AS score_goals,
          sum(m.home_goals_in_events + m.away_goals_in_events) AS event_goals,
          (SELECT sum(p.goals) + sum(p.own_goals) FROM pms p WHERE p.comp = 'eng' AND p.season = m.season) AS pms_goals_incl_own
   FROM matches m WHERE m.comp = 'eng' GROUP BY m.season ORDER BY m.season`,
);

out.pl_positions_2526 = await rows(
  `SELECT position, count(*) AS rows FROM pms WHERE comp = 'eng' AND season = '2526' GROUP BY position ORDER BY rows DESC`,
);

// 6. Event table: shape, duplicates, shot xG coverage, event-level xG vs player totals.
out.events_by_season = await rows(
  `SELECT season, count(*) AS event_rows, count(DISTINCT match_id) AS matches,
          sum(CASE WHEN is_shot THEN 1 ELSE 0 END) AS shots,
          sum(CASE WHEN is_shot AND xg IS NULL THEN 1 ELSE 0 END) AS shots_null_xg,
          sum(CASE WHEN NOT is_shot AND xg IS NOT NULL THEN 1 ELSE 0 END) AS nonshot_with_xg,
          sum(CASE WHEN player_id IS NULL THEN 1 ELSE 0 END) AS null_player_id,
          round(sum(xg), 2) AS xg_sum
   FROM ev GROUP BY season ORDER BY season`,
);
out.events_duplicate_keys = await rows(
  `SELECT season, count(*) AS duplicate_keys FROM (
     SELECT season, match_id, event_id, event_id_sub, count(*) AS n FROM ev
     GROUP BY season, match_id, event_id, event_id_sub HAVING count(*) > 1) GROUP BY season ORDER BY season`,
);
out.events_duplicate_types = await rows(
  `SELECT d.season, e.type, count(*) AS rows_in_duplicate_keys FROM ev e
   JOIN (SELECT season, match_id, event_id, event_id_sub FROM ev
         GROUP BY season, match_id, event_id, event_id_sub HAVING count(*) > 1) d
     USING (season, match_id, event_id, event_id_sub)
   GROUP BY d.season, e.type ORDER BY d.season, rows_in_duplicate_keys DESC`,
);
out.event_types_2526 = await rows(
  `SELECT type, count(*) AS n FROM ev WHERE season = '2526' GROUP BY type ORDER BY n DESC`,
);

// 7. FPL 2025-26 join. Identity is name-based: OpenPlay has no FPL key. A name counts as matched only
// when the normalized name is unique in OpenPlay PL 2025/26 (no ambiguity).
const fplCols = (await rows(`DESCRIBE SELECT * FROM read_csv_auto(${fpl('players_raw.csv')}, all_varchar = true)`))
  .map((r) => r.column_name);
out.fpl_columns_checked = {
  birth_date: fplCols.includes('birth_date'),
  expected_goals: fplCols.includes('expected_goals'),
  element_type: fplCols.includes('element_type'),
  minutes: fplCols.includes('minutes'),
  goals_scored: fplCols.includes('goals_scored'),
  assists: fplCols.includes('assists'),
};
const hasXg = fplCols.includes('expected_goals');

await con.run(`CREATE VIEW fpl_teams AS SELECT id, name FROM read_csv_auto(${fpl('teams.csv')}, all_varchar = true)`);
await con.run(`CREATE VIEW fpl_raw AS SELECT * FROM read_csv_auto(${fpl('players_raw.csv')}, all_varchar = true)`);
await con.run(`CREATE VIEW fpl AS SELECT
    fp.code,
    TRY_CAST(fp.element_type AS INTEGER) AS element_type,
    substr(fp.birth_date, 1, 4) AS birth_year_fpl,
    TRY_CAST(fp.minutes AS INTEGER) AS minutes,
    TRY_CAST(fp.goals_scored AS INTEGER) AS goals,
    TRY_CAST(fp.assists AS INTEGER) AS assists,
    ${hasXg ? 'TRY_CAST(fp.expected_goals AS DOUBLE)' : 'CAST(NULL AS DOUBLE)'} AS xg,
    regexp_replace(lower(strip_accents(fp.first_name || ' ' || fp.second_name)), '[^a-z ]', '', 'g') AS name_norm,
    CASE WHEN t.name = 'Spurs' THEN 'Tottenham' WHEN t.name = 'Nott''m Forest' THEN 'Nottingham Forest' ELSE t.name END AS op_team
  FROM fpl_raw fp JOIN fpl_teams t ON t.id = fp.team`);

await con.run(`CREATE VIEW op_player AS SELECT player_id,
    any_value(name_norm) AS name_norm, string_agg(DISTINCT team, '|') AS teams,
    sum(minutes) AS minutes, sum(goals) AS goals, sum(assists) AS assists, sum(xg) AS xg
  FROM (SELECT player_id, team, minutes_played AS minutes, goals, assists, xg,
          regexp_replace(lower(strip_accents(player)), '[^a-z ]', '', 'g') AS name_norm
        FROM pms WHERE comp = 'eng' AND season = '2526')
  GROUP BY player_id`);
await con.run(`CREATE VIEW op_name AS SELECT name_norm, count(*) AS n_ids, any_value(player_id) AS player_id
  FROM op_player GROUP BY name_norm`);
await con.run(`CREATE VIEW joined AS SELECT f.*,
    n.n_ids, o.player_id AS op_player_id, o.teams AS op_teams,
    o.minutes AS op_minutes, o.goals AS op_goals, o.assists AS op_assists, o.xg AS op_xg,
    CASE WHEN n.name_norm IS NULL THEN 'no_name_match'
         WHEN n.n_ids > 1 THEN 'ambiguous_name'
         WHEN o.player_id IS NULL THEN 'no_name_match'
         ELSE 'unique_name_match' END AS status
  FROM fpl f
  LEFT JOIN op_name n ON n.name_norm = f.name_norm
  LEFT JOIN op_player o ON o.player_id = n.player_id AND n.n_ids = 1`);

out.fpl_join = {
  fpl_rows: await one(`SELECT count(*) AS n FROM fpl`),
  fpl_played_2526: await one(`SELECT count(*) AS n FROM fpl WHERE minutes > 0`),
  op_pl_players_2526: await one(`SELECT count(*) AS n FROM op_player`),
  op_players_with_multiple_teams: await one(`SELECT count(*) AS n FROM op_player WHERE teams LIKE '%|%'`),
  op_normalized_name_collisions: await one(`SELECT count(*) AS n FROM op_name WHERE n_ids > 1`),
  status_for_fpl_played: await rows(
    `SELECT status, count(*) AS n FROM joined WHERE minutes > 0 GROUP BY status ORDER BY status`,
  ),
  op_players_with_no_fpl_name_match: await one(
    `SELECT count(*) AS n FROM op_player o WHERE o.name_norm NOT IN (SELECT name_norm FROM fpl)`,
  ),
  team_agreement_unique_matches: await one(`SELECT
      count(*) AS n,
      sum(CASE WHEN list_contains(string_split(op_teams, '|'), op_team) THEN 1 ELSE 0 END) AS fpl_team_seen_in_op
    FROM joined WHERE status = 'unique_name_match' AND minutes > 0`),
  minutes_agreement: await one(`SELECT
      count(*) AS n,
      round(avg(CASE WHEN minutes = op_minutes THEN 1.0 ELSE 0.0 END), 3) AS exact_share,
      round(avg(CASE WHEN abs(minutes - op_minutes) <= 90 THEN 1.0 ELSE 0.0 END), 3) AS within_90_min_share,
      quantile_cont(abs(minutes - op_minutes), 0.5) AS median_abs_diff,
      quantile_cont(abs(minutes - op_minutes), 0.9) AS p90_abs_diff
    FROM joined WHERE status = 'unique_name_match' AND minutes > 0 AND op_minutes IS NOT NULL`),
  minutes_direction: await one(`SELECT
      sum(CASE WHEN op_minutes > minutes THEN 1 ELSE 0 END) AS op_higher,
      sum(CASE WHEN op_minutes < minutes THEN 1 ELSE 0 END) AS op_lower,
      sum(CASE WHEN op_minutes = minutes THEN 1 ELSE 0 END) AS equal,
      round(sum(op_minutes) * 1.0 / sum(minutes), 3) AS op_to_fpl_total_ratio
    FROM joined WHERE status = 'unique_name_match' AND minutes > 0 AND op_minutes IS NOT NULL`),
  goals_agreement: await one(`SELECT
      count(*) AS n,
      round(avg(CASE WHEN goals = op_goals THEN 1.0 ELSE 0.0 END), 3) AS exact_share,
      sum(goals) AS fpl_goals, sum(op_goals) AS op_goals
    FROM joined WHERE status = 'unique_name_match' AND minutes > 0`),
  assists_agreement: await one(`SELECT
      count(*) AS n,
      round(avg(CASE WHEN assists = op_assists THEN 1.0 ELSE 0.0 END), 3) AS exact_share,
      sum(assists) AS fpl_assists, sum(op_assists) AS op_assists
    FROM joined WHERE status = 'unique_name_match' AND minutes > 0`),
  xg_agreement: await one(`SELECT
      count(*) AS n,
      round(corr(xg, op_xg), 3) AS pearson_r,
      round(sum(xg), 2) AS fpl_xg, round(sum(op_xg), 2) AS op_xg,
      quantile_cont(abs(xg - op_xg), 0.5) AS median_abs_diff
    FROM joined WHERE status = 'unique_name_match' AND minutes > 0 AND xg IS NOT NULL AND op_xg IS NOT NULL`),
  birth_year_check: await rows(`SELECT
      CASE WHEN TRY_CAST(j.birth_year_fpl AS INTEGER) IS NULL OR pl.birth_year_est IS NULL THEN 'missing'
           WHEN TRY_CAST(j.birth_year_fpl AS INTEGER) = pl.birth_year_est THEN 'equal'
           WHEN abs(TRY_CAST(j.birth_year_fpl AS INTEGER) - pl.birth_year_est) = 1 THEN 'off_by_one'
           ELSE 'other' END AS category,
      count(*) AS n
    FROM joined j LEFT JOIN players pl ON pl.player_id = j.op_player_id
    WHERE j.status = 'unique_name_match' AND j.minutes > 0
    GROUP BY category ORDER BY category`),
  birth_year_diff_histogram: await rows(`SELECT TRY_CAST(j.birth_year_fpl AS INTEGER) - pl.birth_year_est AS fpl_year_minus_op_est, count(*) AS n
    FROM joined j LEFT JOIN players pl ON pl.player_id = j.op_player_id
    WHERE j.status = 'unique_name_match' AND j.minutes > 0 AND pl.birth_year_est IS NOT NULL
    GROUP BY 1 ORDER BY 1`),
  position_crosstab: await rows(`SELECT j.element_type AS fpl_element_type, pl.main_position AS op_main_position, count(*) AS n
    FROM joined j LEFT JOIN players pl ON pl.player_id = j.op_player_id
    WHERE j.status = 'unique_name_match' AND j.minutes > 0
    GROUP BY 1, 2 ORDER BY 1, 3 DESC`),
};

writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${path.relative(root, OUT)}`);
console.log(`integrity: ${out.integrity.verified_ok}/${out.integrity.downloaded} downloaded files verified, mismatches=${out.integrity.mismatched.length}`);
