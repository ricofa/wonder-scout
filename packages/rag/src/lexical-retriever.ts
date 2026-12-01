import type { KnowledgeChunk } from './chunking.js';
import { passageAllowed, rankPassages, type MethodologyRetriever, type RagPassage, type RagQuery } from './retriever.js';

/** Lowercase word tokens; underscores are kept so metric keys such as `key_passes` match exactly. */
export function tokenize(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9_]+/g) ?? []);
}

/**
 * Deterministic, offline retriever for tests and for runs without an embedding service. Score is the fraction of
 * query tokens found in the passage, so identical inputs always give identical rankings and no model is loaded.
 * It implements the same eligibility rule as the Qdrant retriever.
 */
export class LexicalMethodologyRetriever implements MethodologyRetriever {
  private readonly chunks: readonly KnowledgeChunk[];

  constructor(chunks: readonly KnowledgeChunk[]) {
    this.chunks = chunks;
  }

  async retrieve(query: RagQuery): Promise<RagPassage[]> {
    const queryTokens = tokenize(query.query);
    if (queryTokens.size === 0) return [];
    const scored: RagPassage[] = [];
    for (const chunk of this.chunks) {
      const meta = {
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
      if (!passageAllowed(meta, query)) continue;
      const chunkTokens = tokenize(`${chunk.heading} ${chunk.content}`);
      let hits = 0;
      for (const token of queryTokens) if (chunkTokens.has(token)) hits += 1;
      if (hits === 0) continue;
      scored.push({
        chunkId: chunk.chunkId,
        documentId: chunk.documentId,
        documentVersion: chunk.documentVersion,
        knowledgeBaseVersion: chunk.knowledgeBaseVersion,
        roleId: chunk.roleId,
        heading: chunk.heading,
        text: chunk.content,
        score: hits / queryTokens.size,
        sourceUrls: chunk.sourceUrls,
        usageRights: chunk.usageRights,
      });
    }
    return rankPassages(scored, query.topK);
  }
}
