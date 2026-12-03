import { readFile, realpath, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve, dirname, sep, join } from 'node:path';
import { tmpdir } from 'node:os';

export class PreparationError extends Error {}

/** Supported decoding boundary: only the exact permitted and verified buffers reach the decoder. */
export async function withVerifiedFiles(manifest, permission, sourceRoot, action) {
  const { requireSourcePermission, verifySourceFiles } = await import('../../../packages/db/dist/ingestion/index.js');
  try { requireSourcePermission(manifest, permission, ['processing', 'temporary_storage']); }
  catch { throw new PreparationError('B1: processing and temporary_storage permission required for this manifest'); }
  const root = await realpath(sourceRoot);
  const buffers = {};
  for (const file of manifest.files) {
    const path = await realpath(resolve(root, file.path));
    if (!path.startsWith(root + sep)) throw new PreparationError('source file escapes permitted root');
    buffers[file.path] = await readFile(path);
  }
  try { verifySourceFiles(manifest, buffers); }
  catch { throw new PreparationError('source checksum or file set mismatch'); }
  const temporary = await mkdtemp(join(tmpdir(), 'wonderscout-verified-'));
  try {
    const paths = {};
    for (const file of manifest.files) {
      const path = resolve(temporary, file.path);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, buffers[file.path], { mode: 0o600, flag: 'wx' });
      paths[file.path] = path;
    }
    return await action(paths);
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
