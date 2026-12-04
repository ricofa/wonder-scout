import type { AgentStructuredOutputError, CompletionModel, CompletionRequest, CompletionResponse, ModelCallOptions } from '@anvia/core';
import { extractToolInvocations, type ToolInvocation } from './tool-evidence.js';
import { CANDIDATE_REF_PATTERN } from './candidate-refs.js';

/**
 * Diagnostics for a failed Agent run (Prompt 25C). Everything here is sanitized: phases, finish reasons, token counts,
 * zod issue paths and codes, tool names and stable tool error codes. No player id, prompt, or model text is returned
 * by these helpers. Model text is captured separately, and only in full capture mode, through `redactForCapture`.
 */

/** Stable tool error codes from packages/mcp-server/src/errors.ts. Anything else is reported as `other`. */
const KNOWN_TOOL_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalid_input',
  'principal_missing',
  'principal_not_found',
  'no_active_snapshot',
  'snapshot_not_found',
  'snapshot_not_active',
  'real_data_blocked',
  'snapshot_inconsistent',
  'player_not_found',
  'candidate_not_in_run',
  'role_unavailable',
  'internal_error',
]);

/** One completed model call, as the Agent sends it back: text, finish reason, usage and the tool results it saw. */
export type ModelTurn = {
  finishReason: string | undefined;
  providerFinishReason: string | undefined;
  outputText: string;
  inputTokens: number;
  outputTokens: number;
  /** Tool calls and results in this turn's request history (all earlier turns of the run). */
  toolInvocations: readonly ToolInvocation[];
};

export type TurnRecorder = {
  /** The model to give the Agent. Same identity for the provider, model id and every other member. */
  readonly model: CompletionModel;
  /** The most recent completed turn, or undefined if the model was never called. */
  last(): ModelTurn | undefined;
};

/**
 * Wraps a model so that each completed call is recorded before the Agent validates it. Only `completion` is replaced;
 * every other member (provider, modelId, capabilities, traceRequest) is inherited unchanged.
 */
export function recordModelTurns(model: CompletionModel): TurnRecorder {
  let last: ModelTurn | undefined;
  const wrapped = Object.create(model) as CompletionModel;
  Object.defineProperty(wrapped, 'completion', {
    enumerable: true,
    value: async (request: CompletionRequest, options?: ModelCallOptions): Promise<CompletionResponse> => {
      const response = await model.completion(request, options);
      last = turnFrom(request, response);
      return response;
    },
  });
  return { model: wrapped, last: () => last };
}

function turnFrom(request: CompletionRequest, response: CompletionResponse): ModelTurn {
  const outputText = response.choice.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
  return {
    finishReason: response.finishReason,
    providerFinishReason: response.providerFinishReason,
    outputText,
    inputTokens: response.usage.inputTokens,
    outputTokens: response.usage.outputTokens,
    toolInvocations: extractToolInvocations(request.chatHistory),
  };
}

/** `get_player_stats:ok=4` style summary of tool outcomes. Error codes are shown only when they are known codes. */
export function summarizeToolInvocations(
  invocations: readonly ToolInvocation[],
  candidateIds: ReadonlySet<string>,
): string[] {
  const counts = new Map<string, number>();
  let outsideCandidates = 0;
  let referenceArgs = 0;
  for (const invocation of invocations) {
    const key =
      invocation.status === 'error' ? `${invocation.toolName}:error(${errorCodeOf(invocation.resultText)})`
      : `${invocation.toolName}:${invocation.status}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    const playerId = playerIdOf(invocation.input);
    if (CANDIDATE_REF_PATTERN.test(playerId)) referenceArgs += 1;
    else if (invocation.toolName === 'get_player_stats' && !candidateIds.has(playerId)) outsideCandidates += 1;
  }
  const parts = [...counts].map(([key, n]) => `${key}=${n}`);
  if (referenceArgs > 0) parts.push(`candidate_refs=${referenceArgs}`);
  if (outsideCandidates > 0) parts.push(`outside_candidates=${outsideCandidates}`);
  return parts;
}

function errorCodeOf(resultText: string): string {
  const match = /"code"\s*:\s*"([a-z_]+)"/.exec(resultText);
  const code = match?.[1];
  return code !== undefined && KNOWN_TOOL_ERROR_CODES.has(code) ? code : 'other';
}

function playerIdOf(input: unknown): string {
  if (input !== null && typeof input === 'object' && 'playerId' in input) {
    const value = (input as { playerId: unknown }).playerId;
    if (typeof value === 'string') return value;
  }
  return '';
}

/** Zod issues as `path:code` pairs. Paths are schema field names and array indexes; messages and values are dropped. */
export function zodIssueSummary(cause: unknown, limit = 5): string[] {
  const issues = (cause as { issues?: unknown } | null)?.issues;
  if (!Array.isArray(issues)) return [];
  return issues.slice(0, limit).flatMap((issue: unknown) => {
    if (issue === null || typeof issue !== 'object') return [];
    const { path, code } = issue as { path?: unknown; code?: unknown };
    const pathText = Array.isArray(path) ? path.map((segment) => String(segment)).join('.') : '';
    const codeText = typeof code === 'string' ? code : 'unknown';
    return [pathText === '' ? codeText : `${pathText}:${codeText}`];
  });
}

/**
 * The short, stable description stored with a failed run. Format:
 * `phase=schema; finish=stop; output_tokens=812; issues=candidates.0.summary:too_big; tools=get_player_stats:ok=4`.
 */
export function describeStructuredFailure(
  error: AgentStructuredOutputError,
  turn: ModelTurn | undefined,
  candidateIds: ReadonlySet<string>,
): string {
  const parts = [`phase=${error.phase}`, `finish=${error.finishReason ?? 'unknown'}`];
  const outputTokens = turn?.outputTokens ?? error.usage.outputTokens;
  parts.push(`output_tokens=${outputTokens}`);
  const issues = zodIssueSummary(error.cause);
  if (issues.length > 0) parts.push(`issues=${issues.join(',')}`);
  const tools = summarizeToolInvocations(turn?.toolInvocations ?? [], candidateIds);
  if (tools.length > 0) parts.push(`tools=${tools.join(',')}`);
  return parts.join('; ');
}

/** Span attributes for a turn. The output text is added by the caller, and only in full capture mode. */
export function turnAttributes(
  turn: ModelTurn | undefined,
  candidateIds: ReadonlySet<string>,
): Record<string, string | number> {
  if (turn === undefined) return { 'anvia.turn.recorded': 'false' };
  const tools = summarizeToolInvocations(turn.toolInvocations, candidateIds);
  return {
    'anvia.turn.recorded': 'true',
    'anvia.finish_reason': turn.finishReason ?? 'unknown',
    'anvia.provider_finish_reason': turn.providerFinishReason ?? 'unknown',
    'anvia.usage.input_tokens': turn.inputTokens,
    'anvia.usage.output_tokens': turn.outputTokens,
    'anvia.output_chars': turn.outputText.length,
    'scouting.tool_outcomes': tools.join(',') || 'none',
  };
}
