// Tactical role feasibility and U23 coverage audit (read-only, analysis only).
// Usage (from spikes/data-feasibility): node scripts/tactical_role_audit.mjs
// Reads gitignored release/CSV files under data/raw/. Writes aggregates only to out/tactical-role-audit.json.
// Performs NO scoring: no fit scores, percentiles, substitute metrics or tactical labels are produced.
// Identity rule is the same unique normalized-name match used in scripts/openplay_audit.mjs (Prompt 08).
import { DuckDBInstance } from '@duckdb/node-api';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const OP = path.join(root, 'data/raw/openplay/data-v0.1.0');
const FPL25 = path.join(root, 'data/raw/2025-26');
const FPL26 = path.join(root, 'data/raw/2026-27');
const OUT = path.join(root, 'out/tactical-role-audit.json');

const CFG = {
  age_bands: { default_18_23: [18, 23], configurable_16_25: [16, 25], strict_u23_18_22: [18, 22] },
  minute_thresholds: [450, 900, 1350],
  peer_floor_candidate: 20, // proposal only; not an approved policy
  season_start_reference: '2025-08-01', // sensitivity reference: start of 2025/26
};

const q = (p) => `'${p.replace(/'/g, "''")}'`;
const op = (f) => q(path.join(OP, f));
const toNumber = (v) => (typeof v === 'bigint' ? Number(v) : v);
// FPL exports missing DOB as blank or the literal string "None" (verified: 19 in 2025-26, 14 in 2026-27).
const isMissingDob = (s) => s === null || s === undefined || ['', 'None', 'NULL', 'null'].includes(String(s).trim());
const round = (x, d = 3) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);

// ---- Age rule (TDD: whole completed years from verified DOB at the evaluation date) ----
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
function parseDob(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null; // rejects e.g. 2001-02-30
  return d;
}
// Leap-day birthdays are recognised on 1 March in non-leap years (explicit policy, frozen by the self-tests below).
function ageOn(dob, asOf) {
  const y = asOf.getUTCFullYear();
  const m = asOf.getUTCMonth();
  const d = asOf.getUTCDate();
  let bm = dob.getUTCMonth();
  let bd = dob.getUTCDate();
  if (bm === 1 && bd === 29 && !isLeap(y)) { bm = 2; bd = 1; }
  const reached = m > bm || (m === bm && d >= bd);
  return y - dob.getUTCFullYear() - (reached ? 0 : 1);
}
const ageFrom = (birthDate, asOfIso) => {
  const dob = parseDob(birthDate);
  return dob ? ageOn(dob, new Date(`${asOfIso}T00:00:00Z`)) : null;
};
const selfTests = {
  leap_day_before_1_march_2025_is_24: ageFrom('2000-02-29', '2025-02-28') === 24,
  leap_day_on_1_march_2025_is_25: ageFrom('2000-02-29', '2025-03-01') === 25,
  birthday_eve_is_17: ageFrom('2007-06-15', '2025-06-14') === 17,
  birthday_is_18: ageFrom('2007-06-15', '2025-06-15') === 18,
  invalid_calendar_date_rejected: parseDob('2001-02-30') === null,
};
if (!Object.values(selfTests).every(Boolean)) throw new Error(`age self-test failed: ${JSON.stringify(selfTests)}`);

const db = await DuckDBInstance.create(':memory:');
const con = await db.connect();
async function rows(sql) {
  const res = await con.run(sql);
  const names = res.columnNames();
  const data = await res.getRowsJS();
  return data.map((r) => Object.fromEntries(names.map((n, i) => [n, toNumber(r[i])])));
}
const one = async (sql) => (await rows(sql))[0];

// ---- Views ----
await con.run(`CREATE VIEW matches AS SELECT * FROM read_parquet(${op('matches.parquet')})`);
await con.run(`CREATE VIEW pms AS SELECT * FROM read_parquet(${op('player_match_stats.parquet')})`);
await con.run(`CREATE VIEW players AS SELECT * FROM read_parquet(${op('players.parquet')})`);
await con.run(`CREATE VIEW ev AS SELECT season, match_id, event_id, event_id_sub, type
  FROM read_parquet([${op('events_eng_2425.parquet')}, ${op('events_eng_2526.parquet')}])`);
await con.run(`CREATE VIEW fpl25_raw AS SELECT * FROM read_csv_auto(${q(path.join(FPL25, 'players_raw.csv'))}, all_varchar = true)`);
await con.run(`CREATE VIEW fpl26_raw AS SELECT * FROM read_csv_auto(${q(path.join(FPL26, 'players_raw.csv'))}, all_varchar = true)`);
const GW26 = q(path.join(FPL26, 'gws', 'merged_gw.csv'));

const asOfOP = (await one(`SELECT strftime(max(date), '%Y-%m-%d') AS d FROM matches WHERE comp = 'eng' AND season = '2526'`)).d;
const asOfFPL26 = (await one(`SELECT strftime(max(TRY_CAST(substr(kickoff_time, 1, 10) AS DATE)), '%Y-%m-%d') AS d
  FROM read_csv_auto(${GW26}, all_varchar = true) WHERE TRY_CAST(minutes AS INTEGER) > 0`)).d;

// Metric presence in the real schemas (no assumption about column names).
const pmsCols = new Set((await rows(`DESCRIBE SELECT * FROM pms`)).map((r) => r.column_name));
const fpl25Cols = new Set((await rows(`DESCRIBE SELECT * FROM fpl25_raw`)).map((r) => r.column_name));
const evTypes = new Set((await rows(`SELECT DISTINCT type FROM ev`)).map((r) => r.type));
const qualifiers = new Set(
  readFileSync(path.join(OP, 'qualifier_dictionary.csv'), 'utf8').split('\n').slice(1).map((l) => l.split(',')[0]).filter(Boolean),
);
const presence = (c) => (c.kind === 'event' ? evTypes.has(c.name) : c.kind === 'qualifier' ? qualifiers.has(c.name) : false);

// OpenPlay PL 2025/26 identity views (same rule as Prompt 08).
await con.run(`CREATE VIEW op_season AS SELECT player_id,
  any_value(regexp_replace(lower(strip_accents(player)), '[^a-z ]', '', 'g')) AS name_norm,
  sum(CASE WHEN played THEN minutes_played ELSE 0 END) AS op_minutes,
  count(DISTINCT CASE WHEN played THEN match_id END) AS op_matches
  FROM pms WHERE comp = 'eng' AND season = '2526' GROUP BY player_id`);
await con.run(`CREATE VIEW op_pos AS SELECT player_id, position, sum(minutes_played) AS m FROM pms
  WHERE comp = 'eng' AND season = '2526' AND played AND position IS NOT NULL AND position <> 'Sub'
  GROUP BY player_id, position`);
await con.run(`CREATE VIEW op_modal AS SELECT player_id, position AS modal_pos FROM (
  SELECT *, row_number() OVER (PARTITION BY player_id ORDER BY m DESC, position) AS rn FROM op_pos) WHERE rn = 1`);
await con.run(`CREATE VIEW op_pl AS SELECT s.player_id, s.name_norm, s.op_minutes, s.op_matches, mp.modal_pos, pl.birth_year_est
  FROM op_season s LEFT JOIN op_modal mp ON mp.player_id = s.player_id LEFT JOIN players pl ON pl.player_id = s.player_id`);
await con.run(`CREATE VIEW op_name AS SELECT name_norm, count(*) AS n_ids, any_value(player_id) AS player_id FROM op_pl GROUP BY name_norm`);

await con.run(`CREATE VIEW fpl25 AS SELECT code, TRY_CAST(id AS INTEGER) AS fpl_id, TRY_CAST(element_type AS INTEGER) AS element_type,
  birth_date, TRY_CAST(minutes AS INTEGER) AS fpl_minutes,
  regexp_replace(lower(strip_accents(first_name || ' ' || second_name)), '[^a-z ]', '', 'g') AS name_norm
  FROM fpl25_raw`);
await con.run(`CREATE VIEW fpl25_joined AS SELECT f.*,
  CASE WHEN n.name_norm IS NULL THEN 'no_name_match'
       WHEN n.n_ids > 1 THEN 'ambiguous_name'
       WHEN n.player_id IS NULL THEN 'no_name_match'
       ELSE 'unique_name_match' END AS status,
  CASE WHEN n.n_ids = 1 THEN n.player_id END AS op_player_id
  FROM fpl25 f LEFT JOIN op_name n ON n.name_norm = f.name_norm`);
await con.run(`CREATE VIEW fpl26 AS SELECT code, TRY_CAST(id AS INTEGER) AS fpl_id, TRY_CAST(element_type AS INTEGER) AS element_type,
  birth_date, TRY_CAST(minutes AS INTEGER) AS minutes FROM fpl26_raw`);

// ---- Pull row-level data into memory (no names or rows are written to the output) ----
const fpl25Rows = await rows(`SELECT j.code, j.element_type, j.birth_date, j.fpl_minutes, j.status,
    o.op_minutes, o.modal_pos, o.birth_year_est
  FROM fpl25_joined j LEFT JOIN op_pl o ON o.player_id = j.op_player_id`);
const fpl26Rows = await rows(`SELECT code, fpl_id, element_type, birth_date, minutes FROM fpl26`);
const opPlayers = await rows(`SELECT op_minutes, modal_pos FROM op_pl WHERE op_minutes > 0`);
const opPlayersAll = await one(`SELECT count(*) AS n FROM op_pl`);

// ---- Section A: U23 coverage, FPL 2025/26 ----
const enrich25 = (r) => ({
  ...r,
  dob_valid: parseDob(r.birth_date) !== null,
  age_ref: ageFrom(r.birth_date, asOfOP),
  age_start: ageFrom(r.birth_date, CFG.season_start_reference),
});
const f25 = fpl25Rows.map(enrich25);
const inBand = (age, [lo, hi]) => age !== null && age >= lo && age <= hi;
const ageBucket = (a) => (a === null ? 'no_valid_dob' : a < 16 ? '<16' : a <= 17 ? '16-17' : a <= 21 ? '18-21' : a <= 23 ? '22-23' : a <= 25 ? '24-25' : '26+');

function coverageFor(list, bandKey, ageKey) {
  const band = CFG.age_bands[bandKey];
  const inB = list.filter((r) => inBand(r[ageKey], band));
  const thr = (arr, key) => Object.fromEntries(CFG.minute_thresholds.map((t) => [t, arr.filter((r) => r[key] >= t).length]));
  const matched = inB.filter((r) => r.status === 'unique_name_match');
  return {
    players_in_band: inB.length,
    fpl_minutes_ge: thr(inB, 'fpl_minutes'),
    identity_unique_match: matched.length,
    identity_ambiguous: inB.filter((r) => r.status === 'ambiguous_name').length,
    identity_no_match: inB.filter((r) => r.status === 'no_name_match').length,
    unique_match_and_fpl_minutes_ge: thr(matched, 'fpl_minutes'),
    unique_match_and_openplay_minutes_ge: thr(matched.map((r) => ({ ...r, op_m: r.op_minutes ?? 0 })), 'op_m'),
  };
}

const ageDistribution = {};
for (const r of f25) ageDistribution[ageBucket(r.age_ref)] = (ageDistribution[ageBucket(r.age_ref)] ?? 0) + 1;

const membershipChange = f25.filter((r) => inBand(r.age_ref, CFG.age_bands.default_18_23) !== inBand(r.age_start, CFG.age_bands.default_18_23)).length;

const played25 = f25.filter((r) => r.fpl_minutes > 0);
const coverage25 = {
  as_of_evaluation_date: asOfOP,
  as_of_rule: 'latest 2025/26 Premier League match date in OpenPlay (matches.parquet, comp=eng, season=2526)',
  season_start_reference: CFG.season_start_reference,
  fpl_rows: f25.length,
  fpl_rows_with_minutes: played25.length,
  dob_missing: f25.filter((r) => isMissingDob(r.birth_date)).length,
  dob_present_but_invalid: f25.filter((r) => !isMissingDob(r.birth_date) && !r.dob_valid).length,
  dob_source_status: 'FPL birth_date only; no verification workflow in this audit (TDD requires verified DOB for eligibility)',
  age_distribution_at_as_of: ageDistribution,
  bands: Object.fromEntries(Object.keys(CFG.age_bands).map((k) => [k, coverageFor(f25, k, 'age_ref')])),
  played_fpl_players_identity: {
    rows_with_minutes: played25.length,
    unique_match: played25.filter((r) => r.status === 'unique_name_match').length,
    ambiguous: played25.filter((r) => r.status === 'ambiguous_name').length,
    no_match: played25.filter((r) => r.status === 'no_name_match').length,
  },
  sensitivity_evaluation_date: {
    reference_dates: [asOfOP, CFG.season_start_reference],
    default_band_players_at_as_of: f25.filter((r) => inBand(r.age_ref, CFG.age_bands.default_18_23)).length,
    default_band_players_at_season_start: f25.filter((r) => inBand(r.age_start, CFG.age_bands.default_18_23)).length,
    players_whose_default_band_membership_changes: membershipChange,
  },
};

// Birth-year consistency for U23 unique matches: FPL DOB year vs OpenPlay birth_year_est (estimate only).
const u23Matched = f25.filter((r) => r.status === 'unique_name_match' && inBand(r.age_ref, CFG.age_bands.default_18_23));
const yearCheck = (list) => {
  const out = { equal: 0, off_by_one: 0, off_by_more_than_one: 0, openplay_estimate_missing: 0 };
  for (const r of list) {
    const fy = Number(String(r.birth_date).slice(0, 4));
    if (r.birth_year_est === null || r.birth_year_est === undefined) out.openplay_estimate_missing += 1;
    else if (fy === r.birth_year_est) out.equal += 1;
    else if (Math.abs(fy - r.birth_year_est) === 1) out.off_by_one += 1;
    else out.off_by_more_than_one += 1;
  }
  return out;
};
const identity = {
  name_rule: 'unique normalized FPL name equals unique normalized OpenPlay PL 2025/26 player name (no FPL key in OpenPlay)',
  opplay_pl_players_2526: opPlayersAll.n,
  fpl_name_collisions_2526: (await one(`SELECT count(*) AS n FROM (SELECT name_norm FROM fpl25 GROUP BY name_norm HAVING count(*) > 1)`)).n,
  u23_default_band_status: {
    unique_match: u23Matched.length,
    ambiguous: f25.filter((r) => inBand(r.age_ref, CFG.age_bands.default_18_23) && r.status === 'ambiguous_name').length,
    no_match: f25.filter((r) => inBand(r.age_ref, CFG.age_bands.default_18_23) && r.status === 'no_name_match').length,
  },
  u23_matched_birth_year_consistency: yearCheck(u23Matched),
  all_matched_birth_year_consistency: yearCheck(f25.filter((r) => r.status === 'unique_name_match')),
};

// ---- Section B: FPL 2026/27 (no OpenPlay tactical data for this season) ----
const f26 = fpl26Rows.map((r) => ({ ...r, dob_valid: parseDob(r.birth_date) !== null, age_ref: ageFrom(r.birth_date, asOfFPL26) }));
const codes25 = new Map(f25.map((r) => [r.code, r]));
const idToCode25 = new Map();
for (const r of (await rows(`SELECT code, fpl_id FROM fpl25`))) idToCode25.set(r.fpl_id, r.code);
const overlap = f26.filter((r) => codes25.has(r.code));
const coverage26 = {
  as_of_evaluation_date: asOfFPL26,
  as_of_rule: 'latest FPL 2026/27 kickoff date with minutes > 0 (gws/merged_gw.csv)',
  fpl_rows: f26.length,
  fpl_rows_with_minutes: f26.filter((r) => r.minutes > 0).length,
  dob_missing: f26.filter((r) => isMissingDob(r.birth_date)).length,
  dob_present_but_invalid: f26.filter((r) => !isMissingDob(r.birth_date) && !r.dob_valid).length,
  bands: Object.fromEntries(Object.keys(CFG.age_bands).map((k) => [k, {
    players_in_band: f26.filter((r) => inBand(r.age_ref, CFG.age_bands[k])).length,
    fpl_minutes_ge: Object.fromEntries(CFG.minute_thresholds.map((t) => [t, f26.filter((r) => inBand(r.age_ref, CFG.age_bands[k]) && r.minutes >= t).length])),
  }])),
  opplay_tactical_data_2026_27: false,
};
const cross = {
  codes_2025_26: codes25.size,
  codes_2026_27: new Set(f26.map((r) => r.code)).size,
  codes_2026_27_also_in_2025_26: overlap.length,
  // Raw string comparison (kept for traceability; includes missing-vs-present cases, which are NOT conflicts).
  overlap_raw_dob_string_differs: overlap.filter((r) => r.birth_date !== codes25.get(r.code).birth_date).length,
  overlap_dob_conflict_both_present: overlap.filter((r) => !isMissingDob(r.birth_date) && !isMissingDob(codes25.get(r.code).birth_date)
    && r.birth_date !== codes25.get(r.code).birth_date).length,
  overlap_dob_missing_one_side: overlap.filter((r) => isMissingDob(r.birth_date) !== isMissingDob(codes25.get(r.code).birth_date)).length,
  ids_2026_27_mapping_to_different_code_in_2025_26: f26.filter((r) => idToCode25.has(r.fpl_id) && idToCode25.get(r.fpl_id) !== r.code).length,
  duplicate_codes_2025_26: (await one(`SELECT count(*) AS n FROM (SELECT code FROM fpl25 GROUP BY code HAVING count(*) > 1)`)).n,
  duplicate_codes_2026_27: (await one(`SELECT count(*) AS n FROM (SELECT code FROM fpl26 GROUP BY code HAVING count(*) > 1)`)).n,
};

// ---- Section C: role feasibility ----
const M = (metric, trace, check) => ({ metric, trace, check });
const DOC = 'documented';
const PART = 'partial';
const UND = 'undocumented';
const ABS = 'absent';
const ROLE_SPECS = [
  { id: 'advanced-playmaker', name: 'Advanced playmaker', positions: ['AMC', 'AMR', 'AML'], candidate: true, concept_gaps: [],
    required: [M('key_passes', DOC, { kind: 'qualifier', name: 'KeyPass' }), M('big_chances_created', DOC, { kind: 'qualifier', name: 'BigChanceCreated' }),
      M('assists', DOC, { kind: 'qualifier', name: 'IntentionalGoalAssist' }), M('through_balls', DOC, { kind: 'qualifier', name: 'Throughball' })] },
  { id: 'inside-forward', name: 'Inside forward', positions: ['AML', 'AMR', 'ML', 'MR', 'FWL', 'FWR'], candidate: true, concept_gaps: [],
    required: [M('shots', DOC, { kind: 'event', name: 'MissedShots' }), M('goals', DOC, { kind: 'event', name: 'Goal' }),
      M('big_chances', DOC, { kind: 'qualifier', name: 'BigChance' }), M('dribbles', DOC, { kind: 'event', name: 'TakeOn' })] },
  { id: 'progressive-midfielder', name: 'Progressive midfielder', positions: ['DMC', 'MC'], candidate: true, concept_gaps: [],
    required: [M('progressive_passes', UND, null), M('passes_completed', PART, null), M('passes_final_third', PART, null),
      M('key_passes', DOC, { kind: 'qualifier', name: 'KeyPass' })] },
  { id: 'ball-winning-midfielder', name: 'Ball-winning midfielder', positions: ['DMC', 'MC', 'DMR', 'DML'], candidate: true,
    concept_gaps: [{ concept: 'pressure / pressing context', check: { kind: 'event', name: 'Pressure' } }],
    required: [M('tackles', DOC, { kind: 'event', name: 'Tackle' }), M('interceptions', DOC, { kind: 'event', name: 'Interception' }),
      M('ball_recoveries', DOC, { kind: 'event', name: 'BallRecovery' })] },
  { id: 'pressing-forward', name: 'Pressing forward', positions: ['FW', 'FWL', 'FWR'], candidate: false, concept_gaps: [],
    required: [M('pressures', ABS, { kind: 'event', name: 'Pressure' })] },
  { id: 'sweeper-keeper', name: 'Sweeper keeper', positions: ['GK'], candidate: false, concept_gaps: [],
    required: [M('keeper_sweeper', DOC, { kind: 'event', name: 'KeeperSweeper' }), M('claims', DOC, { kind: 'event', name: 'Claim' }),
      M('saves', DOC, { kind: 'event', name: 'Save' })] },
  { id: 'defensive-centre-back', name: 'Defensive centre-back', positions: ['DC'], candidate: false, concept_gaps: [],
    required: [M('clearances', DOC, { kind: 'event', name: 'Clearance' }), M('interceptions', DOC, { kind: 'event', name: 'Interception' }),
      M('tackles', DOC, { kind: 'event', name: 'Tackle' }), M('aerials_won', PART, null)] },
  { id: 'attacking-fullback', name: 'Attacking fullback', positions: ['DL', 'DR'], candidate: false, concept_gaps: [],
    required: [M('crosses', DOC, { kind: 'qualifier', name: 'Cross' }), M('dribbles', DOC, { kind: 'event', name: 'TakeOn' }),
      M('passes_final_third', PART, null)] },
];

async function roleRowStats(positions, metrics) {
  const cols = [...new Set(metrics)].filter((c) => pmsCols.has(c));
  if (!cols.length) return { player_match_rows: 0, by_metric: {} };
  const posList = positions.map((p) => q(p)).join(',');
  const parts = ['count(*) AS n'];
  for (const c of cols) {
    parts.push(`sum(CASE WHEN ${c} IS NULL THEN 1 ELSE 0 END) AS ${c}__null`);
    parts.push(`sum(${c}) AS ${c}__sum`);
  }
  const r = await one(`SELECT ${parts.join(', ')} FROM pms
    WHERE comp = 'eng' AND season = '2526' AND played AND position IN (${posList})`);
  const by = {};
  for (const c of cols) by[c] = { null_share: r.n ? round(r[`${c}__null`] / r.n, 4) : null, observed_sum: r[`${c}__sum`] };
  return { player_match_rows: r.n, by_metric: by };
}

function classify(spec, peers, stats) {
  const reqs = spec.required.map((m) => {
    const colPresent = pmsCols.has(m.metric);
    let trace = m.trace;
    if (trace === DOC && m.check && !presence(m.check)) trace = 'unverified';
    if (!colPresent && trace !== ABS) trace = ABS;
    return { metric: m.metric, column_in_openplay: colPresent, trace_declared: m.trace, trace_effective: trace,
      check: m.check ? `${m.check.kind}:${m.check.name}` : null, check_found_in_release: m.check ? presence(m.check) : null,
      null_share_role_rows: colPresent ? stats.by_metric[m.metric]?.null_share ?? null : null,
      observed_sum_role_rows: colPresent ? stats.by_metric[m.metric]?.observed_sum ?? null : null };
  });
  const gaps = spec.concept_gaps.filter((g) => !presence(g.check)).map((g) => g.concept);
  const absent = reqs.filter((r) => r.trace_effective === ABS).map((r) => r.metric);
  const weak = reqs.filter((r) => ['undocumented', 'partial', 'unverified'].includes(r.trace_effective)).map((r) => r.metric);
  const nullish = reqs.filter((r) => r.null_share_role_rows > 0).map((r) => r.metric);
  let status;
  let reason;
  if (absent.length) { status = 'NOT_SUPPORTED'; reason = `required input absent from release/schema: ${absent.join(', ')}`; }
  else if (peers[900] < CFG.peer_floor_candidate) { status = 'NOT_SUPPORTED'; reason = `same-position peer pool ${peers[900]} < candidate floor ${CFG.peer_floor_candidate} at 900 min`; }
  else if (weak.length || gaps.length || nullish.length) {
    status = 'CONDITIONAL';
    const parts = [];
    if (weak.length) parts.push(`definition not verified for: ${weak.join(', ')}`);
    if (gaps.length) parts.push(`concept gap: ${gaps.join(', ')}`);
    if (nullish.length) parts.push(`nulls in role rows: ${nullish.join(', ')}`);
    reason = parts.join('; ');
  } else { status = 'SUPPORTED'; reason = 'all required inputs present, traceable to release names, no nulls, peer floor met (data level only; licence and identity gates still apply)'; }
  return { status, reason, required: reqs, concept_gaps_present: gaps };
}

const roles = [];
for (const spec of ROLE_SPECS) {
  const peers = Object.fromEntries(CFG.minute_thresholds.map((t) => [t, opPlayers.filter((p) => spec.positions.includes(p.modal_pos) && p.op_minutes >= t).length]));
  const u23 = Object.fromEntries(CFG.minute_thresholds.map((t) => [t, u23Matched.filter((r) => spec.positions.includes(r.modal_pos) && r.op_minutes >= t).length]));
  const stats = await roleRowStats(spec.positions, spec.required.map((m) => m.metric));
  const cls = classify(spec, peers, stats);
  roles.push({
    id: spec.id, name: spec.name, candidate_for_scoring: spec.candidate, openplay_position_codes: spec.positions,
    status: cls.status, reason: cls.reason,
    peer_pool_pl_2526_ge_minutes: peers,
    u23_matched_candidates_ge_minutes: u23,
    u23_pool_flag: u23[900] < 3 ? 'fewer than 3 matched U23 candidates at 900 min' : null,
    played_player_match_rows_in_positions: stats.player_match_rows,
    required: cls.required,
    concept_gaps_present: cls.concept_gaps_present,
  });
}

// ---- Section D: data quality ----
const dq = {
  pms_duplicate_player_match_keys_2526: (await one(`SELECT count(*) AS n FROM (SELECT match_id, player_id FROM pms
    WHERE comp = 'eng' AND season = '2526' GROUP BY 1, 2 HAVING count(*) > 1)`)).n,
  played_rows_with_zero_minutes_2526: (await one(`SELECT count(*) AS n FROM pms
    WHERE comp = 'eng' AND season = '2526' AND played AND minutes_played <= 0`)).n,
  event_duplicate_keys_by_season: await rows(`SELECT season, count(*) AS duplicate_keys FROM (
    SELECT season, match_id, event_id, event_id_sub FROM ev GROUP BY 1, 2, 3, 4 HAVING count(*) > 1) GROUP BY season ORDER BY season`),
  fpl_2025_26_has_xP_column: fpl25Cols.has('xP'),
  xP_policy: 'present in FPL export but excluded from MVP tactical scoring (Prompt 09 constraint)',
  pressure_event_or_qualifier_in_release: presence({ kind: 'event', name: 'Pressure' }) || presence({ kind: 'qualifier', name: 'Pressure' }),
  openplay_pl_players_without_position_label: (await one(`SELECT count(*) AS n FROM op_pl WHERE op_minutes > 0 AND modal_pos IS NULL`)).n,
};

const out = {
  generated_by: 'scripts/tactical_role_audit.mjs (read-only; aggregates only; no scoring)',
  config: CFG,
  self_tests: selfTests,
  u23_coverage_2025_26: coverage25,
  identity_fpl_openplay_2025_26: identity,
  coverage_2026_27_fpl_only: coverage26,
  cross_season_fpl: cross,
  role_feasibility: roles,
  data_quality: dq,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${path.relative(root, OUT)}`);
console.log(`as_of 2025/26=${asOfOP}  as_of 2026/27=${asOfFPL26}  self-tests=${Object.values(selfTests).every(Boolean)}`);
for (const r of roles) console.log(`${r.status.padEnd(15)} ${r.id}  peers900=${r.peer_pool_pl_2526_ge_minutes[900]} u23_900=${r.u23_matched_candidates_ge_minutes[900]}`);
