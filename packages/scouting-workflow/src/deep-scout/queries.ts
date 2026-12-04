export const SEARCHES_PER_REQUEST = 3;

export type SearchSubject = { displayName: string; teamName: string | null; season: string | null };

/**
 * Keeps letters, digits, spaces and a few punctuation marks. Quotes and operators are removed, so a name cannot change the
 * search syntax.
 */
export function cleanTerm(value: string, maxLength = 80): string {
  return value
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} .'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

/**
 * The fixed search plan: exactly SEARCHES_PER_REQUEST queries, built in code from the candidate's name, team and season.
 * No model output is used, so the number of searches and their content are decided by the code alone.
 */
export function buildSearchPlan(subject: SearchSubject): string[] {
  const name = cleanTerm(subject.displayName);
  const team = subject.teamName === null ? '' : cleanTerm(subject.teamName);
  const season = subject.season === null ? '' : cleanTerm(subject.season, 20);
  const quoted = `"${name}"`;
  return [
    [quoted, team, 'footballer profile'].filter((part) => part.length > 0).join(' '),
    [quoted, 'playing style tactical role'].join(' '),
    [quoted, team, season, 'match performance'].filter((part) => part.length > 0).join(' '),
  ];
}
