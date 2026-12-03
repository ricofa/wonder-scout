import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  chunkIdFor,
  foreignPointIds,
  KNOWLEDGE_BASE_DIR,
  LEGACY_CHUNK_ID_VERSIONS,
  loadKnowledgeBase,
  qdrantPointId,
} from '../src/index.js';

const LEGACY = 'kb-methodology-2026-12-03-a';
const ACTIVE = 'kb-methodology-2026-12-03-b';
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('versioned chunk ids', () => {
  it('keeps the legacy formula for legacy versions, so stored ids still resolve', () => {
    const id = chunkIdFor(LEGACY, 'advanced-playmaker', '1.0.0', '2025-26', 2, 'abc');
    expect(id).toBe(sha('advanced-playmaker|1.0.0|2025-26|2|abc'));
    expect(LEGACY_CHUNK_ID_VERSIONS.has(LEGACY)).toBe(true);
  });

  it('prefixes the knowledge-base version for every non-legacy version', () => {
    const id = chunkIdFor(ACTIVE, 'advanced-playmaker', '1.0.0', '2025-26', 2, 'abc');
    expect(id).toBe(sha(`${ACTIVE}|advanced-playmaker|1.0.0|2025-26|2|abc`));
    expect(LEGACY_CHUNK_ID_VERSIONS.has(ACTIVE)).toBe(false);
  });

  it('gives unchanged text a different id under each new version, and is deterministic within one version', () => {
    const a = loadKnowledgeBase(KNOWLEDGE_BASE_DIR, ACTIVE).chunks;
    const again = loadKnowledgeBase(KNOWLEDGE_BASE_DIR, ACTIVE).chunks;
    const other = loadKnowledgeBase(KNOWLEDGE_BASE_DIR, 'kb-methodology-2026-12-03-x').chunks;
    expect(a.map((c) => c.chunkId)).toEqual(again.map((c) => c.chunkId));
    expect(new Set([...a.map((c) => c.chunkId), ...other.map((c) => c.chunkId)]).size).toBe(a.length + other.length);
  });

  it('never reuses an id from a legacy version for the active version', () => {
    const active = new Set(loadKnowledgeBase(KNOWLEDGE_BASE_DIR, ACTIVE).chunks.map((c) => c.chunkId));
    const legacy = loadKnowledgeBase(KNOWLEDGE_BASE_DIR, LEGACY).chunks;
    expect(legacy.filter((c) => active.has(c.chunkId))).toEqual([]);
  });
});

describe('qdrant point id mapping', () => {
  it('maps a chunk id to a UUID-shaped point id, deterministically', () => {
    const id = qdrantPointId('0'.repeat(64));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(qdrantPointId('0'.repeat(64))).toBe(id);
  });
});

describe('pre-write collision check', () => {
  it('does not treat same-version points as collisions (idempotent re-ingest)', () => {
    expect(foreignPointIds([{ id: 'p1', knowledgeBaseVersion: ACTIVE }], ACTIVE)).toEqual([]);
  });

  it('reports points owned by another version, and points with no version', () => {
    expect(
      foreignPointIds(
        [
          { id: 'p1', knowledgeBaseVersion: LEGACY },
          { id: 'p2', knowledgeBaseVersion: null },
          { id: 'p3', knowledgeBaseVersion: ACTIVE },
        ],
        ACTIVE,
      ),
    ).toEqual(['p1', 'p2']);
  });
});
