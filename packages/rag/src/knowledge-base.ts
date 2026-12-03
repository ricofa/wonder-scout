import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chunkKnowledgeDocument, parseKnowledgeDocument, type KnowledgeChunk } from './chunking.js';

/**
 * The versioned methodology knowledge base shipped with the package. Bump this when any document changes; retrieval
 * only returns passages whose knowledgeBaseVersion matches the request, so a run is tied to one reviewed corpus.
 */
export const KNOWLEDGE_BASE_VERSION = 'kb-methodology-2026-12-03-a';

/** Previous active version. Its points stay in Qdrant so rollback is a one-line change of KNOWLEDGE_BASE_VERSION. */
export const PREVIOUS_KNOWLEDGE_BASE_VERSION = 'kb-methodology-2026-12-01-a';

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

/**
 * Reviewed corpus fingerprint per version: sha256 over the sorted chunk ids. A chunk id already encodes the version,
 * document, season, chunk number and text, so any document edit or chunker change moves this value. Editing a
 * document therefore requires bumping the version and pinning its new fingerprint (the test enforces it).
 */
export const KNOWLEDGE_BASE_FINGERPRINTS: Readonly<Record<string, string>> = {
  'kb-methodology-2026-12-03-a': '225d9c9cab8037c6ef7e9585550d211eca201bd058a4cb1e9e31d0c1e23a7e8f',
};

export function corpusFingerprint(chunks: readonly KnowledgeChunk[]): string {
  return createHash('sha256')
    .update(chunks.map((chunk) => chunk.chunkId).sort().join('\n'))
    .digest('hex');
}

/**
 * Ingestion version guard. Writes are refused unless the chunks are exactly the reviewed corpus for `version`. This stops
 * a stale build (or a candidate run under the wrong version) from tagging one corpus with another version's name.
 */
export function assertReviewedCorpus(chunks: readonly KnowledgeChunk[], version: string): void {
  const pinned = KNOWLEDGE_BASE_FINGERPRINTS[version];
  if (pinned === undefined) {
    throw new Error(`knowledge base version ${version} has no reviewed fingerprint and cannot be ingested`);
  }
  const foreign = chunks.filter((chunk) => chunk.knowledgeBaseVersion !== version);
  if (foreign.length > 0) {
    throw new Error(`${foreign.length} chunk(s) are tagged with a version other than ${version}; refusing to write`);
  }
  const actual = corpusFingerprint(chunks);
  if (actual !== pinned) {
    throw new Error(
      `corpus fingerprint ${actual.slice(0, 12)} does not match the reviewed ${pinned.slice(0, 12)} for ${version}; ` +
        'the build or the documents differ from the reviewed corpus. Rebuild, or bump the version and pin its fingerprint.',
    );
  }
}
