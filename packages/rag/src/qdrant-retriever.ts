import type { EmbeddingModel } from '@anvia/core/embeddings';
import type { VectorFilter } from '@anvia/core/vector-store';
import type { QdrantVectorStore } from '@anvia/qdrant';
import { passageAllowed, rankPassages, RagUnavailableError, type ChunkMetadata, type MethodologyRetriever, type RagPassage, type RagQuery } from './retriever.js';

/** Dedicated production-shaped collection name for methodology chunks (TDD §6.2). */
export const METHODOLOGY_COLLECTION = 'wonderscout_knowledge_v1';

/** Recorded embedding contract: all-MiniLM-L6-v2 yields 384-dim, mean-pooled, L2-normalized vectors (spike-verified). */
export const EMBEDDING = {
  provider: 'transformers',
  modelId: 'Xenova/all-MiniLM-L6-v2',
  dimensions: 384,
  pooling: 'mean',
  normalize: true,
  metric: 'cosine',
} as const;

export type MethodologyStore = QdrantVectorStore<string, ChunkMetadata>;

/** Over-fetch factor: eligibility is re-checked after search, so more candidates are needed than the final topK. */
const OVERFETCH = 4;

/**
 * Default cosine floor. Unrelated probe queries scored 0.07 to 0.14 against the corpus; answerable queries scored
 * 0.19 and above. Chosen from a small probe set, so it is re-checked by the frozen eval rather than assumed.
 */
export const MIN_SCORE = 0.15;

/**
 * Qdrant-backed retriever. The backend filter narrows the search; `passageAllowed` re-checks every hit, so a filter
 * mistake can only reduce results, never widen them. Any backend or embedder failure is raised as
 * RagUnavailableError, which the workflow turns into a fail-closed outcome.
 */
export class QdrantMethodologyRetriever implements MethodologyRetriever {
  constructor(
    private readonly store: MethodologyStore,
    private readonly embedder: EmbeddingModel,
    private readonly dimensions: number = EMBEDDING.dimensions,
  ) {}

  async retrieve(query: RagQuery): Promise<RagPassage[]> {
    let vector: number[];
    try {
      const [embedding] = await this.embedder.embedTexts([query.query]);
      vector = [...(embedding?.vector ?? [])];
    } catch {
      throw new RagUnavailableError('the embedding model could not embed the retrieval query');
    }
    if (vector.length !== this.dimensions) {
      throw new RagUnavailableError(`embedding dimension ${vector.length} does not match collection ${this.dimensions}`);
    }

    // Two branches of the OR rule: shared methodology (role_id empty) and the requested role.
    const branches: VectorFilter[] = [{ type: 'eq', key: 'roleId', value: '' }];
    if (query.roleId !== undefined) branches.push({ type: 'eq', key: 'roleId', value: query.roleId });

    const hits = new Map<string, RagPassage>();
    try {
      for (const branch of branches) {
        const results = await this.store.search({
          vector,
          topK: query.topK * OVERFETCH,
          filter: {
            type: 'and',
            filters: [
              { type: 'eq', key: 'status', value: 'active' },
              { type: 'eq', key: 'knowledgeBaseVersion', value: query.knowledgeBaseVersion },
              { type: 'eq', key: 'season', value: query.season },
              branch,
            ],
          },
        });
        for (const result of results) {
          const meta = result.metadata;
          if (meta === undefined || !passageAllowed(meta, query) || hits.has(result.id)) continue;
          hits.set(result.id, {
            chunkId: result.id,
            documentId: meta.documentId,
            documentVersion: meta.documentVersion,
            knowledgeBaseVersion: meta.knowledgeBaseVersion,
            roleId: meta.roleId === '' ? null : meta.roleId,
            heading: meta.heading,
            text: result.document ?? '',
            score: result.score,
            sourceUrls: meta.sourceUrls === '' ? [] : meta.sourceUrls.split(','),
            usageRights: meta.usageRights,
          });
        }
      }
    } catch {
      throw new RagUnavailableError('the methodology store could not be searched');
    }
    return rankPassages([...hits.values()], query.topK, query.minScore ?? MIN_SCORE);
  }
}
