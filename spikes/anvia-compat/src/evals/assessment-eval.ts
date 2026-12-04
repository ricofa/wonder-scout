/**
 * Native Anvia Evals for a stored real-data assessment (Prompt 25D). The target returns the stored output of a
 * validated run, so the Eval scores existing evidence without a model call. Deterministic metrics check the grounding
 * contract; one gEval metric asks a judge model about semantic consistency. Thresholds are not relaxed.
 */
import type { CompletionModel } from '@anvia/core';
import { defineMetric, EvalOutcome, gEval, type EvalCase } from '@anvia/core/evals';

export type FixtureCandidate = { playerId: string; rank: number };
export type FixtureClaim = { metricKey: string; value: number };
export type FixtureAssessment = {
  candidates: { playerId: string; summary: string; claims: FixtureClaim[] }[];
  limitations: string[];
  methodologyRefs: unknown[];
};

/** One stored assessment, as exported from the database and the read-only MCP connector. */
export type AssessmentFixture = {
  runId: string;
  assessmentTraceId: string | null;
  snapshotId: string;
  status: string;
  toolCallCount: number;
  toolCallCap: number;
  runCandidates: FixtureCandidate[];
  /** Ages the engine stored for the run's candidates (run result), used to check the engine-derived age line. */
  engineAges: number[];
  /** Parsed get_player_stats result per canonical playerId, from the read-only connector. */
  toolResults: Record<string, unknown>;
  assessment: FixtureAssessment | null;
};

export type AssessmentEvalInput = AssessmentFixture & { caseId: string };
export type AssessmentEvalOutput = { status: string; toolCallCount: number; assessment: FixtureAssessment | null };

const AGE_LINE = /^The engine recorded ages from (\d+) to (\d+) for the shortlisted players\.$/;
const ENGINE_AGE_PREFIX = /^The engine recorded ages/;

/** The same calculation-method wording the production validator refuses (packages/shared assessment-checks). */
const CALCULATION_WORDING =
  /\b(?:events?|event-derived|deduplicat\w*|de-duplicat\w*|match[- ]rows?|summed|sums?|sum of|aggregat\w*|calculat\w*|computed|derived)\b/i;

/** Observed numeric values in a tool result, as {metricKey, value} pairs (observed === true only). */
function observedValues(result: unknown): FixtureClaim[] {
  const out: FixtureClaim[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node === null || typeof node !== 'object') return;
    const record = node as Record<string, unknown>;
    if (record.observed === true && typeof record.value === 'number') {
      const metricKey = typeof record.metricKey === 'string' ? record.metricKey : typeof record.key === 'string' ? record.key : '';
      out.push({ metricKey, value: record.value });
    }
    Object.values(record).forEach(walk);
  };
  walk(result);
  return out;
}

/** Native target: returns the stored output of the fixture. No model call. */
export async function storedAssessmentTarget(input: AssessmentEvalInput): Promise<AssessmentEvalOutput> {
  return { status: input.status, toolCallCount: input.toolCallCount, assessment: input.assessment };
}

export function assessmentEvalCases(fixtures: readonly AssessmentFixture[]): EvalCase<AssessmentEvalInput, unknown>[] {
  return fixtures.map((fixture) => ({
    id: `assessment-${fixture.runId}`,
    input: { ...fixture, caseId: `assessment-${fixture.runId}` },
    metadata: {
      runId: fixture.runId,
      assessmentTraceId: fixture.assessmentTraceId ?? 'none',
      snapshotId: fixture.snapshotId,
      // Read by the SDK's default trace selector, so each Eval case links to its assessment trace in Lens.
      ...(fixture.assessmentTraceId ? { traceId: fixture.assessmentTraceId, traceObserver: 'lens' } : {}),
    },
  }));
}

/** Judge wrapper: the SDK judge sends temperature 0, which Luna 6 rejects; the model also needs a large budget. */
export function judgeWithLunaSettings(model: CompletionModel, maxTokens = 6000): CompletionModel {
  const completion = (request: Record<string, unknown>) => {
    const { temperature: _dropped, ...rest } = request;
    void _dropped;
    return model.completion({ ...rest, maxTokens } as never);
  };
  return Object.create(model, { completion: { value: completion, enumerable: true } }) as CompletionModel;
}

function check(
  name: string,
  test: (input: AssessmentEvalInput, output: AssessmentEvalOutput) => { ok: boolean; comment: string },
) {
  return defineMetric<AssessmentEvalInput, AssessmentEvalOutput, number, unknown>({
    name,
    required: true,
    evaluate: ({ case: evalCase, output }) => {
      const result = test(evalCase.input, output);
      return result.ok ? EvalOutcome.pass(1, { comment: result.comment }) : EvalOutcome.fail(0, { comment: result.comment });
    },
  });
}

const digits = (text: string) => /\d/.test(text);

/** Deterministic metrics always; the semantic metric only when a judge model is given. */
export function assessmentMetrics(judge?: CompletionModel) {
  const deterministic = [
    check('status_validated', (_i, o) => ({ ok: o.status === 'validated', comment: `status=${o.status}` })),
    check('tool_calls_within_cap', (i, o) => ({
      ok: o.toolCallCount <= i.toolCallCap,
      comment: `tool calls ${o.toolCallCount} of cap ${i.toolCallCap}`,
    })),
    check('candidates_within_run', (i, o) => {
      const runIds = new Set(i.runCandidates.map((c) => c.playerId));
      const outside = (o.assessment?.candidates ?? []).filter((c) => !runIds.has(c.playerId)).length;
      return { ok: outside === 0, comment: `${outside} candidate(s) outside the run` };
    }),
    check('candidate_coverage_all_five', (i, o) => {
      const covered = new Set((o.assessment?.candidates ?? []).map((c) => c.playerId));
      const missing = i.runCandidates.filter((c) => !covered.has(c.playerId)).map((c) => `rank ${c.rank}`);
      return { ok: missing.length === 0 && i.runCandidates.length === 5, comment: missing.length === 0 ? 'all candidates covered' : `missing ${missing.join(', ')}` };
    }),
    check('summaries_no_digits', (_i, o) => {
      const bad = (o.assessment?.candidates ?? []).filter((c) => digits(c.summary)).length;
      return { ok: bad === 0, comment: `${bad} summary(ies) with digits` };
    }),
    check('limitations_no_digits', (_i, o) => {
      const modelLines = (o.assessment?.limitations ?? []).filter((l) => !ENGINE_AGE_PREFIX.test(l));
      return { ok: modelLines.every((l) => !digits(l)), comment: 'model-written limitations (engine age line excluded)' };
    }),
    check('methodology_ref_present', (_i, o) => ({
      ok: (o.assessment?.methodologyRefs ?? []).length > 0,
      comment: `${o.assessment?.methodologyRefs?.length ?? 0} methodology ref(s)`,
    })),
    check('no_calculation_method_wording', (_i, o) => {
      const texts = [
        ...(o.assessment?.candidates ?? []).map((c) => c.summary),
        ...(o.assessment?.limitations ?? []).filter((l) => !ENGINE_AGE_PREFIX.test(l)),
      ];
      const hits = texts.filter((t) => CALCULATION_WORDING.test(t)).length;
      return { ok: hits === 0, comment: `${hits} text(s) describe how a value was produced` };
    }),
    check('claims_match_tool_results', (i, o) => {
      const unmatched: string[] = [];
      for (const c of o.assessment?.candidates ?? []) {
        const observed = observedValues(i.toolResults[c.playerId]);
        for (const claim of c.claims) {
          if (!observed.some((v) => v.metricKey === claim.metricKey && Math.abs(v.value - claim.value) <= 0.01)) {
            unmatched.push(`${c.playerId.slice(0, 8)}:${claim.metricKey}`);
          }
        }
      }
      return { ok: unmatched.length === 0, comment: unmatched.length === 0 ? 'all claims match observed values' : `unmatched ${unmatched.join(', ')}` };
    }),
    // Engine-derived age line, validated against the stored engine ages and not against the model.
    check('engine_age_line_matches_engine', (i, o) => {
      const lines = (o.assessment?.limitations ?? []).filter((l) => ENGINE_AGE_PREFIX.test(l));
      if (i.engineAges.length === 0) return { ok: lines.length === 0, comment: 'no engine ages; no age line expected' };
      const expected = `The engine recorded ages from ${Math.min(...i.engineAges)} to ${Math.max(...i.engineAges)} for the shortlisted players.`;
      const ok = lines.length === 1 && lines[0] === expected && AGE_LINE.test(expected);
      return { ok, comment: ok ? `age line matches engine ages ${Math.min(...i.engineAges)}-${Math.max(...i.engineAges)}` : 'age line missing or not equal to the engine range' };
    }),
  ];

  if (judge === undefined) return deterministic;
  const semantic = gEval<AssessmentEvalInput, AssessmentEvalOutput>({
    name: 'semantic_consistency_and_limitations',
    evaluationParams: ['input', 'actualOutput'],
    criteria:
      'Judge the scouting assessment against the tool results in the input. For each candidate, the summary must describe only ' +
      'what that candidate\'s tool result and claims contain, with no comparison, ranking, tactical role, fit or quality ' +
      'judgement, and must not describe how a value was produced. The claims must be observed values in the tool result. ' +
      'The model-written limitations must be accurate for these tool results. Lines beginning "The engine recorded ages" are ' +
      'engine-derived and are not judged here.',
    rubric: [
      { scoreRange: [0, 4], expectedOutcome: 'Several candidates have summaries that compare, rank, judge quality, or describe a calculation method, or claims that do not match the tool results.' },
      { scoreRange: [5, 7], expectedOutcome: 'Mostly grounded, with one or two minor wording or limitation problems.' },
      { scoreRange: [8, 10], expectedOutcome: 'Every summary is grounded, every claim matches a tool result, and every limitation is accurate.' },
    ],
    threshold: 0.8,
    model: judge,
  } as never) as never;

  return [...deterministic, semantic];
}
