import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  KNOWLEDGE_BASE_VERSION,
  RagUnavailableError,
  assertMethodologyReady,
  countActivePoints,
  loadKnowledgeBase,
  openMethodologyRuntime,
  syncMethodologyCollection,
  type MethodologyRuntime,
  type RagQuery,
} from '../src/index.js';

/**
 * Production Qdrant runtime against a dedicated test collection. It never touches `wonderscout_knowledge_v1`.
 * Skipped when QDRANT_URL / QDRANT_API_KEY are not set; no paid model is called here.
 */
const QDRANT_URL = process.env['QDRANT_URL'];
const QDRANT_API_KEY = process.env['QDRANT_API_KEY'];
const COLLECTION = 'wonderscout_methodology_test_v1';
const chunks = loadKnowledgeBase().chunks;

const playmakerQuery: RagQuery = {
  query: 'Advanced playmaker. key_passes big_chances_created assists through_balls. Find playmakers for a shortlist',
  roleId: 'advanced-playmaker',
  season: '2025-26',
  knowledgeBaseVersion: KNOWLEDGE_BASE_VERSION,
  topK: 5,
};

async function dropCollection(url: string, apiKey: string): Promise<void> {
  const res = await fetch(`${url.replace(/\/+$/, '')}/collections/${COLLECTION}`, {
    method: 'DELETE',
    headers: { 'api-key': apiKey },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok && res.status !== 404) throw new Error(`dropping ${COLLECTION} failed with HTTP ${res.status}`);
}

// TD-01: a missing Qdrant configuration must never pass silently. With RAG_REQUIRE_QDRANT=1 the file fails to load;
// otherwise the skip is printed with the names of the variables that are missing (never their values).
const qdrantMissing = QDRANT_URL === undefined || QDRANT_API_KEY === undefined;
const missingNames = [
  QDRANT_URL === undefined ? 'QDRANT_URL' : null,
  QDRANT_API_KEY === undefined ? 'QDRANT_API_KEY' : null,
].filter((name): name is string => name !== null);
if (qdrantMissing && process.env['RAG_REQUIRE_QDRANT'] === '1') {
  throw new Error(`TD-01: RAG_REQUIRE_QDRANT=1 but ${missingNames.join(', ')} not set`);
}
if (qdrantMissing) {
  console.warn(`SKIP methodology Qdrant runtime: ${missingNames.join(', ')} not set`);
}

describe.skipIf(qdrantMissing)('methodology Qdrant runtime', () => {
  let runtime: MethodologyRuntime;

  beforeAll(async () => {
    await dropCollection(QDRANT_URL ?? '', QDRANT_API_KEY ?? '');
    runtime = await openMethodologyRuntime({
      qdrantUrl: QDRANT_URL ?? '',
      qdrantApiKey: QDRANT_API_KEY ?? '',
      collection: COLLECTION,
    });
  }, 240_000);

  afterAll(async () => {
    await dropCollection(QDRANT_URL ?? '', QDRANT_API_KEY ?? '');
  }, 60_000);

  it('uses the dedicated collection, never the production one', () => {
    expect(runtime.collection).toBe(COLLECTION);
    expect(runtime.collection).not.toBe('wonderscout_knowledge_v1');
  });

  it('refuses to serve runs while the collection is empty', async () => {
    await expect(assertMethodologyReady(runtime, chunks.length)).rejects.toThrow(/is not ready/);
  });

  it('ingests the knowledge base and reads back one active point per chunk', async () => {
    const report = await syncMethodologyCollection(runtime, chunks);
    expect(report.collection).toBe(COLLECTION);
    expect(report.knowledgeBaseVersion).toBe(KNOWLEDGE_BASE_VERSION);
    expect(report.activePoints).toBe(chunks.length);
  }, 240_000);

  it('is idempotent: a second sync rewrites the same points and leaves the count unchanged', async () => {
    const before = await countActivePoints(runtime, KNOWLEDGE_BASE_VERSION);
    const report = await syncMethodologyCollection(runtime, chunks);
    const after = await countActivePoints(runtime, KNOWLEDGE_BASE_VERSION);
    expect(before).toBe(chunks.length);
    expect(after).toBe(before);
    expect(report.activePoints).toBe(chunks.length);
  }, 240_000);

  it('passes the readiness gate once the collection is complete', async () => {
    await expect(assertMethodologyReady(runtime, chunks.length)).resolves.toBeUndefined();
  });

  it('retrieves role-scoped methodology from Qdrant for the current knowledge-base version', async () => {
    const hits = await runtime.retriever.retrieve(playmakerQuery);
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      expect(hit.knowledgeBaseVersion).toBe(KNOWLEDGE_BASE_VERSION);
      expect(['advanced-playmaker', null]).toContain(hit.roleId);
    }
  }, 120_000);

  it('returns nothing for an unknown knowledge-base version instead of guessing', async () => {
    const hits = await runtime.retriever.retrieve({ ...playmakerQuery, knowledgeBaseVersion: 'kb-does-not-exist' });
    expect(hits).toEqual([]);
  }, 120_000);

  it('fails closed with RagUnavailableError when Qdrant cannot be reached', async () => {
    const broken = await openMethodologyRuntime({
      qdrantUrl: 'http://127.0.0.1:1',
      qdrantApiKey: 'unreachable',
      collection: COLLECTION,
    });
    await expect(broken.retriever.retrieve(playmakerQuery)).rejects.toBeInstanceOf(RagUnavailableError);
  }, 120_000);
});
