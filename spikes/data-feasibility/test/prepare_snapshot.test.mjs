import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DuckDBInstance } from '@duckdb/node-api';
import { manifestChecksum, digest } from '../../../packages/db/dist/ingestion/index.js';
import { withVerifiedFiles } from '../scripts/verified-files.mjs';

const script = fileURLToPath(new URL('../scripts/prepare_snapshot.mjs', import.meta.url));
const q = (s) => `'${s.replace(/'/g, "''")}'`;
const roster = 'id,code,first_name,second_name,birth_date,element_type,minutes,goals_scored,assists\n1,900001,Fictional,Alpha,2005-01-01,3,90,1,0\n';
const header = 'element,GW,fixture,team,minutes,goals_scored,assists,kickoff_time,extra\n';
const fixture = '1,10,10,1,90,1,0,2026-11-08T12:00:00Z,original\n';

async function setup(files, source = 'fpl', season = '2026-27', dataAsOf = '2026-11-08') {
  const dir = await mkdtemp(join(tmpdir(), 'wonderscout-decoder-'));
  const manifest = { source, version: 'fictional-decoder-v1', season, dataAsOf, files: [] };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), content);
    manifest.files.push({ path, bytes: Buffer.byteLength(content), sha256: digest(content) });
  }
  const permission = { source, manifestChecksum: manifestChecksum(manifest), reviewer: 'Fixture reviewer', reviewedAt: '2026-12-03', evidenceRef: 'fixture:only', scopes: ['processing', 'temporary_storage'] };
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(dir, 'permission.json'), JSON.stringify(permission));
  return { dir, manifest, permission };
}
function run(dir) {
  const result = spawnSync(process.execPath, [script, '--manifest', join(dir, 'manifest.json'), '--root', dir, '--permission', join(dir, 'permission.json')], { encoding: 'utf8', env: {}, timeout: 30_000 });
  assert.ifError(result.error);
  return result;
}

test('fictional CSV decoding deduplicates exact source rows and emits aggregate-only discovery status', async () => {
  const { dir } = await setup({ 'players_raw.csv': roster, 'gws/merged_gw.csv': header + fixture + fixture });
  try {
    const result = run(dir);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.players, 1); assert.equal(report.duplicatesRemoved, 1);
    assert.equal(report.mode, 'discovery_only'); assert.equal(report.gateB, 'not_approved');
    assert.equal(report.dobVerifiedByAdapter, 0); assert.equal(report.seasonCoverage.tacticalScoring, false);
    assert.ok(!result.stdout.includes('Fictional')); assert.ok(!result.stdout.includes('snapshotId'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('duplicate keys differing only in an unselected source column are rejected', async () => {
  const { dir } = await setup({ 'players_raw.csv': roster, 'gws/merged_gw.csv': header + fixture + fixture.replace('original', 'different') });
  try { const result = run(dir); assert.equal(result.status, 1); assert.equal(result.stdout, ''); }
  finally { await rm(dir, { recursive: true, force: true }); }
});

test('an earlier-season fixture cannot enter a current snapshot whose latest fixture date matches', async () => {
  const old = fixture.replace(',10,10,', ',1,11,').replace('2026-11-08', '2025-08-16');
  const { dir } = await setup({ 'players_raw.csv': roster.replace(',90,1,0', ',180,2,0'), 'gws/merged_gw.csv': header + fixture + old });
  try { const result = run(dir); assert.equal(result.status, 1); assert.equal(result.stdout, ''); }
  finally { await rm(dir, { recursive: true, force: true }); }
});

test('decoder receives protected verified bytes when originals change after validation, then temporary copies are removed', async () => {
  const { dir, manifest, permission } = await setup({ 'players_raw.csv': roster, 'gws/merged_gw.csv': header + fixture });
  let copy;
  try {
    await withVerifiedFiles(manifest, permission, dir, async (paths) => {
      copy = paths['players_raw.csv'];
      await writeFile(join(dir, 'players_raw.csv'), 'changed source after validation');
      assert.equal(await readFile(copy, 'utf8'), roster);
    });
    await assert.rejects(access(copy));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('unknown source parsing and malformed permission errors never disclose source or receipt contents', async () => {
  const sentinel = 'PRIVATE_FIXTURE_SENTINEL';
  const { dir } = await setup({ 'players_raw.csv': `${sentinel}\n"bad`, 'gws/merged_gw.csv': header + fixture });
  try {
    const source = run(dir); assert.equal(source.status, 1); assert.ok(!source.stderr.includes(sentinel));
    await writeFile(join(dir, 'permission.json'), `{"private": "${sentinel}",`);
    const receipt = run(dir); assert.equal(receipt.status, 1); assert.ok(!receipt.stderr.includes(sentinel));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('OpenPlay fictional Parquet decoding requires every statistics match in the scoped calendar', async () => {
  const instance = await DuckDBInstance.create(':memory:');
  const con = await instance.connect();
  const dir = await mkdtemp(join(tmpdir(), 'wonderscout-parquet-'));
  try {
    await con.run(`COPY (SELECT 1 AS player_id, 'Fictional Alpha' AS player, 10 AS match_id, 'eng' AS comp, 2526 AS season, true AS played, 'AMC' AS position, 1 AS team_id, 101 AS minutes_played, 2 AS key_passes, 0 AS big_chances_created, NULL::INTEGER AS assists, 1 AS through_balls, 1 AS shots, 0 AS goals, 0 AS big_chances, 1 AS dribbles) TO ${q(join(dir, 'stats.parquet'))} (FORMAT PARQUET)`);
    for (const id of [10, 99]) {
      await con.run(`COPY (SELECT ${id} AS match_id, DATE '2026-05-24' AS date, 'eng' AS comp, 2526 AS season) TO ${q(join(dir, `calendar-${id}.parquet`))} (FORMAT PARQUET)`);
      const f = await setup({ 'player_match_stats.parquet': await readFile(join(dir, 'stats.parquet')), 'matches.parquet': await readFile(join(dir, `calendar-${id}.parquet`)) }, 'openplay', '2025-26', '2026-05-24');
      try {
        const result = run(f.dir); assert.equal(result.status, id === 10 ? 0 : 1, result.stderr);
        if (id === 10) { const report = JSON.parse(result.stdout); assert.equal(report.players, 1); assert.equal(report.mode, 'historical'); }
      } finally { await rm(f.dir, { recursive: true, force: true }); }
    }
  } finally { con.closeSync(); instance.closeSync(); await rm(dir, { recursive: true, force: true }); }
});

test('OpenPlay rejects null player IDs and preserves distinct bigint IDs beyond Number precision', async () => {
  const instance = await DuckDBInstance.create(':memory:');
  const con = await instance.connect();
  const dir = await mkdtemp(join(tmpdir(), 'wonderscout-parquet-ids-'));
  try {
    await con.run(`COPY (SELECT 10 AS match_id, DATE '2026-05-24' AS date, 'eng' AS comp, 2526 AS season) TO ${q(join(dir, 'calendar.parquet'))} (FORMAT PARQUET)`);
    for (const [label, ids, expectedStatus] of [['missing', 'SELECT NULL::BIGINT AS player_id', 1], ['large', 'SELECT 9007199254740992::BIGINT AS player_id UNION ALL SELECT 9007199254740993::BIGINT AS player_id', 0]]) {
      await con.run(`COPY (SELECT player_id, 'Fictional Alpha' AS player, 10 AS match_id, 'eng' AS comp, 2526 AS season, true AS played, 'AMC' AS position, 1 AS team_id, 101 AS minutes_played, 2 AS key_passes, 0 AS big_chances_created, 0 AS assists, 1 AS through_balls, 1 AS shots, 0 AS goals, 0 AS big_chances, 1 AS dribbles FROM (${ids})) TO ${q(join(dir, `${label}.parquet`))} (FORMAT PARQUET)`);
      const f = await setup({ 'player_match_stats.parquet': await readFile(join(dir, `${label}.parquet`)), 'matches.parquet': await readFile(join(dir, 'calendar.parquet')) }, 'openplay', '2025-26', '2026-05-24');
      try { const result = run(f.dir); assert.equal(result.status, expectedStatus, result.stderr); if (label === 'large') assert.equal(JSON.parse(result.stdout).players, 2); }
      finally { await rm(f.dir, { recursive: true, force: true }); }
    }
  } finally { con.closeSync(); instance.closeSync(); await rm(dir, { recursive: true, force: true }); }
});
