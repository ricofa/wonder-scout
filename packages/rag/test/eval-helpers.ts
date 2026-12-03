import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Frozen labelled retrieval set. The hash pins the labels: editing a query or its expected documents after seeing
 * results is a change of evaluation, so it must come with a new eval version and a new recorded hash.
 */
export const EVAL_FILE = fileURLToPath(new URL('../eval/methodology-eval.v1.json', import.meta.url));
export const EVAL_SHA256 = '678c1a3a605680c594ccd6da57ea4a2b4f45a26831b0b1063878da21f4aee98f';

export type EvalQuery = {
  id: string;
  query: string;
  roleId: string | null;
  season: string;
  expectedDocumentIds: string[];
};

export function loadEval(): { evalVersion: string; queries: EvalQuery[] } {
  return JSON.parse(readFileSync(EVAL_FILE, 'utf8')) as { evalVersion: string; queries: EvalQuery[] };
}

/** Document-hit Recall@5: a query is a hit when any top-5 passage belongs to one of its expected documents. */
export function recallAt5(
  results: ReadonlyArray<{ query: EvalQuery; documentIds: string[] }>,
): { recall: number; misses: string[] } {
  const misses: string[] = [];
  let hits = 0;
  for (const { query, documentIds } of results) {
    const top5 = documentIds.slice(0, 5);
    if (top5.some((id) => query.expectedDocumentIds.includes(id))) hits += 1;
    else misses.push(query.id);
  }
  return { recall: results.length === 0 ? 0 : hits / results.length, misses };
}
