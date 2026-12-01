// Prompt 09B: finalize provisional data contracts (read-only; aggregates only; no scoring).
// Usage (from spikes/data-feasibility): node scripts/finalize_contracts_audit.mjs
// Writes out/finalize-contracts-audit.json. Names, codes and rows are never written.
// Identity rule and age rule are the same as scripts/tactical_role_audit.mjs (reused, not re-derived).
import { DuckDBInstance } from '@duckdb/node-api';
import { createHash } from 'node:crypto';
import { createReadStream, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const OP = path.join(root, 'data/raw/openplay/data-v0.1.0');
const FPL25 = path.join(root, 'data/raw/2025-26');
const FPL26 = path.join(root, 'data/raw/2026-27');
const OUT = path.join(root, 'out/finalize-contracts-audit.json');

const CFG = {
  bands: { default_18_23: [18, 23], configurable_16_25: [16, 25], strict_u23_18_22: [18, 22] },
  thresholds: [450, 900, 1350],
  peer_floor_candidate: 20,
  birth_year_tolerance: 1, // proposed auto-accept rule (Prompt 09), not approved
  assumed_fpl_season_gws: 38, // assumption: standard Premier League length; used only for pro-rata minutes
};
const ROLE_POSITIONS = {
  'advanced-playmaker': ['AMC', 'AMR', 'AML'],
  'inside-forward': ['AML', 'AMR', 'ML', 'MR', 'FWL', 'FWR'],
  'progressive-midfielder': ['DMC', 'MC'],
  'ball-winning-midfielder': ['DMC', 'MC', 'DMR', 'DML'],
  'pressing-forward': ['FW', 'FWL', 'FWR'],
  'sweeper-keeper': ['GK'],
  'defensive-centre-back': ['DC'],
  'attacking-fullback': ['DL', 'DR'],
};
const ROLE_COLUMNS = {
  'advanced-playmaker': ['key_passes', 'big_chances_created', 'assists', 'through_balls'],
  'inside-forward': ['shots', 'goals', 'big_chances', 'dribbles'],
  'progressive-midfielder': ['progressive_passes', 'passes_completed', 'passes_final_third', 'key_passes'],
  'ball-winning-midfielder': ['tackles', 'interceptions', 'ball_recoveries'],
  'pressing-forward': [],
  'sweeper-keeper': ['keeper_sweeper', 'claims', 'saves'],
  'defensive-centre-back': ['clearances', 'interceptions', 'tackles', 'aerials_won'],
  'attacking-fullback': ['crosses', 'dribbles', 'passes_final_third'],
};
const GROUP_OF = {
  GK: ['GK'], DEF: ['DC', 'DL', 'DR', 'DMC', 'DMR', 'DML'], MID: ['MC', 'MR', 'ML', 'AMC', 'AMR', 'AML'], FWD: ['FW', 'FWL', 'FWR'],
};

// ---- helpers ----
const q = (p) => `'${p.replace(/'/g, "''")}'`;
const toNumber = (v) => (typeof v === 'bigint' ? Number(v) : v);
const isMissingDob = (s) => s === null || s === undefined || ['', 'None', 'NULL', 'null'].includes(String(s).trim());
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
function parseDob(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return d;
}
function ageOn(dob, asOf) {
  const y = asOf.getUTCFullYear(); const m = asOf.getUTCMonth(); const d = asOf.getUTCDate();
  let bm = dob.getUTCMonth(); let bd = dob.getUTCDate();
  if (bm === 1 && bd === 29 && !isLeap(y)) { bm = 2; bd = 1; }
  const reached = m > bm || (m === bm && d >= bd);
  return y - dob.getUTCFullYear() - (reached ? 0 : 1);
}
const ageFrom = (b, asOfIso) => { const d = parseDob(b); return d ? ageOn(d, new Date(`${asOfIso}T00:00:00Z`)) : null; };
const inBand = (age, [lo, hi]) => age !== null && age >= lo && age <= hi;
const round = (x, d = 3) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);
const quantile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))] : null);
const sha256 = (file) => new Promise((resolve, reject) => {
  const h = createHash('sha256');
  createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

// Self-tests (age rule, same as the audit script). Fail the run if they do not hold.
const selfTests = {
  leap_day_before_1_march_2025_is_24: ageFrom('2000-02-29', '2025-02-28') === 24,
  leap_day_on_1_march_2025_is_25: ageFrom('2000-02-29', '2025-03-01') === 25,
  birthday_eve_is_17: ageFrom('2007-06-15', '2025-06-14') === 17,
  birthday_is_18: ageFrom('2007-06-15', '2025-06-15') === 18,
  invalid_calendar_date_rejected: parseDob('2001-02-30') === null,
};
if (!Object.values(selfTests).every(Boolean)) throw new Error(`age self-test failed: ${JSON.stringify(selfTests)}`);

// ---- DuckDB views ----
const db = await DuckDBInstance.create(':memory:');
const con = await db.connect();
async function rows(sql) {
  const res = await con.run(sql);
  const names = res.columnNames();
  const data = await res.getRowsJS();
  return data.map((r) => Object.fromEntries(names.map((n, i) => [n, toNumber(r[i])])));
}
const one = async (sql) => (await rows(sql))[0];

await con.run(`CREATE VIEW pms AS SELECT * FROM read_parquet(${q(path.join(OP, 'player_match_stats.parquet'))})`);
await con.run(`CREATE VIEW matches AS SELECT * FROM read_parquet(${q(path.join(OP, 'matches.parquet'))})`);
await con.run(`CREATE VIEW players AS SELECT * FROM read_parquet(${q(path.join(OP, 'players.parquet'))})`);
const pmsCols = new Set((await rows(`DESCRIBE SELECT * FROM pms`)).map((r) => r.column_name));

const asOfOP = (await one(`SELECT strftime(max(date), '%Y-%m-%d') AS d FROM matches WHERE comp = 'eng' AND season = '2526'`)).d;
const GW26 = q(path.join(FPL26, 'gws', 'merged_gw.csv'));
const gwCompleted = Number((await one(`SELECT max(TRY_CAST(GW AS INTEGER)) AS g FROM read_csv_auto(${GW26}, all_varchar = true) WHERE TRY_CAST(minutes AS INTEGER) > 0`)).g);
const asOfFPL26 = (await one(`SELECT strftime(max(TRY_CAST(substr(kickoff_time, 1, 10) AS DATE)), '%Y-%m-%d') AS d
  FROM read_csv_auto(${GW26}, all_varchar = true) WHERE TRY_CAST(minutes AS INTEGER) > 0`)).d;

await con.run(`CREATE VIEW op_season AS SELECT player_id,
  any_value(regexp_replace(lower(strip_accents(player)), '[^a-z ]', '', 'g')) AS name_norm,
  sum(CASE WHEN played THEN minutes_played ELSE 0 END) AS op_minutes
  FROM pms WHERE comp = 'eng' AND season = '2526' GROUP BY player_id`);
await con.run(`CREATE VIEW op_pos AS SELECT player_id, position, sum(minutes_played) AS m FROM pms
  WHERE comp = 'eng' AND season = '2526' AND played AND position IS NOT NULL AND position <> 'Sub' GROUP BY player_id, position`);
await con.run(`CREATE VIEW op_modal AS SELECT player_id, position AS modal_pos FROM (
  SELECT *, row_number() OVER (PARTITION BY player_id ORDER BY m DESC, position) AS rn FROM op_pos) WHERE rn = 1`);
await con.run(`CREATE VIEW op_pl AS SELECT s.player_id, s.name_norm, s.op_minutes, mp.modal_pos, pl.birth_year_est
  FROM op_season s LEFT JOIN op_modal mp ON mp.player_id = s.player_id LEFT JOIN players pl ON pl.player_id = s.player_id`);
await con.run(`CREATE VIEW op_name AS SELECT name_norm, count(*) AS n_ids, any_value(player_id) AS player_id FROM op_pl GROUP BY name_norm`);

const raw25 = `read_csv_auto(${q(path.join(FPL25, 'players_raw.csv'))}, all_varchar = true)`;
const raw26 = `read_csv_auto(${q(path.join(FPL26, 'players_raw.csv'))}, all_varchar = true)`;
await con.run(`CREATE VIEW fpl25 AS SELECT code, TRY_CAST(id AS INTEGER) AS fpl_id, TRY_CAST(element_type AS INTEGER) AS element_type,
  birth_date, lower(has_temporary_code) = 'true' AS temp_code, TRY_CAST(minutes AS INTEGER) AS fpl_minutes,
  regexp_replace(lower(strip_accents(first_name || ' ' || second_name)), '[^a-z ]', '', 'g') AS name_norm FROM ${raw25}`);
await con.run(`CREATE VIEW fpl26 AS SELECT code, TRY_CAST(id AS INTEGER) AS fpl_id, TRY_CAST(element_type AS INTEGER) AS element_type,
  birth_date, lower(has_temporary_code) = 'true' AS temp_code, TRY_CAST(minutes AS INTEGER) AS minutes FROM ${raw26}`);
await con.run(`CREATE VIEW fpl25_joined AS SELECT f.*,
  CASE WHEN n.name_norm IS NULL THEN 'no_name_match' WHEN n.n_ids > 1 THEN 'ambiguous_name'
       WHEN n.player_id IS NULL THEN 'no_name_match' ELSE 'unique_name_match' END AS status,
  CASE WHEN n.n_ids = 1 THEN n.player_id END AS op_player_id
  FROM fpl25 f LEFT JOIN op_name n ON n.name_norm = f.name_norm`);

// ---- row-level pulls (in memory only) ----
const f25 = (await rows(`SELECT j.code, j.element_type, j.birth_date, j.temp_code, j.fpl_minutes, j.status, j.op_player_id,
    o.op_minutes, o.modal_pos, o.birth_year_est FROM fpl25_joined j LEFT JOIN op_pl o ON o.player_id = j.op_player_id`))
  .map((r) => ({ ...r, age_ref: ageFrom(r.birth_date, asOfOP) }));
const f26 = (await rows(`SELECT code, element_type, birth_date, temp_code, minutes FROM fpl26`))
  .map((r) => ({ ...r, age_ref: ageFrom(r.birth_date, asOfFPL26) }));

// Per-player null counts for each role's required OpenPlay columns (played rows only).
// strict=true: any missing column → null (no player can pass). strict=false: use only columns present in the release.
async function nullFreeByPlayer(cols, strict = true) {
  const present = cols.filter((c) => pmsCols.has(c));
  if (!present.length || (strict && present.length !== cols.length)) return null;
  const expr = present.map((c) => `(${c} IS NULL)`).join(' OR ');
  const data = await rows(`SELECT player_id, sum(CASE WHEN ${expr} THEN 1 ELSE 0 END) AS null_rows
    FROM pms WHERE comp = 'eng' AND season = '2526' AND played GROUP BY player_id`);
  return new Map(data.map((r) => [r.player_id, r.null_rows === 0]));
}

// ---- Task 1: U23 intersection funnel ----
const funnel = (list, band, nullFree) => {
  const stages = [];
  let cur = list.filter((r) => inBand(r.age_ref, band));
  stages.push({ stage: 'in age band at as-of date (valid DOB)', n: cur.length });
  cur = cur.filter((r) => r.status === 'unique_name_match');
  stages.push({ stage: '+ unique normalized-name identity match', n: cur.length });
  cur = cur.filter((r) => r.birth_year_est !== null && Math.abs(Number(String(r.birth_date).slice(0, 4)) - r.birth_year_est) <= CFG.birth_year_tolerance);
  stages.push({ stage: `+ FPL birth year within ±${CFG.birth_year_tolerance} of OpenPlay estimate`, n: cur.length });
  const fplGate = cur.filter((r) => r.fpl_minutes >= 900);
  stages.push({ stage: '+ FPL minutes ≥ 900 (2025/26)', n: fplGate.length });
  cur = cur.filter((r) => r.fpl_minutes >= 900 && r.op_minutes >= 900);
  stages.push({ stage: '+ OpenPlay minutes ≥ 900 (tactical basis)', n: cur.length });
  if (nullFree) {
    cur = cur.filter((r) => nullFree.get(r.op_player_id) === true);
    stages.push({ stage: '+ all OpenPlay role columns non-null in played rows', n: cur.length });
  }
  return { stages, players: cur };
};
const unionCols = [...new Set(Object.values(ROLE_COLUMNS).flat())];
// Funnel uses only the role columns the release actually contains (missing ones are listed in the output).
const nullFreeUnion = await nullFreeByPlayer(unionCols, false);
const unionMissing = unionCols.filter((c) => !pmsCols.has(c));
const intersection = {};
for (const [bk, band] of Object.entries(CFG.bands)) {
  const f = funnel(f25, band, nullFreeUnion);
  intersection[bk] = {
    band: `${band[0]}-${band[1]}`,
    funnel: f.stages,
    role_columns_missing_from_release: unionMissing,
    excluded_missing_dob: f25.filter((r) => isMissingDob(r.birth_date)).length,
  };
}
// Per-role intersection within the default band (role's own OpenPlay positions and own null-free columns).
const perRole = {};
for (const [roleId, positions] of Object.entries(ROLE_POSITIONS)) {
  const nf = await nullFreeByPlayer(ROLE_COLUMNS[roleId]);
  const base = f25.filter((r) => inBand(r.age_ref, CFG.bands.default_18_23) && r.status === 'unique_name_match'
    && Math.abs(Number(String(r.birth_date).slice(0, 4)) - (r.birth_year_est ?? NaN)) <= CFG.birth_year_tolerance
    && positions.includes(r.modal_pos));
  const count = (min) => base.filter((r) => r.fpl_minutes >= min && r.op_minutes >= min
    && (nf === null ? false : nf.get(r.op_player_id) === true)).length;
  perRole[roleId] = nf === null ? { note: 'role column missing or no required columns' }
    : { positions, identity_and_dob_gate_pass: base.length, at_450: count(450), at_900: count(900), at_1350: count(1350) };
}
intersection.per_role_default_band = perRole;

// ---- Task 2: DOB reconciliation for codes present in both FPL seasons ----
const byCode25 = new Map(f25.map((r) => [r.code, r]));
const isoYear = (s) => Number(String(s).slice(0, 4));
const dobCats = {
  both_missing: 0, missing_2025_26_only: 0, missing_2026_27_only: 0,
  both_present_equal: 0, both_present_differ_same_year: 0, both_present_differ_year_1: 0, both_present_differ_year_more: 0,
};
const raw_string_mismatch_all_shared = { count: 0 };
const resolvable = { supports_2025_26: 0, supports_2026_27: 0, neither_or_both: 0, no_openplay_estimate: 0 };
const tempCodeShared = { shared: 0, temp_code_either_season: 0 };
let sharedCount = 0;
for (const r26 of f26) {
  const r25 = byCode25.get(r26.code);
  if (!r25) continue;
  sharedCount += 1;
  if (r25.birth_date !== r26.birth_date) raw_string_mismatch_all_shared.count += 1;
  const m25 = isMissingDob(r25.birth_date); const m26 = isMissingDob(r26.birth_date);
  if (m25 && m26) dobCats.both_missing += 1;
  else if (m25) dobCats.missing_2025_26_only += 1;
  else if (m26) dobCats.missing_2026_27_only += 1;
  else if (r25.birth_date === r26.birth_date) dobCats.both_present_equal += 1;
  else {
    const dy = Math.abs(isoYear(r25.birth_date) - isoYear(r26.birth_date));
    if (dy === 0) dobCats.both_present_differ_same_year += 1;
    else if (dy === 1) dobCats.both_present_differ_year_1 += 1;
    else dobCats.both_present_differ_year_more += 1;
    // Which season's DOB agrees with the OpenPlay birth-year estimate (only for identity-matched 2025/26 rows).
    if (r25.birth_year_est === null || r25.birth_year_est === undefined) resolvable.no_openplay_estimate += 1;
    else {
      const a = isoYear(r25.birth_date) === r25.birth_year_est;
      const b = isoYear(r26.birth_date) === r25.birth_year_est;
      if (a && !b) resolvable.supports_2025_26 += 1;
      else if (b && !a) resolvable.supports_2026_27 += 1;
      else resolvable.neither_or_both += 1;
    }
  }
  tempCodeShared.shared += 1;
  if (r25.temp_code || r26.temp_code) tempCodeShared.temp_code_either_season += 1;
}
const dobReconciliation = {
  shared_codes: sharedCount,
  raw_string_mismatch_like_prior_audit: raw_string_mismatch_all_shared.count,
  categories: dobCats,
  conflicts_resolvable_by_openplay_year_estimate: resolvable,
  note: 'The OpenPlay birth_year_est is an estimate. It can indicate which DOB is plausible; it cannot verify a DOB. No DOB is corrected or imputed.',
  temp_code: tempCodeShared,
  temp_code_flag_counts: {
    fpl_2025_26_rows: f25.filter((r) => r.temp_code).length,
    fpl_2026_27_rows: f26.filter((r) => r.temp_code).length,
  },
};

// Name agreement (exact string, as Prompt 07 counted) cross-tabbed with DOB category for shared codes.
const nameVsDob = await rows(`WITH a AS (SELECT code, first_name || ' ' || second_name AS nm, birth_date AS d25 FROM ${raw25}),
  b AS (SELECT code, first_name || ' ' || second_name AS nm, birth_date AS d26 FROM ${raw26}),
  j AS (SELECT a.code, a.nm = b.nm AS name_same, a.d25, b.d26 FROM a JOIN b USING (code))
  SELECT CASE WHEN name_same THEN 'exact_name_same' ELSE 'exact_name_differs' END AS name_check,
    CASE WHEN d25 IN ('None', '') OR d26 IN ('None', '') THEN
      (CASE WHEN d25 IN ('None', '') AND d26 IN ('None', '') THEN 'both_missing'
            WHEN d25 IN ('None', '') THEN 'missing_2025_26' ELSE 'missing_2026_27' END)
    WHEN d25 = d26 THEN 'dob_equal' ELSE 'dob_differs' END AS dob_check,
    count(*) AS n FROM j GROUP BY 1, 2 ORDER BY 1, 2`);
dobReconciliation.name_check_vs_dob_on_shared_codes = nameVsDob;

// ---- Task 3: minutes and peer policy ----
const played25 = f25.filter((r) => r.fpl_minutes > 0);
const opPlayed = (await rows(`SELECT op_minutes, modal_pos FROM op_pl WHERE op_minutes > 0`));
const dist = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return { n: s.length, p10: quantile(s, 0.1), p25: quantile(s, 0.25), p50: quantile(s, 0.5), p75: quantile(s, 0.75), p90: quantile(s, 0.9) };
};
const thrCount = (arr, t) => arr.filter((x) => x >= t).length;
const u23Default = f25.filter((r) => inBand(r.age_ref, CFG.bands.default_18_23) && r.status === 'unique_name_match');
const groupOf = (pos) => Object.keys(GROUP_OF).find((g) => GROUP_OF[g].includes(pos)) ?? (pos ? 'unmapped' : 'no_label');
const groupsHist = {};
for (const r of opPlayed) {
  const g = groupOf(r.modal_pos);
  groupsHist[g] ??= { players_with_minutes: 0, ge_450: 0, ge_900: 0, ge_1350: 0 };
  groupsHist[g].players_with_minutes += 1;
  groupsHist[g].ge_450 += r.op_minutes >= 450 ? 1 : 0;
  groupsHist[g].ge_900 += r.op_minutes >= 900 ? 1 : 0;
  groupsHist[g].ge_1350 += r.op_minutes >= 1350 ? 1 : 0;
}
const fplGroupNames = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
const fplGroupCurrent = {};
for (const r of f26.filter((x) => x.minutes > 0)) {
  const g = fplGroupNames[r.element_type] ?? 'unknown';
  fplGroupCurrent[g] ??= { players_with_minutes: 0, u23_default_band: 0 };
  fplGroupCurrent[g].players_with_minutes += 1;
  if (inBand(r.age_ref, CFG.bands.default_18_23)) fplGroupCurrent[g].u23_default_band += 1;
}
const prorata = (full) => Math.round((full * gwCompleted) / CFG.assumed_fpl_season_gws);
const current = {
  as_of: asOfFPL26,
  gameweeks_with_minutes: gwCompleted,
  assumed_season_gws: CFG.assumed_fpl_season_gws,
  prorata_thresholds: { 450: prorata(450), 900: prorata(900), 1350: prorata(1350) },
  u23_default_band_fpl_minutes_ge_prorata: {
    '450_full_season_equivalent': f26.filter((r) => inBand(r.age_ref, CFG.bands.default_18_23) && r.minutes >= prorata(450)).length,
    '900_full_season_equivalent': f26.filter((r) => inBand(r.age_ref, CFG.bands.default_18_23) && r.minutes >= prorata(900)).length,
    '1350_full_season_equivalent': f26.filter((r) => inBand(r.age_ref, CFG.bands.default_18_23) && r.minutes >= prorata(1350)).length,
  },
  u23_default_band_fpl_minutes_absolute: {
    ge_450: f26.filter((r) => inBand(r.age_ref, CFG.bands.default_18_23) && r.minutes >= 450).length,
    ge_900: f26.filter((r) => inBand(r.age_ref, CFG.bands.default_18_23) && r.minutes >= 900).length,
  },
  peer_groups_fpl_element_type: fplGroupCurrent,
  comparability: 'FPL element_type has four groups (GK, DEF, MID, FWD). It is not comparable to OpenPlay tactical positions, so 2026/27 has no tactical peer group.',
};
const minutesPolicy = {
  historical_2025_26: {
    openplay_minutes_distribution_players_with_minutes: dist(opPlayed.map((r) => r.op_minutes)),
    openplay_ge: Object.fromEntries(CFG.thresholds.map((t) => [t, thrCount(opPlayed.map((r) => r.op_minutes), t)])),
    fpl_minutes_distribution_played: dist(played25.map((r) => r.fpl_minutes)),
    peer_groups_openplay_modal_position: groupsHist,
    u23_default_band_matched_op_minutes_distribution: dist(u23Default.map((r) => r.op_minutes)),
  },
  current_2026_27_fpl_only: current,
};

// Peer floor check per role (same-season, same OpenPlay modal positions, minutes floor).
const peerFloor = {};
for (const [roleId, positions] of Object.entries(ROLE_POSITIONS)) {
  const peers = (t) => opPlayed.filter((r) => positions.includes(r.modal_pos) && r.op_minutes >= t).length;
  peerFloor[roleId] = { peers_450: peers(450), peers_900: peers(900), peers_1350: peers(1350), meets_floor_at_900: peers(900) >= CFG.peer_floor_candidate };
}

// ---- Task 4: role input plausibility (no definitions inferred) ----
const rolePlausibility = {};
{
  const r = await one(`SELECT count(*) AS n,
      sum(CASE WHEN progressive_passes IS NULL THEN 1 ELSE 0 END) AS pp_null,
      sum(CASE WHEN progressive_passes = 0 THEN 1 ELSE 0 END) AS pp_zero,
      sum(progressive_passes) AS pp_sum,
      sum(CASE WHEN progressive_passes > passes THEN 1 ELSE 0 END) AS pp_gt_passes,
      sum(CASE WHEN passes_final_third > passes THEN 1 ELSE 0 END) AS pf3_gt_passes,
      sum(CASE WHEN passes_completed > passes THEN 1 ELSE 0 END) AS pc_gt_passes,
      sum(CASE WHEN key_passes > passes_completed THEN 1 ELSE 0 END) AS kp_gt_pc
    FROM pms WHERE comp = 'eng' AND season = '2526' AND played AND position IN ('DMC','MC')`);
  rolePlausibility.progressive_midfielder_rows_dmc_mc = {
    player_match_rows: r.n,
    progressive_passes_null_rows: r.pp_null,
    progressive_passes_zero_rows: r.pp_zero,
    progressive_passes_zero_share: round(r.pp_zero / r.n, 4),
    progressive_passes_sum: r.pp_sum,
    rows_progressive_gt_passes: r.pp_gt_passes,
    rows_final_third_gt_passes: r.pf3_gt_passes,
    rows_passes_completed_gt_passes: r.pc_gt_passes,
    rows_key_passes_gt_passes_completed: r.kp_gt_pc,
  };
}
const eventTypes2526 = (await rows(`SELECT DISTINCT type FROM read_parquet(${q(path.join(OP, 'events_eng_2526.parquet'))})`)).map((r) => r.type);
const qualifiers = (await rows(`SELECT qualifier FROM read_csv_auto(${q(path.join(OP, 'qualifier_dictionary.csv'))})`)).map((r) => r.qualifier);
rolePlausibility.release_name_search = {
  event_types_matching_progress_or_pressure: eventTypes2526.filter((t) => /progress|press/i.test(t)),
  qualifiers_matching_progress_or_pressure: qualifiers.filter((t) => /progress|press/i.test(String(t))),
};

// ---- Provenance: hashes of every input the contracts depend on ----
const inputs = [
  path.join(OP, 'player_match_stats.parquet'), path.join(OP, 'matches.parquet'), path.join(OP, 'players.parquet'),
  path.join(OP, 'events_eng_2425.parquet'), path.join(OP, 'events_eng_2526.parquet'), path.join(OP, 'qualifier_dictionary.csv'),
  path.join(FPL25, 'players_raw.csv'), path.join(FPL25, 'gws', 'merged_gw.csv'),
  path.join(FPL26, 'players_raw.csv'), path.join(FPL26, 'gws', 'merged_gw.csv'),
];
const provenance = {};
for (const f of inputs) provenance[path.relative(root, f)] = await sha256(f);

const out = {
  generated_by: 'scripts/finalize_contracts_audit.mjs (read-only; aggregates only; no scoring)',
  config: CFG,
  self_tests: selfTests,
  as_of: { openplay_2025_26: asOfOP, fpl_2026_27: asOfFPL26 },
  u23_intersection: intersection,
  dob_reconciliation: dobReconciliation,
  identity_peer_floor_per_role: peerFloor,
  minutes_and_peer_policy: minutesPolicy,
  role_input_plausibility: rolePlausibility,
  provenance_sha256: provenance,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${path.relative(root, OUT)}`);
