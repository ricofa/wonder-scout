import type { EmbeddingModel } from '@anvia/core/embeddings';
import type { KnowledgeChunk } from './chunking.js';
import { EMBEDDING, type MethodologyStore } from './qdrant-retriever.js';
import { chunkMetadata } from './retriever.js';

export type IngestReport = { chunks: number; embedMs: number; upsertMs: number };

/**
 * Embeds and upserts chunks. Point ids are the deterministic chunk ids, so re-ingesting unchanged content overwrites
 * the same points. Every vector is checked against the configured dimension before anything is written.
 */
export async function ingestChunks(
  chunks: readonly KnowledgeChunk[],
  embedder: EmbeddingModel,
  store: MethodologyStore,
  dimensions: number = EMBEDDING.dimensions,
): Promise<IngestReport> {
  const embedStart = performance.now();
  const embeddings = await embedder.embedTexts(chunks.map((c) => c.content));
  const embedMs = Math.round(performance.now() - embedStart);
  if (embeddings.length !== chunks.length) {
    throw new Error(`Embedder returned ${embeddings.length} vectors for ${chunks.length} chunks`);
  }

  const documents = chunks.map((chunk, i) => {
    const embedding = embeddings[i];
    if (embedding === undefined) throw new Error(`Missing embedding for chunk ${chunk.chunkId}`);
    if (embedding.vector.length !== dimensions) {
      throw new Error(`Embedding dimension mismatch for ${chunk.documentId}#${chunk.chunkNumber}: expected ${dimensions}, got ${embedding.vector.length}`);
    }
    return {
      id: chunk.chunkId,
      document: chunk.content,
      metadata: chunkMetadata(chunk),
      embeddings: [embedding],
    };
  });

  const upsertStart = performance.now();
  await store.upsert({ documents });
  return { chunks: documents.length, embedMs, upsertMs: Math.round(performance.now() - upsertStart) };
}
