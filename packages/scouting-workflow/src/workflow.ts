import { randomUUID } from 'node:crypto';
import { AgentStructuredOutputError, type CompletionModel, type Message } from '@anvia/core';
import { SpanStatusCode } from '@opentelemetry/api';
import {
  claimAssessmentAttempt,
  findAssessmentForRun,
  findRunByIdempotencyKey,
  finalizeAssessmentAttempt,
  LeaseLostError,
  listRunCandidates,
  recoverOrphanedRuns,
  findRunById,
  releaseAssessmentAttempt,
  renewAssessmentLease,
  setAttemptTraceId,
  type Db,
  type ScoutingAssessment,
  type ScoutingAssessmentAttempt,
} from '@wonderscout/db';
import { KNOWLEDGE_BASE_VERSION, RagUnavailableError, type MethodologyRetriever, type RagPassage } from '@wonderscout/rag';
import { ROLE_REGISTRY, type RoleDefinition } from '@wonderscout/scouting-engine';
import {
  ENGINE_LEASE_MS,
  persistDiscoveryRun,
  requirePrincipal,
  runScouting,
  ScoutingServiceError,
  type PersistedRun,
  type ScoutingContext,
  type ScoutingRequest,
} from '@wonderscout/scouting-service';
import { buildAgentPrompt, buildDiscoveryAgentPrompt, createScoutingWorkflowAgent, type AssessmentKind } from './agent.js';
import { candidateRefFor, guardCandidateTools } from './candidate-refs.js';
import {
  AbstentionReasonSchema,
  DiscoveryAssessmentRequestSchema,
  VerifiedAssessmentSchema,
  WorkflowRequestSchema,
  type AbstentionReason,
  type AgentAssessment,
  type DiscoveryAssessmentRequest,
  type VerifiedAssessment,
  type WorkflowRequest,
} from './contracts.js';
import {
  discoveryMetricKeysFor,
  familyOfExactLabel,
  POSITION_METRIC_KEYS,
  type NinePositionFamily,
  type PopulationFacts,
} from '@wonderscout/shared';
import { WorkflowError, type WorkflowErrorCode } from './errors.js';
import type { McpConnection, McpConnector } from './mcp-connector.js';
import {
  MAX_TOOL_CALLS_PER_RUN,
  AgentRunFailedError,
  RunTimeoutError,
  ToolCallLimitExceededError,
  runAgentWithLimits,
  type ToolCallRecord,
} from './runtime.js';
import { describeStructuredFailure, recordModelTurns, turnAttributes, type ModelTurn } from './output-diagnostics.js';
import { extractToolInvocations } from './tool-evidence.js';
import {
  validateAgentAssessment,
  type EngineCandidate,
  type EngineMetricEvidence,
  type MethodologySource,
} from './validate.js';
import { setActiveAttributes, traced, type WorkflowTelemetry } from './telemetry.js';

export const DEFAULT_AGENT_TIMEOUT_MS = 120_000;
/**
 * Lease on one Agent-phase attempt. Only the owner of a live lease may store an assessment. A lease is renewed by the
 * heartbeat; if it expires (crash, stall), the next request takes the attempt over and the stale owner is refused.
 */
export const DEFAULT_ATTEMPT_LEASE_MS = 30_000;
/** Heartbeat interval. Well below the lease, so a single late beat does not lose the lease. */
export const DEFAULT_HEARTBEAT_MS = 10_000;
/** Model id recorded for assessments that never reached the model. */
export const NO_MODEL_ID = 'none';
/** Methodology passages shown to the Agent per run. */
export const RAG_TOP_K = 5;

export interface ScoutingWorkflowDeps {
  db: Db;
  model: CompletionModel;
  connectMcp: McpConnector;
  /** Role registry. Defaults to the engine registry; tests may inject variants. */
  roles?: readonly RoleDefinition[];
  /** Methodology retrieval (Qdrant in production; lexical offline). Required: the workflow never runs without it. */
  methodology: MethodologyRetriever;
  /** Methodology knowledge base version to retrieve from. Defaults to the packaged version. */
  knowledgeBaseVersion?: string;
  /** Optional Lens tracing. When absent the workflow runs without spans. */
  telemetry?: WorkflowTelemetry;
  timeoutMs?: number;
  maxTokens?: number;
  maxTurns?: number;
  /** Lease on the deterministic engine phase of a keyed run. Tests shorten it to exercise takeover. */
  engineLeaseMs?: number;
  /** Lease on one Agent-phase attempt. Tests shorten it to exercise expiry and takeover. */
  attemptLeaseMs?: number;
  /** Heartbeat interval that renews the attempt lease while the Agent runs. */
  heartbeatMs?: number;
  now?: () => Date;
}

export interface WorkflowOptions {
  /** Caller cancellation. Cancelled attempts are released, so the same key can be retried immediately. */
  signal?: AbortSignal;
  /**
   * Fires once the run row exists, before the Agent phase starts. It lets a caller answer with the run id while the
   * Agent keeps working. Not called when the request is rejected before the run is written.
   */
  onRunReady?: (runId: string) => void;
}

export type WorkflowResult = {
  runId: string;
  /** Engine outcome. Null when another request is still writing the engine phase, so no outcome is known yet. */
  engineOutcome: EngineRun['outcome'] | null;
  /**
   * `in_progress`: another request holds the run or the Agent attempt. Nothing was stored by this call and no model
   * was invoked by it; the caller retries with the same key.
   */
  status: 'validated' | 'abstained' | 'in_progress';
  /**
   * Business outcome, recorded on the workflow span apart from the public status: `completed` (validated), `abstained`
   * (expected: no usable evidence, or an abstention rule), `rejected` (the evidence validator refused the Agent output),
   * `failed` (technical: the Agent produced no final response), or `in_progress`.
   */
  businessOutcome: 'completed' | 'abstained' | 'rejected' | 'failed' | 'in_progress';
  /** True when a stored assessment was returned instead of running the Agent again. */
  replayed: boolean;
  assessment: VerifiedAssessment | null;
  reasons: AbstentionReason[];
  modelId: string;
  toolCallCount: number;
  /** Methodology KB version the cited passages came from. Separate from the scoring version on the run. */
  methodologyKbVersion: string | null;
  /** Attempt number that produced this result within its run; null when no attempt ran in this call. */
  attemptNumber: number | null;
  /** Trace id of the workflow span when tracing is enabled; use it to find this attempt in Lens. */
  traceId: string | null;
};

/** What the internal steps produce. The trace id is added once, by the public entry point. */
type WorkflowOutcome = Omit<WorkflowResult, 'traceId'>;

/**
 * The one agentic workflow: request validation, deterministic scouting, read-only MCP evidence, Agent interpretation,
 * evidence validation, and persistence. The model never decides ranking, scores, or eligibility. Every result is
 * stored once per run, either as a validated assessment or as an abstention with stable reason codes, and only by the
 * owner of the live attempt lease.
 */
export async function runScoutingWorkflow(
  deps: ScoutingWorkflowDeps,
  ctx: ScoutingContext,
  input: unknown,
  options: WorkflowOptions = {},
): Promise<WorkflowResult> {
  return withWorkflowSpan(deps, (parent) => runWorkflow(deps, ctx, input, options, parent));
}

/**
 * Discovery-based AI assessment (Prompt 24C). Persists a position-first discovery run (no role, null fit scores), then
 * runs the same Agent, validation and owner-checked storage as a tactical run, with discovery instructions. The run is
 * new on every call. Real provider data needs the `assessment` read capability on the MCP connector this caller passes.
 */
export async function runDiscoveryAssessment(
  deps: ScoutingWorkflowDeps,
  ctx: ScoutingContext,
  input: unknown,
  options: WorkflowOptions = {},
): Promise<WorkflowResult> {
  return withWorkflowSpan(deps, (parent) => runDiscoveryWorkflow(deps, ctx, input, options, parent));
}

/** Opens the `scouting.workflow` span when tracing is on, and maps the outcome to the public result. */
async function withWorkflowSpan(
  deps: ScoutingWorkflowDeps,
  run: (parent: TraceParent | null) => Promise<WorkflowOutcome>,
): Promise<WorkflowResult> {
  const tracer = deps.telemetry?.tracer;
  if (tracer === undefined) return { ...(await run(null)), traceId: null };
  return tracer.startActiveSpan('scouting.workflow', async (span) => {
    try {
      const { traceId, spanId } = span.spanContext();
      const result = await run({ traceId, spanId });
      span.setAttributes({
        'workflow.status': result.status,
        'workflow.business_outcome': result.businessOutcome,
        'workflow.replayed': result.replayed,
        'workflow.reason_codes': result.reasons.map((r) => r.code),
        'run.id': result.runId,
      });
      if (result.engineOutcome !== null) span.setAttribute('workflow.engine_outcome', result.engineOutcome);
      if (result.attemptNumber !== null) span.setAttribute('workflow.attempt_number', result.attemptNumber);
      // ERROR only for a technical failure. Expected abstentions, validator refusals and in-progress conflicts are OK.
      if (result.businessOutcome === 'failed') {
        span.setStatus({ code: SpanStatusCode.ERROR, message: result.reasons[0]?.code ?? 'agent_failed' });
      } else {
        span.setStatus({ code: SpanStatusCode.OK });
      }
      return { ...result, traceId };
    } catch (error) {
      // Only the stable code is recorded, never the message, so no request or model text reaches the trace.
      span.setStatus({ code: SpanStatusCode.ERROR, message: failureCode(error) });
      throw error;
    } finally {
      span.end();
    }
  });
}

/** Ids of the `scouting.workflow` span. The Agent run is parented to it explicitly, so one attempt is one trace. */
type TraceParent = { traceId: string; spanId: string };

/**
 * Methodology a discovery Agent may read (Prompt 25E-C): how to read position-based evidence and the metric definitions.
 * Role documents and the role-fit (tactical scoring) methodology are excluded, so discovery never retrieves fit scoring.
 */
const DISCOVERY_METHODOLOGY_DOCUMENTS: readonly string[] = ['metric-glossary', 'evidence-confidence-rules', 'season-coverage-limitations'];

/** Engine-recorded note on measures that the OpenPlay data has but that are not validated, so they were never requested. */
const UNVALIDATED_MEASURES_LINE =
  'Measures not yet validated against provider data (through balls and big chances created) were not requested.';

/** Engine-recorded note for a position family that has no validated performance measure. */
const NO_VALIDATED_MEASURE_NOUN: Partial<Record<NinePositionFamily, string>> = { GK: 'goalkeeper', CB: 'centre-back' };

async function runDiscoveryWorkflow(
  deps: ScoutingWorkflowDeps,
  ctx: ScoutingContext,
  input: unknown,
  options: WorkflowOptions,
  parent: TraceParent | null,
): Promise<WorkflowOutcome> {
  const request = parseDiscoveryRequest(input);
  const signal = options.signal;
  throwIfCancelled(signal);

  await guard(() => requirePrincipal(deps.db, ctx));
  await recoverOrphanedRuns(deps.db, { userId: ctx.userId, recoveredAt: (deps.now ?? (() => new Date()))() });

  throwIfCancelled(signal);
  // Each discovery call creates its own run: there is no idempotency key, so there is nothing to replay.
  const persisted = await traced(deps, 'scouting.discovery', { 'discovery.family_count': request.discovery.families.length }, () =>
    guard(() =>
      persistDiscoveryRun(deps.db, ctx, request.discovery, deps.knowledgeBaseVersion ?? KNOWLEDGE_BASE_VERSION),
    ),
  );
  options.onRunReady?.(persisted.runId);
  setActiveAttributes({ 'run.id': persisted.runId, 'run.engine_outcome': persisted.outcome });

  const ownerToken = randomUUID();
  const claim = await claimAssessmentAttempt(deps.db, {
    runId: persisted.runId,
    ownerToken,
    leaseMs: deps.attemptLeaseMs ?? DEFAULT_ATTEMPT_LEASE_MS,
  });
  if (claim.kind === 'stored') return resultFromStored(persisted, claim.assessment, true, null);
  if (claim.kind === 'busy') return inProgress(persisted.runId, persisted.outcome, null);

  const population: PopulationFacts = {
    exclusions: persisted.discovery.exclusions,
    abstentions: persisted.discovery.abstentions,
  };
  return runAttempt(deps, persisted, claim.attempt, ownerToken, { parent, signal }, (writer) =>
    executeDiscoveryAttempt(deps, writer, persisted, request, { parent, signal, population }),
  );
}

async function runWorkflow(
  deps: ScoutingWorkflowDeps,
  ctx: ScoutingContext,
  input: unknown,
  options: WorkflowOptions,
  parent: TraceParent | null,
): Promise<WorkflowOutcome> {
  const request = parseRequest(input);
  const signal = options.signal;
  const roles = deps.roles ?? ROLE_REGISTRY;
  throwIfCancelled(signal);

  await guard(() => requirePrincipal(deps.db, ctx));

  // Lease-based recovery, scoped to the acting user: only created runs with no live lease are failed.
  await recoverOrphanedRuns(deps.db, { userId: ctx.userId, recoveredAt: (deps.now ?? (() => new Date()))() });

  throwIfCancelled(signal);
  let persisted: EngineRun;
  try {
    persisted = await traced(deps, 'scouting.engine', { 'role.id': request.roleId }, () =>
      guard(() =>
        runScouting(deps.db, ctx, toScoutingRequest(request, parent?.traceId ?? null), {
          roles,
          leaseMs: deps.engineLeaseMs ?? ENGINE_LEASE_MS,
        }),
      ),
    );
  } catch (error) {
    // Another request holds the engine lease. Report the run as in progress; no assessment is attempted.
    if (error instanceof WorkflowError && error.code === 'in_progress') {
      const run = await findRunByIdempotencyKey(deps.db, { userId: ctx.userId, idempotencyKey: request.idempotencyKey });
      if (run === undefined) throw error;
      setActiveAttributes({ 'run.id': run.id, 'workflow.status': 'in_progress' });
      options.onRunReady?.(run.id);
      return inProgress(run.id, null, null);
    }
    throw error;
  }
  options.onRunReady?.(persisted.runId);
  setActiveAttributes({ 'run.id': persisted.runId, 'run.engine_outcome': persisted.outcome });

  // Fast path: a stored assessment is replayed without claiming anything.
  const stored = await findAssessmentForRun(deps.db, persisted.runId);
  if (stored !== undefined) return resultFromStored(persisted, stored, true, null);

  // Single-flight: only one request at a time may run the Agent for this run. Everything below that writes an
  // assessment runs under this attempt's lease.
  const ownerToken = randomUUID();
  const claim = await claimAssessmentAttempt(deps.db, {
    runId: persisted.runId,
    ownerToken,
    leaseMs: deps.attemptLeaseMs ?? DEFAULT_ATTEMPT_LEASE_MS,
  });
  if (claim.kind === 'stored') return resultFromStored(persisted, claim.assessment, true, null);
  if (claim.kind === 'busy') return inProgress(persisted.runId, persisted.outcome, null);

  return runAttempt(deps, persisted, claim.attempt, ownerToken, { parent, signal }, (writer) =>
    executeAttempt(deps, writer, persisted, request, { roles, parent, signal }),
  );
}

/** The engine phase's run identity and outcome. Both tactical and discovery runs provide it. */
type EngineRun = Pick<PersistedRun, 'runId' | 'outcome'>;

/** Everything one attempt needs to write its result: the attempt, its owner token, and its heartbeat lease. */
interface AttemptWriter {
  db: Db;
  attemptId: string;
  attemptNumber: number;
  ownerToken: string;
  lease: HeartbeatLease;
}

/**
 * Runs one claimed attempt. The heartbeat renews the lease while the work runs. Any error, timeout, or cancellation
 * releases the attempt so a retry can claim it at once; a lost lease never releases anything, because the new owner
 * already holds it. Results are stored only through the owner-checked finalize.
 */
async function runAttempt(
  deps: ScoutingWorkflowDeps,
  persisted: EngineRun,
  attempt: ScoutingAssessmentAttempt,
  ownerToken: string,
  context: { parent: TraceParent | null; signal: AbortSignal | undefined },
  execute: (writer: AttemptWriter) => Promise<WorkflowOutcome>,
): Promise<WorkflowOutcome> {
  const lease = startHeartbeat(deps.db, {
    attemptId: attempt.id,
    ownerToken,
    leaseMs: deps.attemptLeaseMs ?? DEFAULT_ATTEMPT_LEASE_MS,
    heartbeatMs: deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS,
  });
  const writer: AttemptWriter = { db: deps.db, attemptId: attempt.id, attemptNumber: attempt.attemptNumber, ownerToken, lease };
  try {
    setActiveAttributes({ 'workflow.attempt_number': attempt.attemptNumber, 'workflow.attempt_id': attempt.id });
    if (context.parent !== null) {
      await setAttemptTraceId(deps.db, { attemptId: attempt.id, ownerToken, traceId: context.parent.traceId });
    }
    return await execute(writer);
  } catch (error) {
    await releaseAssessmentAttempt(deps.db, { attemptId: attempt.id, ownerToken }).catch(() => undefined);
    throw error;
  } finally {
    lease.stop();
  }
}

async function executeAttempt(
  deps: ScoutingWorkflowDeps,
  writer: AttemptWriter,
  persisted: EngineRun,
  request: WorkflowRequest,
  context: { roles: readonly RoleDefinition[]; parent: TraceParent | null; signal: AbortSignal | undefined },
): Promise<WorkflowOutcome> {
  const { roles, parent, signal } = context;

  // Pre-Agent abstentions: deterministic, so no model call.
  if (persisted.outcome !== 'candidates_found') {
    return persistAbstention(writer, persisted, {
      status: 'abstained',
      modelId: NO_MODEL_ID,
      toolCallCount: 0,
      reasons: [outcomeReason(persisted.outcome)],
    });
  }

  const role = roles.find((r) => r.id === request.roleId);
  const candidates = await listRunCandidates(deps.db, persisted.runId);
  if (role === undefined || candidates.length === 0) {
    return persistAbstention(writer, persisted, {
      status: 'abstained',
      modelId: NO_MODEL_ID,
      toolCallCount: 0,
      reasons: [{ code: 'missing_data', message: 'the engine returned no candidates to interpret' }],
    });
  }

  const roleKeys = new Set(role.requiredMetrics.map((m) => m.key));
  // Age is not stored per candidate row. It is the engine's value in the persisted run result, read back unchanged.
  const ages = engineAgesOf((await findRunById(deps.db, persisted.runId))?.result);
  const engineCandidates: EngineCandidate[] = candidates.map((c) => ({
    playerId: c.playerId,
    rank: c.rank,
    fitScore: c.fitScore,
    allowedMetricKeys: roleKeys,
    age: ages.get(c.playerId),
    metricEvidence: metricEvidenceOf(c.evidence),
  }));

  throwIfCancelled(signal);
  if (writer.lease.lost()) return lostLease(writer, persisted);
  const metricKeys = [...roleKeys].sort();
  // Methodology is retrieved before the Agent. Retrieval failure throws; the attempt is released, so a retry resumes here.
  const passages = await traced(deps, 'scouting.retrieval', { 'rag.top_k': RAG_TOP_K, 'rag.role_id': request.roleId }, () =>
    retrieveMethodology(deps, request, role, metricKeys),
  );
  const requestedKbVersion = deps.knowledgeBaseVersion ?? KNOWLEDGE_BASE_VERSION;
  setActiveAttributes({
    'rag.passage_count': passages.length,
    'rag.chunk_ids': passages.map((p) => p.chunkId),
    'rag.knowledge_base_version': deps.knowledgeBaseVersion ?? KNOWLEDGE_BASE_VERSION,
  });
  if (passages.length === 0) {
    return persistAbstention(writer, persisted, {
      status: 'abstained',
      modelId: NO_MODEL_ID,
      toolCallCount: 0,
      methodologyKbVersion: requestedKbVersion,
      reasons: [{ code: 'missing_methodology', message: 'the knowledge base has no active methodology for this role' }],
    });
  }

  // Fail closed: every passage must come from the requested knowledge base version. Otherwise the run abstains and
  // persists no methodology version, because the retrieved knowledge does not match the version we would claim.
  if (passages.some((p) => p.knowledgeBaseVersion !== requestedKbVersion)) {
    return persistAbstention(writer, persisted, {
      status: 'abstained',
      modelId: NO_MODEL_ID,
      toolCallCount: 0,
      methodologyKbVersion: null,
      reasons: [{ code: 'methodology_unverified', message: 'retrieved methodology does not match the requested knowledge base version' }],
    });
  }

  throwIfCancelled(signal);
  const prompt = buildAgentPrompt({
    brief: request.brief,
    snapshotId: request.snapshotId,
    roleId: request.roleId,
    metricKeys,
    candidates: engineCandidates.map((c) => ({ playerId: c.playerId, rank: c.rank, fitScore: c.fitScore })),
    methodology: passages.map(toPromptPassage),
  });
  return assessWithAgent(deps, writer, persisted, {
    kind: 'tactical',
    prompt,
    snapshotId: request.snapshotId,
    engineCandidates,
    methodology: passages,
    knowledgeBaseVersion: requestedKbVersion,
    signal,
    parent,
  });
}

/** Discovery attempt: the same gates as a tactical attempt, but no role, no fit scores and only `minutes` as a metric. */
async function executeDiscoveryAttempt(
  deps: ScoutingWorkflowDeps,
  writer: AttemptWriter,
  persisted: EngineRun,
  request: DiscoveryAssessmentRequest,
  context: { parent: TraceParent | null; signal: AbortSignal | undefined; population: PopulationFacts },
): Promise<WorkflowOutcome> {
  const { parent, signal, population } = context;
  if (persisted.outcome !== 'candidates_found') {
    return persistAbstention(writer, persisted, {
      status: 'abstained',
      modelId: NO_MODEL_ID,
      toolCallCount: 0,
      reasons: [outcomeReason(persisted.outcome)],
    });
  }

  const stored = (await listRunCandidates(deps.db, persisted.runId)).slice().sort((a, b) => a.rank - b.rank);
  if (stored.length === 0) {
    return persistAbstention(writer, persisted, {
      status: 'abstained',
      modelId: NO_MODEL_ID,
      toolCallCount: 0,
      reasons: [{ code: 'missing_data', message: 'the engine returned no candidates to interpret' }],
    });
  }
  // The Agent makes one tool call per candidate, so it describes at most the requested count (3 or 5, default 3) and never
  // more than the tool budget, in engine rank order. Every candidate stays stored on the run; only the described subset
  // is assessed.
  const describedCount = Math.min(request.candidateLimit, MAX_TOOL_CALLS_PER_RUN);
  const candidates = stored.slice(0, describedCount);
  // Discovery candidates carry no fit score; the database refuses one. Age comes from the stored coverage.
  // Each candidate gets the validated measures for its own position family (Prompt 25E-C). The validator then refuses
  // any claim outside that candidate's list.
  const metricKeysByPlayer = new Map(
    candidates.map((c) => [c.playerId, discoveryMetricKeysFor(familyOfExactLabel(positionOf(c.coverage)))]),
  );
  const engineCandidates: EngineCandidate[] = candidates.map((c) => ({
    playerId: c.playerId,
    rank: c.rank,
    fitScore: null,
    allowedMetricKeys: new Set<string>(metricKeysByPlayer.get(c.playerId) ?? []),
    age: discoveryAgeOf(c.coverage),
  }));
  const requestedKeys = [...new Set([...metricKeysByPlayer.values()].flat())].sort();
  const engineLimitations = discoveryEngineLimitations(candidates.map((c) => positionOf(c.coverage)));

  throwIfCancelled(signal);
  if (writer.lease.lost()) return lostLease(writer, persisted);
  const passages = await traced(deps, 'scouting.retrieval', { 'rag.top_k': RAG_TOP_K }, () =>
    retrieveDiscoveryMethodology(deps, request, requestedKeys),
  );
  const requestedKbVersion = deps.knowledgeBaseVersion ?? KNOWLEDGE_BASE_VERSION;
  setActiveAttributes({
    'rag.passage_count': passages.length,
    'rag.chunk_ids': passages.map((p) => p.chunkId),
    'rag.knowledge_base_version': requestedKbVersion,
  });
  if (passages.length === 0) {
    return persistAbstention(writer, persisted, {
      status: 'abstained',
      modelId: NO_MODEL_ID,
      toolCallCount: 0,
      methodologyKbVersion: requestedKbVersion,
      reasons: [{ code: 'missing_methodology', message: 'the knowledge base has no active methodology for discovery' }],
    });
  }
  if (passages.some((p) => p.knowledgeBaseVersion !== requestedKbVersion)) {
    return persistAbstention(writer, persisted, {
      status: 'abstained',
      modelId: NO_MODEL_ID,
      toolCallCount: 0,
      methodologyKbVersion: null,
      reasons: [{ code: 'methodology_unverified', message: 'retrieved methodology does not match the requested knowledge base version' }],
    });
  }

  throwIfCancelled(signal);
  const prompt = buildDiscoveryAgentPrompt({
    brief: request.brief,
    snapshotId: request.discovery.snapshotId,
    season: request.discovery.season,
    families: request.discovery.families,
    candidates: engineCandidates.map((c) => ({
      playerId: c.playerId,
      rank: c.rank,
      candidateRef: candidateRefFor(c.rank),
      metricKeys: metricKeysByPlayer.get(c.playerId) ?? [],
    })),
    methodology: passages.map(toPromptPassage),
  });
  return assessWithAgent(deps, writer, persisted, {
    kind: 'discovery',
    prompt,
    snapshotId: request.discovery.snapshotId,
    engineCandidates,
    methodology: passages,
    knowledgeBaseVersion: requestedKbVersion,
    signal,
    parent,
    population,
    engineLimitations,
  });
}

async function retrieveDiscoveryMethodology(
  deps: ScoutingWorkflowDeps,
  request: DiscoveryAssessmentRequest,
  metricKeys: readonly string[],
): Promise<RagPassage[]> {
  try {
    return await deps.methodology.retrieve({
      // Families and metric keys describe the lookup. No role: discovery is position-first. The brief is only a query term.
      // "minutes" and "limitations" keep the query matching the evidence-reading documents for every position.
      query: `${request.discovery.families.join(' ')}. minutes limitations ${metricKeys.join(' ')}. ${request.brief}`,
      season: request.discovery.season,
      knowledgeBaseVersion: deps.knowledgeBaseVersion ?? KNOWLEDGE_BASE_VERSION,
      topK: RAG_TOP_K,
      documentIds: DISCOVERY_METHODOLOGY_DOCUMENTS,
    });
  } catch (error) {
    if (error instanceof RagUnavailableError) {
      throw new WorkflowError('rag_unavailable', 'methodology retrieval is unavailable; retry later');
    }
    throw error;
  }
}

async function retrieveMethodology(
  deps: ScoutingWorkflowDeps,
  request: WorkflowRequest,
  role: RoleDefinition,
  metricKeys: readonly string[],
): Promise<RagPassage[]> {
  try {
    return await deps.methodology.retrieve({
      // Role label and engine metric keys describe what to look up. The brief is user text and is only a query term.
      query: `${role.label}. ${metricKeys.join(' ')}. ${request.brief}`,
      roleId: request.roleId,
      season: request.season,
      knowledgeBaseVersion: deps.knowledgeBaseVersion ?? KNOWLEDGE_BASE_VERSION,
      topK: RAG_TOP_K,
    });
  } catch (error) {
    if (error instanceof RagUnavailableError) {
      throw new WorkflowError('rag_unavailable', 'methodology retrieval is unavailable; retry later');
    }
    throw error;
  }
}

type AgentStep = {
  kind: AssessmentKind;
  /** The Agent prompt, built by the caller from engine output only. */
  prompt: string;
  snapshotId: string;
  engineCandidates: EngineCandidate[];
  /** Engine facts about the whole discovered population, checked against the Agent's limitations. Discovery only. */
  population?: PopulationFacts;
  /** Engine-recorded limitations for this assessment, placed before the Agent's own. Discovery only. */
  engineLimitations?: readonly string[];
  methodology: RagPassage[];
  /** The knowledge base version every passage was verified against; persisted with the assessment. */
  knowledgeBaseVersion: string;
  signal: AbortSignal | undefined;
  parent: TraceParent | null;
};

async function assessWithAgent(
  deps: ScoutingWorkflowDeps,
  writer: AttemptWriter,
  persisted: EngineRun,
  step: AgentStep,
): Promise<WorkflowOutcome> {
  const connection = await connectMcp(deps.connectMcp, step.signal);
  try {
    const telemetry = deps.telemetry;
    // Every model turn is recorded before the Agent validates it, so a failed output keeps its finish reason and usage.
    const recorder = recordModelTurns(deps.model);
    const candidateIds = new Set(step.engineCandidates.map((c) => c.playerId));
    const diagnosis: FailureDiagnosis = { recorder, candidateIds, telemetry };
    const agent = createScoutingWorkflowAgent(recorder.model, {
      // Discovery tool calls resolve candidate references to canonical ids here, before the MCP server (Prompt 25D).
      mcpServers: step.kind === 'discovery' ? guardCandidateTools(connection.servers, step.engineCandidates) : connection.servers,
      ...(deps.maxTokens === undefined ? {} : { maxTokens: deps.maxTokens }),
      ...(deps.maxTurns === undefined ? {} : { maxTurns: deps.maxTurns }),
      ...(telemetry === undefined ? {} : { observability: { observers: { lens: telemetry.agentObserver }, primaryTrace: 'lens' } }),
    });
    // The Agent stops if the caller cancels OR the lease is lost (a newer owner holds the attempt).
    const agentSignal = step.signal === undefined ? writer.lease.signal : AbortSignal.any([step.signal, writer.lease.signal]);
    let run: { outcome: unknown; toolCalls: readonly ToolCallRecord[] };
    try {
      run = await runAgentWithLimits(
        agent,
        {
          prompt: step.prompt,
          ...(step.parent === null ? {} : { trace: { traceId: step.parent.traceId, parentObservationId: step.parent.spanId } }),
        },
        {
          timeoutMs: deps.timeoutMs ?? DEFAULT_AGENT_TIMEOUT_MS,
          maxToolCalls: MAX_TOOL_CALLS_PER_RUN,
          abortSignal: agentSignal,
        },
      );
    } catch (error) {
      // Awaited so a rejection is observed inside this try, before the finally closes the MCP connection.
      return await handleAgentFailure(writer, persisted, deps.model.modelId, step.knowledgeBaseVersion, step.signal, error, diagnosis);
    }

    const outcome = run.outcome as {
      type: string;
      output?: AgentAssessment;
      messages?: Message[];
      finishReason?: string;
      providerFinishReason?: string;
    };
    // Recorded for diagnosis only: a finish reason of "length" means the output token budget was reached. Output text
    // is recorded only in full capture mode, and only after redaction (see outputPreviewAttributes).
    await traced(
      deps,
      'scouting.agent_finish',
      {
        'anvia.finish_reason': outcome.finishReason ?? 'unknown',
        'anvia.provider_finish_reason': outcome.providerFinishReason ?? 'unknown',
        ...turnAttributes(recorder.last(), candidateIds),
        ...outputPreviewAttributes(recorder.last(), telemetry),
      },
      async () => undefined,
    );
    const toolCallCount = run.toolCalls.filter((c) => c.status === 'allowed').length;
    if (outcome.type !== 'response' || outcome.output === undefined || outcome.messages === undefined) {
      return persistAbstention(writer, persisted, {
        status: 'failed',
        modelId: deps.model.modelId,
        toolCallCount,
        methodologyKbVersion: step.knowledgeBaseVersion,
        reasons: [{ code: 'agent_output_invalid', message: 'the Agent did not produce a final response' }],
      });
    }

    const validation = await traced(deps, 'scouting.validation', {}, async () =>
      validateAgentAssessment({
        assessment: outcome.output as AgentAssessment,
        snapshotId: step.snapshotId,
        engineCandidates: step.engineCandidates,
        invocations: extractToolInvocations(outcome.messages ?? []),
        methodology: step.methodology.map(toMethodologySource),
        ...(step.population === undefined ? {} : { population: step.population }),
        ...(step.engineLimitations === undefined ? {} : { engineLimitations: step.engineLimitations }),
      }),
    );
    if (!validation.ok) {
      return persistAbstention(writer, persisted, {
        status: 'abstained',
        modelId: deps.model.modelId,
        toolCallCount,
        methodologyKbVersion: step.knowledgeBaseVersion,
        reasons: validation.reasons,
        refusedByValidation: true,
      });
    }
    if (validation.assessment.verdict === 'insufficient_evidence') {
      return persistAbstention(writer, persisted, {
        status: 'abstained',
        modelId: deps.model.modelId,
        toolCallCount,
        methodologyKbVersion: step.knowledgeBaseVersion,
        reasons: [{ code: 'insufficient_evidence', message: 'the Agent found no candidate with usable tool evidence' }],
      });
    }
    return persistAssessment(writer, persisted, {
      status: 'validated',
      modelId: deps.model.modelId,
      toolCallCount,
      methodologyKbVersion: step.knowledgeBaseVersion,
      assessment: validation.assessment,
    });
  } finally {
    await connection.close().catch(() => undefined);
  }
}

function toMethodologySource(p: RagPassage): MethodologySource {
  return {
    chunkId: p.chunkId,
    documentId: p.documentId,
    documentVersion: p.documentVersion,
    heading: p.heading,
    sourceUrls: p.sourceUrls,
    usageRights: p.usageRights,
  };
}

/** The engine's age per player, from the persisted run result. Malformed entries are skipped. */
function engineAgesOf(result: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const list = (result as { run?: { candidates?: unknown } } | null | undefined)?.run?.candidates;
  if (!Array.isArray(list)) return out;
  for (const entry of list as { playerId?: unknown; age?: unknown }[]) {
    if (typeof entry?.playerId === 'string' && typeof entry.age === 'number') out.set(entry.playerId, entry.age);
  }
  return out;
}

/**
 * Reads the engine's stored evidence per metric: how it was normalised and the value comparable across players. Unknown
 * or malformed entries are skipped, so a missing entry means that metric cannot be compared or checked.
 */
function metricEvidenceOf(evidence: unknown): Map<string, EngineMetricEvidence> {
  const map = new Map<string, EngineMetricEvidence>();
  if (!Array.isArray(evidence)) return map;
  for (const entry of evidence) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { metricKey, normalization, normalizedValue } = entry as {
      metricKey?: unknown;
      normalization?: unknown;
      normalizedValue?: unknown;
    };
    if (typeof metricKey !== 'string' || typeof normalizedValue !== 'number') continue;
    if (normalization !== 'per90' && normalization !== 'rate_passthrough') continue;
    map.set(metricKey, { normalization, normalizedValue });
  }
  return map;
}

/** Stable failure code for span status: a workflow code, or the error class name. Never the message. */
function failureCode(error: unknown): string {
  if (error instanceof WorkflowError) return error.code;
  return error instanceof Error ? error.name : 'unknown';
}

/**
 * Maps an Agent failure to a workflow outcome. Deterministic failures (tool budget exceeded, invalid structured
 * output) are stored, so they are never silently retried into a different answer. Timeouts, cancellations, and
 * transport errors throw; the attempt is released, so the caller can retry at once.
 */
/** What the workflow knows about a run's model turns, used to describe a failure without any player id or output text. */
type FailureDiagnosis = {
  recorder: ReturnType<typeof recordModelTurns>;
  candidateIds: ReadonlySet<string>;
  telemetry: WorkflowTelemetry | undefined;
};

/**
 * Span attributes for the output preview. Only in full capture mode, and only after the telemetry redaction. Safe mode
 * records lengths, finish reasons and usage, never text.
 */
function outputPreviewAttributes(turn: ModelTurn | undefined, telemetry: WorkflowTelemetry | undefined): Record<string, string> {
  if (turn === undefined || telemetry?.captureMode !== 'full' || telemetry.redact === undefined) return {};
  const preview = turn.outputText.slice(0, OUTPUT_PREVIEW_CHARS);
  return { 'scouting.model_output.preview': String(telemetry.redact(preview)) };
}

const OUTPUT_PREVIEW_CHARS = 2000;

/**
 * Records the failed model output as a child span of the workflow span. The span is ERROR, because the output was a
 * technical failure. It carries the structured diagnosis, the usage and the output length, and in full mode the
 * redacted preview. Nothing here changes the stored outcome.
 */
async function recordOutputFailureSpan(
  diagnosis: FailureDiagnosis,
  description: string,
  turn: ModelTurn | undefined,
): Promise<void> {
  const tracer = diagnosis.telemetry?.tracer;
  if (tracer === undefined) return;
  await tracer.startActiveSpan(
    'scouting.agent_output',
    {
      attributes: {
        'scouting.output.diagnosis': description,
        ...turnAttributes(turn, diagnosis.candidateIds),
        ...outputPreviewAttributes(turn, diagnosis.telemetry),
      },
    },
    async (span) => {
      span.setStatus({ code: SpanStatusCode.ERROR, message: 'agent_output_invalid' });
      span.end();
    },
  );
}

async function handleAgentFailure(
  writer: AttemptWriter,
  persisted: EngineRun,
  modelId: string,
  methodologyKbVersion: string,
  signal: AbortSignal | undefined,
  error: unknown,
  diagnosis: FailureDiagnosis,
): Promise<WorkflowOutcome> {
  if (signal?.aborted) throw new WorkflowError('cancelled', 'workflow was cancelled while the Agent was running');
  // The lease was lost (a newer owner holds the attempt): the abort came from us. Store nothing.
  if (writer.lease.lost()) return lostLease(writer, persisted);
  if (error instanceof RunTimeoutError) {
    throw new WorkflowError('agent_timeout', `the Agent did not finish within ${error.timeoutMs} ms`);
  }
  if (error instanceof ToolCallLimitExceededError) {
    return persistAbstention(writer, persisted, {
      status: 'failed',
      modelId,
      toolCallCount: error.limit,
      methodologyKbVersion,
      reasons: [{ code: 'tool_call_limit_exceeded', message: error.message }],
    });
  }
  if (error instanceof AgentRunFailedError) {
    const allowed = error.toolCalls.filter((c) => c.status === 'allowed').length;
    if (error.cause instanceof AgentStructuredOutputError) {
      const turn = diagnosis.recorder.last();
      const description = describeStructuredFailure(error.cause, turn, diagnosis.candidateIds);
      await recordOutputFailureSpan(diagnosis, description, turn);
      return persistAbstention(writer, persisted, {
        status: 'failed',
        modelId,
        toolCallCount: allowed,
        methodologyKbVersion,
        reasons: [
          {
            code: 'agent_output_invalid',
            message: `the Agent output did not match the assessment contract (${description})`,
          },
        ],
      });
    }
  }
  throw new WorkflowError('agent_unavailable', 'the Agent could not complete the run; retry later');
}

/**
 * Stores a validated assessment under the attempt's owner check. If the lease was lost, nothing is written and the
 * result is whatever the current owner stored (or in progress).
 */
async function persistAssessment(
  writer: AttemptWriter,
  persisted: EngineRun,
  input: {
    status: 'validated';
    modelId: string;
    toolCallCount: number;
    methodologyKbVersion: string;
    assessment: VerifiedAssessment;
  },
): Promise<WorkflowOutcome> {
  setActiveAttributes({
    'workflow.model_id': input.modelId,
    'workflow.tool_call_count': input.toolCallCount,
    'workflow.methodology_chunk_ids': input.assessment.methodologyRefs.map((r) => r.chunkId),
    'workflow.methodology_ref_count': input.assessment.methodologyRefs.length,
    'workflow.candidate_count': input.assessment.candidates.length,
  });
  return storeFinal(writer, persisted, {
    status: input.status,
    modelId: input.modelId,
    toolCallCount: input.toolCallCount,
    methodologyKbVersion: input.methodologyKbVersion,
    assessment: input.assessment,
    reasons: [],
  });
}

async function persistAbstention(
  writer: AttemptWriter,
  persisted: EngineRun,
  input: {
    status: 'abstained' | 'failed';
    modelId: string;
    toolCallCount: number;
    /** Null when no methodology was retrieved (or retrieval did not match the requested version). */
    methodologyKbVersion?: string | null;
    reasons: AbstentionReason[];
    /** True when the evidence validator refused the Agent output (reported as `rejected`). */
    refusedByValidation?: boolean;
  },
): Promise<WorkflowOutcome> {
  setActiveAttributes({
    'workflow.model_id': input.modelId,
    'workflow.tool_call_count': input.toolCallCount,
    'workflow.reason_codes': input.reasons.map((r) => r.code),
  });
  return storeFinal(writer, persisted, {
    status: input.status,
    modelId: input.modelId,
    toolCallCount: input.toolCallCount,
    methodologyKbVersion: input.methodologyKbVersion ?? null,
    assessment: null,
    reasons: input.reasons,
  }, input.refusedByValidation ?? false);
}

/** The single write path for every assessment: owner-checked, atomic with completing the attempt. */
async function storeFinal(
  writer: AttemptWriter,
  persisted: EngineRun,
  row: {
    status: 'validated' | 'abstained' | 'failed';
    modelId: string;
    toolCallCount: number;
    methodologyKbVersion: string | null;
    assessment: VerifiedAssessment | null;
    reasons: AbstentionReason[];
  },
  refusedByValidation = false,
): Promise<WorkflowOutcome> {
  try {
    const stored = await finalizeAssessmentAttempt(writer.db, {
      attemptId: writer.attemptId,
      ownerToken: writer.ownerToken,
      assessment: { runId: persisted.runId, ...row },
    });
    return resultFromStored(persisted, stored, false, writer.attemptNumber, refusedByValidation);
  } catch (error) {
    if (error instanceof LeaseLostError) return lostLease(writer, persisted);
    throw error;
  }
}

/**
 * The lease was lost to a newer owner. Report that owner's stored result if it exists, otherwise in progress. This
 * call stores nothing.
 */
async function lostLease(writer: AttemptWriter, persisted: EngineRun): Promise<WorkflowOutcome> {
  const stored = await findAssessmentForRun(writer.db, persisted.runId);
  if (stored !== undefined) return resultFromStored(persisted, stored, true, null);
  return inProgress(persisted.runId, persisted.outcome, writer.attemptNumber);
}

function inProgress(runId: string, engineOutcome: EngineRun['outcome'] | null, attemptNumber: number | null): WorkflowOutcome {
  return {
    runId,
    engineOutcome,
    status: 'in_progress',
    replayed: false,
    assessment: null,
    reasons: [],
    modelId: NO_MODEL_ID,
    toolCallCount: 0,
    methodologyKbVersion: null,
    attemptNumber,
    businessOutcome: 'in_progress',
  };
}

function resultFromStored(
  persisted: EngineRun,
  stored: ScoutingAssessment,
  replayed: boolean,
  attemptNumber: number | null,
  refusedByValidation = false,
): WorkflowOutcome {
  const reasons = AbstentionReasonSchema.array().parse(stored.reasons);
  const base = {
    runId: persisted.runId,
    engineOutcome: persisted.outcome,
    replayed,
    reasons,
    modelId: stored.modelId,
    toolCallCount: stored.toolCallCount,
    // Replay returns the version stored with the assessment, never the currently configured one.
    methodologyKbVersion: stored.methodologyKbVersion,
    attemptNumber,
  };
  if (stored.status === 'validated') {
    return {
      ...base,
      status: 'validated',
      assessment: VerifiedAssessmentSchema.parse(stored.assessment),
      reasons: [],
      businessOutcome: 'completed',
    };
  }
  // A stored `failed` attempt is a technical failure, reported to callers as an abstention. Replays cannot tell a
  // validator refusal from an ordinary abstention, so they report `abstained`.
  if (stored.status === 'failed') return { ...base, status: 'abstained', assessment: null, businessOutcome: 'failed' };
  return {
    ...base,
    status: 'abstained',
    assessment: null,
    businessOutcome: refusedByValidation ? 'rejected' : 'abstained',
  };
}

function outcomeReason(outcome: EngineRun['outcome']): AbstentionReason {
  if (outcome === 'role_not_supported') {
    return { code: 'role_not_supported', message: 'the role is disabled or not supported for this season' };
  }
  return { code: 'insufficient_evidence', message: 'the engine found too little comparable data for this role' };
}

/** Heartbeat for one attempt: renews its lease until stopped. Losing the lease aborts the Agent through `signal`. */
interface HeartbeatLease {
  /** Aborted when the lease is lost (the attempt was superseded or released). */
  readonly signal: AbortSignal;
  lost(): boolean;
  stop(): void;
}

function startHeartbeat(
  db: Db,
  input: { attemptId: string; ownerToken: string; leaseMs: number; heartbeatMs: number },
): HeartbeatLease {
  const controller = new AbortController();
  let lost = false;
  let stopped = false;
  const timer = setInterval(() => {
    renewAssessmentLease(db, { attemptId: input.attemptId, ownerToken: input.ownerToken, leaseMs: input.leaseMs }).then(
      (renewed) => {
        if (renewed || stopped) return;
        lost = true;
        controller.abort(new WorkflowError('cancelled', 'attempt lease was lost to a newer owner'));
        clearInterval(timer);
      },
      // A transient database error is retried on the next beat. The lease only ends if renewals keep failing.
      () => undefined,
    );
  }, input.heartbeatMs);
  timer.unref();
  return {
    signal: controller.signal,
    lost: () => lost,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}

async function connectMcp(connector: McpConnector, signal: AbortSignal | undefined): Promise<McpConnection> {
  const pending = connector();
  if (signal === undefined) return pending;
  return new Promise<McpConnection>((resolve, reject) => {
    const onAbort = () => {
      reject(new WorkflowError('cancelled', 'workflow was cancelled while starting the MCP producer'));
      // A connection that finishes after cancellation is closed, never leaked.
      pending.then((c) => c.close()).catch(() => undefined);
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(
      (connection) => {
        signal.removeEventListener('abort', onAbort);
        resolve(connection);
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        reject(new WorkflowError('mcp_unavailable', 'the MCP producer could not be started'));
      },
    );
  });
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new WorkflowError('cancelled', 'workflow was cancelled');
}

function parseRequest(input: unknown): WorkflowRequest {
  const parsed = WorkflowRequestSchema.safeParse(input);
  if (!parsed.success) {
    // Report field paths only; never echo the rejected values.
    const fields = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)').join(', ');
    throw new WorkflowError('request_invalid', `workflow request is invalid: ${fields}`);
  }
  return parsed.data;
}

function parseDiscoveryRequest(input: unknown): DiscoveryAssessmentRequest {
  const parsed = DiscoveryAssessmentRequestSchema.safeParse(input);
  if (!parsed.success) {
    // Report field paths only; never echo the rejected values.
    const fields = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)').join(', ');
    throw new WorkflowError('request_invalid', `discovery assessment request is invalid: ${fields}`);
  }
  return parsed.data;
}

/** The engine's age for a discovery candidate, read from its stored coverage. Undefined when absent. */
function positionOf(coverage: unknown): string | null {
  if (typeof coverage !== 'object' || coverage === null) return null;
  const position = (coverage as { position?: unknown }).position;
  return typeof position === 'string' ? position : null;
}

/** Engine-recorded limitations for one discovery assessment: the unvalidated measures, and any family with none validated. */
export function discoveryEngineLimitations(positions: readonly (string | null)[]): string[] {
  const lines = [UNVALIDATED_MEASURES_LINE];
  const nouns = new Set<string>();
  for (const position of positions) {
    const family = familyOfExactLabel(position ?? '');
    if (family !== null && POSITION_METRIC_KEYS[family].length === 0) {
      nouns.add(NO_VALIDATED_MEASURE_NOUN[family] ?? family);
    }
  }
  for (const noun of [...nouns].sort()) {
    lines.push(`No validated performance measure is available for ${noun}s, so only minutes were retrieved for them.`);
  }
  return lines;
}

function discoveryAgeOf(coverage: unknown): number | undefined {
  if (typeof coverage !== 'object' || coverage === null) return undefined;
  const age = (coverage as { age?: unknown }).age;
  return typeof age === 'number' && Number.isInteger(age) ? age : undefined;
}

function toPromptPassage(p: RagPassage): { chunkId: string; documentId: string; heading: string; text: string } {
  return { chunkId: p.chunkId, documentId: p.documentId, heading: p.heading, text: p.text };
}

function toScoutingRequest(request: WorkflowRequest, traceId: string | null): ScoutingRequest {
  return {
    snapshotId: request.snapshotId,
    season: request.season,
    roleId: request.roleId,
    evaluationDate: request.evaluationDate,
    ageMin: request.ageMin,
    ageMax: request.ageMax,
    limit: request.limit,
    brief: request.brief,
    idempotencyKey: request.idempotencyKey,
    ...(request.minMinutes === undefined ? {} : { minMinutes: request.minMinutes }),
    // Written once, when the run is created. The run keeps the trace of the request that created it; later attempts
    // record their own trace on the attempt row.
    ...(traceId === null ? {} : { traceId }),
  };
}

const SERVICE_CODE_MAP: Partial<Record<string, WorkflowErrorCode>> = {
  idempotency_in_progress: 'in_progress',
  role_config_invalid: 'request_invalid',
};

/** Passes service errors through with a stable workflow code. Unknown codes are not invented. */
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ScoutingServiceError) {
      const code = SERVICE_CODE_MAP[error.code] ?? (error.code as WorkflowErrorCode);
      throw new WorkflowError(code, error.message);
    }
    throw error;
  }
}
