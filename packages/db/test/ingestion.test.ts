import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type DbHandle } from '../src/client.js';
import { ingestPreparedSnapshot, manifestChecksum, OPENPLAY_METRICS, prepareFpl, prepareOpenPlay, type SourceManifest, type SourcePermission } from '../src/ingestion/index.js';
import { testDatabaseUrl } from './helpers.js';

let handle: DbHandle;
const hash = createHash('sha256').update('fictional').digest('hex');
const manifest: SourceManifest = { source: 'fpl', version: 'fictional-ingestion-v1', season: '2025-26', dataAsOf: '2026-05-24', files: [{ path: 'players_raw.csv', bytes: 9, sha256: hash }, { path: 'gws/merged_gw.csv', bytes: 9, sha256: hash }] };
const player = { id: 1, code: 'fixture-ingestion-1', firstName: 'Fictional', secondName: 'Ingestion', birthDate: '2005-01-01', position: 'MID' as const, seasonTotals: { minutes: 90, goals: 1, assists: 0 } };
const gw = { element: 1, gameweek: 1, fixture: 1, kickoffDate: '2025-08-16', team: '1', minutes: 90, goals: 1, assists: 0 };
function permission(m: SourceManifest): SourcePermission {
  return { source: m.source, manifestChecksum: manifestChecksum(m), evidenceRef: 'fixture:permission-only', reviewer: 'Fixture reviewer', reviewedAt: '2026-12-03', scopes: ['processing', 'storage'] };
}
async function inventory() {
  return (await handle.pool.query(`SELECT (SELECT count(*)::int FROM data_snapshots) snapshots, (SELECT count(*)::int FROM players) players, (SELECT count(*)::int FROM source_records) records, (SELECT count(*)::int FROM metric_observations) observations, (SELECT count(*)::int FROM data_sources) sources`)).rows[0];
}
beforeAll(() => { handle = createDb(testDatabaseUrl()); });
afterAll(async () => { await handle.close(); });

describe('permission-gated atomic staging ingestion (fictional data only)', () => {
  it('refuses absent permission without any writes', async () => {
    const before = await inventory();
    await expect(ingestPreparedSnapshot(handle.db, prepareFpl(manifest, [player], [gw]), undefined)).rejects.toThrow(/B1/);
    expect(await inventory()).toEqual(before);
  });
  it('writes only staging, stores unverified DOB as evidence, and preserves complete per-row lineage', async () => {
    const prepared = prepareFpl(manifest, [player], [gw]);
    const result = await ingestPreparedSnapshot(handle.db, prepared, permission(manifest));
    expect(result).toMatchObject({ created: true, snapshot: { status: 'staging', activatedAt: null } });
    const facts = (await handle.pool.query(`SELECT p.birth_date, p.dob_verification_status, ps.minutes FROM players p JOIN player_season_stats ps ON ps.player_id=p.id WHERE ps.snapshot_id=$1`, [result.snapshot.id])).rows;
    expect(facts).toEqual([{ birth_date: null, dob_verification_status: 'unverified_source_value', minutes: 90 }]);
    const observations = (await handle.pool.query(`SELECT md.source_namespace, md.metric_key, mo.value::float8, count(mes.source_record_id)::int AS refs FROM metric_observations mo JOIN metric_definitions md ON md.id=mo.metric_definition_id LEFT JOIN metric_evidence_sources mes ON mes.metric_observation_id=mo.id WHERE mo.snapshot_id=$1 GROUP BY md.source_namespace,md.metric_key,mo.value ORDER BY md.metric_key`, [result.snapshot.id])).rows;
    expect(observations).toEqual([
      { source_namespace: 'fpl', metric_key: 'assists', value: 0, refs: 1 },
      { source_namespace: 'fpl', metric_key: 'goals', value: 1, refs: 1 },
      { source_namespace: 'fpl', metric_key: 'minutes', value: 90, refs: 1 },
    ]);
    const before = await inventory();
    const again = await ingestPreparedSnapshot(handle.db, prepared, permission(manifest));
    expect(again.created).toBe(false);
    expect(again.snapshot.id).toBe(result.snapshot.id);
    expect(await inventory()).toEqual(before);
  });
  it('concurrent imports converge on one complete snapshot', async () => {
    const m = { ...manifest, version: 'fictional-concurrent' };
    const prepared = prepareFpl(m, [{ ...player, code: 'fixture-concurrent' }], [gw]);
    const results = await Promise.all([ingestPreparedSnapshot(handle.db, prepared, permission(m)), ingestPreparedSnapshot(handle.db, prepared, permission(m))]);
    expect(new Set(results.map((r) => r.snapshot.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect((await handle.pool.query('SELECT count(*)::int AS n FROM player_season_stats WHERE snapshot_id=$1', [results[0]!.snapshot.id])).rows[0].n).toBe(1);
  });
  it('keeps caller mutations during the import outside the stored content and checksum', async () => {
    const m = { ...manifest, version: 'fictional-mutation' };
    const prepared = prepareFpl(m, [{ ...player, code: 'fixture-mutation' }], [gw]);
    const pending = ingestPreparedSnapshot(handle.db, prepared, permission(m));
    prepared.players[0]!.metrics['goals'] = 99;
    const result = await pending;
    expect((await handle.pool.query("SELECT mo.value::float8 AS value FROM metric_observations mo JOIN metric_definitions md ON md.id=mo.metric_definition_id WHERE mo.snapshot_id=$1 AND md.metric_key='goals'", [result.snapshot.id])).rows[0].value).toBe(1);
  });
  it('preserves OpenPlay minutes, null observations and source isolation alongside FPL', async () => {
    const m: SourceManifest = { ...manifest, source: 'openplay', version: 'fictional-openplay', files: [{ path: 'player_match_stats.parquet', bytes: 9, sha256: hash }] };
    const prepared = prepareOpenPlay(m, [{ playerId: player.code, player: 'Fictional Ingestion', matchId: '1', matchDate: '2026-05-24', competition: 'eng', season: '2025-26', played: true, position: 'AMC', team: '1', minutes: 101, metrics: { key_passes: 2, big_chances_created: 0, assists: null, through_balls: 1, shots: 1, goals: 0, big_chances: 0, dribbles: 1 } }]);
    const result = await ingestPreparedSnapshot(handle.db, prepared, permission(m));
    const facts = (await handle.pool.query("SELECT md.source_namespace,md.metric_key,mo.value::float8,count(mes.source_record_id)::int refs FROM metric_observations mo JOIN metric_definitions md ON md.id=mo.metric_definition_id LEFT JOIN metric_evidence_sources mes ON mes.metric_observation_id=mo.id WHERE mo.snapshot_id=$1 AND md.metric_key IN ('minutes','assists','goals') GROUP BY md.source_namespace,md.metric_key,mo.value ORDER BY md.metric_key", [result.snapshot.id])).rows;
    expect(facts).toEqual([{ source_namespace: 'openplay', metric_key: 'assists', value: null, refs: 0 }, { source_namespace: 'openplay', metric_key: 'goals', value: 0, refs: 1 }, { source_namespace: 'openplay', metric_key: 'minutes', value: 101, refs: 1 }]);
    const fpl = (await handle.pool.query("SELECT ps.minutes FROM player_season_stats ps JOIN data_snapshots ds ON ds.id=ps.snapshot_id JOIN data_sources s ON s.id=ds.source_id WHERE s.name=$1", [`staging:fpl:${manifest.version}`])).rows;
    expect(fpl).toEqual([{ minutes: 90 }]);
  });
  it('stores the exact OpenPlay label beside the coarse group, and leaves FPL exact positions null', async () => {
    const om: SourceManifest = { ...manifest, source: 'openplay', version: 'fictional-exact-openplay', files: [{ path: 'player_match_stats.parquet', bytes: 9, sha256: hash }] };
    const openplay = prepareOpenPlay(om, [{ playerId: 'fixture-exact-op', player: 'Fictional Exact', matchId: '1', matchDate: '2026-05-24', competition: 'eng', season: '2025-26', played: true, position: 'AMR', team: '1', minutes: 90, metrics: Object.fromEntries(OPENPLAY_METRICS.map((k) => [k, 0])) }]);
    const fm = { ...manifest, version: 'fictional-exact-fpl' };
    const fpl = prepareFpl(fm, [{ ...player, code: 'fixture-exact-fpl' }], [gw]);
    const a = await ingestPreparedSnapshot(handle.db, openplay, permission(om));
    const b = await ingestPreparedSnapshot(handle.db, fpl, permission(fm));
    const rows = async (id: string) => (await handle.pool.query('SELECT position_group, exact_position FROM player_season_stats WHERE snapshot_id=$1', [id])).rows;
    expect(await rows(a.snapshot.id)).toEqual([{ position_group: 'MID', exact_position: 'AMR' }]);
    expect(await rows(b.snapshot.id)).toEqual([{ position_group: 'MID', exact_position: null }]);
  });
  it('rolls back players, metadata and snapshot if a later observation write fails', async () => {
    const m = { ...manifest, version: 'fictional-rollback' };
    const prepared = prepareFpl(m, [{ ...player, code: 'fixture-rollback', seasonTotals: { ...player.seasonTotals, goals: 13 } }], [{ ...gw, goals: 13 }]);
    const before = await inventory();
    await handle.pool.query(`CREATE FUNCTION reject_fixture_ingestion() RETURNS trigger AS $$ BEGIN IF NEW.value = 13 THEN RAISE EXCEPTION 'fixture observation rejected'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql; CREATE TRIGGER reject_fixture_ingestion BEFORE INSERT ON metric_observations FOR EACH ROW EXECUTE FUNCTION reject_fixture_ingestion()`);
    try {
      await expect(ingestPreparedSnapshot(handle.db, prepared, permission(m))).rejects.toThrow();
      expect(await inventory()).toEqual(before);
    } finally { await handle.pool.query('DROP TRIGGER reject_fixture_ingestion ON metric_observations; DROP FUNCTION reject_fixture_ingestion()'); }
  });
  it('rejects incompatible stored metric methodology and rolls back the attempted import', async () => {
    const prior = (await handle.pool.query("SELECT id,formula FROM metric_definitions WHERE source_namespace='fpl' AND metric_key='goals' AND version=1")).rows[0];
    await handle.pool.query("UPDATE metric_definitions SET formula='incompatible fixture formula' WHERE id=$1", [prior.id]);
    const before = await inventory();
    const m = { ...manifest, version: 'fictional-definition-conflict' };
    try {
      await expect(ingestPreparedSnapshot(handle.db, prepareFpl(m, [player], [gw]), permission(m))).rejects.toThrow(/definition/);
      expect(await inventory()).toEqual(before);
    } finally { await handle.pool.query('UPDATE metric_definitions SET formula=$1 WHERE id=$2', [prior.formula, prior.id]); }
  });
  it('holds cross-season identities apart instead of silently attaching history or overwriting a verified DOB', async () => {
    const prior = await ingestPreparedSnapshot(handle.db, prepareFpl(manifest, [player], [gw]), permission(manifest));
    const id = (await handle.pool.query('SELECT player_id FROM player_season_stats WHERE snapshot_id=$1', [prior.snapshot.id])).rows[0].player_id;
    await handle.pool.query("UPDATE players SET birth_date='2005-01-01',dob_verification_status='verified',dob_source_ref='fixture:reviewed-dob' WHERE id=$1", [id]);
    const next: SourceManifest = { ...manifest, season: '2026-27', dataAsOf: '2026-11-08' };
    const result = await ingestPreparedSnapshot(handle.db, prepareFpl(next, [{ ...player, secondName: 'Changed' }], [{ ...gw, kickoffDate: '2026-11-08' }]), permission(next));
    const nextId = (await handle.pool.query('SELECT player_id FROM player_season_stats WHERE snapshot_id=$1', [result.snapshot.id])).rows[0].player_id;
    expect(nextId).not.toBe(id);
    expect((await handle.pool.query('SELECT dob_verification_status,display_name FROM players WHERE id=$1', [id])).rows[0]).toEqual({ dob_verification_status: 'verified', display_name: 'Fictional Ingestion' });
    expect(result.snapshot.status).toBe('staging');
  });
});
