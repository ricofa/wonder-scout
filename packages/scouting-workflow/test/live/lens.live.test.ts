import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, findRunById, type DbHandle, type User } from '@wonderscout/db';
import { buildSyntheticSnapshot, type BuiltSnapshot, type ScoutingContext } from '@wonderscout/scouting-service';
import { LexicalMethodologyRetriever, loadKnowledgeBase, type MethodologyRetriever } from '@wonderscout/rag';
import { createStdioMcpConnector } from '../../src/mcp-connector.js';
import { createLensTelemetry, type LensTelemetry } from '../../src/telemetry.js';
import { runScoutingWorkflow, type ScoutingWorkflowDeps, type WorkflowResult } from '../../src/workflow.js';
import { openDb, testDatabaseUrl } from '../helpers.js';
import { ScriptedModel, answerFromEvidence, notJson, requestStatsForAllCandidates, type ScriptStep } from '../scripted-model.js';

/**
 * LIVE (Lens only): sends real workflow traces to the local Anvia Lens backend. Opt-in: LENS_LIVE_TESTS=1 with
 * ANVIA_LENS_BASE_URL, ANVIA_LENS_PUBLIC_KEY and ANVIA_LENS_SECRET_KEY in the environment. The Agent is scripted, so
 * no paid model call is made. Writes one record per scenario (run id, trace id, outcome) to LENS_VERIFY_OUT when set.
 * Credentials are read from the environment and never printed.
 */
const MCP_ENTRY = fileURLToPath(new URL('../../../mcp-server/dist/stdio.js', import.meta.url));
const enabled = process.env['LENS_LIVE_TESTS'] === '1';

type Scenario = {
  name: string;
  steps: ScriptStep[];
  methodology?: MethodologyRetriever;
  expectStatus: WorkflowResult['status'];
  expectReason: string;
  expectModelCalls: number;
};

type LensRecord = {
  scenario: string;
  runId: string;
  traceId: string | null;
  status: string;
  engineOutcome: string | null;
  reasons: string[];
  modelCalls: number;
  toolCallCount: number;
  storedTraceId: string | null;
};

const records: LensRecord[] = [];
let handle: DbHandle;
let snapshot: BuiltSnapshot;
let user: User;
let telemetry: LensTelemetry;
const knowledge = loadKnowledgeBase();
const lexicalMethodology = new LexicalMethodologyRetriever(knowledge.chunks);
const emptyMethodology: MethodologyRetriever = { retrieve: async () => [] };

const ctx = (): ScoutingContext => ({ userId: user.id });

function requestFor(key: string) {
  return {
    snapshotId: snapshot.snapshot.id,
    season: '2025-26',
    roleId: 'advanced-playmaker',
    evaluationDate: '2026-06-30',
    ageMin: 16,
    ageMax: 25,
    limit: 5,
    brief: 'Synthetic lens verification shortlist',
    idempotencyKey: key,
  };
}

const SCENARIOS: Scenario[] = [
  {
    name: 'success',
    steps: [requestStatsForAllCandidates, answerFromEvidence()],
    expectStatus: 'validated',
    expectReason: '',
    expectModelCalls: 2,
  },
  {
    name: 'abstention-evidence-mismatch',
    steps: [requestStatsForAllCandidates, answerFromEvidence({ shiftValue: 1 })],
    expectStatus: 'abstained',
    expectReason: 'evidence_mismatch',
    expectModelCalls: 2,
  },
  {
    name: 'failure-invalid-agent-output',
    steps: [notJson],
    expectStatus: 'abstained',
    expectReason: 'agent_output_invalid',
    // The Agent retries structured-output failures once (retries.maxAttempts = 2), so two calls are expected.
    expectModelCalls: 2,
  },
  {
    name: 'abstention-no-methodology',
    steps: [requestStatsForAllCandidates, answerFromEvidence()],
    methodology: emptyMethodology,
    expectStatus: 'abstained',
    expectReason: 'missing_methodology',
    expectModelCalls: 0,
  },
];

beforeAll(async () => {
  if (!enabled) return;
  const env = ['ANVIA_LENS_BASE_URL', 'ANVIA_LENS_PUBLIC_KEY', 'ANVIA_LENS_SECRET_KEY'];
  const missing = env.filter((name) => (process.env[name] ?? '') === '');
  if (missing.length > 0) throw new Error(`Missing Lens settings: ${missing.join(', ')}`);
  handle = openDb(testDatabaseUrl());
  user = await createUser(handle.db, { authSubject: `lens-verify-${randomUUID()}`, displayName: 'Lens verification user' });
  snapshot = await buildSyntheticSnapshot(handle.db, { label: 'lens-verify', season: '2025-26', playersPerPosition: 40, seed: 11 });
  telemetry = createLensTelemetry({
    baseUrl: process.env['ANVIA_LENS_BASE_URL'] as string,
    publicKey: process.env['ANVIA_LENS_PUBLIC_KEY'] as string,
    secretKey: process.env['ANVIA_LENS_SECRET_KEY'] as string,
    environment: 'local-verification',
    release: 'prompt-15a',
  });
}, 300_000);

afterAll(async () => {
  if (!enabled) return;
  await telemetry?.flush();
  await telemetry?.shutdown();
  await handle?.close();
  const out = process.env['LENS_VERIFY_OUT'];
  if (out !== undefined && out !== '') {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), records }, null, 2));
  }
});

describe.skipIf(!enabled)('Lens trace verification (live backend, scripted Agent)', () => {
  for (const scenario of SCENARIOS) {
    it(`${scenario.name}: trace reaches Lens and matches the stored run`, async () => {
      const model = new ScriptedModel(`scripted-${scenario.name}`, scenario.steps);
      const deps: ScoutingWorkflowDeps = {
        db: handle.db,
        model,
        connectMcp: createStdioMcpConnector({ entryPath: MCP_ENTRY, databaseUrl: testDatabaseUrl(), principalId: user.id }),
        methodology: scenario.methodology ?? lexicalMethodology,
        timeoutMs: 60_000,
        telemetry,
      };
      const result = await runScoutingWorkflow(deps, ctx(), requestFor(`lens-${scenario.name}-${randomUUID()}`));
      const stored = await findRunById(handle.db, result.runId);

      records.push({
        scenario: scenario.name,
        runId: result.runId,
        traceId: result.traceId,
        status: result.status,
        engineOutcome: result.engineOutcome,
        reasons: result.reasons.map((r) => r.code),
        modelCalls: model.calls,
        toolCallCount: result.toolCallCount,
        storedTraceId: stored?.traceId ?? null,
      });

      expect(result.status).toBe(scenario.expectStatus);
      if (scenario.expectReason !== '') expect(result.reasons.map((r) => r.code)).toContain(scenario.expectReason);
      expect(model.calls).toBe(scenario.expectModelCalls);
      expect(result.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(stored?.traceId).toBe(result.traceId);
    }, 180_000);
  }
});
