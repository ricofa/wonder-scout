import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type DbHandle } from '../src/client.js';
import {
  activateSnapshot,
  activationEvidenceChecksum,
  amendActivationCapabilities,
  dobPopulationChecksum,
  ingestPreparedSnapshot,
  manifestChecksum,
  prepareFpl,
  verifiedDobPopulation,
  type ActivationGates,
  type ApprovedPlayer,
  type SourceManifest,
  type SourcePermission,
} from '../src/ingestion/index.js';
import { testDatabaseUrl } from './helpers.js';

let handle: DbHandle;
const hash = createHash('sha256').update('fictional').digest('hex');
const gw = { element: 1, gameweek: 1, fixture: 1, kickoffDate: '2025-08-16', team: '1', minutes: 90, goals: 1, assists: 0 };
const ALL = ['processing', 'storage', 'activation'];

function manifestFor(version: string): SourceManifest {
  return { source: 'fpl', version, season: '2025-26', dataAsOf: '2026-05-24', files: [{ path: 'players_raw.csv', bytes: 9, sha256: hash }, { path: 'gws/merged_gw.csv', bytes: 9, sha256: hash }] };
}
function permissionFor(m: SourceManifest, scopes: string[] = ALL): SourcePermission {
  return { source: m.source, manifestChecksum: manifestChecksum(m), evidenceRef: 'fixture:amend-permission', reviewer: 'Fixture reviewer', reviewedAt: '2026-12-04', scopes };
}
const baseGates = (capabilities: ('discovery' | 'assessment')[], llm: boolean, population: ApprovedPlayer[]): ActivationGates => ({
  reviewer: 'Fixture reviewer',
  reviewedAt: '2026-12-04',
  evidenceRef: 'fixture:amend-review',
  identityReviewRecorded: true,
  metricValidationRecorded: true,
  methodologyApproved: true,
  capabilities,
  llmProcessingAuthorized: llm,
  approvedPopulation: population,
});

/** Stages a snapshot with one player whose DOB is verified, then activates it for discovery only. */
async function activeSnapshot(version: string) {
  const m = manifestFor(version);
  const player = { id: 1, code: `fixture-${version}`, firstName: 'Fictional', secondName: 'Amend', birthDate: '2005-01-01', position: 'MID' as const, seasonTotals: { minutes: 90, goals: 1, assists: 0 } };
  const staged = await ingestPreparedSnapshot(handle.db, prepareFpl(m, [player], [gw]), permissionFor(m));
  const id = staged.snapshot.id;
  const playerId: string = (await handle.pool.query('SELECT player_id FROM player_season_stats WHERE snapshot_id=$1 LIMIT 1', [id])).rows[0].player_id;
  await handle.pool.query("UPDATE players SET dob_verification_status='verified', birth_date='2005-01-01', dob_source_ref='fixture:dob-amend' WHERE id=$1", [playerId]);
  const population: ApprovedPlayer[] = [{ playerId, birthDate: '2005-01-01', dobSourceRef: 'fixture:dob-amend' }];
  const active = await activateSnapshot(handle.db, id, permissionFor(m), baseGates(['discovery'], false, population));
  return { m, id, playerId, population, active };
}

async function historyRows(id: string) {
  return (await handle.pool.query('SELECT activation_evidence FROM snapshot_activation_history WHERE snapshot_id=$1', [id])).rows as { activation_evidence: Record<string, unknown> }[];
}

beforeAll(() => { handle = createDb(testDatabaseUrl()); });
afterAll(async () => { await handle.close(); });

describe('capability amendment on an active snapshot (fictional data only)', () => {
  it('extends discovery to assessment, keeps the manifest and population, and preserves the original review', async () => {
    const s = await activeSnapshot('amend-ok');
    const original = s.active.activationEvidence as Record<string, unknown>;
    const originalChecksum = activationEvidenceChecksum(original);

    const amended = await amendActivationCapabilities(handle.db, s.id, permissionFor(s.m), baseGates(['discovery', 'assessment'], true, s.population));

    expect(amended.status).toBe('active');
    expect(amended.activatedAt?.toISOString()).toBe(s.active.activatedAt?.toISOString());
    expect(amended.sourceChecksum).toBe(s.active.sourceChecksum);
    const evidence = amended.activationEvidence as Record<string, unknown> & { supersedes: { evidenceChecksum: string; capabilities: string[]; llmProcessingAuthorized: boolean } };
    expect(evidence).toMatchObject({
      capabilities: ['discovery', 'assessment'],
      llmProcessingAuthorized: true,
      manifestChecksum: s.m.files.length ? manifestChecksum(s.m) : '',
      populationChecksum: dobPopulationChecksum(s.population),
      approvedPopulation: s.population,
    });
    expect(evidence.supersedes).toMatchObject({ evidenceChecksum: originalChecksum, capabilities: ['discovery'], llmProcessingAuthorized: false });

    const history = await historyRows(s.id);
    expect(history).toHaveLength(1);
    expect(activationEvidenceChecksum(history[0]?.activation_evidence)).toBe(originalChecksum);
    expect(await verifiedDobPopulation(handle.db, s.id)).toHaveLength(1);
  });

  it('refuses assessment without authorized LLM processing and leaves the snapshot unchanged', async () => {
    const s = await activeSnapshot('amend-llm');
    await expect(amendActivationCapabilities(handle.db, s.id, permissionFor(s.m), baseGates(['discovery', 'assessment'], false, s.population))).rejects.toThrow(/LLM/);
    expect(await historyRows(s.id)).toHaveLength(0);
    expect((await handle.pool.query('SELECT activation_evidence FROM data_snapshots WHERE id=$1', [s.id])).rows[0].activation_evidence).toMatchObject({ capabilities: ['discovery'] });
  });

  it('refuses to remove an approved capability or to change nothing', async () => {
    const s = await activeSnapshot('amend-remove');
    await expect(amendActivationCapabilities(handle.db, s.id, permissionFor(s.m), baseGates(['assessment'], true, s.population))).rejects.toThrow(/remove/);
    await expect(amendActivationCapabilities(handle.db, s.id, permissionFor(s.m), baseGates(['discovery'], false, s.population))).rejects.toThrow(/changes no capability/);
    expect(await historyRows(s.id)).toHaveLength(0);
  });

  it('refuses tactical scoring: Gate C stays blocked', async () => {
    const s = await activeSnapshot('amend-gatec');
    const gates = { ...baseGates(['discovery', 'assessment'], true, s.population), capabilities: ['discovery', 'assessment', 'tactical-scoring:inside-forward'] } as unknown as ActivationGates;
    await expect(amendActivationCapabilities(handle.db, s.id, permissionFor(s.m), gates)).rejects.toThrow(/cannot approve tactical-scoring/);
  });

  it('refuses an amendment whose population differs from the approved one (population drift)', async () => {
    const s = await activeSnapshot('amend-drift');
    // The reviewed player loses verification after activation.
    await handle.pool.query("UPDATE players SET dob_verification_status='unverified_source_value', birth_date=NULL, dob_source_ref=NULL WHERE id=$1", [s.playerId]);
    await expect(amendActivationCapabilities(handle.db, s.id, permissionFor(s.m), baseGates(['discovery', 'assessment'], true, s.population))).rejects.toThrow(/does not match/);
    await expect(amendActivationCapabilities(handle.db, s.id, permissionFor(s.m), baseGates(['discovery', 'assessment'], true, []))).rejects.toThrow(/restate/);
    expect(await historyRows(s.id)).toHaveLength(0);
  });

  it('refuses a permission bound to another manifest, or one without the activation scope', async () => {
    const s = await activeSnapshot('amend-scope');
    const other = manifestFor('amend-other');
    await expect(amendActivationCapabilities(handle.db, s.id, permissionFor(other), baseGates(['discovery', 'assessment'], true, s.population))).rejects.toThrow(/not bound/);
    await expect(amendActivationCapabilities(handle.db, s.id, permissionFor(s.m, ['processing', 'storage']), baseGates(['discovery', 'assessment'], true, s.population))).rejects.toThrow(/activation scope/);
  });

  it('refuses amendment of a snapshot that is not active', async () => {
    const m = manifestFor('amend-staging');
    const player = { id: 1, code: 'fixture-amend-staging', firstName: 'Fictional', secondName: 'Staging', birthDate: '2005-01-01', position: 'MID' as const, seasonTotals: { minutes: 90, goals: 1, assists: 0 } };
    const staged = await ingestPreparedSnapshot(handle.db, prepareFpl(m, [player], [gw]), permissionFor(m));
    await expect(amendActivationCapabilities(handle.db, staged.snapshot.id, permissionFor(m), baseGates(['discovery', 'assessment'], true, []))).rejects.toThrow(/requires an active snapshot|restate|activation refused/);
  });

  it('keeps the database protections: the active row cannot change except through evidence, and history is append-only', async () => {
    const s = await activeSnapshot('amend-db');
    await expect(handle.pool.query("UPDATE data_snapshots SET source_checksum='tampered' WHERE id=$1", [s.id])).rejects.toThrow(/immutable/);
    await expect(handle.pool.query("UPDATE data_snapshots SET status='staging' WHERE id=$1", [s.id])).rejects.toThrow(/immutable/);
    await expect(handle.pool.query("DELETE FROM data_snapshots WHERE id=$1", [s.id])).rejects.toThrow(/cannot be deleted/);

    await amendActivationCapabilities(handle.db, s.id, permissionFor(s.m), baseGates(['discovery', 'assessment'], true, s.population));
    await expect(handle.pool.query('UPDATE snapshot_activation_history SET activation_evidence=\'{}\' WHERE snapshot_id=$1', [s.id])).rejects.toThrow(/append-only/);
    await expect(handle.pool.query('DELETE FROM snapshot_activation_history WHERE snapshot_id=$1', [s.id])).rejects.toThrow(/append-only/);
  });
});
