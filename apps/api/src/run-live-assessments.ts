/**
 * Live final evaluation driver (Prompt 25D). Runs a fixed set of discovery-assessment cases on the approved 2025/26
 * population through the production runner: the real Agent, the real MCP producer, Qdrant methodology retrieval and
 * Lens telemetry. Each case is one discovery run and at most one paid Agent run. Each case runs once: no retries, and
 * a failed case is recorded as an outcome while the next case still runs.
 *
 * Usage: node --env-file-if-exists=../../.env dist/run-live-assessments.js <principalUserId>
 *
 * Prints one JSON line per case: run id, status, outcome codes, trace id and latency. Never prints candidate names,
 * assessment text or credentials.
 */
import { performance } from 'node:perf_hooks';
import { createDb } from '@wonderscout/db';
import { assertMethodologyReady, loadKnowledgeBase, openMethodologyRuntime } from '@wonderscout/rag';
import { DiscoveryAssessmentRequestSchema, type WorkflowResult } from '@wonderscout/scouting-workflow';
import { loadConfig } from './config.js';
import { createConfiguredDiscoveryAssessmentRunner, telemetryFromConfig } from './runner.js';

/** The approved, active 2025/26 population of 23 players (snapshot with discovery and assessment capabilities). */
const SNAPSHOT_ID = '6db9f288-5ae7-4694-97de-b88f236759e6';
const SEASON = '2025-26';
const EVALUATION_DATE = '2026-06-30';

/** Five representative cases: different families, minutes thresholds, age bands and scouting briefs. */
export const LIVE_CASES = [
  {
    name: 'defenders-450-min',
    families: ['GK', 'CB', 'FB'],
    minutes: 450,
    ageMin: 16,
    ageMax: 25,
    brief: 'Find a defender who can play out from the back and win duels for a possession-based back line.',
  },
  {
    name: 'midfield-900-min',
    families: ['DMF', 'CMF'],
    minutes: 900,
    ageMin: 16,
    ageMax: 25,
    brief: 'Looking for a midfielder who can recycle possession and protect the back four.',
  },
  {
    name: 'wide-attack-1350-min',
    families: ['AMF', 'LWF', 'RWF'],
    minutes: 1350,
    ageMin: 16,
    ageMax: 25,
    brief: 'Need a creative winger or attacking midfielder with end product for a 4-2-3-1 system.',
  },
  {
    name: 'forwards-450-min-18-23',
    families: ['FW', 'LWF', 'RWF'],
    minutes: 450,
    ageMin: 18,
    ageMax: 23,
    brief: 'Seeking a young centre-forward or wide forward with a goal threat and pace.',
  },
  {
    name: 'mixed-1350-min',
    families: ['FB', 'DMF', 'AMF', 'FW'],
    minutes: 1350,
    ageMin: 16,
    ageMax: 25,
    brief: 'Broad search across four families for players with a full season of minutes.',
  },
] as const;

function requireUuid(value: string | undefined): string {
  if (value === undefined || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error('usage: run-live-assessments.js <principalUserId>');
  }
  return value;
}

async function main(): Promise<void> {
  const principalId = requireUuid(process.argv[2]);
  const config = loadConfig();
  if (config.lens === undefined) throw new Error('Lens is not configured; the live run must be traced');
  const captureMode = config.lens.captureMode;
  if (captureMode !== 'full') throw new Error('ANVIA_LENS_CAPTURE_MODE must be "full" for the final evaluation');

  const methodology = await openMethodologyRuntime({
    qdrantUrl: config.qdrant.url,
    qdrantApiKey: config.qdrant.apiKey,
    collection: config.qdrant.collection,
  });
  await assertMethodologyReady(methodology, loadKnowledgeBase().chunks.length);

  const handle = createDb(config.databaseUrl);
  const telemetry = telemetryFromConfig(config.lens);
  const run = createConfiguredDiscoveryAssessmentRunner(handle.db, config.databaseUrl, config.agent, methodology.retriever, telemetry);
  try {
    for (const liveCase of LIVE_CASES) {
      const request = DiscoveryAssessmentRequestSchema.parse({
        discovery: {
          snapshotId: SNAPSHOT_ID,
          season: SEASON,
          families: liveCase.families,
          evaluationDate: EVALUATION_DATE,
          ageMin: liveCase.ageMin,
          ageMax: liveCase.ageMax,
          minutes: liveCase.minutes,
        },
        brief: liveCase.brief,
      });
      const started = performance.now();
      const line: Record<string, unknown> = { case: liveCase.name, families: liveCase.families, minutes: liveCase.minutes };
      try {
        const result: WorkflowResult = await run({ userId: principalId }, request, {});
        Object.assign(line, {
          runId: result.runId,
          status: result.status,
          businessOutcome: result.businessOutcome,
          engineOutcome: result.engineOutcome,
          reasonCodes: result.reasons.map((r) => r.code),
          traceId: result.traceId,
        });
      } catch (error) {
        // Stable code only, never the message: messages can echo request or model text.
        line.errorCode = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : error instanceof Error ? error.name : 'unknown';
      }
      line.latencyMs = Math.round(performance.now() - started);
      console.log(JSON.stringify(line));
    }
  } finally {
    // Exports buffered spans before exit, so the last case is not lost.
    await telemetry?.shutdown();
    await handle.close();
  }
}

await main();
