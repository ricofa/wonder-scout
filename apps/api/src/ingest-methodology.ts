import {
  KNOWLEDGE_BASE_DIR,
  KNOWLEDGE_BASE_VERSION,
  loadKnowledgeBase,
  openMethodologyRuntime,
  syncMethodologyCollection,
} from '@wonderscout/rag';
import { loadConfig } from './config.js';

/**
 * Loads the methodology knowledge base into the production Qdrant collection. Safe to re-run: point ids are deterministic,
 * so an unchanged knowledge base rewrites the same points. Run before starting the API, and again after a content change.
 *
 *   pnpm --filter @wonderscout/api run ingest:methodology
 *
 * Reads QDRANT_URL and QDRANT_API_KEY from the environment. Prints counts only, never credentials.
 */
async function main(): Promise<void> {
  const config = loadConfig();
  const runtime = await openMethodologyRuntime({
    qdrantUrl: config.qdrant.url,
    qdrantApiKey: config.qdrant.apiKey,
    collection: config.qdrant.collection,
  });
  // RAG_INGEST_KB_VERSION indexes a candidate version beside the active one (validation before activation).
  const version = process.env['RAG_INGEST_KB_VERSION'] ?? KNOWLEDGE_BASE_VERSION;
  const chunks = loadKnowledgeBase(KNOWLEDGE_BASE_DIR, version).chunks;
  const report = await syncMethodologyCollection(runtime, chunks, version);
  console.log(
    JSON.stringify({
      event: 'methodology_ingested',
      collection: report.collection,
      knowledgeBaseVersion: report.knowledgeBaseVersion,
      chunks: report.chunks,
      activePoints: report.activePoints,
      embedMs: report.embedMs,
      upsertMs: report.upsertMs,
    }),
  );
}

main().catch((error: unknown) => {
  const name = error instanceof Error ? error.name : 'UnknownError';
  const message = error instanceof Error ? error.message : 'ingestion failed';
  console.error(JSON.stringify({ event: 'methodology_ingest_failed', name, message }));
  process.exit(1);
});
