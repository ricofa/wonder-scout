import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  manifestChecksum, prepareFpl, prepareOpenPlay, requireSourcePermission, verifySourceFiles,
  type SourceManifest, type FplPlayerRow, type FplGameweekRow, type OpenPlayRow,
} from '../src/ingestion/index.js';

// Entirely fictional source-shaped fixtures. No third-party rows or names.
export const manifest: SourceManifest = {
  source: 'fpl', version: 'fictional-v1', season: '2025-26', dataAsOf: '2026-05-24',
  files: ['players_raw.csv', 'gws/merged_gw.csv'].map((path) => ({ path, bytes: 3, sha256: createHash('sha256').update('abc').digest('hex') })),
};
const player: FplPlayerRow = { id: 1, code: '900001', firstName: 'Fictional', secondName: 'Alpha', birthDate: '2005-01-01', position: 'MID', seasonTotals: { minutes: 90, goals: 1, assists: 0 } };
const gw: FplGameweekRow = { element: 1, gameweek: 1, fixture: 10, kickoffDate: '2025-08-16', minutes: 90, goals: 1, assists: 0, team: '1' };
const op: OpenPlayRow = { playerId: 'fictional-1', player: 'Fictional Alpha', matchId: '10', matchDate: '2026-05-24', competition: 'eng', season: '2025-26', played: true, position: 'AMC', team: 'A', minutes: 100, metrics: { key_passes: 2, big_chances_created: 0, assists: 1, through_balls: 3, shots: 2, goals: 0, big_chances: 0, dribbles: 1 } };
const opManifest: SourceManifest = { ...manifest, source: 'openplay', files: [{ ...manifest.files[0]!, path: 'player_match_stats.parquet' }] };

describe('source manifest and permissions', () => {
  it('rejects different bytes and missing, duplicate or extra files', () => {
    const fileManifest = { ...manifest, files: [manifest.files[0]!] };
    expect(() => verifySourceFiles(fileManifest, { 'players_raw.csv': Buffer.from('abd') })).toThrow(/checksum/);
    expect(() => verifySourceFiles(manifest, {})).toThrow(/file/);
    expect(() => verifySourceFiles(fileManifest, { 'players_raw.csv': Buffer.from('abc'), other: Buffer.from('x') })).toThrow(/file/);
    expect(() => verifySourceFiles({ ...fileManifest, files: [...fileManifest.files, ...fileManifest.files] }, { 'players_raw.csv': Buffer.from('abc') })).toThrow(/duplicate/);
    expect(() => verifySourceFiles(fileManifest, { 'players_raw.csv': Buffer.from('abc') })).not.toThrow();
  });
  it('requires checksum-bound processing and storage review; private display is a separate scope', () => {
    const grant = { source: 'fpl' as const, manifestChecksum: manifestChecksum(manifest), reviewer: 'Fixture reviewer', reviewedAt: '2026-12-03', evidenceRef: 'fixture:permission', scopes: ['processing', 'storage'] };
    expect(() => requireSourcePermission(manifest, undefined)).toThrow(/B1/);
    expect(() => requireSourcePermission(manifest, { ...grant, scopes: ['processing'] })).toThrow(/storage/);
    expect(() => requireSourcePermission({ ...manifest, version: 'changed' }, grant)).toThrow(/manifest/);
    expect(() => requireSourcePermission(manifest, grant)).not.toThrow();
    expect(() => requireSourcePermission(manifest, { ...grant, scopes: 'deny_processing_and_storage' as unknown as string[] })).toThrow(/scope/);
    expect(() => requireSourcePermission(manifest, grant, ['private_demonstration'])).toThrow(/private_demonstration/);
  });
});

describe('FPL adapter', () => {
  it('keeps double gameweeks, removes exact duplicates, and uses code rather than element as identity', () => {
    const roster = [{ ...player, seasonTotals: { minutes: 135, goals: 1, assists: 0 } }];
    const result = prepareFpl(manifest, roster, [gw, { ...gw, fixture: 11, minutes: 45, goals: 0 }, gw]);
    expect(result.players[0]).toMatchObject({ externalId: '900001', minutes: 135, metrics: { goals: 1, assists: 0 }, dobStatus: 'unverified_source_value' });
    expect(result.players[0]?.rows).toHaveLength(3); // identity + two distinct fixture rows
    expect(result.duplicatesRemoved).toBe(1);
    expect(prepareFpl(manifest, roster, [gw, { ...gw, fixture: 11, minutes: 45, goals: 0 }, gw]).contentChecksum).toBe(result.contentChecksum);
    expect(prepareFpl(manifest, roster, [{ ...gw, fixture: 11, minutes: 45, goals: 0 }, gw, gw])).toEqual(result);
  });
  it('rejects conflicting duplicates, unknown elements, reused codes and invalid numeric values', () => {
    expect(() => prepareFpl(manifest, [player], [gw, { ...gw, minutes: 80 }])).toThrow(/duplicate/);
    expect(() => prepareFpl(manifest, [player], [{ ...gw, element: 2 }])).toThrow(/identity/);
    expect(() => prepareFpl(manifest, [player, { ...player, id: 2 }], [gw])).toThrow(/identity/);
    expect(() => prepareFpl(manifest, [player], [{ ...gw, minutes: -1 }])).toThrow(/minutes/);
    expect(() => prepareFpl(manifest, [player], [{ ...gw, goals: Number.NaN }])).toThrow(/goals/);
  });
  it('rejects out-of-season fixtures and conflicting full-row fingerprints', () => {
    expect(() => prepareFpl(manifest, [player], [{ ...gw, kickoffDate: '2024-08-16' }])).toThrow(/date|season/);
    expect(() => prepareFpl(manifest, [player], [{ ...gw, sourceRowChecksum: 'a'.repeat(64) }, { ...gw, sourceRowChecksum: 'b'.repeat(64) }])).toThrow(/duplicate/);
  });
  it('never verifies source DOBs and keeps missing/invalid dates separate', () => {
    expect(prepareFpl(manifest, [{ ...player, birthDate: 'None' }], [gw]).players[0]?.dobStatus).toBe('missing');
    expect(prepareFpl(manifest, [{ ...player, birthDate: '2005-02-30' }], [gw]).players[0]?.dobStatus).toBe('invalid');
  });
  it('refuses incomplete or inconsistent season totals and manifests missing a parsed input', () => {
    expect(() => prepareFpl(manifest, [player], [])).toThrow(/totals/);
    expect(() => prepareFpl(manifest, [{ ...player, seasonTotals: { ...player.seasonTotals, minutes: 80 } }], [gw])).toThrow(/totals/);
    expect(() => prepareFpl({ ...manifest, files: [manifest.files[0]!] }, [player], [gw])).toThrow(/merged_gw/);
    expect(() => prepareOpenPlay(manifest, [op])).toThrow(/source/);
  });
  it('labels the current season discovery-only with no tactical metrics or inferred scores', () => {
    const result = prepareFpl({ ...manifest, season: '2026-27', dataAsOf: '2026-11-08' }, [player], [{ ...gw, kickoffDate: '2026-11-08' }]);
    expect(result.mode).toBe('discovery_only');
    expect(result.players[0]?.metrics).toEqual({ goals: 1, assists: 0 });
    expect(result.players[0]).not.toHaveProperty('fitScore');
  });
});

describe('OpenPlay adapter', () => {
  it('aggregates transfers once and selects a minutes-weighted non-Sub position deterministically', () => {
    const second = { ...op, matchId: '11', position: 'AMR', team: 'B', minutes: 80 };
    const sub = { ...op, matchId: '12', position: 'Sub', minutes: 200 };
    const result = prepareOpenPlay(opManifest, [op, second, sub, op]);
    expect(result.players[0]).toMatchObject({ minutes: 380, position: 'AMC', teams: ['A', 'B'], metrics: { key_passes: 6, assists: 3 }, dobStatus: 'missing' });
    expect(result.duplicatesRemoved).toBe(1);
    expect(prepareOpenPlay(opManifest, [sub, second, op, op])).toEqual(result);
  });
  it('propagates null required metrics on played rows, preserving genuine zero', () => {
    const result = prepareOpenPlay(opManifest, [op, { ...op, matchId: '11', metrics: { ...op.metrics, assists: null } }]);
    expect(result.players[0]?.metrics['assists']).toBeNull();
    expect(result.players[0]?.metrics['goals']).toBe(0);
  });
  it('rejects other seasons/competitions, conflicting duplicate keys and negative metrics', () => {
    expect(() => prepareOpenPlay(opManifest, [{ ...op, season: '2024-25' }])).toThrow(/season/);
    expect(() => prepareOpenPlay(opManifest, [{ ...op, competition: 'esp' }])).toThrow(/competition/);
    expect(() => prepareOpenPlay(opManifest, [op, { ...op, minutes: 90 }])).toThrow(/duplicate/);
    expect(() => prepareOpenPlay(opManifest, [{ ...op, metrics: { ...op.metrics, assists: -1 } }])).toThrow(/assists/);
    expect(() => prepareOpenPlay({ ...opManifest, season: '2026-27', dataAsOf: '2026-11-08' }, [op])).toThrow(/2026-27/);
  });
});
