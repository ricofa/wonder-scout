import { describe, expect, it } from 'vitest';
import {
  assertMethodologyReady,
  KNOWLEDGE_BASE_VERSION,
  loadKnowledgeBase,
  openMethodologyRuntime,
} from '../../src/index.js';
import { loadEval, recallAt5 } from '../eval-helpers.js';

/**
 * LIVE evaluation of the production retrieval path: real MiniLM embeddings and the production Qdrant collection, which
 * must already hold the knowledge base version under evaluation (run the methodology ingestion first).
 * Opt-in only: RAG_EVAL=1 with QDRANT_URL and QDRANT_API_KEY from the environment. Never logs the key.
 * RAG_EVAL_KB_VERSION selects a different version (for example the previous one, for rollback comparison).
 */
const enabled = process.env['RAG_EVAL'] === '1';
const QDRANT_URL = (process.env['QDRANT_URL'] ?? 'http://127.0.0.1:6333').replace(/\/+$/, '');
const QDRANT_API_KEY = process.env['QDRANT_API_KEY'] ?? '';
const KB_VERSION = process.env['RAG_EVAL_KB_VERSION'] ?? KNOWLEDGE_BASE_VERSION;
export const RECALL_GATE = 0.85;

describe.skipIf(!enabled)('methodology retrieval evaluation (live, production collection)', () => {
  it(`meets Recall@5 >= ${RECALL_GATE} on the frozen labelled set`, async () => {
    const runtime = await openMethodologyRuntime({ qdrantUrl: QDRANT_URL, qdrantApiKey: QDRANT_API_KEY });
    await assertMethodologyReady(runtime, loadKnowledgeBase().chunks.length, KB_VERSION);
    const { queries } = loadEval();
    const results = [];
    for (const query of queries) {
      const passages = await runtime.retriever.retrieve({
        query: query.query,
        ...(query.roleId !== null ? { roleId: query.roleId } : {}),
        season: query.season,
        knowledgeBaseVersion: KB_VERSION,
        topK: 5,
      });
      results.push({ query, documentIds: passages.map((p) => p.documentId) });
    }
    const { recall, misses } = recallAt5(results);
    // Reported for the review record: the per-query top documents, so a reviewer can see what each miss returned.
    for (const r of results) {
      console.log(`${r.query.id} [${r.documentIds.slice(0, 5).join(', ')}]`);
    }
    console.log(`Recall@5 = ${recall.toFixed(3)} over ${queries.length} queries; misses: ${misses.join(', ') || 'none'}`);
    expect(recall).toBeGreaterThanOrEqual(RECALL_GATE);
  }, 300_000);
});
