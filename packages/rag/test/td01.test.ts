import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * TD-01 acceptance: with RAG_REQUIRE_QDRANT=1 and no Qdrant variables, the Qdrant suite must fail (not skip). Runs the
 * real suite in a child process with the Qdrant variables removed from its environment.
 */
const PACKAGE_DIR = fileURLToPath(new URL('../', import.meta.url));
const VITEST_BIN = fileURLToPath(new URL('../../../node_modules/vitest/vitest.mjs', import.meta.url));

describe('TD-01 Qdrant test environment enforcement', () => {
  it('fails the Qdrant suite when required variables are absent', () => {
    const env: NodeJS.ProcessEnv = { ...process.env, RAG_REQUIRE_QDRANT: '1' };
    delete env['QDRANT_URL'];
    delete env['QDRANT_API_KEY'];
    let failed = false;
    let output = '';
    try {
      output = execFileSync(process.execPath, [VITEST_BIN, 'run', 'test/methodology-runtime.test.ts'], {
        cwd: PACKAGE_DIR,
        env,
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (error) {
      failed = true;
      const e = error as { stdout?: string; stderr?: string };
      output = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    }
    expect(failed).toBe(true);
    expect(output).toContain('TD-01');
    expect(output).toMatch(/QDRANT_URL/);
    expect(output).not.toMatch(/QDRANT_API_KEY=\S+/);
  }, 120_000);
});
