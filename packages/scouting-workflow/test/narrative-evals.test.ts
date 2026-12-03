import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  VerifiedAssessmentSchema,
  checkAgeLimitation,
  checkLimitation,
  checkSummary,
  derivedLimitations,
  type Normalization,
} from '@wonderscout/shared';
import { AgentAssessmentSchema, type AgentAssessment } from '../src/contracts.js';
import type { ToolInvocation } from '../src/tool-evidence.js';
import {
  computeComparisons,
  validateAgentAssessment,
  type EngineCandidate,
  type EngineMetricEvidence,
  type MethodologySource,
} from '../src/validate.js';

/**
 * Offline regression evals for the Phase C real-model assessment (run 2803f7f0, deepseek-v4.1-flash). The fixture is a
 * sanitized copy: ids are placeholders, text is verbatim. No model, database or network is used.
 *
 * Each case states the stable reason codes that must be the complete set of refusals, or `pass`.
 */

type Fixture = {
  assessment: AgentAssessment;
  methodology: MethodologySource[];
  engine: {
    playerId: string;
    rank: number;
    fitScore: number;
    normalizations: Record<string, Normalization>;
    values: Record<string, number>;
    /** Engine comparable value: per-90 for counts. Taken from the stored evidence, not from the Agent. */
    normalized: Record<string, number>;
    minutesPlayed: number;
    /** Engine age from the persisted run result. */
    age: number;
    sourceRecordIds: Record<string, string>;
  }[];
};

const fixture: Fixture = JSON.parse(readFileSync(new URL('./fixtures/phase-c-assessment.json', import.meta.url), 'utf8'));
const SNAPSHOT_ID = '20000000-0000-4000-8000-000000000001';

function engineCandidates(): EngineCandidate[] {
  return fixture.engine.map((e) => ({
    playerId: e.playerId,
    rank: e.rank,
    fitScore: e.fitScore,
    age: e.age,
    allowedMetricKeys: new Set(Object.keys(e.values)),
    metricEvidence: new Map(
      Object.keys(e.values).map((key): [string, EngineMetricEvidence] => [
        key,
        { normalization: e.normalizations[key]!, normalizedValue: e.normalized[key]! },
      ]),
    ),
  }));
}

/** The tool results the run recorded: every engine value, exactly as the engine stored it. */
function invocations(): ToolInvocation[] {
  return fixture.engine.map((e, i) => {
    const metricKeys = Object.keys(e.values);
    return {
      toolCallId: `call_${i}`,
      toolName: 'get_player_stats',
      input: { playerId: e.playerId, snapshotId: SNAPSHOT_ID, metricKeys },
      status: 'ok',
      resultText: JSON.stringify({
        snapshotId: SNAPSHOT_ID,
        playerId: e.playerId,
        metrics: metricKeys.map((key) => ({
          key,
          observed: true,
          value: e.values[key],
          sourceRecordId: e.sourceRecordIds[key],
        })),
      }),
    };
  });
}

/** A clean, English, complete, comparison-free summary. Used to isolate one fault per case. */
const CLEAN_SUMMARY = 'Shortlisted as a chance creator with a measured record of key passes and big chances created.';

const CLEAN_LIMITATIONS = [
  'Values are season counts normalised to a per-minute basis, so players with different minutes are compared on that basis only.',
  'The brief asks for young players. The engine age of each candidate is used for that filter, and a date-of-birth check is not described in this assessment.',
];

/** Each case starts from the Phase C candidates with clean limitations, so it isolates the one fault it names. */
function withSummaries(summaries: string[]): AgentAssessment {
  const base = structuredClone(fixture.assessment);
  base.candidates.forEach((c, i) => {
    c.summary = summaries[i] ?? CLEAN_SUMMARY;
  });
  base.limitations = [...CLEAN_LIMITATIONS];
  return base;
}

function run(assessment: AgentAssessment) {
  return validateAgentAssessment({
    assessment: AgentAssessmentSchema.parse(assessment),
    snapshotId: SNAPSHOT_ID,
    engineCandidates: engineCandidates(),
    invocations: invocations(),
    methodology: fixture.methodology,
  });
}

function codesOf(result: ReturnType<typeof run>): string[] {
  return result.ok ? [] : [...new Set(result.reasons.map((r) => r.code))].sort();
}

describe('Phase C fixture', () => {
  it('is the sanitized four-candidate assessment with every claimed value matching the engine', () => {
    expect(fixture.assessment.candidates).toHaveLength(4);
    expect(fixture.engine).toHaveLength(4);
    for (const candidate of fixture.assessment.candidates) {
      const engine = fixture.engine.find((e) => e.playerId === candidate.playerId);
      expect(engine).toBeDefined();
      for (const claim of candidate.claims) expect(engine?.values[claim.metricKey]).toBe(claim.value);
    }
  });

  it('refuses the real assessment for every known wording fault, and never for its numbers', () => {
    const before = JSON.stringify(engineCandidates());
    const result = run(fixture.assessment);

    expect(codesOf(result)).toEqual([
      'comparative_unverified',
      'limitation_contradicts_evidence',
      'narrative_incomplete',
      'narrative_language',
      'unsupported_claim',
    ]);
    // Numbers are not the fault: no evidence_* or methodology reason is produced.
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.some((r) => r.code.startsWith('evidence_'))).toBe(false);
    // The deterministic inputs are untouched by a refusal.
    expect(JSON.stringify(engineCandidates())).toBe(before);
  });
});

describe('narrative eval cases', () => {
  const cases: { name: string; assessment: () => AgentAssessment; expect: string[] | 'pass' }[] = [
    {
      name: 'mixed-language narrative is refused',
      assessment: () => withSummaries([`${CLEAN_SUMMARY.slice(0, -1)} with 总数.`, CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY]),
      expect: ['narrative_language'],
    },
    {
      name: 'incomplete final sentence is refused',
      assessment: () => withSummaries([`${CLEAN_SUMMARY.slice(0, -1)} with his assist`, CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY]),
      expect: ['narrative_incomplete'],
    },
    {
      name: 'incorrect highest-assists claim is refused',
      assessment: () =>
        withSummaries([CLEAN_SUMMARY, `${CLEAN_SUMMARY} He has the highest assist count on the shortlist.`, CLEAN_SUMMARY, CLEAN_SUMMARY]),
      expect: ['comparative_unverified'],
    },
    {
      name: 'incorrect joint-highest through-balls claim is refused',
      assessment: () =>
        withSummaries([CLEAN_SUMMARY, `${CLEAN_SUMMARY} He posts the joint-highest through-ball count.`, CLEAN_SUMMARY, CLEAN_SUMMARY]),
      expect: ['comparative_unverified'],
    },
    {
      name: 'unsupported tempo, efficiency and spatial claims are refused',
      assessment: () =>
        withSummaries([
          CLEAN_SUMMARY,
          CLEAN_SUMMARY,
          CLEAN_SUMMARY,
          'He profiles as a lower-tempo, higher-efficiency creator in the attacking half.',
        ]),
      expect: ['comparative_unverified', 'unsupported_claim'],
    },
    {
      name: 'a teammate-finishing and causal claim is refused',
      assessment: () =>
        withSummaries([
          CLEAN_SUMMARY,
          CLEAN_SUMMARY,
          'His assist return is low because teammates did not finish the chances he created.',
          CLEAN_SUMMARY,
        ]),
      expect: ['unsupported_claim'],
    },
    {
      name: 'a limitation that contradicts the normalised evidence is refused',
      assessment: () => {
        const a = withSummaries([CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY]);
        a.limitations = [
          'The snapshot provides raw season counts, so cross-player volume comparisons cannot be normalised.',
          CLEAN_LIMITATIONS[1]!,
        ];
        return a;
      },
      expect: ['limitation_contradicts_evidence'],
    },
    {
      name: 'a correct, evidence-backed assessment passes',
      assessment: () => {
        const a = withSummaries([CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY]);
        a.limitations = [...CLEAN_LIMITATIONS];
        return a;
      },
      expect: 'pass',
    },
  ];

  it('covers the eight required cases, so a dropped case cannot pass silently', () => {
    expect(cases).toHaveLength(8);
  });

  for (const testCase of cases) {
    it(testCase.name, () => {
      const result = run(testCase.assessment());
      if (testCase.expect === 'pass') {
        expect(result.ok).toBe(true);
      } else {
        expect(codesOf(result)).toEqual([...testCase.expect].sort());
      }
    });
  }

  it('a refused assessment leaves the deterministic shortlist and its values unchanged', () => {
    const before = JSON.stringify({ engine: engineCandidates(), invocations: invocations() });
    const refused = run(fixture.assessment);
    expect(refused.ok).toBe(false);
    expect(JSON.stringify({ engine: engineCandidates(), invocations: invocations() })).toBe(before);
  });

  it('the insufficient-evidence verdict carries no comparisons', () => {
    const a: AgentAssessment = {
      verdict: 'insufficient_evidence',
      candidates: [],
      limitations: ['No candidate had usable tool evidence.'],
      methodologyRefs: [fixture.methodology[0]!.chunkId],
    };
    const result = run(a);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.assessment.comparisons).toEqual([]);
  });
});

describe('server-computed comparisons', () => {
  it('stored assessments written before comparisons existed still parse, as an empty list', () => {
    const legacy = { verdict: 'insufficient_evidence', candidates: [], limitations: ['x'], methodologyRefs: [] };
    expect(VerifiedAssessmentSchema.parse(legacy).comparisons).toEqual([]);
  });

  it('reports the true per-90 highest and lowest across the whole shortlist', () => {
    const clean = withSummaries([CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY]);
    clean.limitations = [...CLEAN_LIMITATIONS];
    const result = run(clean);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const byMetric = new Map(result.assessment.comparisons.map((c) => [c.metricKey, c]));
    const ids = Object.fromEntries(fixture.engine.map((e) => [e.rank, e.playerId]));

    // Assists per 90: P1 0.70, P2 0.90, P3 0.35, P4 1.00. Highest P4, lowest P3.
    expect(byMetric.get('assists')).toMatchObject({ basis: 'per90', candidateCount: 4 });
    expect(byMetric.get('assists')?.highest.playerIds).toEqual([ids[4]]);
    expect(byMetric.get('assists')?.highest.value).toBeCloseTo(1, 9);
    expect(byMetric.get('assists')?.lowest.playerIds).toEqual([ids[3]]);
    expect(byMetric.get('assists')?.lowest.value).toBeCloseTo(0.3543, 3);
    // Through balls per 90: P1 1.00, P2 1.20, P3 2.30, P4 2.10. Highest P3 alone, lowest P1.
    expect(byMetric.get('through_balls')?.highest.playerIds).toEqual([ids[3]]);
    expect(byMetric.get('through_balls')?.lowest.playerIds).toEqual([ids[1]]);
    expect(byMetric.get('through_balls')?.lowest.value).toBeCloseTo(1, 9);
  });

  it('uses the engine values for every shortlisted player, even when the Agent claims only some of them', () => {
    // Only P1 and P2 are claimed for assists. The comparison still covers all four engine values.
    const partial = withSummaries([CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY]);
    partial.limitations = [...CLEAN_LIMITATIONS];
    partial.candidates = partial.candidates.map((c) =>
      c.playerId === fixture.engine[2]!.playerId || c.playerId === fixture.engine[3]!.playerId
        ? { ...c, claims: c.claims.filter((claim) => claim.metricKey !== 'assists') }
        : c,
    );
    const result = run(partial);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const assists = result.assessment.comparisons.find((c) => c.metricKey === 'assists');
    expect(assists?.candidateCount).toBe(4);
    expect(assists?.highest.playerIds).toEqual([fixture.engine[3]!.playerId]);
  });

  it('lists every player who holds a tied extreme value', () => {
    const rows = [
      candidate('30000000-0000-4000-8000-000000000001', 1, { x: [3, 'per90'] }),
      candidate('30000000-0000-4000-8000-000000000002', 2, { x: [3, 'per90'] }),
      candidate('30000000-0000-4000-8000-000000000003', 3, { x: [1, 'per90'] }),
    ];
    const [c] = computeComparisons(rows);
    expect(c?.highest.playerIds).toEqual([rows[0]!.playerId, rows[1]!.playerId]);
    expect(c?.lowest.playerIds).toEqual([rows[2]!.playerId]);
  });

  it('omits a metric when one shortlisted player has no engine value for it', () => {
    const rows = [
      candidate('30000000-0000-4000-8000-000000000001', 1, { x: [3, 'per90'] }),
      candidate('30000000-0000-4000-8000-000000000002', 2, { x: [1, 'per90'] }),
      candidate('30000000-0000-4000-8000-000000000003', 3, {}),
    ];
    expect(computeComparisons(rows)).toEqual([]);
  });

  it('omits a metric whose values mix per-90 with a rate as delivered', () => {
    const rows = [
      candidate('30000000-0000-4000-8000-000000000001', 1, { x: [3, 'per90'] }),
      candidate('30000000-0000-4000-8000-000000000002', 2, { x: [0.4, 'rate_passthrough'] }),
    ];
    expect(computeComparisons(rows)).toEqual([]);
  });

  it('omits a metric whose engine values are not finite', () => {
    const rows = [
      candidate('30000000-0000-4000-8000-000000000001', 1, { x: [Number.NaN, 'per90'] }),
      candidate('30000000-0000-4000-8000-000000000002', 2, { x: [1, 'per90'] }),
    ];
    expect(computeComparisons(rows)).toEqual([]);
  });

  it('omits a metric whose values are all equal', () => {
    const rows = [
      candidate('30000000-0000-4000-8000-000000000001', 1, { x: [3, 'per90'] }),
      candidate('30000000-0000-4000-8000-000000000002', 2, { x: [3, 'per90'] }),
    ];
    expect(computeComparisons(rows)).toEqual([]);
  });

  it('needs at least two shortlisted players', () => {
    expect(computeComparisons([candidate('30000000-0000-4000-8000-000000000001', 1, { x: [3, 'per90'] })])).toEqual([]);
  });
});

/** An engine candidate with the given evidence per metric: [normalizedValue, normalization]. */
function candidate(playerId: string, rank: number, metrics: Record<string, [number, Normalization]>): EngineCandidate {
  return {
    playerId,
    rank,
    fitScore: null,
    allowedMetricKeys: new Set(Object.keys(metrics)),
    metricEvidence: new Map(
      Object.entries(metrics).map(([key, [normalizedValue, normalization]]): [string, EngineMetricEvidence] => [
        key,
        { normalization, normalizedValue },
      ]),
    ),
  };
}

describe('age limitation consistency', () => {
  const AGE_ABSENT = 'No age or date-of-birth evidence was retrieved for these players.';

  it('refuses a limitation that says age evidence is missing when every candidate has an engine age', () => {
    expect(checkAgeLimitation(AGE_ABSENT, true)).toEqual([
      expect.objectContaining({ code: 'limitation_contradicts_evidence' }),
    ]);
  });

  it('refuses the "not retrieved" wording too', () => {
    expect(checkAgeLimitation('The date of birth was not retrieved.', true)).toHaveLength(1);
    expect(checkAgeLimitation('Age was never provided by the source.', true)).toHaveLength(1);
  });

  it('keeps the same limitation when some candidate has no engine age, since nothing is contradicted', () => {
    expect(checkAgeLimitation(AGE_ABSENT, false)).toEqual([]);
  });

  it('keeps a limitation about a verification step the stored age does not record', () => {
    expect(checkAgeLimitation('The date of birth was not checked against a passport.', true)).toEqual([]);
    expect(checkAgeLimitation('Age is recorded as a season figure and was not adjusted.', true)).toEqual([]);
  });

  it('does not treat age-adjusted metrics as an age claim', () => {
    expect(checkAgeLimitation('No age-adjusted metric was computed.', true)).toEqual([]);
  });

  it('refuses the Phase C age limitation through the validator, with stored ages present', () => {
    const clean = withSummaries([CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY, CLEAN_SUMMARY]);
    clean.limitations = [...CLEAN_LIMITATIONS, AGE_ABSENT];
    const result = run(clean);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.map((r) => r.code)).toEqual(['limitation_contradicts_evidence']);
  });
});

describe('narrative rules', () => {
  it('accepts a plain complete English sentence', () => {
    expect(checkSummary(CLEAN_SUMMARY)).toEqual([]);
  });

  it('accepts accented Latin letters, which are still English-script text', () => {
    expect(checkSummary('Shortlisted for a creative role with a naïve but measured record.')).toEqual([]);
  });

  it('accepts Latin-script international names with diacritics, which are English-script text', () => {
    for (const name of ['Ødegaard', 'Müller', 'Đorđević', 'João Félix', 'Łukasz Piątek', 'Nuño Mendes']) {
      expect(checkSummary(`${name} was shortlisted as a chance creator.`)).toEqual([]);
    }
  });

  it('refuses a non-Latin name in an English summary, by design: the Agent is never given names', () => {
    expect(checkSummary('Дмитрий was shortlisted as a chance creator.')).toEqual([
      expect.objectContaining({ code: 'narrative_language' }),
    ]);
  });

  it('treats a closing quote after a full stop as a complete sentence', () => {
    expect(checkSummary('Shortlisted as a chance creator.”')).toEqual([]);
  });

  it('refuses a summary that ends mid-word', () => {
    expect(checkSummary('Shortlisted as a chance creator with a measured record of key pass').map((r) => r.code)).toEqual([
      'narrative_incomplete',
    ]);
  });

  it('refuses a limitation that denies normalisation only when every claimed value is per 90', () => {
    const denial = 'values cannot be normalised';
    expect(checkLimitation(denial, ['per90', 'per90'])).toHaveLength(1);
    expect(checkLimitation(denial, ['per90', 'rate_passthrough'])).toEqual([]);
    expect(checkLimitation(denial, [])).toEqual([]);
  });

  it('accepts legitimate football wording that is not a comparison or an unsupported claim', () => {
    const legitimate = [
      'Plays behind the defence and ahead of the back line, with a steady record of key passes.',
      'Operates as a lead the line forward while creating chances for the wide players.',
      'Arrives at the top of the box often and has created chances most of the time this season.',
      'Shortlisted with more than 900 minutes played, creating chances from deep positions.',
      'Has a measured record of key passes that the engine reports per 90 minutes.',
    ];
    for (const text of legitimate) expect(checkSummary(text)).toEqual([]);
  });

  it('still blocks the known incorrect factual claims', () => {
    const wrong: [string, string][] = [
      ['He has the highest assist count on the shortlist.', 'comparative_unverified'],
      ['He posts the joint-highest through-ball count.', 'comparative_unverified'],
      ['He leads the group for key passes.', 'comparative_unverified'],
      ['He averages more chances than any teammate.', 'comparative_unverified'],
      ['He is a lower-tempo creator.', 'comparative_unverified'],
      ['His finishing is the most efficient on the list.', 'comparative_unverified'],
      ['He works in the half-spaces with a high conversion rate.', 'unsupported_claim'],
      ['His assist return is low because teammates did not finish the chances he created.', 'unsupported_claim'],
    ];
    for (const [text, code] of wrong) {
      expect(checkSummary(text).map((r) => r.code), text).toContain(code);
    }
  });

  it('bounds diagnostics: names the matched vocabulary term and never echoes the surrounding model text', () => {
    const summary = 'Secret phrasing here that should not leak, and he has the highest assist count on the shortlist.';
    const reasons = checkSummary(summary);
    expect(reasons).toHaveLength(1);
    const message = reasons[0]!.message;
    expect(message).toContain('"highest"');
    expect(message).not.toContain('Secret');
    expect(message).not.toContain('shortlist.');
    expect(message.length).toBeLessThanOrEqual(300);
  });

  it('a refused narrative keeps the deterministic per-90 comparisons available', () => {
    const refused = run(fixture.assessment);
    expect(refused.ok).toBe(false);
    const comparisons = computeComparisons(engineCandidates());
    expect(comparisons.find((c) => c.metricKey === 'assists')).toMatchObject({ basis: 'per90', candidateCount: 4 });
  });

  it('derives a limitation only when a rate measure was not normalised', () => {
    expect(derivedLimitations(['per90', 'per90'])).toEqual([]);
    expect(derivedLimitations(['per90', 'rate_passthrough'])).toHaveLength(1);
  });
});

