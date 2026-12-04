import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type DbHandle } from '../src/client.js';
import { activateSnapshot, ActivationRefusal, dobPopulationChecksum, ingestPreparedSnapshot, manifestChecksum, prepareFpl, verifiedDobPopulation, type ActivationGates, type ApprovedPlayer, type SourceManifest, type SourcePermission } from '../src/ingestion/index.js';
import { testDatabaseUrl } from './helpers.js';

let handle: DbHandle;
const hash = createHash('sha256').update('fictional').digest('hex');
const player = { id: 1, code: 'fixture-activation-1', firstName: 'Fictional', secondName: 'Activation', birthDate: '2005-01-01', position: 'MID' as const, seasonTotals: { minutes: 90, goals: 1, assists: 0 } };
const gw = { element: 1, gameweek: 1, fixture: 1, kickoffDate: '2025-08-16', team: '1', minutes: 90, goals: 1, assists: 0 };
const gates: ActivationGates = { reviewer: 'Fixture reviewer', reviewedAt: '2026-12-04', evidenceRef: 'fixture:activation-review', identityReviewRecorded: true, metricValidationRecorded: true, methodologyApproved: true, capabilities: ['discovery'], llmProcessingAuthorized: false, approvedPopulation: [] };

function manifestFor(version: string): SourceManifest {
  return { source: 'fpl', version, season: '2025-26', dataAsOf: '2026-05-24', files: [{ path: 'players_raw.csv', bytes: 9, sha256: hash }, { path: 'gws/merged_gw.csv', bytes: 9, sha256: hash }] };
}
function permissionFor(m: SourceManifest, scopes: string[]): SourcePermission {
  return { source: m.source, manifestChecksum: manifestChecksum(m), evidenceRef: 'fixture:permission-only', reviewer: 'Fixture reviewer', reviewedAt: '2026-12-04', scopes };
}
async function stage(version: string, scopes: string[]) {
  const m = manifestFor(version);
  const prepared = prepareFpl(m, [{ ...player, code: `fixture-${version}` }], [gw]);
  const result = await ingestPreparedSnapshot(handle.db, prepared, permissionFor(m, scopes));
  return { m, id: result.snapshot.id };
}
async function statusOf(id: string): Promise<string> {
  return (await handle.pool.query('SELECT status FROM data_snapshots WHERE id=$1', [id])).rows[0].status;
}

beforeAll(() => { handle = createDb(testDatabaseUrl()); });
afterAll(async () => { await handle.close(); });

describe('guarded snapshot activation (fictional data only)', () => {
  it('refuses without the activation scope and leaves the snapshot staged', async () => {
    const { m, id } = await stage('fictional-activation-noscope', ['processing', 'storage']);
    await expect(activateSnapshot(handle.db, id, permissionFor(m, ['processing', 'storage']), gates)).rejects.toThrow(/activation scope/);
    expect(await statusOf(id)).toBe('staging');
  });

  it('refuses when any review gate is missing, even with the scope', async () => {
    const { m, id } = await stage('fictional-activation-nogate', ['processing', 'storage', 'activation']);
    const perm = permissionFor(m, ['processing', 'storage', 'activation']);
    const missing = { ...gates, identityReviewRecorded: false } as unknown as ActivationGates;
    await expect(activateSnapshot(handle.db, id, perm, missing)).rejects.toBeInstanceOf(ActivationRefusal);
    await expect(activateSnapshot(handle.db, id, perm, { ...gates, metricValidationRecorded: false } as unknown as ActivationGates)).rejects.toThrow(/B4/);
    await expect(activateSnapshot(handle.db, id, perm, { ...gates, methodologyApproved: false } as unknown as ActivationGates)).rejects.toThrow(/methodology/);
    expect(await statusOf(id)).toBe('staging');
  });

  it('refuses a permission bound to a different manifest', async () => {
    const { id } = await stage('fictional-activation-wrongmanifest', ['processing', 'storage', 'activation']);
    const other = manifestFor('fictional-activation-other');
    await expect(activateSnapshot(handle.db, id, permissionFor(other, ['processing', 'storage', 'activation']), gates)).rejects.toThrow(/not bound/);
    expect(await statusOf(id)).toBe('staging');
  });

  it('refuses assessment approval without authorized LLM processing', async () => {
    const { m, id } = await stage('fictional-activation-llm', ['processing', 'storage', 'activation']);
    const perm = permissionFor(m, ['processing', 'storage', 'activation']);
    await expect(activateSnapshot(handle.db, id, perm, { ...gates, capabilities: ['discovery', 'assessment'], llmProcessingAuthorized: false })).rejects.toThrow(/LLM/);
    expect(await statusOf(id)).toBe('staging');
  });

  it('activates a staged snapshot once every gate is recorded, then refuses a second activation', async () => {
    const { m, id } = await stage('fictional-activation-ok', ['processing', 'storage', 'activation']);
    const perm = permissionFor(m, ['processing', 'storage', 'activation']);
    const active = await activateSnapshot(handle.db, id, perm, gates);
    expect(active).toMatchObject({ id, status: 'active' });
    expect(active.activatedAt).not.toBeNull();
    expect(active.activationEvidence).toMatchObject({ reviewer: 'Fixture reviewer', capabilities: ['discovery'], llmProcessingAuthorized: false });
    await expect(activateSnapshot(handle.db, id, perm, gates)).rejects.toThrow(/snapshot status is active/);
  });

  it('refuses an approved population that differs from the snapshot verified-DOB population', async () => {
    const { m, id } = await stage('fictional-activation-population', ['processing', 'storage', 'activation']);
    const perm = permissionFor(m, ['processing', 'storage', 'activation']);
    const playerId: string = (await handle.pool.query('SELECT player_id FROM player_season_stats WHERE snapshot_id=$1 LIMIT 1', [id])).rows[0].player_id;
    await handle.pool.query(
      "UPDATE players SET dob_verification_status='verified', birth_date='2005-01-01', dob_source_ref='fixture:dob-activation' WHERE id=$1",
      [playerId],
    );
    const entry: ApprovedPlayer = { playerId, birthDate: '2005-01-01', dobSourceRef: 'fixture:dob-activation' };
    const reviewed: ApprovedPlayer[] = [entry];

    // Approving an empty population while one verified player exists must be refused.
    await expect(activateSnapshot(handle.db, id, perm, { ...gates, approvedPopulation: [] })).rejects.toThrow(/does not match/);
    // Approving a population with a changed DOB source must be refused too.
    await expect(
      activateSnapshot(handle.db, id, perm, { ...gates, approvedPopulation: [{ ...entry, dobSourceRef: 'fixture:other' }] }),
    ).rejects.toThrow(/does not match/);
    expect(await statusOf(id)).toBe('staging');

    const active = await activateSnapshot(handle.db, id, perm, { ...gates, approvedPopulation: reviewed });
    expect(active.status).toBe('active');
    expect(active.activationEvidence).toMatchObject({
      approvedPopulation: reviewed,
      populationChecksum: dobPopulationChecksum(reviewed),
    });
    expect(dobPopulationChecksum(await verifiedDobPopulation(handle.db, id))).toBe(dobPopulationChecksum(reviewed));
  });
});
