import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, findRunById, scoutingAssessments, scoutingRuns, type DbHandle, type User } from '@wonderscout/db';
import { ROLE_REGISTRY, type RoleDefinition } from '@wonderscout/scouting-engine';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '@wonderscout/scouting-service';
import { createStdioMcpConnector, type McpConnector } from '../src/mcp-connector.js';
import { runScoutingWorkflow, type ScoutingWorkflowDeps, type WorkflowResult } from '../src/workflow.js';
import { WorkflowError, type WorkflowErrorCode } from '../src/errors.js';
import { LexicalMethodologyRetriever, loadKnowledgeBase, RagUnavailableError, type MethodologyRetriever, type RagQuery } from '@wonderscout/rag';
import { createOtelObserver } from '@anvia/otel';
import { SpanStatusCode } from '@opentelemetry/api';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import type { ScoutingContext } from '@wonderscout/scouting-service';
import { openDb, testDatabaseUrl } from './helpers.js';
import {
  ScriptedModel,
  answerFromEvidence,
  hangUntilAborted,
  notJson,
  requestStatsForAllCandidates,
  spamToolCalls,
  type ScriptStep,
} from './scripted-model.js';
import { redactForCapture } from '../src/telemetry.js';

/**
 * Workflow integration: validated synthetic snapshot in PostgreSQL -> engine -> real MCP stdio producer ->
 * scripted Agent -> evidence validation -> persisted assessment. Uses the dedicated `_test` database.
 * The MCP child is the built mcp-server; build it before running these tests.
 */
const MCP_ENTRY = fileURLToPath(new URL('../../mcp-server/dist/stdio.js', import.meta.url));

let handle: DbHandle;
let snapshot: BuiltSnapshot;
let userA: User;
let userB: User;

const ctxOf = (user: User): ScoutingContext => ({ userId: user.id });

function connectorFor(user: User): McpConnector {
  return createStdioMcpConnector({ entryPath: MCP_ENTRY, databaseUrl: testDatabaseUrl(), principalId: user.id });
}

const knowledge = loadKnowledgeBase();
const lexicalMethodology = new LexicalMethodologyRetriever(knowledge.chunks);

function depsFor(user: User, model: ScriptedModel, extra: Partial<ScoutingWorkflowDeps> = {}): ScoutingWorkflowDeps {
  return {
    db: handle.db,
    model,
    connectMcp: connectorFor(user),
    methodology: lexicalMethodology,
    timeoutMs: 60_000,
    ...extra,
  };
}

function requestFor(key: string, overrides: Record<string, unknown> = {}) {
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
    ...overrides,
  };
}

async function codeOf(promise: Promise<unknown>): Promise<WorkflowErrorCode | 'no_error' | 'other'> {
  try {
    await promise;
    return 'no_error';
  } catch (error) {
    return error instanceof WorkflowError ? error.code : 'other';
  }
}

async function assessmentRowsFor(runId: string) {
  const rows = await handle.db.select().from(scoutingAssessments);
  return rows.filter((row) => row.runId === runId);
}

async function runCountFor(user: User): Promise<number> {
  const rows = await handle.db.select().from(scoutingRuns);
  return rows.filter((row) => row.userId === user.id).length;
}

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  userA = await createUser(handle.db, { authSubject: 'workflow-user-a', displayName: 'Workflow user A' });
  userB = await createUser(handle.db, { authSubject: 'workflow-user-b', displayName: 'Workflow user B' });
  snapshot = await buildSyntheticSnapshot(handle.db, {
    label: 'workflow-main',
    season: '2025-26',
    playersPerPosition: 40,
    seed: 7,
  });
}, 300_000);

afterAll(async () => {
  await handle.close();
});

describe('successful workflow', () => {
  it('runs end to end with real MCP evidence, stores a validated assessment, and replays without the model', async () => {
    const model = new ScriptedModel('scripted-success', [requestStatsForAllCandidates, answerFromEvidence()]);
    const key = 'wf-success-1';
    const first = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor(key));

    expect(first.status).toBe('validated');
    expect(first.replayed).toBe(false);
    expect(first.engineOutcome).toBe('candidates_found');
    expect(first.assessment?.candidates.length).toBeGreaterThanOrEqual(1);
    expect(first.assessment?.candidates.every((c) => c.claims.every((claim) => claim.sourceRecordId.length > 0))).toBe(true);
    expect(first.toolCallCount).toBe(first.assessment?.candidates.length);
    expect(model.calls).toBe(2);

    const rows = await assessmentRowsFor(first.runId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('validated');

    const replay = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor(key));
    expect(replay.replayed).toBe(true);
    expect(replay.runId).toBe(first.runId);
    expect(replay.assessment).toEqual(first.assessment);
    expect(model.calls).toBe(2);
  }, 120_000);
});

describe('evidence and abstention', () => {
  it('abstains when a claimed number does not match the tool result, storing no assessment', async () => {
    const model = new ScriptedModel('scripted-mismatch', [requestStatsForAllCandidates, answerFromEvidence({ shiftValue: 1 })]);
    const result = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-mismatch-1'));

    expect(result.status).toBe('abstained');
    expect(result.assessment).toBeNull();
    expect(result.reasons.map((r) => r.code)).toContain('evidence_mismatch');
    const rows = await assessmentRowsFor(result.runId);
    expect(rows[0]?.status).toBe('abstained');
    expect(rows[0]?.assessment).toBeNull();
  }, 120_000);

  it('abstains when a claim has no successful tool result behind it (fabricated evidence)', async () => {
    const model = new ScriptedModel('scripted-fabricated', [
      spamToolCalls(1, { playerId: '00000000-0000-4000-8000-000000000001', snapshotId: snapshot.snapshot.id, metricKeys: ['x'] }),
      answerFromEvidence({ fabricateWithoutEvidence: true }),
    ]);
    const result = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-fabricated-1'));

    expect(result.status).toBe('abstained');
    expect(result.reasons.map((r) => r.code)).toContain('evidence_unverified');
  }, 120_000);

  it('cites only retrieved methodology and stores the verified refs with the assessment', async () => {
    const model = new ScriptedModel('scripted-methodology-ok', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-method-ok-1'));

    expect(result.status).toBe('validated');
    expect(result.assessment?.methodologyRefs.length).toBeGreaterThan(0);
    // Every citation must be a real chunk of the shipped corpus, carrying that chunk's metadata. Which document ranks
    // first is a retrieval detail (the shared metric-glossary can lead), so it is not asserted here.
    for (const ref of result.assessment?.methodologyRefs ?? []) {
      const chunk = knowledge.chunks.find((c) => c.chunkId === ref.chunkId);
      expect(chunk).toBeDefined();
      expect(ref.documentId).toBe(chunk?.documentId);
      expect(ref.usageRights).toBe(chunk?.usageRights);
    }
    const rows = await assessmentRowsFor(result.runId);
    expect(rows[0]?.assessment).not.toBeNull();
  }, 120_000);

  it('abstains with missing_methodology and makes no model call when retrieval finds nothing', async () => {
    const empty: MethodologyRetriever = { retrieve: async () => [] };
    const model = new ScriptedModel('scripted-unused', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { methodology: empty }), ctxOf(userA), requestFor('wf-method-empty-1'));

    expect(result.status).toBe('abstained');
    expect(result.reasons.map((r) => r.code)).toEqual(['missing_methodology']);
    expect(model.calls).toBe(0);
  }, 120_000);

  it('rejects a fabricated methodology chunk id (methodology_unverified)', async () => {
    const model = new ScriptedModel('scripted-method-fabricated', [
      requestStatsForAllCandidates,
      answerFromEvidence({ methodologyRefs: ['f'.repeat(64)] }),
    ]);
    const result = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-method-fab-1'));

    expect(result.status).toBe('abstained');
    expect(result.reasons.map((r) => r.code)).toContain('methodology_unverified');
  }, 120_000);

  it('rejects a candidates verdict that cites no methodology (methodology_missing)', async () => {
    const model = new ScriptedModel('scripted-method-missing', [
      requestStatsForAllCandidates,
      answerFromEvidence({ methodologyRefs: [] }),
    ]);
    const result = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-method-none-1'));

    expect(result.status).toBe('abstained');
    expect(result.reasons.map((r) => r.code)).toContain('methodology_missing');
  }, 120_000);

  it('fails closed with rag_unavailable without calling the model, and a retry resumes with the same request', async () => {
    const down: MethodologyRetriever = {
      retrieve: async (_query: RagQuery) => {
        throw new RagUnavailableError('the methodology store could not be searched');
      },
    };
    const key = 'wf-rag-down-1';
    const model = new ScriptedModel('scripted-rag-down', [requestStatsForAllCandidates, answerFromEvidence()]);
    const code = await codeOf(runScoutingWorkflow(depsFor(userA, model, { methodology: down }), ctxOf(userA), requestFor(key)));
    expect(code).toBe('rag_unavailable');
    expect(model.calls).toBe(0);

    // Nothing was stored, so the same idempotency key runs fresh once retrieval recovers.
    const retry = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor(key));
    expect(retry.status).toBe('validated');
  }, 120_000);

  it('records a workflow span whose trace id is returned to the caller', async () => {
    const exporter = new InMemorySpanExporter();
    // Registered like production (createLensTelemetry): without a context manager, nested spans would not inherit the
    // active workflow span and the assertions below would test the wrong thing.
    const provider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    provider.register();
    const tracer = provider.getTracer('workflow-test');
    const telemetry = { tracer, agentObserver: createOtelObserver({ tracer, captureMode: 'safe' }) };
    const model = new ScriptedModel('scripted-trace', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { telemetry }), ctxOf(userA), requestFor('wf-trace-1'));

    expect(result.traceId).toMatch(/^[0-9a-f]{32}$/);
    const root = exporter.getFinishedSpans().find((span) => span.name === 'scouting.workflow');
    expect(root?.spanContext().traceId).toBe(result.traceId);
    expect(root?.attributes['run.id']).toBe(result.runId);
    expect(root?.attributes['workflow.status']).toBe(result.status);
    // One run is one trace: the Agent run and its model and tool spans nest under the workflow span.
    const spans = exporter.getFinishedSpans();
    const agentRoot = spans.find((span) => span.name.startsWith('agent.Scouting Workflow Agent'));
    expect(agentRoot, 'agent run span').toBeDefined();
    expect(agentRoot?.spanContext().traceId).toBe(result.traceId);
    expect(agentRoot?.parentSpanContext?.spanId).toBe(root?.spanContext().spanId);
    const agentChildren = spans.filter((span) => span.parentSpanContext?.spanId === agentRoot?.spanContext().spanId);
    expect(agentChildren.length).toBeGreaterThan(0);
    const strays = spans.filter((span) => span.spanContext().traceId !== result.traceId).map((span) => `${span.name}|parent=${span.parentSpanContext?.spanId ?? ''}`);
    expect(strays, 'spans outside the run trace').toEqual([]);
    const stored = await findRunById(handle.db, result.runId);
    expect(stored?.traceId).toBe(result.traceId);
    await provider.shutdown();
  }, 120_000);

  it('marks a failed step ERROR with its error name only, and exports no request text or error detail', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    provider.register();
    const tracer = provider.getTracer('workflow-test');
    const telemetry = { tracer, agentObserver: createOtelObserver({ tracer, captureMode: 'safe' }) };
    const detail = 'the methodology store could not be searched at http://internal.example.test:6333';
    const down: MethodologyRetriever = {
      retrieve: async (_query: RagQuery) => {
        throw new RagUnavailableError(detail);
      },
    };
    const model = new ScriptedModel('scripted-trace-fail', [requestStatsForAllCandidates, answerFromEvidence()]);
    const code = await codeOf(
      runScoutingWorkflow(depsFor(userA, model, { methodology: down, telemetry }), ctxOf(userA), requestFor('wf-trace-fail-1')),
    );
    expect(code).toBe('rag_unavailable');

    const spans = exporter.getFinishedSpans();
    const retrieval = spans.find((span) => span.name === 'scouting.retrieval');
    expect(retrieval?.status.code).toBe(SpanStatusCode.ERROR);
    // The workflow wraps the retrieval failure in its own stable error before the span closes: the status carries that name.
    expect(retrieval?.status.message).toBe('WorkflowError');

    // Safe capture: no brief, no error detail, no endpoint, no credential-looking value in any exported span.
    const exported = JSON.stringify(spans.map((span) => ({ name: span.name, attributes: span.attributes, events: span.events })));
    expect(exported).not.toContain('Find synthetic playmakers');
    expect(exported).not.toContain(detail);
    expect(exported).not.toContain('internal.example.test');
    expect(exported).not.toMatch(/Basic [A-Za-z0-9+/=]{8,}/);
    await provider.shutdown();
  }, 120_000);

  it('does not call the model when the role is not supported, and abstains with a stable reason', async () => {
    const disabled: RoleDefinition[] = ROLE_REGISTRY.map((role) =>
      role.id === 'advanced-playmaker' ? { ...role, status: 'disabled' as const } : role,
    );
    const model = new ScriptedModel('scripted-unused', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { roles: disabled }), ctxOf(userA), requestFor('wf-role-1'));

    expect(result.engineOutcome).toBe('role_not_supported');
    expect(result.status).toBe('abstained');
    expect(result.reasons[0]?.code).toBe('role_not_supported');
    expect(model.calls).toBe(0);
  }, 120_000);

  it('does not call the model when the engine finds too little data, and abstains', async () => {
    const strict: RoleDefinition[] = ROLE_REGISTRY.map((role) =>
      role.id === 'advanced-playmaker' ? { ...role, minimumPeerCount: 1_000_000 } : role,
    );
    const model = new ScriptedModel('scripted-unused', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { roles: strict }), ctxOf(userA), requestFor('wf-insufficient-1'));

    expect(result.engineOutcome).toBe('insufficient_evidence');
    expect(result.status).toBe('abstained');
    expect(result.reasons[0]?.code).toBe('insufficient_evidence');
    expect(model.calls).toBe(0);
  }, 120_000);

  it('stores a structured-output failure as a failed run with a stable reason', async () => {
    const model = new ScriptedModel('scripted-prose', [notJson]);
    const result = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-prose-1'));

    expect(result.status).toBe('abstained');
    expect(result.reasons.map((r) => r.code)).toContain('agent_output_invalid');
    const rows = await assessmentRowsFor(result.runId);
    expect(['failed', 'abstained']).toContain(rows[0]?.status);
  }, 120_000);
});

describe('budgets, timeouts and cancellation', () => {
  it('stops a run that exceeds the per-run tool-call budget and stores it as failed', async () => {
    const someone = { playerId: '00000000-0000-4000-8000-000000000002', snapshotId: snapshot.snapshot.id, metricKeys: ['x'] };
    const model = new ScriptedModel('scripted-spam', [spamToolCalls(6, someone)]);
    const result = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-budget-1'));

    expect(result.status).toBe('abstained');
    expect(result.reasons.map((r) => r.code)).toContain('tool_call_limit_exceeded');
    const rows = await assessmentRowsFor(result.runId);
    expect(rows[0]?.status).toBe('failed');
  }, 120_000);

  it('raises agent_timeout when the Agent does not answer in time; the engine result is kept and a retry resumes at the Agent', async () => {
    const key = 'wf-timeout-1';
    const hung = new ScriptedModel('scripted-hang', [hangUntilAborted]);
    const code = await codeOf(runScoutingWorkflow(depsFor(userA, hung, { timeoutMs: 300 }), ctxOf(userA), requestFor(key)));
    expect(code).toBe('agent_timeout');

    // The engine run is completed before the Agent starts, so the retry replays the run and only runs the Agent step.
    const runsBefore = await runCountFor(userA);
    const working = new ScriptedModel('scripted-retry', [requestStatsForAllCandidates, answerFromEvidence()]);
    const retry = await runScoutingWorkflow(depsFor(userA, working), ctxOf(userA), requestFor(key));
    expect(retry.status).toBe('validated');
    expect(retry.replayed).toBe(false);
    expect(working.calls).toBe(2);
    expect(await runCountFor(userA)).toBe(runsBefore);
    expect(await assessmentRowsFor(retry.runId)).toHaveLength(1);
  }, 120_000);

  it('cancels before any work when the caller has already aborted, without creating a run', async () => {
    const before = await runCountFor(userA);
    const controller = new AbortController();
    controller.abort();
    const model = new ScriptedModel('scripted-unused', [requestStatsForAllCandidates]);
    const code = await codeOf(
      runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-cancel-early-1'), { signal: controller.signal }),
    );
    expect(code).toBe('cancelled');
    expect(model.calls).toBe(0);
    expect(await runCountFor(userA)).toBe(before);
  }, 120_000);

  it('cancels during the Agent call and stores nothing as an assessment', async () => {
    const controller = new AbortController();
    const model = new ScriptedModel('scripted-hang', [hangUntilAborted]);
    const pending = runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-cancel-late-1'), {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 500);
    expect(await codeOf(pending)).toBe('cancelled');
  }, 120_000);
});

describe('MCP and principal handling', () => {
  it('treats a failed MCP tool result as unverified evidence, not as a value', async () => {
    // Asks for a player that is not in the snapshot: the tool errors, and the claim must still be refused.
    const model = new ScriptedModel('scripted-mcp-error', [
      spamToolCalls(1, { playerId: '00000000-0000-4000-8000-000000000003', snapshotId: snapshot.snapshot.id, metricKeys: ['x'] }),
      answerFromEvidence({ fabricateWithoutEvidence: true }),
    ]);
    const result = await runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-mcp-error-1'));

    expect(result.status).toBe('abstained');
    expect(result.reasons.map((r) => r.code)).toContain('evidence_unverified');
  }, 120_000);

  it('rejects a principal that does not exist, before any run is created', async () => {
    const ghost = { id: randomUUID() } as User;
    const model = new ScriptedModel('scripted-unused', [requestStatsForAllCandidates]);
    const code = await codeOf(runScoutingWorkflow(depsFor(ghost, model, { connectMcp: async () => { throw new Error('not reached'); } }), ctxOf(ghost), requestFor('wf-ghost-1')));
    expect(code).toBe('principal_not_found');
    expect(model.calls).toBe(0);
  });

  it('keeps runs owned: a second user with the same key gets their own run, never the first user\'s assessment', async () => {
    const modelA = new ScriptedModel('scripted-owner-a', [requestStatsForAllCandidates, answerFromEvidence()]);
    const first = await runScoutingWorkflow(depsFor(userA, modelA), ctxOf(userA), requestFor('wf-owner-1'));

    const modelB = new ScriptedModel('scripted-owner-b', [requestStatsForAllCandidates, answerFromEvidence()]);
    const second = await runScoutingWorkflow(depsFor(userB, modelB), ctxOf(userB), requestFor('wf-owner-1'));

    expect(second.runId).not.toBe(first.runId);
    expect(second.replayed).toBe(false);
    expect(modelB.calls).toBe(2);
  }, 120_000);

  it('rejects an invalid request before touching the database or the model', async () => {
    const model = new ScriptedModel('scripted-unused', [requestStatsForAllCandidates]);
    const code = await codeOf(runScoutingWorkflow(depsFor(userA, model), ctxOf(userA), requestFor('wf-invalid-1', { limit: 9 })));
    expect(code).toBe('request_invalid');
    expect(model.calls).toBe(0);
  });
});

describe('concurrency', () => {
  it('two simultaneous requests with the same key produce one run and one stored assessment', async () => {
    const key = 'wf-race-1';
    const modelOne = new ScriptedModel('scripted-race', [requestStatsForAllCandidates, answerFromEvidence()]);
    const modelTwo = new ScriptedModel('scripted-race', [requestStatsForAllCandidates, answerFromEvidence()]);
    const settled = await Promise.allSettled([
      runScoutingWorkflow(depsFor(userA, modelOne), ctxOf(userA), requestFor(key)),
      runScoutingWorkflow(depsFor(userA, modelTwo), ctxOf(userA), requestFor(key)),
    ]);

    const fulfilled = settled.filter((s): s is PromiseFulfilledResult<WorkflowResult> => s.status === 'fulfilled');
    const rejected = settled.filter((s): s is PromiseRejectedResult => s.status === 'rejected');
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(WorkflowError);
      expect((r.reason as WorkflowError).code).toBe('in_progress');
    }
    const runIds = new Set(fulfilled.map((f) => f.value.runId));
    expect(runIds.size).toBe(1);
    const rows = await assessmentRowsFor([...runIds][0]!);
    expect(rows).toHaveLength(1);
  }, 180_000);
});

/** Span status follows the business outcome (25B): ERROR only for technical failures, OK for every expected result. */
describe('workflow span status and business outcome', () => {
  function tracedRun(): { exporter: InMemorySpanExporter; provider: NodeTracerProvider; telemetry: NonNullable<ScoutingWorkflowDeps['telemetry']> } {
    const exporter = new InMemorySpanExporter();
    const provider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    provider.register();
    const tracer = provider.getTracer('workflow-status-test');
    return { exporter, provider, telemetry: { tracer, agentObserver: createOtelObserver({ tracer, captureMode: 'safe' }) } };
  }

  function rootOf(exporter: InMemorySpanExporter) {
    return exporter.getFinishedSpans().find((span) => span.name === 'scouting.workflow');
  }

  it('sets OK on a validated run and on the Agent run, with business outcome completed', async () => {
    const { exporter, provider, telemetry } = tracedRun();
    const model = new ScriptedModel('scripted-status-ok', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { telemetry }), ctxOf(userA), requestFor('wf-status-ok'));

    expect(result.businessOutcome).toBe('completed');
    const root = rootOf(exporter);
    expect(root?.status.code).toBe(SpanStatusCode.OK);
    expect(root?.attributes['workflow.business_outcome']).toBe('completed');
    const agentRoot = exporter.getFinishedSpans().find((span) => span.name.startsWith('agent.Scouting Workflow Agent'));
    expect(agentRoot?.status.code).toBe(SpanStatusCode.OK);
    await provider.shutdown();
  }, 120_000);

  it('keeps an expected abstention OK: no model call, business outcome abstained', async () => {
    const { exporter, provider, telemetry } = tracedRun();
    const disabled: RoleDefinition[] = ROLE_REGISTRY.map((role) =>
      role.id === 'advanced-playmaker' ? { ...role, status: 'disabled' as const } : role,
    );
    const model = new ScriptedModel('scripted-status-abstain', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { roles: disabled, telemetry }), ctxOf(userA), requestFor('wf-status-abstain'));

    expect(result.businessOutcome).toBe('abstained');
    expect(rootOf(exporter)?.status.code).toBe(SpanStatusCode.OK);
    await provider.shutdown();
  }, 120_000);

  it('marks a validator refusal OK but business outcome rejected, distinct from a failure', async () => {
    const { exporter, provider, telemetry } = tracedRun();
    const model = new ScriptedModel('scripted-status-reject', [requestStatsForAllCandidates, answerFromEvidence({ shiftValue: 999 })]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { telemetry }), ctxOf(userA), requestFor('wf-status-reject'));

    expect(result.status).toBe('abstained');
    expect(result.businessOutcome).toBe('rejected');
    const root = rootOf(exporter);
    expect(root?.status.code).toBe(SpanStatusCode.OK);
    expect(root?.attributes['workflow.business_outcome']).toBe('rejected');
    await provider.shutdown();
  }, 120_000);

  it('captures payloads in full mode (tool arguments and results, model text) and still exports no secret', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    provider.register();
    const tracer = provider.getTracer('workflow-full-capture-test');
    const telemetry = { tracer, agentObserver: createOtelObserver({ tracer, captureMode: 'full' }) };
    const model = new ScriptedModel('scripted-full-capture', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { telemetry }), ctxOf(userA), requestFor('wf-full-capture'));
    expect(result.businessOutcome).toBe('completed');

    const spans = exporter.getFinishedSpans();
    const toolSpan = spans.find((span) => typeof span.attributes['anvia.tool.args'] === 'string');
    expect(toolSpan, 'tool span with captured arguments').toBeDefined();
    expect(String(toolSpan?.attributes['anvia.tool.args'])).toContain('playerId');
    expect(spans.some((span) => typeof span.attributes['anvia.tool.result'] === 'string')).toBe(true);
    const exported = JSON.stringify(spans.map((span) => ({ attributes: span.attributes, events: span.events })));
    expect(exported).not.toMatch(/sk-[A-Za-z0-9]{8,}/);
    await provider.shutdown();
  }, 120_000);

  it('marks a technical failure ERROR with its stable code, and never reports it as completed', async () => {
    const { exporter, provider, telemetry } = tracedRun();
    const model = new ScriptedModel('scripted-status-fail', [requestStatsForAllCandidates, notJson]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { telemetry }), ctxOf(userA), requestFor('wf-status-fail'));

    expect(result.businessOutcome).toBe('failed');
    expect(result.reasons.map((r) => r.code)).toContain('agent_output_invalid');
    const root = rootOf(exporter);
    expect(root?.status.code).toBe(SpanStatusCode.ERROR);
    expect(root?.status.message).toBe('agent_output_invalid');
    expect(root?.attributes['workflow.business_outcome']).toBe('failed');
    await provider.shutdown();
  }, 120_000);

  it('records the failed output with a sanitized diagnosis and no output text in safe mode', async () => {
    const { exporter, provider, telemetry } = tracedRun();
    const model = new ScriptedModel('scripted-output-diag', [requestStatsForAllCandidates, notJson]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { telemetry }), ctxOf(userA), requestFor('wf-output-diag'));

    expect(result.businessOutcome).toBe('failed');
    const reason = result.reasons.find((r) => r.code === 'agent_output_invalid');
    expect(reason?.message).toContain('finish=stop');
    expect(reason?.message).toContain('tools=get_player_stats:ok=');
    const outputSpan = exporter.getFinishedSpans().find((span) => span.name === 'scouting.agent_output');
    expect(outputSpan?.status.code).toBe(SpanStatusCode.ERROR);
    expect(outputSpan?.attributes['anvia.finish_reason']).toBe('stop');
    expect(outputSpan?.attributes['anvia.usage.output_tokens']).toBeDefined();
    expect(outputSpan?.attributes['scouting.model_output.preview']).toBeUndefined();
    expect(JSON.stringify(outputSpan?.attributes)).not.toContain('here is my analysis');
    await provider.shutdown();
  }, 120_000);

  it('captures a redacted output preview in full mode, never the credential text', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    provider.register();
    const tracer = provider.getTracer('workflow-full-output-test');
    const telemetry = {
      tracer,
      agentObserver: createOtelObserver({ tracer, captureMode: 'full' }),
      captureMode: 'full' as const,
      redact: (value: unknown) => redactForCapture(value, []),
    };
    const leaky: ScriptStep = () => [{ type: 'text', text: 'not json, key sk-abcdefgh12345678 inside' }];
    const model = new ScriptedModel('scripted-output-full', [requestStatsForAllCandidates, leaky]);
    const result = await runScoutingWorkflow(depsFor(userA, model, { telemetry }), ctxOf(userA), requestFor('wf-output-full'));

    expect(result.businessOutcome).toBe('failed');
    const outputSpan = exporter.getFinishedSpans().find((span) => span.name === 'scouting.agent_output');
    const preview = String(outputSpan?.attributes['scouting.model_output.preview'] ?? '');
    expect(preview).toContain('[REDACTED]');
    expect(preview).not.toContain('sk-abcdefgh12345678');
    await provider.shutdown();
  }, 120_000);
});
