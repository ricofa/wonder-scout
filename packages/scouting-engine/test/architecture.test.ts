import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, '..', 'src');

const listSourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listSourceFiles(path) : name.endsWith('.ts') ? [path] : [];
  });

const FORBIDDEN = [/from ['"]drizzle-orm/, /from ['"]pg['"]/, /from ['"]@wonderscout\/db/, /repositor/i, /from ['"]postgres/];

describe('architecture guard: the engine is pure TypeScript', () => {
  const files = listSourceFiles(srcDir);

  it('finds source files to check', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it('imports no database driver, ORM, db package or repository', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const pattern of FORBIDDEN) {
        expect({ file, match: pattern.test(text) }).toEqual({ file, match: false });
      }
    }
  });

  it('declares no runtime dependencies in package.json', () => {
    const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
  });
});
