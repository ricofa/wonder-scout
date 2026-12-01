import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chunkKnowledgeDocument, parseKnowledgeDocument, type KnowledgeChunk } from './chunking.js';

/**
 * The versioned methodology knowledge base shipped with the package. Bump this when any document changes; retrieval
 * only returns passages whose knowledgeBaseVersion matches the request, so a run is tied to one reviewed corpus.
 */
export const KNOWLEDGE_BASE_VERSION = 'kb-methodology-2026-12-01-a';

/** Directory holding the markdown documents. Works from both `src/` (tests) and `dist/` (built package). */
export const KNOWLEDGE_BASE_DIR = fileURLToPath(new URL('../knowledge-base/', import.meta.url));

export type LoadedKnowledgeBase = {
  knowledgeBaseVersion: string;
  documentCount: number;
  chunks: KnowledgeChunk[];
};

/**
 * Loads and chunks every document. A single invalid document fails the whole load: a partially indexed corpus would
 * silently change which methodology a run can cite.
 */
export function loadKnowledgeBase(
  directory: string = KNOWLEDGE_BASE_DIR,
  knowledgeBaseVersion: string = KNOWLEDGE_BASE_VERSION,
): LoadedKnowledgeBase {
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.md'))
    .sort();
  if (files.length === 0) throw new Error('knowledge base has no documents');
  const chunks: KnowledgeChunk[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const parsed = parseKnowledgeDocument(readFileSync(`${directory}${file}`, 'utf8'));
    if (seen.has(parsed.frontmatter.document_id)) {
      throw new Error(`duplicate knowledge document_id: ${parsed.frontmatter.document_id}`);
    }
    seen.add(parsed.frontmatter.document_id);
    chunks.push(...chunkKnowledgeDocument(parsed, knowledgeBaseVersion));
  }
  return { knowledgeBaseVersion, documentCount: files.length, chunks };
}
