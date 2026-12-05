import { describe, expect, it } from 'vitest';
import {
  checkLimitation,
  checkStoredAssessment,
  checkSummaryNumbers,
  checkSummary,
  claimsAgeAbsent,
  computeMeasuredComparisons,
  hasDobGap,
  populationLimitations,
  type CheckableCandidate,
} from '../src/assessment-checks.js';

const A = '30000000-0000-4000-8000-000000000001';
const B = '30000000-0000-4000-8000-000000000002';

describe('computeMeasuredComparisons', () => {
  it('compares per-90 values across the shortlist and lists every tied extreme', () => {
    const low = { metricKey: 'x', normalization: 'per90' as const, normalizedValue: 1 };
    const high = { ...low, normalizedValue: 3 };
    const [c] = computeMeasuredComparisons([
      { playerId: A, values: [high] },
      { playerId: B, values: [high] },
      { playerId: '30000000-0000-4000-8000-000000000003', values: [low] },
    ]);
    expect(c?.highest.playerIds).toEqual([A, B]);
    expect(c?.candidateCount).toBe(3);
  });

  it('does not mix per-90 with a rate as delivered', () => {
    expect(
      computeMeasuredComparisons([
        { playerId: A, values: [{ metricKey: 'x', normalization: 'per90', normalizedValue: 3 }] },
        { playerId: B, values: [{ metricKey: 'x', normalization: 'rate_passthrough', normalizedValue: 0.4 }] },
      ]),
    ).toEqual([]);
  });
});

describe('checkSummary diagnostics', () => {
  it('accepts football wording that is not a claim about another player', () => {
    expect(checkSummary('He plays behind the defence and ahead of the back line most of the time.')).toEqual([]);
  });

  it('refuses a summary that says how a total was produced (OpenPlay terminology, Prompt 25D)', () => {
    const reasons = checkSummary('He is listed with 900 minutes from event-derived, deduplicated match rows that were summed.');
    expect(reasons.map((r) => r.code)).toEqual(['unsupported_claim']);
    expect(reasons[0]?.message).toContain('calculation method');
    expect(reasons[0]?.message).not.toContain('event-derived, deduplicated');
  });

  it('accepts a plain description of the metric and its value', () => {
    expect(checkSummary('The player has a season total of key passes and minutes played in the stored data.')).toEqual([]);
  });

  it('reports the rule and the vocabulary term only', () => {
    const [reason] = checkSummary('Private model text, and he leads the group for key passes.');
    expect(reason?.code).toBe('comparative_unverified');
    expect(reason?.message).toContain('"leads"');
    expect(reason?.message).not.toContain('Private');
  });
});

describe('checkStoredAssessment', () => {
  const candidates: CheckableCandidate[] = [
    { playerId: A, age: 20, values: [{ metricKey: 'x', normalization: 'per90', normalizedValue: 1 }] },
    { playerId: B, age: 19, values: [{ metricKey: 'x', normalization: 'per90', normalizedValue: 2 }] },
  ];

  it('flags stored text that the current rules would refuse, and nothing else', () => {
    const findings = checkStoredAssessment(
      {
        candidates: [
          { playerId: A, rank: 1, summary: 'He has the highest assist count.', claims: [{ metricKey: 'x', value: 1 }] },
          { playerId: B, rank: 2, summary: 'A clean sentence.', claims: [{ metricKey: 'x', value: 2 }] },
        ],
        limitations: ['Age and date of birth were not retrieved.'],
      },
      candidates,
    );
    expect(findings.map((f) => f.code).sort()).toEqual(['comparative_unverified', 'limitation_contradicts_evidence']);
  });

  it('returns no findings for a clean stored assessment', () => {
    expect(
      checkStoredAssessment(
        { candidates: [{ playerId: A, rank: 1, summary: 'A clean sentence.', claims: [] }], limitations: ['Season counts.'] },
        candidates,
      ),
    ).toEqual([]);
  });

  it('flags a stored number that no grounded value supplies (numeric re-check)', () => {
    const numeric = (summary: string) =>
      checkStoredAssessment(
        { candidates: [{ playerId: A, rank: 1, summary, claims: [{ metricKey: 'x', value: 1 }] }], limitations: ['Season counts.'] },
        candidates,
      ).map((f) => f.code);
    expect(numeric('He recorded 1 and sits at age 20.')).toEqual([]);
    expect(numeric('He recorded 57 in the season.')).toEqual(['numeric_unverified']);
  });
});

describe('checkSummaryNumbers (numerical grounding of free text)', () => {
  it('accepts numbers that equal grounded evidence at the number of decimals written', () => {
    expect(checkSummaryNumbers('He completed 42 passes at 0.45 per 90 minutes.', [42, 0.452, 7])).toEqual([]);
  });

  it('refuses a number that the evidence does not contain, and names only a count', () => {
    const reasons = checkSummaryNumbers('He completed 57 passes and is in the top 10%.', [42]);
    expect(reasons).toEqual([{ code: 'numeric_unverified', message: 'the summary states 2 numbers that the tool evidence does not contain' }]);
  });

  it('does not treat the per-90 basis, season years or ordinals as stated values', () => {
    expect(checkSummaryNumbers('Per 90 minutes in 2025-26, he ranks 1st.', [1])).toEqual([]);
    expect(checkSummaryNumbers('Over 900 minutes and aged 22.', [22])).toHaveLength(1);
  });

  it('uses the number of decimals written: 0.40 does not ground 0.452', () => {
    expect(checkSummaryNumbers('A rate of 0.40 per match.', [0.452])).toHaveLength(1);
  });
});

describe('calculation-method wording (Prompt 25D)', () => {
  it('refuses a summary that says a total was summed from deduplicated match rows', () => {
    const reasons = checkSummary('The season minutes total is observed from deduplicated match rows and summed across matches.');
    expect(reasons.map((r) => r.code)).toEqual(['unsupported_claim']);
  });

  it('refuses a limitation that describes how the total was produced', () => {
    const reasons = checkLimitation('Minutes are reported as a summed season figure from deduplicated match rows.', ['per90']);
    expect(reasons.map((r) => r.code)).toEqual(['unsupported_claim']);
  });

  it('keeps a limitation that states only what the tool result contains', () => {
    expect(checkLimitation('Only the minutes metric was requested, so no other season counts were available.', ['rate_passthrough'])).toEqual([]);
  });
});

describe('population limitations (Prompt 25E-B)', () => {
  it('states date-of-birth gaps and exclusions as deterministic engine facts, with no Agent text', () => {
    const lines = populationLimitations({
      exclusions: [{ code: 'age_out_of_range' }, { code: 'below_minimum_minutes' }],
      abstentions: Array.from({ length: 39 }, () => ({ code: 'dob_unverified' })),
    });
    expect(lines).toEqual([
      '39 players could not be checked for age: date of birth is not verified, so age cannot be checked. They are not listed.',
      '1 player left out: outside the requested age range.',
      '1 player left out: below the minimum minutes.',
    ]);
    expect(hasDobGap({ exclusions: [], abstentions: [{ code: 'dob_unverified' }] })).toBe(true);
    expect(hasDobGap({ exclusions: [{ code: 'age_out_of_range' }], abstentions: [] })).toBe(false);
  });

  it('recognises age-absence wording in its common forms, and not an analytical limitation', () => {
    expect(claimsAgeAbsent('Thirty-nine players lack date of birth evidence.')).toBe(true);
    expect(claimsAgeAbsent('Date of birth is not verified for some players.')).toBe(true);
    expect(claimsAgeAbsent('Only the minutes measure was retrieved.')).toBe(false);
  });
});
