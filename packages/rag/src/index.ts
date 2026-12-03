export { chunkIdFor, chunkKnowledgeDocument, LEGACY_CHUNK_ID_VERSIONS, parseKnowledgeDocument, primarySource, sha256Hex, type KnowledgeChunk, type KnowledgeFrontmatter, type ParsedKnowledgeDocument } from './chunking.js';
export {
  KNOWLEDGE_BASE_DIR,
  KNOWLEDGE_BASE_FINGERPRINTS,
  KNOWLEDGE_BASE_VERSION,
  PREVIOUS_KNOWLEDGE_BASE_VERSION,
  assertReviewedCorpus,
  corpusFingerprint,
  loadKnowledgeBase,
  type LoadedKnowledgeBase,
} from './knowledge-base.js';
export {
  RagUnavailableError,
  chunkMetadata,
  passageAllowed,
  rankPassages,
  type ChunkMetadata,
  type MethodologyRetriever,
  type RagPassage,
  type RagQuery,
} from './retriever.js';
export { LexicalMethodologyRetriever, tokenize } from './lexical-retriever.js';
export { EMBEDDING, METHODOLOGY_COLLECTION, QdrantMethodologyRetriever, type MethodologyStore } from './qdrant-retriever.js';
export { ingestChunks, type IngestReport } from './ingest.js';
export {
  assertMethodologyReady,
  countActivePoints,
  existingPointVersions,
  foreignPointIds,
  openMethodologyRuntime,
  qdrantPointId,
  type PointVersion,
  syncMethodologyCollection,
  type MethodologyRuntime,
  type MethodologyRuntimeOptions,
  type MethodologySyncReport,
} from './runtime.js';
