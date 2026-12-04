/**
 * Native Anvia Eval for stored real-data assessments (Prompt 25D).
 *
 * Usage: node --env-file=../../.env dist/scripts/run-assessment-evals.js <fixtures.json> [--deterministic-only]
 *
 * The fixtures file is produced from the database and the read-only MCP connector (see the evidence document). The
 * target returns the stored assessment, so no Agent or model call is made to produce output. The semantic metric calls
 * the judge model gpt-6-luna unless --deterministic-only is given. Results go to Lens through lens.evalReporter, and the
 * Lens client is closed in finally so the export is flushed. Exit code follows runEvalCli (non-zero on a failed metric).
 */
import { readFileSync } from 'node:fs';
import { runEvalCli } from '@anvia/core/evals';
import { OpenAIClient } from '@anvia/openai';
import { createLensClient, type LensCaptureMode } from '../observability.js';
import {
  assessmentEvalCases,
  assessmentMetrics,
  judgeWithLunaSettings,
  storedAssessmentTarget,
  type AssessmentFixture,
} from '../evals/assessment-eval.js';

const JUDGE_MODEL_ID = 'gpt-6-luna';

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

async function main(): Promise<void> {
  const fixturePath = process.argv[2];
  if (fixturePath === undefined) throw new Error('usage: run-assessment-evals.js <fixtures.json> [--deterministic-only]');
  const deterministicOnly = process.argv.includes('--deterministic-only');
  const fixtures = JSON.parse(readFileSync(fixturePath, 'utf8')) as AssessmentFixture[];
  const captureMode = (process.env.ANVIA_LENS_CAPTURE_MODE ?? 'safe') as LensCaptureMode;
  if (captureMode !== 'safe' && captureMode !== 'full') throw new Error('ANVIA_LENS_CAPTURE_MODE must be "safe" or "full"');

  const apiKey = required('OPENAI_API_KEY');
  const lens = createLensClient(
    {
      baseUrl: required('ANVIA_LENS_BASE_URL'),
      publicKey: required('ANVIA_LENS_PUBLIC_KEY'),
      secretKey: required('ANVIA_LENS_SECRET_KEY'),
    },
    [apiKey],
    captureMode,
  );
  try {
    const judge = deterministicOnly
      ? undefined
      : judgeWithLunaSettings(
          new OpenAIClient({ apiKey, baseUrl: required('OPENAI_BASE_URL') }).completionModel({ modelId: JUDGE_MODEL_ID, api: 'chat' }),
        );
    const metrics = assessmentMetrics(judge);
    await runEvalCli({
      name: deterministicOnly ? 'assessment-grounding (deterministic)' : 'assessment-grounding',
      cases: assessmentEvalCases(fixtures),
      target: storedAssessmentTarget,
      metrics,
      reporters: [lens.evalReporter({ includePayloads: true })],
      concurrency: 1,
      caseTimeoutMs: 120_000,
      format: 'pretty',
      exitCode: true,
    } as never);
  } finally {
    await lens.close();
  }
}

await main();
