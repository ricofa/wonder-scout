import type { KnowledgeChunk } from './chunking.js';

/**
 * Retrieval contract. Passages are untrusted text: they inform the Agent's methodology reasoning, never the numbers.
 * The workflow stores only chunk ids and source metadata from them, plus the passage text it showed the Agent.
 */
export type RagQuery = {
  query: string;
  /** Role-specific passages are returned together with shared (role_id null) methodology. Omit for shared only. */
  roleId?: string;
  season: string;
  knowledgeBaseVersion: string;
  topK: number;
};

export type RagPassage = {
  chunkId: string;
  documentId: string;
  documentVersion: string;
  /** The knowledge base version this passage was retrieved from; the workflow persists it with the assessment. */
  knowledgeBaseVersion: string;
  roleId: string | null;
  heading: string;
  text: string;
  score: number;
  sourceUrls: string[];
  usageRights: string;
};

export interface MethodologyRetriever {
  retrieve(query: RagQuery): Promise<RagPassage[]>;
}

/** Raised when retrieval cannot run (store or embedder unreachable). Callers must fail closed, never guess. */
export class RagUnavailableError extends Error {
  override readonly name = 'RagUnavailableError';
  constructor(message: string) {
    super(message);
  }
}

/** The metadata every backend stores beside a chunk. Mirrors KnowledgeChunk with flat, filterable values. */
export type ChunkMetadata = {
  documentId: string;
  documentVersion: string;
  roleId: string;
  seasons: string;
  sourceUrls: string;
  usageRights: string;
  status: string;
  heading: string;
  chunkNumber: number;
  knowledgeBaseVersion: string;
  [key: string]: string | number | boolean | null;
};

export function chunkMetadata(chunk: KnowledgeChunk): ChunkMetadata {
  return {
    documentId: chunk.documentId,
    documentVersion: chunk.documentVersion,
    roleId: chunk.roleId ?? '',
    seasons: chunk.seasons.join(','),
    sourceUrls: chunk.sourceUrls.join(','),
    usageRights: chunk.usageRights,
    status: chunk.status,
    heading: chunk.heading,
    chunkNumber: chunk.chunkNumber,
    knowledgeBaseVersion: chunk.knowledgeBaseVersion,
  };
}

/**
 * The single eligibility rule, applied after every backend search (so a backend cannot widen it):
 * active, same knowledge base version, same season, and either shared methodology or the requested role.
 */
export function passageAllowed(meta: ChunkMetadata, query: RagQuery): boolean {
  if (meta.status !== 'active') return false;
  if (meta.knowledgeBaseVersion !== query.knowledgeBaseVersion) return false;
  if (!meta.seasons.split(',').includes(query.season)) return false;
  const shared = meta.roleId === '';
  if (shared) return true;
  return query.roleId !== undefined && meta.roleId === query.roleId;
}

/** Orders by score (descending), then chunk id, so equal scores always come back in the same order. */
export function rankPassages(passages: readonly RagPassage[], topK: number): RagPassage[] {
  return [...passages]
    .sort((a, b) => b.score - a.score || (a.chunkId < b.chunkId ? -1 : a.chunkId > b.chunkId ? 1 : 0))
    .slice(0, topK);
}
