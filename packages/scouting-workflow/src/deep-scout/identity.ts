import type { SearchHit } from './search.js';
import type { SearchSubject } from './queries.js';

/**
 * Identity is matched on the full name and, when the run has one, the team. Web pages are not checked against any date
 * of birth or other identifier, so the result always carries that limitation. A name alone is not enough when a team is
 * known: a same-named player elsewhere must not be cited for this candidate.
 */
export function normalizeForMatch(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function containsPhrase(haystack: string, phrase: string): boolean {
  if (phrase.length === 0) return false;
  return ` ${haystack} `.includes(` ${phrase} `);
}

export type IdentityOutcome = 'confirmed' | 'unconfirmed';

/**
 * Confirmed only when one sentence of the hit names the candidate and, when the run has a team, the same sentence names
 * that team. Name and team in different sentences are not enough: an article about another player and the candidate's
 * club must not be cited for this candidate. Sentences are split on punctuation before normalising, so a team written
 * with dots (for example "F.C.") fails closed rather than matching loosely.
 */
export function identityOf(hit: Pick<SearchHit, 'title' | 'content'>, subject: SearchSubject): IdentityOutcome {
  const name = normalizeForMatch(subject.displayName);
  const team = subject.teamName === null ? null : normalizeForMatch(subject.teamName);
  const sentences = `${hit.title} ${hit.content}`.split(/[.!?;|\n]+/).map(normalizeForMatch).filter((x) => x.length > 0);
  const confirmed = sentences.some((sentence) => containsPhrase(sentence, name) && (team === null || containsPhrase(sentence, team)));
  return confirmed ? 'confirmed' : 'unconfirmed';
}
