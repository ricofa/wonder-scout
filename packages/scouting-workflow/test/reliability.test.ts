import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  claimAssessmentAttempt,
  createUser,
  findRunByIdempotencyKey,
  listAttemptsForRun,
  scoutingAssessments,
  scoutingRuns,
  type DbHandle,
  type User,
} from '@wonderscout/db';
import { buildSyntheticSnapshot, type BuiltSnapshot, type ScoutingContext } from '@wonderscout/scouting-service';
import { LexicalMethodologyRetriever, loadKnowledgeBase } from '@wonderscout/rag';
import { createStdioMcpConnector, type McpConnector } from '../src/mcp-connector.js';
import { runScoutingWorkflow, type ScoutingWorkflowDeps, type WorkflowResult } from '../src/workflow.js';
import { WorkflowError, type WorkflowErrorCode } from '../src/errors.js';
import { createOtelObserver } from '@anvia/otel';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { openDb, testDatabaseUrl } from './helpers.js';
import {
  ScriptedModel,
  answerFromEvidence,
  hangUntilAborted,
  requestStatsForAllCandidates,
  type ScriptStep,
} from './scripted-model.js';

/**
 * Workflow reliability (Prompt 15B): single-flight across workers, lease expiry and takeover, release on failure,
 * crash recovery, and Lens trace correlation. Runs against the dedicated `_test` database with the built MCP producer.
 */
const MCP_ENTRY = fileURLToPath(new URL('../../mcp-server/dist/stdio.js', import.meta.url));
const knowledge = loadKnowledgeBase();
const lexicalMethodology = new LexicalMethodologyRetriever(knowledge.chunks);

let handle: DbHandle;
let snapshot: BuiltSnapshot;
let user: User;
const openHandles: DbHandle[] = [];

const ctx = (): ScoutingContext => ({ userId: user.id });

function connectorFor(): McpConnector {
  return createStdioMcpConnector({ entryPath: MCP_ENTRY, databaseUrl: testDatabaseUrl(), principalId: user.id });
}

function depsFor(model: ScriptedModel, extra: Partial<ScoutingWorkflowDeps> = {}): ScoutingWorkflowDeps {
  return {
    db: handle.db,
    model,
    connectMcp: connectorFor(),
    methodology: lexicalMethodology,
    timeoutMs: 60_000,
    ...extra,
  };
}

function requestFor(key: string) {
  return {
    snapshotId: snapshot.snapshot.id,
    season: '2025-26',
    roleId: 'advanced-playmaker',
    evaluationDate: '2026-06-30',
    ageMin: 16,
    ageMax: 25,
    limit: 5,
    brief: 'Find synthetic playmakers for a review shortlist',
    idempotencyKey: key,
  };
}

/** A model step that answers only once `gate` opens, simulating a stalled worker that finishes late. */
function gatedAnswer(gate: Promise<void>): ScriptStep {
  return async (request, options) => {
    await gate;
    return answerFromEvidence()(request, options);
  };
}

async function errorCodeOf(promise: Promise<unknown>): Promise<WorkflowErrorCode | 'no_error' | 'other'> {
  try {
    await promise;
    return 'no_error';
  } catch (error) {
    return error instanceof WorkflowError ? error.code : 'other';
  }
}

async function runForKey(key: string) {
  const run = await findRunByIdempotencyKey(handle.db, { userId: user.id, idempotencyKey: key });
  return run;
}

async function assessmentRows(runId: string) {
  const rows = await handle.db.select().from(scoutingAssessments);
  return rows.filter((row) => row.runId === runId);
}

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs = 60_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Resolves once the run for `key` has a running attempt, meaning a worker is inside the Agent phase. */
async function waitForRunningAttempt(key: string): Promise<string> {
  return waitFor(async () => {
    const run = await runForKey(key);
    if (run === undefined) return undefined;
    const attempts = await listAttemptsForRun(handle.db, run.id);
    return attempts.some((a) => a.status === 'running') ? run.id : undefined;
  });
}

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  user = await createUser(handle.db, { authSubject: 'workflow-reliability-user', displayName: 'Workflow reliability user' });
  snapshot = await buildSyntheticSnapshot(handle.db, {
    label: 'workflow-reliability',
    season: '2025-26',
    playersPerPosition: 40,
    seed: 11,
  });
}, 300_000);

afterAll(async () => {
  for (const extra of openHandles) await extra.close();
  await handle.close();
});

describe('single-flight across concurrent workers', () => {
  it('four concurrent identical requests on separate connections: one run, one assessment, one model invocation', async () => {
    const key = 'rel-four-way-1';
    const handles = [0, 1, 2, 3].map(() => {
      const extra = openDb(testDatabaseUrl());
      openHandles.push(extra);
      return extra;
    });
    const models = [0, 1, 2, 3].map(() => new ScriptedModel('scripted-single-flight', [requestStatsForAllCandidates, answerFromEvidence()]));

    const settled = await Promise.allSettled(
      handles.map((h, i) => runScoutingWorkflow(depsFor(models[i]!, { db: h.db }), ctx(), requestFor(key))),
    );

    // No request may fail: each one either stored/replayed the result or reported that another worker holds it.
    const rejected = settled.filter((s): s is PromiseRejectedResult => s.status === 'rejected');
    expect(rejected.map((r) => String(r.reason))).toEqual([]);
    const results = settled.map((s) => (s as PromiseFulfilledResult<WorkflowResult>).value);
    for (const r of results) expect(['validated', 'in_progress']).toContain(r.status);
    expect(results.some((r) => r.status === 'validated')).toBe(true);

    const runIds = new Set(results.map((r) => r.runId));
    expect(runIds.size).toBe(1);
    const runId = [...runIds][0]!;

    const runs = (await handle.db.select().from(scoutingRuns)).filter((r) => r.idempotencyKey === key);
    expect(runs).toHaveLength(1);
    expect(await assessmentRows(runId)).toHaveLength(1);
    expect(models.reduce((sum, m) => sum + m.calls, 0)).toBe(2);
  }, 240_000);
});

describe('busy attempts and release', () => {
  it('a request while another worker holds the live attempt returns in_progress with no model call', async () => {
    const key = 'rel-busy-1';
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const slow = new ScriptedModel('scripted-slow', [requestStatsForAllCandidates, gatedAnswer(gate)]);
    const first = runScoutingWorkflow(depsFor(slow, { attemptLeaseMs: 30_000 }), ctx(), requestFor(key));
    const runId = await waitForRunningAttempt(key);

    const second = new ScriptedModel('scripted-second', [requestStatsForAllCandidates, answerFromEvidence()]);
    const busy = await runScoutingWorkflow(depsFor(second), ctx(), requestFor(key));
    expect(busy.status).toBe('in_progress');
    expect(busy.runId).toBe(runId);
    expect(busy.assessment).toBeNull();
    expect(second.calls).toBe(0);

    open();
    const done = await first;
    expect(done.status).toBe('validated');
    expect(await assessmentRows(runId)).toHaveLength(1);
  }, 240_000);

  it('a timed-out attempt is released, so the immediate retry claims it and stores the assessment', async () => {
    const key = 'rel-timeout-retry-1';
    const hanging = new ScriptedModel('scripted-hang', [hangUntilAborted]);
    const timedOut = await errorCodeOf(runScoutingWorkflow(depsFor(hanging, { timeoutMs: 400 }), ctx(), requestFor(key)));
    expect(timedOut).toBe('agent_timeout');

    const runId = (await runForKey(key))!.id;
    const working = new ScriptedModel('scripted-retry', [requestStatsForAllCandidates, answerFromEvidence()]);
    const retry = await runScoutingWorkflow(depsFor(working), ctx(), requestFor(key));
    expect(retry.status).toBe('validated');
    expect(retry.replayed).toBe(false);
    expect(retry.attemptNumber).toBe(2);
    expect(working.calls).toBe(2);

    const attempts = await listAttemptsForRun(handle.db, runId);
    expect(attempts.map((a) => [a.attemptNumber, a.status])).toEqual([
      [1, 'released'],
      [2, 'completed'],
    ]);
    expect(await assessmentRows(runId)).toHaveLength(1);
  }, 240_000);

  it('a cancelled attempt is released, and the same key retries at once', async () => {
    const key = 'rel-cancel-retry-1';
    const controller = new AbortController();
    const cancelling = new ScriptedModel('scripted-cancel', [hangUntilAborted]);
    const pending = runScoutingWorkflow(depsFor(cancelling), ctx(), requestFor(key), { signal: controller.signal });
    await waitForRunningAttempt(key);
    controller.abort();
    expect(await errorCodeOf(pending)).toBe('cancelled');

    const runId = (await runForKey(key))!.id;
    const working = new ScriptedModel('scripted-cancel-retry', [requestStatsForAllCandidates, answerFromEvidence()]);
    const retry = await runScoutingWorkflow(depsFor(working), ctx(), requestFor(key));
    expect(retry.status).toBe('validated');
    expect(retry.attemptNumber).toBe(2);
    expect(await assessmentRows(runId)).toHaveLength(1);
  }, 240_000);
});

describe('lease expiry and recovery', () => {
  it('a stalled worker whose lease expired cannot store: the takeover wins and the stale write is refused', async () => {
    const key = 'rel-stalled-owner-1';
    // Heartbeat effectively disabled: the stalled worker never renews, so its lease expires while it is still running.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const stalled = new ScriptedModel('scripted-stalled', [requestStatsForAllCandidates, gatedAnswer(gate)]);
    const stalledRun = runScoutingWorkflow(
      depsFor(stalled, { attemptLeaseMs: 1_000, heartbeatMs: 1_000_000_000 }),
      ctx(),
      requestFor(key),
    );
    const runId = await waitForRunningAttempt(key);
    // Wait for the stalled lease to expire on the database clock, then take it over.
    await new Promise((resolve) => setTimeout(resolve, 1_600));

    const successor = new ScriptedModel('scripted-successor', [requestStatsForAllCandidates, answerFromEvidence()]);
    const takeover = await runScoutingWorkflow(depsFor(successor, { attemptLeaseMs: 30_000 }), ctx(), requestFor(key));
    expect(takeover.status).toBe('validated');
    expect(takeover.attemptNumber).toBe(2);

    // The stalled worker now answers, after the successor has stored its assessment.
    release();
    const late = await stalledRun;
    // The stalled worker finished too late: it stored nothing and reports the successor's stored result.
    expect(late.replayed).toBe(true);
    expect(late.assessment).toEqual(takeover.assessment);

    const rows = await assessmentRows(runId);
    expect(rows).toHaveLength(1);
    const attempts = await listAttemptsForRun(handle.db, runId);
    expect(attempts.map((a) => [a.attemptNumber, a.status])).toEqual([
      [1, 'superseded'],
      [2, 'completed'],
    ]);
  }, 240_000);

  it('a crashed attempt (expired lease, never finished) is recovered by the next request', async () => {
    const key = 'rel-crash-recover-1';
    const hanging = new ScriptedModel('scripted-crash-first', [hangUntilAborted]);
    expect(await errorCodeOf(runScoutingWorkflow(depsFor(hanging, { timeoutMs: 300 }), ctx(), requestFor(key)))).toBe(
      'agent_timeout',
    );
    const runId = (await runForKey(key))!.id;

    // Simulate a crashed process: a worker claims the attempt with a short lease and never finishes or releases it.
    const crashed = await claimAssessmentAttempt(handle.db, { runId, ownerToken: randomUUID(), leaseMs: 1 });
    expect(crashed.kind).toBe('claimed');
    await new Promise((resolve) => setTimeout(resolve, 50));

    const recovery = new ScriptedModel('scripted-crash-recovery', [requestStatsForAllCandidates, answerFromEvidence()]);
    const recovered = await runScoutingWorkflow(depsFor(recovery), ctx(), requestFor(key));
    expect(recovered.status).toBe('validated');
    expect(recovered.attemptNumber).toBe(3);
    expect(recovery.calls).toBe(2);
    expect(await assessmentRows(runId)).toHaveLength(1);
    const attempts = await listAttemptsForRun(handle.db, runId);
    expect(attempts.map((a) => a.status)).toEqual(['released', 'superseded', 'completed']);
  }, 240_000);
});

describe('Lens trace correlation', () => {
  it('each attempt records its own workflow trace, the run id, and the attempt number', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    provider.register();
    const tracer = provider.getTracer('workflow-reliability');
    const telemetry = { tracer, agentObserver: createOtelObserver({ tracer, captureMode: 'safe' }) };

    const key = 'rel-trace-1';
    const model = new ScriptedModel('scripted-trace', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(model, { telemetry }), ctx(), requestFor(key));
    expect(result.status).toBe('validated');
    expect(result.traceId).not.toBeNull();
    expect(result.attemptNumber).toBe(1);

    const attempts = await listAttemptsForRun(handle.db, result.runId);
    const attempt = attempts.find((a) => a.attemptNumber === 1);
    expect(attempt?.traceId).toBe(result.traceId);

    const workflowSpan = exporter.getFinishedSpans().find((s) => s.name === 'scouting.workflow' && s.spanContext().traceId === result.traceId);
    expect(workflowSpan?.attributes['run.id']).toBe(result.runId);
    expect(workflowSpan?.attributes['workflow.attempt_number']).toBe(1);
    expect(workflowSpan?.attributes['workflow.status']).toBe('validated');
    await provider.shutdown();
  }, 240_000);
});
