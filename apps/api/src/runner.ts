import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { CompletionModel } from '@anvia/core';
import { OpenAIClient } from '@anvia/openai';
import type { Db } from '@wonderscout/db';
import type { ScoutingContext } from '@wonderscout/scouting-service';
import type { DeepScoutResult } from '@wonderscout/shared';
import {
  createCreditGuard,
  createDeepScout,
  createLensTelemetry,
  createStdioMcpConnector,
  createTavilyMcpConnector,
  type DeepScoutInput,
  runDiscoveryAssessment,
  runScoutingWorkflow,
  type ScoutingWorkflowDeps,
  WorkflowError,
  type LensTelemetry,
  type WorkflowOptions,
  type WorkflowResult,
} from '@wonderscout/scouting-workflow';
import { KNOWLEDGE_BASE_VERSION, type MethodologyRetriever } from '@wonderscout/rag';
import type { DeepScoutSettings, LensConfig } from './config.js';

// The stdio server sits beside the package's main entry. Resolving through the workspace package name keeps this valid
// from src/, dist/ and the compiled harness, regardless of where the API folder lives in the repository.
export const MCP_ENTRY_PATH = join(
  dirname(createRequire(import.meta.url).resolve('@wonderscout/mcp-server')),
  'stdio.js',
);

/** Same budgets as the live workflow test, so the production path is the one that was verified live. */
export const PRODUCTION_MAX_TOKENS = 1500;
export const PRODUCTION_MAX_TURNS = 20;
/**
 * Output budget of one AI assessment (Prompt 25E). 1500 tokens truncated a 3-candidate assessment mid-JSON. Configurable
 * with ASSESSMENT_MAX_OUTPUT_TOKENS; the gateway must accept the value.
 */
export const PRODUCTION_ASSESSMENT_MAX_TOKENS = 4096;

/**
 * Runs one scouting request for a server-resolved principal. The HTTP layer never builds the context from the body.
 * The runner is injected so tests can use a scripted Agent and production can use a real model.
 */
export type ScoutingRunner = (ctx: ScoutingContext, input: unknown, options: WorkflowOptions) => Promise<WorkflowResult>;

export interface RunnerOptions {
  db: Db;
  model: CompletionModel;
  methodology: MethodologyRetriever;
  databaseUrl: string;
  mcpEntryPath?: string;
  timeoutMs?: number;
  telemetry?: LensTelemetry;
  maxTokens?: number;
  maxTurns?: number;
}

/** The workflow dependencies for one principal. The MCP connector is bound to that principal, never to the body. */
function workflowDepsFor(
  options: RunnerOptions,
  ctx: ScoutingContext,
  readCapability?: 'assessment',
): ScoutingWorkflowDeps {
  return {
    db: options.db,
    model: options.model,
    methodology: options.methodology,
    knowledgeBaseVersion: KNOWLEDGE_BASE_VERSION,
    maxTokens: options.maxTokens ?? PRODUCTION_MAX_TOKENS,
    maxTurns: options.maxTurns ?? PRODUCTION_MAX_TURNS,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.telemetry === undefined ? {} : { telemetry: options.telemetry }),
    connectMcp: createStdioMcpConnector({
      entryPath: options.mcpEntryPath ?? MCP_ENTRY_PATH,
      databaseUrl: options.databaseUrl,
      principalId: ctx.userId,
      ...(readCapability === undefined ? {} : { readCapability }),
    }),
  };
}

export function createScoutingRunner(options: RunnerOptions): ScoutingRunner {
  return (ctx, input, workflowOptions) => runScoutingWorkflow(workflowDepsFor(options, ctx), ctx, input, workflowOptions);
}

/** Discovery-based AI assessment (Prompt 24C). Each call is one new discovery run and at most one paid Agent run. */
export type DiscoveryAssessmentRunner = (ctx: ScoutingContext, input: unknown, options: WorkflowOptions) => Promise<WorkflowResult>;

export function createDiscoveryAssessmentRunner(options: RunnerOptions): DiscoveryAssessmentRunner {
  return (ctx, input, workflowOptions) =>
    runDiscoveryAssessment(workflowDepsFor(options, ctx, 'assessment'), ctx, input, workflowOptions);
}

export interface AgentConfig {
  openaiApiKey?: string | undefined;
  openaiBaseUrl?: string | undefined;
  openaiModelId?: string | undefined;
  assessmentMaxOutputTokens?: number | undefined;
}

/** Builds the Lens exporter from complete settings, or returns undefined when Lens is not configured. */
export function telemetryFromConfig(lens: LensConfig | undefined): LensTelemetry | undefined {
  if (lens === undefined) return undefined;
  return createLensTelemetry({
    baseUrl: lens.baseUrl,
    publicKey: lens.publicKey,
    secretKey: lens.secretKey,
    environment: lens.environment,
    release: lens.release,
    captureMode: lens.captureMode,
  });
}

/**
 * Production runner from environment settings. Retrieval is required and must be the Qdrant-backed retriever; the
 * runner has no lexical default, so a missing retriever is a type error rather than a silent downgrade. Without a
 * configured model each request fails with `agent_unavailable` (503) instead of starting a run that cannot finish.
 */
/** The configured model, or undefined when any setting is missing. */
function configuredModel(agent: AgentConfig): CompletionModel | undefined {
  const { openaiApiKey, openaiBaseUrl, openaiModelId } = agent;
  if (openaiApiKey === undefined || openaiBaseUrl === undefined || openaiModelId === undefined) return undefined;
  return new OpenAIClient({ apiKey: openaiApiKey, baseUrl: openaiBaseUrl }).completionModel({
    modelId: openaiModelId,
    api: 'chat',
  });
}

const AGENT_UNAVAILABLE = () => {
  throw new WorkflowError('agent_unavailable', 'the scouting agent is not configured');
};

export function createConfiguredRunner(
  db: Db,
  databaseUrl: string,
  agent: AgentConfig,
  methodology: MethodologyRetriever,
  telemetry?: LensTelemetry,
): ScoutingRunner {
  const model = configuredModel(agent);
  if (model === undefined) return async () => AGENT_UNAVAILABLE();
  return createScoutingRunner({
    db,
    model,
    databaseUrl,
    methodology,
    ...(telemetry === undefined ? {} : { telemetry }),
  });
}

export function createConfiguredDiscoveryAssessmentRunner(
  db: Db,
  databaseUrl: string,
  agent: AgentConfig,
  methodology: MethodologyRetriever,
  telemetry?: LensTelemetry,
): DiscoveryAssessmentRunner {
  const model = configuredModel(agent);
  if (model === undefined) return async () => AGENT_UNAVAILABLE();
  return createDiscoveryAssessmentRunner({
    db,
    model,
    databaseUrl,
    methodology,
    maxTokens: agent.assessmentMaxOutputTokens ?? PRODUCTION_ASSESSMENT_MAX_TOKENS,
    ...(telemetry === undefined ? {} : { telemetry }),
  });
}

export type DeepScoutRunner = (input: DeepScoutInput) => Promise<DeepScoutResult>;

/**
 * Optional web research from settings. Returns undefined when the feature is off or no model is configured, so the
 * endpoint answers 503 instead of starting a search it cannot finish.
 */
export function createConfiguredDeepScout(
  agent: AgentConfig,
  settings: DeepScoutSettings | undefined,
  telemetry?: LensTelemetry,
): DeepScoutRunner | undefined {
  const { openaiApiKey, openaiBaseUrl, openaiModelId } = agent;
  if (settings === undefined || openaiApiKey === undefined || openaiBaseUrl === undefined || openaiModelId === undefined) {
    return undefined;
  }
  const model = new OpenAIClient({ apiKey: openaiApiKey, baseUrl: openaiBaseUrl }).completionModel({
    modelId: openaiModelId,
    api: 'chat',
  });
  const scout = createDeepScout({
    model,
    connectSearch: createTavilyMcpConnector({
      apiKey: settings.tavilyApiKey,
      ...(settings.mcpUrl === undefined ? {} : { url: settings.mcpUrl }),
    }),
    creditGuard: createCreditGuard({ dailyLimit: settings.dailyCreditLimit }),
    timeoutMs: settings.timeoutMs,
    ...(telemetry === undefined ? {} : { telemetry }),
  });
  return (input) => scout.run(input);
}
