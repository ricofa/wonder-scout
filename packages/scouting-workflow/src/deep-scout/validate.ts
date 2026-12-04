import type { DeepScoutObservation } from '@wonderscout/shared';
import { normalizeForMatch } from './identity.js';

export type CitableSource = { id: string; title: string; content: string };

export type ObservationRejection = 'unknown_source' | 'contains_url' | 'number_not_in_source' | 'unsupported_wording';

export type ValidationResult = {
  kept: DeepScoutObservation[];
  rejected: Array<{ index: number; reason: ObservationRejection }>;
};

/** Share of an observation's longer words that must also appear in the cited sources. Heuristic, not semantic. */
export const MIN_WORD_SUPPORT = 0.6;
const MIN_WORD_LENGTH = 4;
const URL_PATTERN = /https?:\/\/|www\./i;
const NUMBER_PATTERN = /\d+(?:[.,]\d+)?/g;

/**
 * Checks each observation against the sources it cites. An observation is kept only if every rule passes:
 * - every cited id is an accepted source;
 * - it contains no URL;
 * - every number in it appears verbatim in a cited source;
 * - enough of its longer words appear in the cited sources.
 * Rejected observations are dropped, not repaired.
 */
export function validateObservations(
  drafts: readonly DeepScoutObservation[],
  sources: readonly CitableSource[],
): ValidationResult {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const kept: DeepScoutObservation[] = [];
  const rejected: ValidationResult['rejected'] = [];

  drafts.forEach((draft, index) => {
    const reject = (reason: ObservationRejection): void => {
      rejected.push({ index, reason });
    };
    const cited = draft.sourceIds.map((id) => byId.get(id));
    if (cited.some((s) => s === undefined)) return reject('unknown_source');
    const citedSources = cited as CitableSource[];
    if (URL_PATTERN.test(draft.text)) return reject('contains_url');

    const sourceRaw = citedSources.map((s) => `${s.title} ${s.content}`).join(' ');
    // Whole-token match: "5" must not be accepted because "2025" contains it.
    const sourceNumbers = new Set(sourceRaw.match(NUMBER_PATTERN) ?? []);
    const numbers = draft.text.match(NUMBER_PATTERN) ?? [];
    if (numbers.some((n) => !sourceNumbers.has(n))) return reject('number_not_in_source');

    const sourceNorm = ` ${normalizeForMatch(sourceRaw)} `;
    const words = normalizeForMatch(draft.text)
      .split(' ')
      .filter((w) => w.length >= MIN_WORD_LENGTH && /^\p{L}+$/u.test(w));
    if (words.length === 0) return reject('unsupported_wording');
    const supported = words.filter((w) => sourceNorm.includes(` ${w}`)).length;
    if (supported / words.length < MIN_WORD_SUPPORT) return reject('unsupported_wording');

    kept.push(draft);
  });

  return { kept, rejected };
}
