import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EmbeddingModel } from '@anvia/core/embeddings';
import { describe, expect, it } from 'vitest';
import {
  EMBEDDING,
  KNOWLEDGE_BASE_DIR,
  KNOWLEDGE_BASE_VERSION,
  chunkKnowledgeDocument,
  ingestChunks,
  loadKnowledgeBase,
  parseKnowledgeDocument,
  type ChunkMetadata,
  type MethodologyStore,
} from '../src/index.js';

/**
 * Offline ingestion checks. A deterministic fake embedder and an in-memory store stand in for MiniLM and Qdrant, so
 * these run without a model download or a network. They pin the two properties the live tests cannot cheaply repeat:
 * re-ingesting unchanged content is idempotent, and a document version bump yields new chunk ids.
 */

function fakeEmbedder(): EmbeddingModel {
  const vectorFor = (text: string) => Array.from({ length: EMBEDDING.dimensions }, (_, i) => ((text.length + i) % 7) + 1);
  return {
    embedTexts: async (texts: string[]) => texts.map((text) => ({ vector: vectorFor(text) })),
  } as unknown as EmbeddingModel;
}

function memoryStore() {
  const points = new Map<string, ChunkMetadata>();
  const store = {
    upsert: async (input: { documents: { id: string; metadata: ChunkMetadata }[] }) => {
      for (const doc of input.documents) points.set(doc.id, doc.metadata);
    },
  } as unknown as MethodologyStore;
  return { store, points };
}

describe('methodology ingestion (offline)', () => {
  it('re-ingesting unchanged content leaves exactly the same points', async () => {
    const kb = loadKnowledgeBase();
    const { store, points } = memoryStore();

    const first = await ingestChunks(kb.chunks, fakeEmbedder(), store);
    const afterFirst = [...points.keys()].sort();
    const second = await ingestChunks(kb.chunks, fakeEmbedder(), store);

    expect(first.chunks).toBe(kb.chunks.length);
    expect(second.chunks).toBe(kb.chunks.length);
    expect(points.size).toBe(kb.chunks.length);
    expect([...points.keys()].sort()).toEqual(afterFirst);
    expect(afterFirst).toEqual(kb.chunks.map((c) => c.chunkId).sort());
  });

  it('stores the document version and role on every point, so filters can rely on them', async () => {
    const kb = loadKnowledgeBase();
    const { store, points } = memoryStore();
    await ingestChunks(kb.chunks, fakeEmbedder(), store);

    for (const chunk of kb.chunks) {
      const meta = points.get(chunk.chunkId);
      expect(meta?.documentId).toBe(chunk.documentId);
      expect(meta?.documentVersion).toBe(chunk.documentVersion);
      // Shared methodology (null role) is stored as '' so the backend filter can match it; roles are stored as-is.
      expect(meta?.roleId).toBe(chunk.roleId ?? '');
    }
  });

  it('a document version bump gives that document entirely new chunk ids', () => {
    const raw = readFileSync(join(KNOWLEDGE_BASE_DIR, 'inside-forward.md'), 'utf8');
    const bumped = raw.replace(/^version: 1\.0\.0$/m, 'version: 1.0.1');
    expect(bumped).not.toBe(raw);

    const before = chunkKnowledgeDocument(parseKnowledgeDocument(raw), KNOWLEDGE_BASE_VERSION);
    const after = chunkKnowledgeDocument(parseKnowledgeDocument(bumped), KNOWLEDGE_BASE_VERSION);
    expect(after).toHaveLength(before.length);
    const beforeIds = new Set(before.map((c) => c.chunkId));
    expect(after.some((c) => beforeIds.has(c.chunkId))).toBe(false);
    expect(after.every((c) => c.documentVersion === '1.0.1')).toBe(true);
  });
});
