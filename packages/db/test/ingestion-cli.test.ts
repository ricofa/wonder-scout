import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { manifestChecksum, type SourceManifest } from '../src/ingestion/index.js';

const script = resolve('../../spikes/data-feasibility/scripts/prepare_snapshot.mjs');
describe('operator entry point', () => {
  it('refuses without permission before attempting manifest, data, DuckDB or database access', () => {
    const result = spawnSync(process.execPath, [script, '--manifest', '/nonexistent/manifest.json', '--root', '/nonexistent/data'], { encoding: 'utf8', env: {} });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('B1');
    expect(result.stderr).not.toContain('ENOENT');
  });
  it('rejects substituted source bytes before DuckDB decoding', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wonderscout-ingestion-'));
    try {
      const manifest: SourceManifest = { source: 'fpl', version: 'fictional-v1', season: '2025-26', dataAsOf: '2026-05-24', files: [{ path: 'players_raw.csv', bytes: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' }, { path: 'gws/merged_gw.csv', bytes: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' }] };
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
      writeFileSync(join(dir, 'permission.json'), JSON.stringify({ source: 'fpl', manifestChecksum: manifestChecksum(manifest), reviewer: 'Fixture reviewer', reviewedAt: '2026-12-03', evidenceRef: 'fixture:only', scopes: ['processing', 'temporary_storage'] }));
      mkdirSync(join(dir, 'gws'));
      writeFileSync(join(dir, 'players_raw.csv'), 'abd');
      writeFileSync(join(dir, 'gws/merged_gw.csv'), 'abc');
      const result = spawnSync(process.execPath, [script, '--manifest', join(dir, 'manifest.json'), '--root', dir, '--permission', join(dir, 'permission.json')], { encoding: 'utf8', env: {} });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('checksum');
      expect(result.stdout).toBe('');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
