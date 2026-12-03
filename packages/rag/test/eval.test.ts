import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_BASE_VERSION, loadKnowledgeBase } from '../src/index.js';
import { EVAL_FILE, EVAL_SHA256, loadEval } from './eval-helpers.js';

describe('frozen retrieval evaluation set', () => {
  it('has not changed since it was frozen', () => {
    const hash = createHash('sha256').update(readFileSync(EVAL_FILE)).digest('hex');
    expect(hash).toBe(EVAL_SHA256);
  });

  it('labels only documents that exist in the corpus, and covers every role', () => {
    const { queries } = loadEval();
    const documents = new Set(loadKnowledgeBase().chunks.map((c) => c.documentId));
    for (const q of queries) {
      expect(q.expectedDocumentIds.length).toBeGreaterThan(0);
      for (const id of q.expectedDocumentIds) expect(documents.has(id), `${q.id} labels unknown document ${id}`).toBe(true);
    }
    const roles = new Set(queries.map((q) => q.roleId));
    for (const role of [
      'advanced-playmaker',
      'inside-forward',
      'progressive-midfielder',
      'ball-winning-midfielder',
      'pressing-forward',
      'sweeper-keeper',
      'defensive-centre-back',
      'attacking-fullback',
    ]) {
      expect(roles.has(role), `no query for role ${role}`).toBe(true);
    }
    expect(queries.length).toBeGreaterThanOrEqual(24);
    expect(KNOWLEDGE_BASE_VERSION).toMatch(/^kb-methodology-/);
  });
});
