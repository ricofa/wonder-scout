import { describe, expect, it } from 'vitest';
import { LexicalMethodologyRetriever, loadKnowledgeBase } from '../src/index.js';
import { chunkMetadata, passageAllowed } from '../src/retriever.js';

/**
 * Document scope (Prompt 25E-C). Discovery restricts methodology to evidence-reading documents, so a position-based
 * assessment never retrieves the role-fit (tactical scoring) methodology.
 */
const kb = loadKnowledgeBase();
const retriever = new LexicalMethodologyRetriever(kb.chunks);
const season = '2025-26';
const knowledgeBaseVersion = kb.knowledgeBaseVersion;
const DISCOVERY_DOCUMENTS = ['metric-glossary', 'evidence-confidence-rules', 'season-coverage-limitations'];

describe('methodology document scope', () => {
  it('drops a passage from a document outside the requested scope', () => {
    const roleFit = kb.chunks.find((c) => c.documentId === 'role-fit-methodology');
    expect(roleFit).toBeDefined();
    if (!roleFit) return;
    const scoped = { query: 'x', season, knowledgeBaseVersion, topK: 5, documentIds: DISCOVERY_DOCUMENTS };
    expect(passageAllowed(chunkMetadata(roleFit), scoped)).toBe(false);
    const unscoped = { query: 'x', season, knowledgeBaseVersion, topK: 5 };
    expect(passageAllowed(chunkMetadata(roleFit), unscoped)).toBe(true);
  });

  it('never returns role-fit or role documents for a discovery query', async () => {
    const passages = await retriever.retrieve({
      query: 'FW AMF minutes limitations goals shots key passes role fit score tactical fit',
      season,
      knowledgeBaseVersion,
      topK: 10,
      documentIds: DISCOVERY_DOCUMENTS,
    });
    expect(passages.length).toBeGreaterThan(0);
    for (const p of passages) expect(DISCOVERY_DOCUMENTS).toContain(p.documentId);
  });

  it('returns evidence-reading passages for a goalkeeper-only discovery query', async () => {
    const passages = await retriever.retrieve({
      query: 'GK minutes limitations no validated performance measure',
      season,
      knowledgeBaseVersion,
      topK: 5,
      documentIds: DISCOVERY_DOCUMENTS,
    });
    expect(passages.length).toBeGreaterThan(0);
    for (const p of passages) expect(DISCOVERY_DOCUMENTS).toContain(p.documentId);
  });
});
