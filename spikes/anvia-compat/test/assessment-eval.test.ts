/**
 * Native assessment Eval, offline. Covers the Luna judge settings, each deterministic metric on passing and failing
 * synthetic outputs, and the Lens export of a run that includes a failed evaluation (local OTLP receiver, no model call).
 */
import type { CompletionModel } from '@anvia/core';
import { defaultEvalTraceSelector, runEvalCli } from '@anvia/core/evals';
import { describe, expect, it } from 'vitest';
import {
  assessmentEvalCases,
  assessmentMetrics,
  judgeWithLunaSettings,
  storedAssessmentTarget,
  type AssessmentFixture,
  type AssessmentEvalInput,
} from '../src/evals/assessment-eval.js';
import { createLensClient } from '../src/observability.js';
import { startOtlpReceiver } from './helpers/otlp-receiver.js';

const IDS = [
  '0b1fc4a2-9b3a-4152-a09d-bdbc85ee8f48',
  '17384651-d1b5-4ae5-affc-749fd3d1f851',
  '206be1b7-fd5e-4f8e-a24f-70ff138d64fc',
  '2d452d4f-d2e3-4614-afc8-a6cce3847015',
  '324c247d-27ff-485a-ace1-ac5863ed807e',
];
const ENGINE_LINE = 'The engine recorded ages from 20 to 23 for the shortlisted players.';

type FixtureOptions = { runId?: string; status?: string; covered?: number; summary?: string; limitations?: string[] };

function fixture(options: FixtureOptions = {}): AssessmentFixture {
  const covered = options.covered ?? 5;
  const summary = options.summary ?? 'The player has a season total of minutes played in the stored data.';
  const candidates = IDS.slice(0, covered).map((playerId) => ({
    playerId,
    summary,
    claims: [{ metricKey: 'minutes', value: 2602 }],
  }));
  const toolResults = Object.fromEntries(IDS.map((id) => [id, { metrics: [{ metricKey: 'minutes', observed: true, value: 2602 }] }]));
  return {
    runId: options.runId ?? 'run-synthetic',
    assessmentTraceId: 'trace-synthetic',
    snapshotId: 'snap-synthetic',
    status: options.status ?? 'validated',
    toolCallCount: 5,
    toolCallCap: 5,
    runCandidates: IDS.map((playerId, i) => ({ playerId, rank: i + 1 })),
    engineAges: [23, 23, 20, 23, 21],
    toolResults,
    assessment: {
      candidates,
      limitations: options.limitations ?? [ENGINE_LINE, 'Only the minutes metric was requested.'],
      methodologyRefs: [{ id: 'm1' }],
    },
  };
}

function inputOf(f: AssessmentFixture): AssessmentEvalInput {
  return { ...f, caseId: `assessment-${f.runId}` };
}

async function evaluate(f: AssessmentFixture, metricName: string) {
  const metric = assessmentMetrics().find((m) => m.name === metricName);
  if (metric === undefined) throw new Error(`no metric ${metricName}`);
  const input = inputOf(f);
  const output = await storedAssessmentTarget(input);
  return metric.evaluate({
    suiteName: 'test',
    case: { id: input.caseId, input },
    output,
    signal: new AbortController().signal,
  } as never);
}

describe('judgeWithLunaSettings', () => {
  it('drops temperature and sets the token budget that Luna 6 needs', async () => {
    const seen: Record<string, unknown>[] = [];
    const base = { completion: async (request: Record<string, unknown>) => (seen.push(request), { choice: [], usage: {} }) } as unknown as CompletionModel;
    const judge = judgeWithLunaSettings(base);
    await judge.completion({ temperature: 0, instructions: 'x', chatHistory: [] } as never);
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty('temperature');
    expect(seen[0]).toMatchObject({ maxTokens: 6000, instructions: 'x' });
  });
});

describe('deterministic assessment metrics', () => {
  it('passes a grounded five-candidate output that carries the engine age line', async () => {
    for (const metric of assessmentMetrics().map((m) => m.name)) {
      const outcome = await evaluate(fixture(), metric);
      expect(outcome.score, metric).toBe(1);
    }
  });

  it('fails coverage when a run candidate is missing from the assessment', async () => {
    const outcome = await evaluate(fixture({ covered: 4 }), 'candidate_coverage_all_five');
    expect(outcome.score).toBe(0);
  });

  it('fails the calculation-wording check on a summary that says how a value was produced', async () => {
    const outcome = await evaluate(
      fixture({ summary: 'The minutes are summed from deduplicated match rows.' }),
      'no_calculation_method_wording',
    );
    expect(outcome.score).toBe(0);
  });

  it('fails the engine age line when it does not match the stored engine ages', async () => {
    const outcome = await evaluate(fixture({ limitations: ['The engine recorded ages from 18 to 23 for the shortlisted players.'] }), 'engine_age_line_matches_engine');
    expect(outcome.score).toBe(0);
  });

  it('fails when the run is not validated', async () => {
    const outcome = await evaluate(fixture({ status: 'abstained' }), 'status_validated');
    expect(outcome.score).toBe(0);
  });
});

describe('Lens export of native eval runs', () => {
  it('exports the run, including the failed evaluation, through lens.evalReporter', async () => {
    const rx = await startOtlpReceiver();
    const lens = createLensClient({ baseUrl: rx.baseUrl, publicKey: 'pk-eval-test', secretKey: 'sk-eval-test-secret' }, []);
    try {
      await runEvalCli({
        name: 'assessment-grounding-test',
        cases: assessmentEvalCases([fixture(), fixture({ runId: 'run-synthetic-2', covered: 4 })]),
        target: storedAssessmentTarget,
        metrics: assessmentMetrics(),
        reporters: [lens.evalReporter({ includePayloads: true })],
        concurrency: 1,
        format: 'json',
        exitCode: false,
      } as never);
    } finally {
      await lens.close();
    }
    await rx.close();
    const raw = rx.rawText();
    expect(raw).toContain('assessment-grounding-test');
    expect(raw).toContain('candidate_coverage_all_five');
    expect(raw).toContain('assessment-run-synthetic-2');
    expect(raw).toContain('trace-synthetic');
  });
});

describe('assessment trace correlation (Prompt 25D)', () => {
  it('links each case to its assessment trace through the default trace selector', async () => {
    const [evalCase] = assessmentEvalCases([fixture()]);
    const trace = await defaultEvalTraceSelector({ suiteName: 'assessment-grounding', case: evalCase!, output: undefined });
    expect(trace).toEqual({ observer: 'lens', traceId: 'trace-synthetic' });
  });

  it('leaves a case unlinked when the attempt has no trace, instead of linking a placeholder', async () => {
    const [evalCase] = assessmentEvalCases([{ ...fixture(), assessmentTraceId: null }]);
    const trace = await defaultEvalTraceSelector({ suiteName: 'assessment-grounding', case: evalCase!, output: undefined });
    expect(trace).toBeUndefined();
  });
});
