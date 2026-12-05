import type { AbstentionReason, MeasuredComparison } from './assessment.js';

/**
 * Deterministic checks on the Agent's free text, and the measured comparisons computed from engine evidence. Pure and
 * browser-safe: the workflow uses them when storing an assessment, and the read path uses them for stored rows and for
 * abstained runs.
 *
 * The text checks are lexical and structural only. They catch known classes of wrong wording: unfinished sentences,
 * wrong script, cross-player comparisons, and interpretation the evidence does not contain. They do not show that the
 * remaining prose is true or well reasoned; that is a semantic judgement and is reported as a limit.
 *
 * Diagnostics name the fixed vocabulary term that matched (for example "than"), never the surrounding model text.
 */

export type Normalization = 'per90' | 'rate_passthrough';

/** The engine's comparable value for one metric. `normalizedValue` is per-90 for counts and the rate itself otherwise. */
export interface EngineMetricValue {
  metricKey: string;
  normalization: Normalization;
  normalizedValue: number;
}

interface LexicalRule {
  /** Fixed vocabulary label reported in diagnostics. Never the matched text. */
  label: string;
  pattern: RegExp;
}

/**
 * Cross-player comparison wording. Narrowed so that football terms are not caught: "behind the defence", "ahead of the
 * back line", "lead the line", "top of the box" and "most of the time" are not comparisons between players.
 */
const COMPARATIVE_RULES: readonly LexicalRule[] = [
  { label: 'highest', pattern: /\b(?:highest|lowest|fewest|greatest)\b/i },
  { label: 'the most', pattern: /\bthe (?:most|least)\b/i },
  { label: 'the best', pattern: /\b[Tt]he best\b/ },
  { label: 'the worst', pattern: /\b[Tt]he worst\b/ },
  {
    label: 'leads',
    pattern:
      /\b(?:leads?|led)\s+(?:the\s+(?:group|shortlist|field|list|candidates)|in|for)\b|\boutscores?\b|\boutscored\b/i,
  },
  { label: 'joint or tied', pattern: /\bjoint[- ](?:highest|lowest|most|fewest|top|best|leader)|\btied (?:for|with)\b/i },
  {
    label: 'than',
    // "more than 900 minutes" states a threshold, not a comparison between players, so a number after "than" is allowed.
    pattern: /\b(?:more|less|fewer|higher|lower|greater|better|worse|bigger|smaller|stronger|weaker)\b[^.]{0,30}?\bthan\b(?!\s+\d)/i,
  },
  // "lower-tempo", "higher-efficiency": a comparative adjective of a style claim.
  { label: 'hyphenated comparative', pattern: /\b(?:higher|lower|faster|slower|greater|fewer)-[a-z]+/i },
  { label: 'similar to', pattern: /\b(?:similar|comparable|equal|equivalent|level)\s+(?:to|with)\b|\bon par with\b/i },
];

/** Spatial, tempo, efficiency, finishing and teammate claims the stored evidence does not contain. */
const UNSUPPORTED_RULES: readonly LexicalRule[] = [
  {
    label: 'zone',
    pattern: /\b(?:half-?spaces?|channels?|flanks?|wide areas?|between (?:the )?lines|pockets?|attacking (?:half|third)|final third|defensive lines?|zones?)\b/i,
  },
  { label: 'tempo', pattern: /\b(?:tempo|pace)\b/i },
  { label: 'efficiency', pattern: /\befficien\w*|\bconversion\b/i },
  { label: 'finishing', pattern: /\bfinisher\w*|\brepeatable\b|\bselective\b/i },
  {
    label: 'teammate',
    pattern: /\bteammates?\b[^.]{0,40}?\b(?:finish\w*|convert\w*|scor\w*|creat\w*)\b/i,
  },
  {
    label: 'because',
    pattern: /\b(?:because|due to|thanks to|caused|causes|driven by|as a result|owing to)\b/i,
  },
];

/**
 * OpenPlay season totals are sums of match-level player rows. The tool result does not describe them as events,
 * deduplicated or calculated, so neither a summary nor a limitation may say how a total was produced (Prompt 25D).
 */
const CALCULATION_METHOD_RULE: LexicalRule = {
  label: 'calculation method',
  pattern: /\b(?:events?|event-derived|deduplicat\w*|de-duplicat\w*|match[- ]rows?|summed|sums?|sum of|aggregat\w*|calculat\w*|computed|derived)\b/i,
};

const NON_LATIN_LETTER = /\p{L}/u;
const LATIN_LETTER = /\p{Script=Latin}/u;

/** A sentence ends with terminal punctuation, optionally followed by closing quotes or brackets. */
const COMPLETE_ENDING = /[.!?]["'”’)\]]?$/;

/** Labels of the rules that match the text, in rule order, without repetition. */
function matchedLabels(text: string, rules: readonly LexicalRule[]): string[] {
  const labels: string[] = [];
  for (const rule of rules) {
    if (rule.pattern.test(text) && !labels.includes(rule.label)) labels.push(rule.label);
  }
  return labels;
}

function quoted(labels: readonly string[]): string {
  return labels.map((label) => `"${label}"`).join(', ');
}

/** Checks one candidate summary. Reasons name the failing rule and the fixed vocabulary term, never the model text. */
export function checkSummary(summary: string): AbstentionReason[] {
  const reasons: AbstentionReason[] = [];
  const text = summary.trim();

  const hasForeignLetter = [...text].some((ch) => NON_LATIN_LETTER.test(ch) && !LATIN_LETTER.test(ch));
  if (hasForeignLetter) {
    reasons.push({ code: 'narrative_language', message: 'the summary contains text that is not English' });
  }
  if (!COMPLETE_ENDING.test(text)) {
    reasons.push({ code: 'narrative_incomplete', message: 'the summary does not end with a complete sentence' });
  }
  const comparative = matchedLabels(text, COMPARATIVE_RULES);
  if (comparative.length > 0) {
    reasons.push({
      code: 'comparative_unverified',
      message: `the summary states a comparison between players (${quoted(comparative)}); comparisons are shown from the measured values instead`,
    });
  }
  const unsupported = matchedLabels(text, [...UNSUPPORTED_RULES, CALCULATION_METHOD_RULE]);
  if (unsupported.length > 0) {
    reasons.push({
      code: 'unsupported_claim',
      message: `the summary makes a claim the tool evidence does not contain (${quoted(unsupported)})`,
    });
  }
  return reasons;
}

/** A number as written in free text: unsigned, optionally with decimals. Signs and digits inside words are not numbers. */
const NUMBER_TOKEN = /(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g;

/**
 * Text the numeric check does not treat as a stated value: the per-90 basis (the engine's rate convention, not a
 * measured number), and season years or date ranges such as "2025-26".
 */
const NUMBER_BASIS_OR_DATE =
  /\b(?:per|every|a)\s+90\b|\b90[- ]?min(?:ute)?s?\b|\b(?:19|20)\d{2}(?:[-/](?:19|20)?\d{2})?\b/g;

/**
 * Every number the summary states must equal one of the grounded values: the claimed values the tool returned, the
 * engine's per-90 values and age and rank for the candidate. A number matches when it equals the grounded value rounded
 * to the number's own decimal places. Diagnostics give only a count, never the numbers or the model text.
 */
export function checkSummaryNumbers(summary: string, groundedValues: readonly number[]): AbstentionReason[] {
  const text = summary.replace(NUMBER_BASIS_OR_DATE, ' ');
  let ungrounded = 0;
  for (const match of text.matchAll(NUMBER_TOKEN)) {
    const token = match[0];
    const decimals = token.includes('.') ? (token.split('.')[1]?.length ?? 0) : 0;
    const value = Number(token);
    const tolerance = 0.5 * 10 ** -decimals + 1e-9;
    if (!groundedValues.some((g) => Number.isFinite(g) && Math.abs(g - value) <= tolerance)) ungrounded += 1;
  }
  if (ungrounded === 0) return [];
  return [
    {
      code: 'numeric_unverified',
      message: `the summary states ${ungrounded} number${ungrounded === 1 ? '' : 's'} that the tool evidence does not contain`,
    },
  ];
}

/**
 * Checks a limitation against the evidence that was stored. Only a contradiction is refused: a limitation that is
 * consistent with the evidence, or about something the evidence does not record, is kept.
 */
const DENIES_NORMALISATION = /\b(?:cannot|can't|could not|couldn't|not|no|never|without)\b[^.]{0,40}\bnormali[sz]/i;

export function checkLimitation(limitation: string, normalizations: readonly Normalization[]): AbstentionReason[] {
  const reasons: AbstentionReason[] = [];
  const allNormalised = normalizations.length > 0 && normalizations.every((n) => n === 'per90');
  if (allNormalised && DENIES_NORMALISATION.test(limitation)) {
    reasons.push({
      code: 'limitation_contradicts_evidence',
      message: 'a limitation says values cannot be normalised, but every claimed value is normalised per 90 minutes',
    });
  }
  if (matchedLabels(limitation.trim(), [CALCULATION_METHOD_RULE]).length > 0) {
    reasons.push({
      code: 'unsupported_claim',
      message: 'a limitation describes how a value was produced, which the tool evidence does not state',
    });
  }
  return reasons;
}

/** A limitation that says age or date-of-birth evidence is absent or was not retrieved. */
const CLAIMS_AGE_ABSENT =
  /\b(?:no|without|missing|absent|lacks?|lacking|lack of)\b[^.]{0,40}\b(?:age(?![-\w])|date[- ]of[- ]birth|dob)\b|\b(?:age(?![-\w])|date[- ]of[- ]birth|dob)\b[^.]{0,40}\b(?:not|never|un)\s*(?:retrieved|available|provided|found|recorded|supplied|verified)\b|\b(?:age(?![-\w])|date[- ]of[- ]birth|dob)\b[^.]{0,40}\bcannot be checked\b|\b(?:cannot|could not|can't) be checked for age\b/i;

/**
 * Checks a limitation about age against the engine's stored age. Refused only when every shortlisted player has an
 * engine age, so the limitation contradicts evidence that exists. A limitation about a date-of-birth verification step
 * (for example, "not checked against a passport") is not refused: the stored age does not record that step.
 */
export function checkAgeLimitation(limitation: string, everyCandidateHasAge: boolean): AbstentionReason[] {
  if (everyCandidateHasAge && CLAIMS_AGE_ABSENT.test(limitation)) {
    return [
      {
        code: 'limitation_contradicts_evidence',
        message: 'a limitation says age or date-of-birth evidence is missing, but the engine recorded an age for every candidate',
      },
    ];
  }
  return [];
}

/**
 * Objective limitations derived from stored metadata, not from the Agent. `ages` is given only when every shortlisted
 * player has an engine age.
 */
export function derivedLimitations(normalizations: readonly Normalization[], ages: readonly number[] | null = null): string[] {
  const lines: string[] = [];
  if (normalizations.some((n) => n === 'rate_passthrough')) {
    lines.push('Some claimed values are rate measures that were not normalised per 90 minutes; compare them with care.');
  }
  if (ages !== null && ages.length > 0) {
    lines.push(`The engine recorded ages from ${Math.min(...ages)} to ${Math.max(...ages)} for the shortlisted players.`);
  }
  return lines;
}

/** Values closer than this are the same value; absorbs floating-point error in per-90 arithmetic. */
const COMPARE_TOLERANCE = 1e-9;

/**
 * Highest and lowest value per metric across the whole shortlist, from the engine's stored evidence. A metric is compared
 * only when every shortlisted player has a finite value for it, all values share one normalisation (per-90 is never mixed
 * with a rate), and the values differ. Ties list every player holding the extreme value. Partial coverage is omitted.
 */
export function computeMeasuredComparisons(
  shortlist: readonly { playerId: string; values: readonly EngineMetricValue[] }[],
): MeasuredComparison[] {
  if (shortlist.length < 2) return [];
  const metricKeys = new Set<string>();
  for (const candidate of shortlist) for (const v of candidate.values) metricKeys.add(v.metricKey);

  const comparisons: MeasuredComparison[] = [];
  for (const metricKey of [...metricKeys].sort()) {
    const entries: { playerId: string; value: number; normalization: Normalization }[] = [];
    for (const candidate of shortlist) {
      const v = candidate.values.find((x) => x.metricKey === metricKey);
      if (v === undefined || !Number.isFinite(v.normalizedValue)) break;
      entries.push({ playerId: candidate.playerId, value: v.normalizedValue, normalization: v.normalization });
    }
    if (entries.length !== shortlist.length) continue;
    const basis = entries[0]?.normalization;
    if (basis === undefined || entries.some((e) => e.normalization !== basis)) continue;

    const max = Math.max(...entries.map((e) => e.value));
    const min = Math.min(...entries.map((e) => e.value));
    if (max - min <= COMPARE_TOLERANCE) continue;
    comparisons.push({
      metricKey,
      basis,
      candidateCount: entries.length,
      highest: { value: max, playerIds: entries.filter((e) => max - e.value <= COMPARE_TOLERANCE).map((e) => e.playerId) },
      lowest: { value: min, playerIds: entries.filter((e) => e.value - min <= COMPARE_TOLERANCE).map((e) => e.playerId) },
    });
  }
  return comparisons;
}

/** The text of a stored assessment that the checks need. Extra fields are ignored. */
export interface CheckableAssessment {
  candidates: readonly {
    playerId: string;
    rank: number;
    summary: string;
    claims: readonly { metricKey: string; value: number }[];
  }[];
  limitations: readonly string[];
}

/** A shortlisted candidate as the checks need it: its engine age and its stored values. */
export interface CheckableCandidate {
  playerId: string;
  age: number | null;
  values: readonly EngineMetricValue[];
}

/**
 * Re-runs the current text and numeric checks over a stored assessment, read-only. Used to flag stored text that the
 * current rules would refuse; nothing is rewritten. The numeric grounding is the validator's: the candidate's rank,
 * its claimed values, its engine per-90 values and its age. A limitation is checked only when the normalisation of
 * every claimed value is known.
 */
export function checkStoredAssessment(
  assessment: CheckableAssessment,
  candidates: readonly CheckableCandidate[],
): AbstentionReason[] {
  const reasons: AbstentionReason[] = [];
  for (const candidate of assessment.candidates) {
    const engine = candidates.find((c) => c.playerId === candidate.playerId);
    const grounded = [
      candidate.rank,
      ...candidate.claims.map((claim) => claim.value),
      ...(engine?.values.map((v) => v.normalizedValue) ?? []),
      ...(engine?.age === null || engine?.age === undefined ? [] : [engine.age]),
    ];
    reasons.push(...checkSummary(candidate.summary), ...checkSummaryNumbers(candidate.summary, grounded));
  }

  const normalizations: (Normalization | undefined)[] = [];
  for (const candidate of assessment.candidates) {
    const engine = candidates.find((c) => c.playerId === candidate.playerId);
    for (const claim of candidate.claims) {
      normalizations.push(engine?.values.find((v) => v.metricKey === claim.metricKey)?.normalization);
    }
  }
  const known = normalizations.every((n): n is Normalization => n !== undefined) ? normalizations : [];
  const everyCandidateHasAge = candidates.length > 0 && candidates.every((c) => c.age !== null);
  for (const limitation of assessment.limitations) {
    reasons.push(...checkLimitation(limitation, known), ...checkAgeLimitation(limitation, everyCandidateHasAge));
  }
  return reasons;
}

/** Engine facts about the whole discovered population, not the described candidates. Written by the system only. */
export interface PopulationFacts {
  /** Players left out of the list by an engine rule, with the rule's code. */
  exclusions: readonly { code: string }[];
  /** Players the engine could not fully check, with the reason code. */
  abstentions: readonly { code: string }[];
}

export const NO_POPULATION_FACTS: PopulationFacts = { exclusions: [], abstentions: [] };

/** Abstention codes that mean the date of birth is unverified or invalid, so age cannot be checked for that player. */
const DOB_GAP_CODES: ReadonlySet<string> = new Set(['dob_unverified', 'dob_invalid']);

const EXCLUSION_LIMITATION: Record<string, string> = {
  age_out_of_range: 'outside the requested age range',
  below_minimum_minutes: 'below the minimum minutes',
};

function playerNoun(n: number): string {
  return n === 1 ? 'player' : 'players';
}

/** True when the engine recorded a date-of-birth gap for at least one player in the population. */
export function hasDobGap(population: PopulationFacts): boolean {
  return population.abstentions.some((a) => DOB_GAP_CODES.has(a.code));
}

/**
 * True when a limitation says age or date-of-birth evidence is absent. Shared by the validator and the population rule,
 * so both use one definition of an age-absence claim.
 */
export function claimsAgeAbsent(limitation: string): boolean {
  return CLAIMS_AGE_ABSENT.test(limitation);
}

/**
 * Deterministic population limitations from engine evidence: how many players were left out or could not be checked,
 * and why. They are generated here, never by the Agent, and are placed before the Agent's own limitations.
 */
export function populationLimitations(population: PopulationFacts): string[] {
  const lines: string[] = [];
  const dob = population.abstentions.filter((a) => DOB_GAP_CODES.has(a.code)).length;
  if (dob > 0) {
    lines.push(
      `${dob} ${playerNoun(dob)} could not be checked for age: date of birth is not verified, so age cannot be checked. They are not listed.`,
    );
  }
  const otherAbstentions = population.abstentions.length - dob;
  if (otherAbstentions > 0) {
    lines.push(`${otherAbstentions} ${playerNoun(otherAbstentions)} could not be checked reliably and are not listed.`);
  }
  const byCode = new Map<string, number>();
  for (const e of population.exclusions) byCode.set(e.code, (byCode.get(e.code) ?? 0) + 1);
  for (const [code, n] of byCode) {
    const reason = EXCLUSION_LIMITATION[code] ?? 'excluded by an engine rule';
    lines.push(`${n} ${playerNoun(n)} left out: ${reason}.`);
  }
  return lines;
}
