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
  /** Passages scoring below this are dropped, so an unrelated query returns nothing instead of the nearest chunks. */
  minScore?: number;
  /** Restricts passages to these document ids (Prompt 25E-C). Omit for no document restriction. */
  documentIds?: readonly string[];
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
  /** One season per point (the chunk is duplicated per season), so the keyword index matches exactly. */
  season: string;
  sourceUrls: string;
  /** Primary source label (host or `project-authored`). Keyword-indexed; TDD §6.2 `source` key. */
  source: string;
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
    season: chunk.season,
    sourceUrls: chunk.sourceUrls.join(','),
    source: chunk.source,
    usageRights: chunk.usageRights,
    status: chunk.status,
    heading: chunk.heading,
    chunkNumber: chunk.chunkNumber,
    knowledgeBaseVersion: chunk.knowledgeBaseVersion,
  };
}

/**
 * The single eligibility rule, applied after every backend search (so a backend cannot widen it):
 * active, same knowledge base version, same season, within the requested documents if any, and either shared
 * methodology or the requested role.
 */
export function passageAllowed(meta: ChunkMetadata, query: RagQuery): boolean {
  if (meta.status !== 'active') return false;
  if (meta.knowledgeBaseVersion !== query.knowledgeBaseVersion) return false;
  if (meta.season !== query.season) return false;
  if (query.documentIds !== undefined && !query.documentIds.includes(meta.documentId)) return false;
  const shared = meta.roleId === '';
  if (shared) return true;
  return query.roleId !== undefined && meta.roleId === query.roleId;
}

/** Orders by score (descending), then chunk id, so equal scores always come back in the same order. */
export function rankPassages(passages: readonly RagPassage[], topK: number, minScore = 0): RagPassage[] {
  return passages
    .filter((p) => p.score >= minScore)
    .slice()
    .sort((a, b) => b.score - a.score || (a.chunkId < b.chunkId ? -1 : a.chunkId > b.chunkId ? 1 : 0))
    .slice(0, topK);
}
