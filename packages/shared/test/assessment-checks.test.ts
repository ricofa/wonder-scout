import { describe, expect, it } from 'vitest';
import { checkStoredAssessment, checkSummary, computeMeasuredComparisons, type CheckableCandidate } from '../src/assessment-checks.js';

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
          { playerId: A, summary: 'He has the highest assist count.', claims: [{ metricKey: 'x' }] },
          { playerId: B, summary: 'A clean sentence.', claims: [{ metricKey: 'x' }] },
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
        { candidates: [{ playerId: A, summary: 'A clean sentence.', claims: [] }], limitations: ['Season counts.'] },
        candidates,
      ),
    ).toEqual([]);
  });
});
