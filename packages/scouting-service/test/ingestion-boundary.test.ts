import { createHash } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createUser, transitionSnapshot, type DbHandle } from '@wonderscout/db';
import { ingestPreparedSnapshot, manifestChecksum, prepareFpl, type SourceManifest } from '../../db/dist/ingestion/index.js';
import { getScoutingCatalog } from '../src/catalog.js';
import { runScouting } from '../src/service.js';
import { openDb, testDatabaseUrl } from './helpers.js';

let handle: DbHandle;
beforeAll(() => { handle = openDb(testDatabaseUrl()); });
afterAll(async () => { await handle.close(); });

it('keeps source-adapter snapshots outside the catalog and refuses scoring before and after generic snapshot transitions', async () => {
  const hash = createHash('sha256').update('fictional-only').digest('hex');
  const manifest: SourceManifest = { source: 'fpl', version: 'fictional-boundary', season: '2025-26', dataAsOf: '2026-05-24', files: ['players_raw.csv', 'gws/merged_gw.csv'].map((path) => ({ path, bytes: 14, sha256: hash })) };
  const prepared = prepareFpl(manifest, [{ id: 1, code: 'fictional-boundary-1', firstName: 'Fictional', secondName: 'Boundary', birthDate: '2005-01-01', position: 'MID', seasonTotals: { minutes: 90, goals: 0, assists: 0 } }], [{ element: 1, gameweek: 1, fixture: 1, kickoffDate: '2025-08-16', team: '1', minutes: 90, goals: 0, assists: 0 }]);
  const permission = { source: 'fpl' as const, manifestChecksum: manifestChecksum(manifest), reviewer: 'Fixture reviewer', reviewedAt: '2026-12-03', evidenceRef: 'fixture:only', scopes: ['processing', 'storage'] };
  const { snapshot } = await ingestPreparedSnapshot(handle.db, prepared, permission);
  const ctx = { userId: (await createUser(handle.db, { authSubject: 'ingestion-boundary', displayName: 'Fixture user' })).id };
  const request = { snapshotId: snapshot.id, season: '2025-26' as const, roleId: 'advanced-playmaker', evaluationDate: manifest.dataAsOf, ageMin: 18, ageMax: 23, limit: 3 as const, idempotencyKey: 'ingestion-must-not-score' };
  const before = (await handle.pool.query('SELECT count(*)::int AS n FROM scouting_runs')).rows[0].n;
  await expect(runScouting(handle.db, ctx, request)).rejects.toMatchObject({ code: 'snapshot_not_active' });
  // Test-only fictional data: even a generic repository activation cannot bypass the real-source guard.
  await transitionSnapshot(handle.db, { snapshotId: snapshot.id, to: 'validated' });
  await transitionSnapshot(handle.db, { snapshotId: snapshot.id, to: 'active' });
  await expect(runScouting(handle.db, ctx, request)).rejects.toMatchObject({ code: 'real_data_blocked' });
  const catalog = await getScoutingCatalog(handle.db, ctx);
  expect(catalog.seasons.every((season) => season.snapshot?.snapshotId !== snapshot.id)).toBe(true);
  expect((await handle.pool.query('SELECT count(*)::int AS n FROM scouting_runs')).rows[0].n).toBe(before);
});
