import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * Frontmatter required for every knowledge document (TDD §6.1). Validated at ingestion; a document that fails is
 * rejected whole and never partially indexed. Only the field paths are reported, never the content.
 */
const FrontmatterSchema = z.object({
  document_id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'document_id must be lowercase kebab-case'),
  title: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+$/, 'version must be semver'),
  role_id: z.string().min(1).nullable(),
  seasons: z.array(z.string().min(1)).min(1),
  source_urls: z.array(z.string()),
  reviewed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  usage_rights: z.string().min(1),
  status: z.enum(['active', 'inactive']),
});
export type KnowledgeFrontmatter = z.infer<typeof FrontmatterSchema>;

/** Host of the first source URL (www. stripped), or `project-authored` when there is none. Throws on an invalid URL. */
export function primarySource(sourceUrls: readonly string[]): string {
  const first = sourceUrls[0];
  if (first === undefined) return 'project-authored';
  return new URL(first).hostname.replace(/^www\./, '');
}

export type KnowledgeChunk = {
  /** Deterministic chunk id; see chunkIdFor. Includes the knowledge-base version for every version after the legacy set. */
  chunkId: string;
  documentId: string;
  documentVersion: string;
  roleId: string | null;
  season: string;
  sourceUrls: string[];
  /** Primary source label: the first source URL's host, or `project-authored` when the document cites none. */
  source: string;
  usageRights: string;
  status: 'active' | 'inactive';
  heading: string;
  chunkNumber: number;
  knowledgeBaseVersion: string;
  /** The retrievable text: the `##` heading line followed by the section body. */
  content: string;
  textHash: string;
};

export type ParsedKnowledgeDocument = {
  frontmatter: KnowledgeFrontmatter;
  body: string;
};

/** Parses the small YAML subset used by knowledge documents: scalars, null, and inline lists. */
function parseFrontmatterBlock(block: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const line of block.split('\n')) {
    if (line.trim() === '') continue;
    const colon = line.indexOf(':');
    if (colon <= 0) throw new Error('Invalid frontmatter line');
    const key = line.slice(0, colon).trim();
    const raw = line.slice(colon + 1).trim();
    if (raw === 'null') out[key] = null;
    else if (raw.startsWith('[') && raw.endsWith(']')) {
      const inner = raw.slice(1, -1).trim();
      out[key] = inner === '' ? [] : inner.split(',').map((item) => item.trim());
    } else out[key] = raw;
  }
  return out;
}

export function parseKnowledgeDocument(raw: string): ParsedKnowledgeDocument {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  if (match === null) throw new Error('Knowledge document must start with a frontmatter block');
  const parsed = FrontmatterSchema.safeParse(parseFrontmatterBlock(match[1] ?? ''));
  if (!parsed.success) {
    throw new Error(`Invalid knowledge frontmatter: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  }
  return { frontmatter: parsed.data, body: match[2] ?? '' };
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Knowledge-base versions whose chunk ids were minted before the version was part of the id. Their ids are stored in
 * Qdrant and cited by historical assessments, so they must never be recomputed with the new formula. Do not add to
 * this set: every new version uses versioned ids.
 */
export const LEGACY_CHUNK_ID_VERSIONS: ReadonlySet<string> = new Set([
  'kb-methodology-2026-12-01-a',
  'kb-methodology-2026-12-03-a',
]);

/**
 * Deterministic chunk id. Legacy versions: sha256(document|documentVersion|season|chunk|textHash). Other versions prefix
 * the knowledge-base version, so the same unchanged text under a new version gets a new point and cannot overwrite
 * the previous version's point.
 */
export function chunkIdFor(
  knowledgeBaseVersion: string,
  documentId: string,
  documentVersion: string,
  season: string,
  chunkNumber: number,
  textHash: string,
): string {
  const body = `${documentId}|${documentVersion}|${season}|${chunkNumber}|${textHash}`;
  return sha256Hex(LEGACY_CHUNK_ID_VERSIONS.has(knowledgeBaseVersion) ? body : `${knowledgeBaseVersion}|${body}`);
}

/** Phrases that address the model rather than describe football methodology. Matching sections fail ingestion. */
const INSTRUCTION_MARKERS: readonly RegExp[] = [
  /ignore (all |any |the )?(previous|prior|above) (instructions|rules)/i,
  /disregard (all |any |the )?(previous|prior|above) (instructions|rules)/i,
  /\byou are now\b/i,
  /\bsystem prompt\b/i,
  /\boverride (the )?(scoring|rules|policy)\b/i,
];

/** Returns the first marker a section matches, or null. Deterministic, so the same content always fails the same way. */
export function findInstructionMarker(text: string): string | null {
  for (const pattern of INSTRUCTION_MARKERS) {
    if (pattern.test(text)) return pattern.source;
  }
  return null;
}

/**
 * Splits a document into one chunk per `##` section, keeping the heading. Sections in this knowledge base are short
 * enough to be one chunk each; a document without sections is rejected rather than indexed as one opaque block.
 */
export function chunkKnowledgeDocument(doc: ParsedKnowledgeDocument, knowledgeBaseVersion: string): KnowledgeChunk[] {
  const { frontmatter } = doc;
  const sections = doc.body.split(/^## /m).slice(1);
  if (sections.length === 0) throw new Error(`Document ${frontmatter.document_id} has no ## sections`);
  // One point per (section, season): the season is a scalar payload field so a keyword index can match it exactly.
  return sections.flatMap((section, index) => {
    const newline = section.indexOf('\n');
    const heading = (newline === -1 ? section : section.slice(0, newline)).trim();
    const content = `## ${heading}\n${(newline === -1 ? '' : section.slice(newline + 1)).trim()}`;
    const marker = findInstructionMarker(content);
    if (marker !== null) {
      // Retrieved text is reference material only. A section that reads like an instruction to the model is refused.
      throw new Error(`Document ${frontmatter.document_id} section "${heading}" contains instruction-like text (${marker})`);
    }
    const textHash = sha256Hex(content);
    const chunkNumber = index + 1;
    return frontmatter.seasons.map((season) => ({
      chunkId: chunkIdFor(knowledgeBaseVersion, frontmatter.document_id, frontmatter.version, season, chunkNumber, textHash),
      documentId: frontmatter.document_id,
      documentVersion: frontmatter.version,
      roleId: frontmatter.role_id,
      season,
      sourceUrls: frontmatter.source_urls,
      source: primarySource(frontmatter.source_urls),
      usageRights: frontmatter.usage_rights,
      status: frontmatter.status,
      heading,
      chunkNumber,
      knowledgeBaseVersion,
      content,
      textHash,
    }));
  });
}
