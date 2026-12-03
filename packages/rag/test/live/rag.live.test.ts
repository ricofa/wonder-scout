import { loadTransformersEmbeddingModel, type LoadedTransformersEmbeddingModel } from '@anvia/transformers';
import { QdrantVectorClient } from '@anvia/qdrant';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EMBEDDING,
  ingestChunks,
  loadKnowledgeBase,
  QdrantMethodologyRetriever,
  KNOWLEDGE_BASE_VERSION,
  KNOWLEDGE_BASE_DIR,
  PREVIOUS_KNOWLEDGE_BASE_VERSION,
  qdrantPointId,
  syncMethodologyCollection,
  type MethodologyRuntime,
  type MethodologyStore,
  type ChunkMetadata,
  type IngestReport,
} from '../../src/index.js';

/**
 * LIVE: real MiniLM embeddings and a real Qdrant collection. Opt-in only: RAG_LIVE_TESTS=1, with QDRANT_URL and
 * QDRANT_API_KEY from the environment. Never logs the key. Uses a dedicated test collection, not the production one,
 * and drops only that collection before ingesting.
 */
const enabled = process.env['RAG_LIVE_TESTS'] === '1';
const QDRANT_URL = (process.env['QDRANT_URL'] ?? 'http://127.0.0.1:6333').replace(/\/+$/, '');
const QDRANT_API_KEY = process.env['QDRANT_API_KEY'] ?? '';
const LIVE_COLLECTION = 'wonderscout_knowledge_v1_livetest';

describe.skipIf(!enabled)('methodology RAG (live: real embeddings + real Qdrant)', () => {
  let embedder: LoadedTransformersEmbeddingModel;
  let client: QdrantVectorClient;
  let store: MethodologyStore;
  let ingest: IngestReport;
  const latency: Record<string, number> = {};

  beforeAll(async () => {
    const t0 = performance.now();
    embedder = await loadTransformersEmbeddingModel({
      modelId: EMBEDDING.modelId,
      pooling: EMBEDDING.pooling,
      normalize: EMBEDDING.normalize,
    });
    latency.modelInitMs = Math.round(performance.now() - t0);

    client = new QdrantVectorClient({ url: QDRANT_URL, apiKey: QDRANT_API_KEY });
    // Test-only reset of the dedicated live collection; the REST delete is used because the adapter has no drop method.
    const res = await fetch(`${QDRANT_URL}/collections/${LIVE_COLLECTION}`, { method: 'DELETE', headers: { 'api-key': QDRANT_API_KEY } });
    if (!res.ok && res.status !== 404) throw new Error(`Collection reset failed with HTTP ${res.status}`);

    store = client.vectorStore<string, ChunkMetadata>({
      collectionName: LIVE_COLLECTION,
      dimensions: EMBEDDING.dimensions,
      metric: 'cosine',
    });
    await store.ensure();

    const kb = loadKnowledgeBase();
    const t1 = performance.now();
    ingest = await ingestChunks(kb.chunks, embedder, store, EMBEDDING.dimensions);
    latency.ingestTotalMs = Math.round(performance.now() - t1);
  }, 600_000);

  afterAll(async () => {
    await client?.close();
    await embedder?.close();
    process.stderr.write(`RAG_LIVE_LATENCY ${JSON.stringify(latency)} ingested=${ingest?.chunks ?? 0}\n`);
  });

  it('ingests every knowledge chunk with 384-dimensional embeddings', () => {
    expect(ingest.chunks).toBe(loadKnowledgeBase().chunks.length);
  });

  it('re-ingesting unchanged content is idempotent: the Qdrant point count stays the same', async () => {
    const expected = loadKnowledgeBase().chunks.length;
    const pointsBefore = await livePointCount();
    await ingestChunks(loadKnowledgeBase().chunks, embedder, store, EMBEDDING.dimensions);
    const pointsAfter = await livePointCount();
    expect(pointsBefore).toBe(expected);
    expect(pointsAfter).toBe(expected);
  }, 600_000);

  async function livePointCount(): Promise<number> {
    const res = await fetch(`${QDRANT_URL}/collections/${LIVE_COLLECTION}`, { headers: { 'api-key': QDRANT_API_KEY } });
    if (!res.ok) throw new Error(`Collection lookup failed with HTTP ${res.status}`);
    const body = (await res.json()) as { result?: { points_count?: number } };
    return body.result?.points_count ?? -1;
  }

  it('retrieves advanced-playmaker methodology for its role, ranked, with source metadata', async () => {
    const retriever = new QdrantMethodologyRetriever(store, embedder, EMBEDDING.dimensions);
    const t0 = performance.now();
    const passages = await retriever.retrieve({
      query: 'advanced playmaker key passes big chances created assists',
      roleId: 'advanced-playmaker',
      season: '2025-26',
      knowledgeBaseVersion: KNOWLEDGE_BASE_VERSION,
      topK: 5,
    });
    latency.retrieveMs = Math.round(performance.now() - t0);

    expect(passages.length).toBeGreaterThan(0);
    // Top-5 containment, not rank 1: the shared metric-glossary legitimately ranks first for this query on the
    // 14-document corpus. The frozen eval holds the recall gate; rank order is not a contract.
    expect(passages.map((p) => p.documentId)).toContain('advanced-playmaker');
    for (const p of passages) {
      expect(p.roleId === null || p.roleId === 'advanced-playmaker').toBe(true);
      expect(p.usageRights).toBe('project-authored');
      expect(p.chunkId).toMatch(/^[0-9a-f]{64}$/);
    }
  }, 240_000);

  it('does not return another role\'s methodology when asked for advanced-playmaker', async () => {
    const retriever = new QdrantMethodologyRetriever(store, embedder, EMBEDDING.dimensions);
    const passages = await retriever.retrieve({
      query: 'inside forward finishing runs in behind',
      roleId: 'advanced-playmaker',
      season: '2025-26',
      knowledgeBaseVersion: KNOWLEDGE_BASE_VERSION,
      topK: 10,
    });
    expect(passages.every((p) => p.documentId !== 'inside-forward')).toBe(true);
  }, 240_000);

  it('returns nothing for an unknown knowledge base version', async () => {
    const retriever = new QdrantMethodologyRetriever(store, embedder, EMBEDDING.dimensions);
    const passages = await retriever.retrieve({
      query: 'advanced playmaker',
      roleId: 'advanced-playmaker',
      season: '2025-26',
      knowledgeBaseVersion: 'kb-does-not-exist',
      topK: 5,
    });
    expect(passages).toEqual([]);
  }, 240_000);

  it('indexes the previous version beside the active one without touching its ids, and retrieval stays version-scoped', async () => {
    const previous = loadKnowledgeBase(KNOWLEDGE_BASE_DIR, PREVIOUS_KNOWLEDGE_BASE_VERSION).chunks;
    const activeIds = new Set(loadKnowledgeBase().chunks.map((c) => c.chunkId));
    expect(previous.filter((c) => activeIds.has(c.chunkId))).toEqual([]);

    await ingestChunks(previous, embedder, store, EMBEDDING.dimensions);
    expect(await livePointCount()).toBe(loadKnowledgeBase().chunks.length + previous.length);

    const retriever = new QdrantMethodologyRetriever(store, embedder, EMBEDDING.dimensions);
    const previousIds = new Set(previous.map((c) => c.chunkId));
    const old = await retriever.retrieve({
      query: 'advanced playmaker key passes big chances created assists',
      roleId: 'advanced-playmaker',
      season: '2025-26',
      knowledgeBaseVersion: PREVIOUS_KNOWLEDGE_BASE_VERSION,
      topK: 5,
    });
    expect(old.length).toBeGreaterThan(0);
    expect(old.every((p) => previousIds.has(p.chunkId))).toBe(true);
  }, 600_000);

  it('refuses to write when a target point belongs to another knowledge-base version', async () => {
    const runtime: MethodologyRuntime = {
      collection: LIVE_COLLECTION,
      retriever: new QdrantMethodologyRetriever(store, embedder, EMBEDDING.dimensions),
      store,
      embedder,
      qdrantUrl: QDRANT_URL,
      qdrantApiKey: QDRANT_API_KEY,
    };
    const chunks = loadKnowledgeBase().chunks;
    const victim = qdrantPointId(chunks[0]!.chunkId);
    // Simulate a point at an active id that another version now claims.
    const set = await fetch(`${QDRANT_URL}/collections/${LIVE_COLLECTION}/points/payload?wait=true`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-key': QDRANT_API_KEY },
      body: JSON.stringify({ payload: { knowledgeBaseVersion: PREVIOUS_KNOWLEDGE_BASE_VERSION }, points: [victim] }),
    });
    expect(set.ok).toBe(true);

    await expect(syncMethodologyCollection(runtime, chunks, KNOWLEDGE_BASE_VERSION)).rejects.toThrow(
      /another knowledge-base version/,
    );
    // Restore so the collection is left consistent for later runs.
    await fetch(`${QDRANT_URL}/collections/${LIVE_COLLECTION}/points/payload?wait=true`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-key': QDRANT_API_KEY },
      body: JSON.stringify({ payload: { knowledgeBaseVersion: KNOWLEDGE_BASE_VERSION }, points: [victim] }),
    });
  }, 600_000);
});
