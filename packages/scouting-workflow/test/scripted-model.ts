import {
  Usage,
  type AssistantContentPart,
  type CompletionModel,
  type CompletionRequest,
  type CompletionResponse,
  type JsonValue,
  type Message,
  type ModelCallOptions,
} from '@anvia/core';
import { extractToolInvocations, parsePlayerStatsResult } from '../src/tool-evidence.js';

export type ScriptStep = (
  request: CompletionRequest,
  options: ModelCallOptions | undefined,
) => AssistantContentPart[] | Promise<AssistantContentPart[]>;

/**
 * Deterministic CompletionModel. Each completion() consumes the next step; the last step repeats. It never reaches
 * a network. Steps read the real prompt and the real tool results, so the scripted answers track the live data.
 */
export class ScriptedModel implements CompletionModel {
  readonly provider = 'scripted';
  readonly capabilities = {
    streaming: false,
    tools: true,
    toolChoice: true,
    imageInput: false,
    documentInput: false,
    outputSchema: true,
    reasoning: false,
  };
  calls = 0;

  constructor(
    readonly modelId: string,
    private readonly steps: readonly ScriptStep[],
  ) {}

  async completion(request: CompletionRequest, options?: ModelCallOptions): Promise<CompletionResponse> {
    const step = this.steps[Math.min(this.calls, this.steps.length - 1)];
    this.calls += 1;
    if (step === undefined) throw new Error('ScriptedModel has no steps');
    const choice = await step(request, options);
    const finishReason = choice.some((p) => p.type === 'tool-call') ? 'tool-calls' : 'stop';
    return { choice, usage: Usage.empty(), finishReason, rawResponse: null };
  }
}

export type WorkflowPrompt = {
  snapshotId: string;
  metricKeys: string[];
  candidates: { playerId: string; rank: number; fitScore: number | null; metricKeys?: string[] }[];
  methodology: { chunkId: string; documentId: string; heading: string; text: string }[];
};

/** The metric keys one candidate's call must request: its own list for discovery (Prompt 25E-C), else the prompt-level list. */
export function metricKeysOf(prompt: WorkflowPrompt, candidate?: { metricKeys?: string[] }): string[] {
  return candidate?.metricKeys ?? prompt.metricKeys;
}

/** Reads the engine-produced prompt from the request history. */
export function readPrompt(request: CompletionRequest): WorkflowPrompt {
  for (const message of request.chatHistory) {
    if (message.role !== 'user') continue;
    for (const text of textsOf(message)) {
      try {
        const parsed = JSON.parse(text) as WorkflowPrompt;
        if (Array.isArray(parsed.candidates)) return parsed;
      } catch {
        // not the workflow prompt
      }
    }
  }
  throw new Error('workflow prompt not found in request');
}

function textsOf(message: Message): string[] {
  if (typeof message.content === 'string') return [message.content];
  return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : []));
}

let callSeq = 0;
function toolCall(toolName: string, input: JsonValue): AssistantContentPart {
  callSeq += 1;
  return { type: 'tool-call', toolCallId: `wf_call_${callSeq}`, toolName, input };
}

/** Step 1: one get_player_stats call per candidate, exactly as the instructions require. */
export const requestStatsForAllCandidates: ScriptStep = (request) => {
  const prompt = readPrompt(request);
  return prompt.candidates.map((c) =>
    toolCall('get_player_stats', { playerId: c.playerId, snapshotId: prompt.snapshotId, metricKeys: metricKeysOf(prompt, c) }),
  );
};

/** Same calls, with the short candidate reference (C<rank>) as playerId (Prompt 25D). */
export const requestStatsByCandidateRef: ScriptStep = (request) => {
  const prompt = readPrompt(request);
  return prompt.candidates.map((c) =>
    toolCall('get_player_stats', { playerId: `C${c.rank}`, snapshotId: prompt.snapshotId, metricKeys: metricKeysOf(prompt, c) }),
  );
};

/** One call with a playerId that is not a candidate of the run (Prompt 25D refusal test). */
export function requestStatsForOutsider(playerId: string): ScriptStep {
  return (request) => {
    const prompt = readPrompt(request);
    return [toolCall('get_player_stats', { playerId, snapshotId: prompt.snapshotId, metricKeys: metricKeysOf(prompt, prompt.candidates[0]) })];
  };
}

export type AnswerOptions = {
  /** Alter every claimed value (creates a mismatch with the tool result). */
  shiftValue?: number;
  /** Claim a metric for candidates that have no successful tool result (creates unverified evidence). */
  fabricateWithoutEvidence?: boolean;
  /** Replace the cited methodology chunk ids (creates unverified or missing citations). */
  methodologyRefs?: string[];
};

/** Step 2: a final JSON answer whose numbers are copied from the successful tool results. */
export function answerFromEvidence(options: AnswerOptions = {}): ScriptStep {
  return (request) => {
    const prompt = readPrompt(request);
    const invocations = extractToolInvocations(request.chatHistory);
    const candidates = prompt.candidates.flatMap((c) => {
      const reading = invocations
        .filter((i) => i.toolName === 'get_player_stats' && i.status === 'ok')
        .filter((i) => [c.playerId, `C${c.rank}`].includes((i.input as { playerId?: unknown }).playerId as string))
        .map((i) => parsePlayerStatsResult(i.resultText))
        .find((r) => r !== undefined);
      const keys = metricKeysOf(prompt, c);
      const observed = (reading?.metrics ?? []).filter((m) => m.observed && m.value !== null && keys.includes(m.key));
      if (observed.length === 0 && !options.fabricateWithoutEvidence) return [];
      const claims =
        observed.length === 0
          ? [{ metricKey: keys[0] ?? 'minutes_played', value: 1 }]
          : observed.map((m) => ({ metricKey: m.key, value: (m.value as number) + (options.shiftValue ?? 0) }));
      return [{ playerId: c.playerId, summary: 'Synthetic candidate reviewed against tool evidence.', claims }];
    });
    // Cite the first retrieved passage, exactly as the instructions ask. Only retrieved chunk ids are legitimate.
    const methodologyRefs = options.methodologyRefs ?? prompt.methodology.slice(0, 1).map((m) => m.chunkId);
    const answer = {
      verdict: candidates.length > 0 ? 'candidates_found' : 'insufficient_evidence',
      candidates,
      limitations: ['Synthetic fixture data only; no real players are referenced.'],
      methodologyRefs,
    };
    return [{ type: 'text', text: JSON.stringify(answer) }];
  };
}

export type DiscoveryAnswerOptions = {
  /** Alter every claimed value (creates a mismatch with the tool result). */
  shiftValue?: number;
  /** Replace the summary text (used to inject numbers the tool results do not contain). */
  summary?: string;
  methodologyRefs?: string[];
};

/**
 * Step 2 for a discovery assessment: claims only on the discovery metric (`minutes`), no fit scores, no ranking. Numbers
 * come from the successful get_player_stats results, as in the tactical answer.
 */
export function answerDiscoveryFromEvidence(options: DiscoveryAnswerOptions = {}): ScriptStep {
  return (request) => {
    const prompt = readPrompt(request);
    const invocations = extractToolInvocations(request.chatHistory);
    const candidates = prompt.candidates.flatMap((c) => {
      const reading = invocations
        .filter((i) => i.toolName === 'get_player_stats' && i.status === 'ok')
        .filter((i) => [c.playerId, `C${c.rank}`].includes((i.input as { playerId?: unknown }).playerId as string))
        .map((i) => parsePlayerStatsResult(i.resultText))
        .find((r) => r !== undefined);
      const keys = metricKeysOf(prompt, c);
      const observed = (reading?.metrics ?? []).filter((m) => m.observed && m.value !== null && keys.includes(m.key));
      if (observed.length === 0) return [];
      const claims = observed.map((m) => ({ metricKey: m.key, value: (m.value as number) + (options.shiftValue ?? 0) }));
      return [{ playerId: c.playerId, summary: options.summary ?? 'Candidate described from the minutes recorded in the fixture.', claims }];
    });
    const answer = {
      verdict: candidates.length > 0 ? 'candidates_found' : 'insufficient_evidence',
      candidates,
      limitations: ['Synthetic fixture data only; no real players are referenced.'],
      methodologyRefs: options.methodologyRefs ?? prompt.methodology.slice(0, 1).map((m) => m.chunkId),
    };
    return [{ type: 'text', text: JSON.stringify(answer) }];
  };
}

/** A step that never answers until its abort signal fires. */
export const hangUntilAborted: ScriptStep = (_request, options) =>
  new Promise((_resolve, reject) => {
    const signal = options?.abortSignal;
    if (signal === undefined) return;
    signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), { once: true });
  });

/** Calls one tool many times in a single turn. Used to exceed the per-run tool budget. */
export function spamToolCalls(count: number, input: JsonValue): ScriptStep {
  return () => Array.from({ length: count }, () => toolCall('get_player_stats', input));
}

/** A reply that is never valid JSON for the output schema. */
export const notJson: ScriptStep = () => [{ type: 'text', text: 'here is my analysis in prose' }];
