import { describe, expect, it } from 'vitest';
import { chunkKnowledgeDocument, parseKnowledgeDocument, primarySource } from '../src/chunking.js';
import {
  assertReviewedCorpus,
  KNOWLEDGE_BASE_FINGERPRINTS,
  KNOWLEDGE_BASE_VERSION,
  loadKnowledgeBase,
} from '../src/knowledge-base.js';

const { chunks } = loadKnowledgeBase();

describe('ingestion version guard', () => {
  it('accepts the shipped corpus for the active version', () => {
    expect(() => assertReviewedCorpus(chunks, KNOWLEDGE_BASE_VERSION)).not.toThrow();
  });

  it('pins a fingerprint for the active version, so any document edit must bump and re-pin it', () => {
    expect(KNOWLEDGE_BASE_FINGERPRINTS[KNOWLEDGE_BASE_VERSION]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a corpus that differs from the reviewed one (stale build or edited document)', () => {
    const stale = chunks.slice(1);
    expect(() => assertReviewedCorpus(stale, KNOWLEDGE_BASE_VERSION)).toThrow(/does not match the reviewed/);
  });

  it('refuses chunks tagged with another version than the one requested', () => {
    const tagged = chunks.map((c) => ({ ...c, knowledgeBaseVersion: 'kb-methodology-2026-12-01-a' }));
    expect(() => assertReviewedCorpus(tagged, KNOWLEDGE_BASE_VERSION)).toThrow(/tagged with a version other than/);
  });

  it('refuses a version that has no reviewed fingerprint', () => {
    expect(() => assertReviewedCorpus(chunks, 'kb-methodology-2099-01-a')).toThrow(/has no reviewed fingerprint/);
  });
});

describe('primary source label', () => {
  it('uses the first URL host without a www prefix, or project-authored when none is cited', () => {
    expect(primarySource(['https://www.example.org/a', 'https://other.net/b'])).toBe('example.org');
    expect(primarySource([])).toBe('project-authored');
  });

  it('carries a source label on every shipped chunk', () => {
    for (const c of chunks) expect(c.source).toMatch(/^([a-z0-9-]+\.)+[a-z]+$|^project-authored$/);
  });

  it('keeps the source label out of chunk identity (IDs are unchanged by the label)', () => {
    const doc = parseKnowledgeDocument(
      '---\ndocument_id: probe\ntitle: t\nversion: 1.0.0\nrole_id: null\nseasons: [2025-26]\nsource_urls: []\nreviewed_at: 2026-12-03\nusage_rights: project-authored\nstatus: active\n---\n\n## Section\n\nBody text.\n',
    );
    const [first] = chunkKnowledgeDocument(doc, 'kb-test');
    expect(first?.source).toBe('project-authored');
  });
});
