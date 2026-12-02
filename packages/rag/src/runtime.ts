import { QdrantVectorClient, type QdrantVectorStore } from '@anvia/qdrant';
import { loadTransformersEmbeddingModel, type LoadedTransformersEmbeddingModel } from '@anvia/transformers';
import { ingestChunks, type IngestReport } from './ingest.js';
import type { KnowledgeChunk } from './chunking.js';
import { KNOWLEDGE_BASE_VERSION, loadKnowledgeBase } from './knowledge-base.js';
import {
  EMBEDDING,
  METHODOLOGY_COLLECTION,
  QdrantMethodologyRetriever,
  type MethodologyStore,
} from './qdrant-retriever.js';
import type { ChunkMetadata } from './retriever.js';

export interface MethodologyRuntimeOptions {
  /** Base URL of the Qdrant HTTP endpoint, for example http://127.0.0.1:6333. */
  qdrantUrl: string;
  qdrantApiKey: string;
  /** Defaults to the production methodology collection. Tests must pass their own dedicated name. */
  collection?: string;
}

/** Everything the production retrieval path needs: a fail-closed retriever plus the store and embedder behind it. */
export interface MethodologyRuntime {
  readonly collection: string;
  readonly retriever: QdrantMethodologyRetriever;
  readonly store: MethodologyStore;
  readonly embedder: LoadedTransformersEmbeddingModel;
  readonly qdrantUrl: string;
  readonly qdrantApiKey: string;
}

export interface MethodologySyncReport extends IngestReport {
  collection: string;
  knowledgeBaseVersion: string;
  /** Active points for the current knowledge-base version, read back from Qdrant after the write. */
  activePoints: number;
}

/** Loads the pinned embedding model and binds the Qdrant store. Does not write anything. */
export async function openMethodologyRuntime(options: MethodologyRuntimeOptions): Promise<MethodologyRuntime> {
  const qdrantUrl = options.qdrantUrl.replace(/\/+$/, '');
  const collection = options.collection ?? METHODOLOGY_COLLECTION;
  const embedder = await loadTransformersEmbeddingModel({
    modelId: EMBEDDING.modelId,
    pooling: EMBEDDING.pooling,
    normalize: EMBEDDING.normalize,
  });
  const client = new QdrantVectorClient({ url: qdrantUrl, apiKey: options.qdrantApiKey });
  const store = client.vectorStore<string, ChunkMetadata>({
    collectionName: collection,
    dimensions: EMBEDDING.dimensions,
    metric: EMBEDDING.metric,
  });
  return {
    collection,
    retriever: new QdrantMethodologyRetriever(store, embedder, EMBEDDING.dimensions),
    store,
    embedder,
    qdrantUrl,
    qdrantApiKey: options.qdrantApiKey,
  };
}

/**
 * Idempotent ingestion. Point ids are the deterministic chunk ids, so re-running with unchanged content overwrites the
 * same points instead of adding copies. The write is verified by counting the active points for this knowledge-base
 * version. Points from older versions are left in place; retrieval filters by version, so they cannot be returned.
 */
export async function syncMethodologyCollection(
  runtime: MethodologyRuntime,
  chunks: readonly KnowledgeChunk[] = loadKnowledgeBase().chunks,
): Promise<MethodologySyncReport> {
  await runtime.store.ensure();
  const report = await ingestChunks(chunks, runtime.embedder, runtime.store, EMBEDDING.dimensions);
  const activePoints = await countActivePoints(runtime, KNOWLEDGE_BASE_VERSION);
  if (activePoints !== chunks.length) {
    throw new Error(
      `methodology collection ${runtime.collection} holds ${activePoints} active points for ${KNOWLEDGE_BASE_VERSION}, expected ${chunks.length}`,
    );
  }
  return { ...report, collection: runtime.collection, knowledgeBaseVersion: KNOWLEDGE_BASE_VERSION, activePoints };
}

/**
 * Startup gate. Production refuses to serve scouting runs unless the collection holds the full active knowledge base for
 * the current version. Without this, an empty or stale collection would make every run abstain for a non-obvious reason.
 */
export async function assertMethodologyReady(runtime: MethodologyRuntime, expectedChunks: number): Promise<void> {
  const active = await countActivePoints(runtime, KNOWLEDGE_BASE_VERSION);
  if (active !== expectedChunks) {
    throw new Error(
      `methodology collection ${runtime.collection} is not ready: ${active} of ${expectedChunks} active points for ${KNOWLEDGE_BASE_VERSION}. Run the methodology ingestion first.`,
    );
  }
}

interface CountResponse {
  result?: { count?: unknown };
}

/** Exact count of active points for one knowledge-base version, using the same payload fields the retriever filters on. */
export async function countActivePoints(runtime: MethodologyRuntime, knowledgeBaseVersion: string): Promise<number> {
  const response = await fetch(`${runtime.qdrantUrl}/collections/${encodeURIComponent(runtime.collection)}/points/count`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'api-key': runtime.qdrantApiKey },
    body: JSON.stringify({
      exact: true,
      filter: {
        must: [
          { key: 'status', match: { value: 'active' } },
          { key: 'knowledgeBaseVersion', match: { value: knowledgeBaseVersion } },
        ],
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  // A missing collection holds no active points. Reporting 0 lets the readiness gate explain what to run.
  if (response.status === 404) return 0;
  if (!response.ok) throw new Error(`Qdrant count failed with HTTP ${response.status}`);
  const body = (await response.json()) as CountResponse;
  const count = body.result?.count;
  if (typeof count !== 'number') throw new Error('Qdrant count response had no numeric result');
  return count;
}
