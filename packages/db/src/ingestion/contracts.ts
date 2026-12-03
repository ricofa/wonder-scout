import { createHash } from 'node:crypto';

export type Source = 'fpl' | 'openplay';
export interface SourceManifest {
  source: Source;
  version: string;
  season: '2025-26' | '2026-27';
  dataAsOf: string;
  files: { path: string; bytes: number; sha256: string }[];
}
export interface SourcePermission {
  source: Source;
  manifestChecksum: string;
  reviewer: string;
  reviewedAt: string;
  evidenceRef: string;
  scopes: string[];
}
export interface ImportRow {
  key: string;
  file: string;
  checksum: string;
  locator: string;
}
export interface ImportPlayer {
  externalId: string;
  displayName: string;
  sourceBirthDate: string | null;
  dobStatus: 'unverified_source_value' | 'missing' | 'invalid';
  position: string | null;
  minutes: number;
  teams: string[];
  metrics: Record<string, number | null>;
  rows: ImportRow[];
}
export interface PreparedImport {
  manifest: SourceManifest;
  mode: 'historical' | 'discovery_only';
  players: ImportPlayer[];
  duplicatesRemoved: number;
  contentChecksum: string;
}

export const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort(compare).map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
export const digest = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
export function calendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
export function validateManifest(manifest: SourceManifest): void {
  if (!['fpl', 'openplay'].includes(manifest.source) || !['2025-26', '2026-27'].includes(manifest.season)) throw new Error('unsupported source or season');
  if (!manifest.version?.trim() || !calendarDate(manifest.dataAsOf)) throw new Error('invalid manifest version or data-as-of');
  const start = manifest.season === '2025-26' ? '2025-07-01' : '2026-07-01';
  const end = manifest.season === '2025-26' ? '2026-06-30' : '2027-06-30';
  if (manifest.dataAsOf < start || manifest.dataAsOf > end) throw new Error('data-as-of is outside season');
  if (!manifest.files.length) throw new Error('manifest files are required');
  const paths = new Set<string>();
  for (const file of manifest.files) {
    if (paths.has(file.path)) throw new Error('duplicate manifest file');
    if (!file.path || file.path.startsWith('/') || file.path.split(/[\\/]/).includes('..')) throw new Error('invalid manifest file path');
    if (!Number.isSafeInteger(file.bytes) || file.bytes < 1 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('invalid manifest checksum or size');
    paths.add(file.path);
  }
}
export function manifestChecksum(manifest: SourceManifest): string {
  validateManifest(manifest);
  return digest(canonical({ ...manifest, files: [...manifest.files].sort((a, b) => compare(a.path, b.path)) }));
}
export function verifySourceFiles(manifest: SourceManifest, files: Record<string, Uint8Array>): void {
  validateManifest(manifest);
  if (Object.keys(files).length !== manifest.files.length) throw new Error('source file set differs from manifest');
  for (const file of manifest.files) {
    const bytes = files[file.path];
    if (!bytes) throw new Error(`missing source file: ${file.path}`);
    if (bytes.byteLength !== file.bytes || digest(bytes) !== file.sha256) throw new Error(`source checksum mismatch: ${file.path}`);
  }
}

/** An operator-recorded rights decision, never a grant inferred from repository accessibility or MIT software terms. */
export function requireSourcePermission(
  manifest: SourceManifest, permission: SourcePermission | undefined,
  scopes: readonly string[] = ['processing', 'storage'],
): asserts permission is SourcePermission {
  if (!permission) throw new Error('B1: documented source permission is required before processing or storage');
  if (permission.source !== manifest.source || permission.manifestChecksum !== manifestChecksum(manifest)) throw new Error('B1: permission does not cover this source manifest');
  if (!permission.reviewer?.trim() || !permission.evidenceRef?.trim() || !calendarDate(permission.reviewedAt)) throw new Error('B1: permission requires reviewer, dated review and evidence reference');
  if (!Array.isArray(permission.scopes) || !permission.scopes.every((scope) => typeof scope === 'string')) throw new Error('B1: permission scopes must be an array of exact scope tokens');
  for (const scope of scopes) if (!permission.scopes.includes(scope)) throw new Error(`B1: permission missing scope ${scope}`);
}

export function sealImport(value: Omit<PreparedImport, 'contentChecksum'>): PreparedImport {
  return { ...value, contentChecksum: digest(canonical(value)) };
}
