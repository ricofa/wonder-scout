import { QdrantVectorClient, type QdrantVectorStore } from '@anvia/qdrant';
import { loadTransformersEmbeddingModel, type LoadedTransformersEmbeddingModel } from '@anvia/transformers';
import { ingestChunks, type IngestReport } from './ingest.js';
import type { KnowledgeChunk } from './chunking.js';
import { assertReviewedCorpus, KNOWLEDGE_BASE_VERSION, loadKnowledgeBase } from './knowledge-base.js';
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
  knowledgeBaseVersion: string = KNOWLEDGE_BASE_VERSION,
): Promise<MethodologySyncReport> {
  // Refuses a stale build or a corpus that is not the reviewed one for this version, before any write.
  assertReviewedCorpus(chunks, knowledgeBaseVersion);
  await runtime.store.ensure();
  await ensurePayloadIndexes(runtime);
  const report = await ingestChunks(chunks, runtime.embedder, runtime.store, EMBEDDING.dimensions);
  const activePoints = await countActivePoints(runtime, knowledgeBaseVersion);
  if (activePoints !== chunks.length) {
    throw new Error(
      `methodology collection ${runtime.collection} holds ${activePoints} active points for ${knowledgeBaseVersion}, expected ${chunks.length}`,
    );
  }
  return { ...report, collection: runtime.collection, knowledgeBaseVersion, activePoints };
}

/**
 * Startup gate. Production refuses to serve scouting runs unless the collection holds the full active knowledge base for
 * the current version. Without this, an empty or stale collection would make every run abstain for a non-obvious reason.
 */
export async function assertMethodologyReady(
  runtime: MethodologyRuntime,
  expectedChunks: number,
  knowledgeBaseVersion: string = KNOWLEDGE_BASE_VERSION,
): Promise<void> {
  // Count first: a missing or empty collection reports 0 active points, so the operator sees "run the ingestion"
  // rather than a low-level read error. Index state is only meaningful once the collection holds the corpus.
  const active = await countActivePoints(runtime, knowledgeBaseVersion);
  if (active !== expectedChunks) {
    throw new Error(
      `methodology collection ${runtime.collection} is not ready: ${active} of ${expectedChunks} active points for ${knowledgeBaseVersion}. Run the methodology ingestion first.`,
    );
  }
  const missing = await missingPayloadIndexes(runtime);
  if (missing.length > 0) {
    throw new Error(`methodology collection ${runtime.collection} lacks payload indexes: ${missing.join(', ')}`);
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

/**
 * Payload fields the retriever filters on. Keyword indexes make the filters exact and keep backend search cheap.
 * `source` is the primary source label (TDD §6.2). `sourceUrls` is stored for citations but never filtered, so it is not indexed.
 */
export const REQUIRED_PAYLOAD_INDEXES = [
  'documentId',
  'roleId',
  'documentVersion',
  'season',
  'source',
  'knowledgeBaseVersion',
  'status',
] as const;

/** Creates any missing keyword payload index. Qdrant treats creating an existing index as a no-op, so this is idempotent. */
export async function ensurePayloadIndexes(runtime: MethodologyRuntime): Promise<void> {
  for (const field of REQUIRED_PAYLOAD_INDEXES) {
    const response = await fetch(`${runtime.qdrantUrl}/collections/${encodeURIComponent(runtime.collection)}/index`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'api-key': runtime.qdrantApiKey },
      body: JSON.stringify({ field_name: field, field_schema: 'keyword' }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Qdrant payload index ${field} failed with HTTP ${response.status}`);
  }
}

interface CollectionResponse {
  result?: { payload_schema?: Record<string, unknown> };
}

/** Required payload indexes that the collection does not report. Empty means the collection is query-ready. */
export async function missingPayloadIndexes(runtime: MethodologyRuntime): Promise<string[]> {
  const response = await fetch(`${runtime.qdrantUrl}/collections/${encodeURIComponent(runtime.collection)}`, {
    headers: { 'api-key': runtime.qdrantApiKey },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Qdrant collection read failed with HTTP ${response.status}`);
  const body = (await response.json()) as CollectionResponse;
  const indexed = body.result?.payload_schema ?? {};
  return REQUIRED_PAYLOAD_INDEXES.filter((field) => !(field in indexed));
}
