import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activateSnapshot, addSourceRecords, createUser, playerExternalIds, verifiedDobPopulation, type DbHandle, type GateBCapability, type User } from '@wonderscout/db';
import { getScoutingCatalog } from '../src/catalog.js';
import { runDiscovery } from '../src/discovery.js';
import { runScouting, type ScoutingRequest } from '../src/service.js';
import type { ScoutingContext } from '../src/context.js';
import { ScoutingServiceError } from '../src/errors.js';
import { openDb, testDatabaseUrl } from './helpers.js';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '../src/synthetic/snapshot-builder.js';

/**
 * End to end with a fictional real-shaped provider source (not synthetic). Activation goes through the real guarded
 * `activateSnapshot`. Test data only: no real player, no real provider.
 */

let handle: DbHandle;
let user: User;
let real: BuiltSnapshot;
let realIf: BuiltSnapshot;

const ctx: ScoutingContext = {
  get userId() {
    return user.id;
  },
};

const gates = (capabilities: GateBCapability[]) => ({
  reviewer: 'Fictional reviewer',
  reviewedAt: '2026-12-04',
  evidenceRef: 'fixture:real-shape-review',
  identityReviewRecorded: true as const,
  metricValidationRecorded: true as const,
  methodologyApproved: true as const,
  capabilities,
  llmProcessingAuthorized: false,
});

/**
 * Provider ingestion records each player's exact position on an identity-context record, linked by external id.
 * The fixture builder writes synthetic position rows, so mirror the provider shape from those rows.
 */
async function addProviderIdentity(built: BuiltSnapshot) {
  const rows = (
    await handle.pool.query(
      "SELECT source_row_key, raw_value FROM source_records WHERE snapshot_id=$1 AND source_file='synthetic-positions'",
      [built.snapshot.id],
    )
  ).rows as { source_row_key: string; raw_value: string }[];
  for (const row of rows) {
    const playerId = row.source_row_key.split(':')[1] ?? '';
    const externalId = `fixture-ext-${playerId}`;
    await handle.db.insert(playerExternalIds).values({ playerId, seasonId: built.snapshot.seasonId, sourceNamespace: 'openplay', externalId, matchStatus: 'unreviewed_source_identity' });
    await addSourceRecords(handle.db, [
      {
        snapshotId: built.snapshot.id,
        sourceFile: 'source-identity-context',
        sourceRowKey: `context:${externalId}`,
        contentChecksum: `ctx-${playerId}`,
        referenceLocator: `fixture-identity#${playerId}`,
        rawValue: JSON.stringify({ position: row.raw_value, dobStatus: 'missing', sourceBirthDate: null, sourceTeamIds: [] }),
      },
    ]);
  }
}

async function activate(built: BuiltSnapshot, capabilities: GateBCapability[]) {
  const permission = {
    source: 'openplay' as const,
    manifestChecksum: built.snapshot.sourceChecksum,
    reviewer: 'Fictional reviewer',
    reviewedAt: '2026-12-04',
    evidenceRef: 'fixture:real-shape-permission',
    scopes: ['activation'],
  };
  const approvedPopulation = await verifiedDobPopulation(handle.db, built.snapshot.id);
  return activateSnapshot(handle.db, built.snapshot.id, permission, { ...gates(capabilities), approvedPopulation });
}

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  user = await createUser(handle.db, { authSubject: 'real-discovery-user', displayName: 'Real discovery test user' });
  const source = { name: 'Fictional real-shaped provider', uri: 'urn:wonderscout:fictional-real-shape:v1', rightsStatus: 'permitted' as const };
  real = await buildSyntheticSnapshot(handle.db, { label: 'real-shape-a', season: '2025-26', playersPerPosition: 40, seed: 21, source, finalStatus: 'validated' });
  realIf = await buildSyntheticSnapshot(handle.db, { label: 'real-shape-b', season: '2025-26', playersPerPosition: 40, seed: 22, source: { ...source, uri: 'urn:wonderscout:fictional-real-shape:v2' }, finalStatus: 'validated' });
  await addProviderIdentity(real);
  await addProviderIdentity(realIf);
}, 300_000);

afterAll(async () => {
  await handle.close();
});

describe('real-shaped provider snapshot, end to end', () => {
  it('refuses discovery before activation', async () => {
    await expect(
      runDiscovery(handle.db, ctx, { snapshotId: real.snapshot.id, season: '2025-26', families: ['AMF'], evaluationDate: '2026-06-30', ageMin: 16, ageMax: 25 }),
    ).rejects.toMatchObject({ code: 'snapshot_not_active' });
  });

  it('activates with discovery only, then discovers with provider provenance and blocks scoring', async () => {
    const active = await activate(real, ['discovery']);
    expect(active.status).toBe('active');
    expect(active.activationEvidence).toMatchObject({ capabilities: ['discovery'] });

    const result = await runDiscovery(handle.db, ctx, { snapshotId: real.snapshot.id, season: '2025-26', families: ['AMF'], evaluationDate: '2026-06-30', ageMin: 16, ageMax: 25 });
    expect(result.dataProvenance).toBe('provider-data');
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.candidates.every((c) => c.position === 'AMC')).toBe(true);

    const request: ScoutingRequest = { snapshotId: real.snapshot.id, season: '2025-26', roleId: 'inside-forward', evaluationDate: '2026-06-30', ageMin: 16, ageMax: 25, limit: 3 };
    await expect(runScouting(handle.db, ctx, request)).rejects.toBeInstanceOf(ScoutingServiceError);
    await expect(runScouting(handle.db, ctx, request)).rejects.toMatchObject({ code: 'real_data_blocked' });
  });

  it('blocks real-data discovery when the verified-DOB population changes after approval, in either direction', async () => {
    const discover = () =>
      runDiscovery(handle.db, ctx, { snapshotId: real.snapshot.id, season: '2025-26', families: ['AMF'], evaluationDate: '2026-06-30', ageMin: 16, ageMax: 25 });
    const pick = async (status: string) =>
      (await handle.pool.query(
        'SELECT p.id, p.birth_date, p.dob_verification_status, p.dob_source_ref FROM players p JOIN player_season_stats s ON s.player_id = p.id WHERE s.snapshot_id=$1 AND p.dob_verification_status=$2 LIMIT 1',
        [real.snapshot.id, status],
      )).rows[0];

    // Revocation: a reviewed player's DOB is no longer verified.
    const revoked = await pick('verified');
    await handle.pool.query("UPDATE players SET dob_verification_status='unverified_source_value', birth_date=NULL, dob_source_ref=NULL WHERE id=$1", [revoked.id]);
    await expect(discover()).rejects.toMatchObject({ code: 'real_data_blocked' });
    await handle.pool.query('UPDATE players SET dob_verification_status=$2, birth_date=$3, dob_source_ref=$4 WHERE id=$1', [revoked.id, revoked.dob_verification_status, revoked.birth_date, revoked.dob_source_ref]);
    await expect(discover()).resolves.toMatchObject({ dataProvenance: 'provider-data' });

    // Expansion: a player outside the reviewed set gains a verified DOB.
    const added = await pick('unverified_source_value');
    await handle.pool.query("UPDATE players SET dob_verification_status='verified', birth_date='2004-04-04', dob_source_ref='fixture:late-review' WHERE id=$1", [added.id]);
    await expect(discover()).rejects.toMatchObject({ code: 'real_data_blocked' });
    await handle.pool.query('UPDATE players SET dob_verification_status=$2, birth_date=$3, dob_source_ref=$4 WHERE id=$1', [added.id, added.dob_verification_status, added.birth_date, added.dob_source_ref]);
    await expect(discover()).resolves.toMatchObject({ dataProvenance: 'provider-data' });
  });

  it('catalog labels the discovery snapshot as provider data and gates every tactical role', async () => {
    const catalog = await getScoutingCatalog(handle.db, ctx);
    const season = catalog.discovery.seasons.find((s) => s.season === '2025-26');
    expect(season?.snapshot).toMatchObject({ snapshotId: real.snapshot.id, provenance: 'provider-data' });
    const byRole = Object.fromEntries((season?.tacticalScoring ?? []).map((t) => [t.roleId, t.reasonCode]));
    expect(byRole['advanced-playmaker']).toBe('not_validated_for_real_data');
    expect(byRole['inside-forward']).toBe('capability_not_approved');
    // The run catalog never offers provider data for runs.
    const runSeason = catalog.seasons.find((s) => s.code === '2025-26');
    expect(runSeason?.snapshot === null || runSeason?.snapshot?.provenance === 'synthetic').toBe(true);
  });

  it('shows tactical scoring as still not enabled when its capability is approved for real data', async () => {
    await activate(realIf, ['discovery', 'tactical-scoring:inside-forward']);
    const catalog = await getScoutingCatalog(handle.db, ctx);
    const season = catalog.discovery.seasons.find((s) => s.season === '2025-26');
    expect(season?.snapshot?.snapshotId).toBe(realIf.snapshot.id);
    const inside = season?.tacticalScoring.find((t) => t.roleId === 'inside-forward');
    expect(inside?.reasonCode).toBe('scoring_not_enabled_for_real_data');
    expect(inside?.available).toBe(false);
  });
});
