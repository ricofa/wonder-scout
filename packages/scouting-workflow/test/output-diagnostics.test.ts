import { AgentStructuredOutputError, Usage, type CompletionRequest, type CompletionResponse } from '@anvia/core';
import { describe, expect, it } from 'vitest';
import { ScriptedModel } from './scripted-model.js';
import {
  describeStructuredFailure,
  recordModelTurns,
  summarizeToolInvocations,
  turnAttributes,
  zodIssueSummary,
} from '../src/output-diagnostics.js';
import { redactForCapture } from '../src/telemetry.js';
import type { ToolInvocation } from '../src/tool-evidence.js';

const CANDIDATE = '0b1fc4a2-9b3a-4152-a09d-bdbc85ee8f48';
const OTHER = '17384651-0000-4000-8000-000000000000';

function invocation(partial: Partial<ToolInvocation> & Pick<ToolInvocation, 'status'>): ToolInvocation {
  return {
    toolCallId: 'call_1',
    toolName: 'get_player_stats',
    input: { playerId: CANDIDATE },
    resultText: '{"observed":true}',
    ...partial,
  } as ToolInvocation;
}

describe('zodIssueSummary', () => {
  it('reports path and code only, bounded to five issues, with no messages or values', () => {
    const cause = {
      issues: [
        { path: ['candidates', 0, 'summary'], code: 'too_big', message: 'secret text 12', input: 'raw' },
        { path: ['limitations', 1], code: 'invalid_format', message: 'digit found' },
        { path: [], code: 'custom', message: 'x' },
        { path: ['a'], code: 'c1' },
        { path: ['b'], code: 'c2' },
        { path: ['c'], code: 'c3' },
      ],
    };
    const summary = zodIssueSummary(cause);
    expect(summary).toEqual([
      'candidates.0.summary:too_big',
      'limitations.1:invalid_format',
      'custom',
      'a:c1',
      'b:c2',
    ]);
    expect(summary.join(' ')).not.toMatch(/secret|digit found|raw/);
  });

  it('returns nothing for a cause without issues', () => {
    expect(zodIssueSummary(new Error('boom'))).toEqual([]);
    expect(zodIssueSummary(undefined)).toEqual([]);
  });
});

describe('describeStructuredFailure', () => {
  it('names truncation as the phase and finish reason, with output tokens and tool outcomes', () => {
    const error = new AgentStructuredOutputError({
      phase: 'truncated',
      attempt: 1,
      maxAttempts: 1,
      outputLength: 6000,
      normalizedLength: 6000,
      outputFormat: 'raw',
      attemptUsage: Usage.empty(),
      usage: Usage.empty(),
      finishReason: 'length',
      providerFinishReason: 'length',
      cause: undefined,
    });
    const turn = {
      finishReason: 'length',
      providerFinishReason: 'length',
      outputText: '{"verdict":',
      inputTokens: 900,
      outputTokens: 1500,
      toolInvocations: [invocation({ status: 'ok' })],
    };
    const text = describeStructuredFailure(error, turn, new Set([CANDIDATE]));
    expect(text).toBe('phase=truncated; finish=length; output_tokens=1500; tools=get_player_stats:ok=1');
  });

  it('names the schema path that failed, not the value', () => {
    const error = new AgentStructuredOutputError({
      phase: 'schema',
      attempt: 1,
      maxAttempts: 1,
      outputLength: 900,
      normalizedLength: 900,
      outputFormat: 'raw',
      attemptUsage: Usage.empty(),
      usage: Usage.empty(),
      finishReason: 'stop',
      providerFinishReason: 'stop',
      cause: { issues: [{ path: ['candidates', 0, 'summary'], code: 'too_big', message: 'too long' }] },
    });
    const text = describeStructuredFailure(error, undefined, new Set([CANDIDATE]));
    expect(text).toContain('phase=schema');
    expect(text).toContain('issues=candidates.0.summary:too_big');
    expect(text).not.toContain('too long');
  });
});

describe('summarizeToolInvocations', () => {
  it('counts outcomes, maps unknown error codes to other, and flags ids outside the candidate set', () => {
    const parts = summarizeToolInvocations(
      [
        invocation({ status: 'ok' }),
        invocation({ status: 'error', resultText: '{"error":{"code":"player_not_found","message":"x"}}' }),
        invocation({ status: 'error', resultText: '{"error":{"code":"made up code","message":"x"}}' }),
        invocation({ status: 'ok', input: { playerId: OTHER } }),
      ],
      new Set([CANDIDATE]),
    );
    expect(parts).toEqual([
      'get_player_stats:ok=2',
      'get_player_stats:error(player_not_found)=1',
      'get_player_stats:error(other)=1',
      'outside_candidates=1',
    ]);
  });
});

describe('recordModelTurns', () => {
  it('records finish reason, usage and output text of each completed call, and keeps the model identity', async () => {
    const inner = new ScriptedModel('scripted-record', [() => [{ type: 'text', text: 'hello 42' }]]);
    const recorder = recordModelTurns(inner);
    expect(recorder.last()).toBeUndefined();
    expect(recorder.model.modelId).toBe('scripted-record');
    expect(recorder.model.provider).toBe('scripted');

    const request = { chatHistory: [] } as unknown as CompletionRequest;
    const response: CompletionResponse = await recorder.model.completion(request);
    expect(response.finishReason).toBe('stop');

    const turn = recorder.last();
    expect(turn?.outputText).toBe('hello 42');
    expect(turn?.finishReason).toBe('stop');
    expect(turn?.toolInvocations).toEqual([]);
  });

  it('turnAttributes never carries output text', () => {
    const attributes = turnAttributes(
      {
        finishReason: 'length',
        providerFinishReason: 'length',
        outputText: 'SECRET-OUTPUT-TEXT',
        inputTokens: 10,
        outputTokens: 20,
        toolInvocations: [],
      },
      new Set([CANDIDATE]),
    );
    expect(attributes['anvia.finish_reason']).toBe('length');
    expect(attributes['anvia.usage.output_tokens']).toBe(20);
    expect(attributes['anvia.output_chars']).toBe('SECRET-OUTPUT-TEXT'.length);
    expect(JSON.stringify(attributes)).not.toContain('SECRET-OUTPUT-TEXT');
  });
});

describe('redaction of output previews', () => {
  it('removes credential-shaped text from a captured preview', () => {
    const preview = 'answer with key sk-abcdefgh12345678 and Bearer abc.def.ghi';
    const redacted = String(redactForCapture(preview, []));
    expect(redacted).not.toContain('sk-abcdefgh12345678');
    expect(redacted).not.toContain('abc.def.ghi');
    expect(redacted).toContain('[REDACTED]');
  });
});
