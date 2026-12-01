import type { Message } from '@anvia/core';
import { z } from 'zod';

export type ToolInvocation = {
  toolCallId: string;
  toolName: string;
  input: unknown;
  status: 'ok' | 'error' | 'missing-result';
  resultText: string;
};

/** Tool calls and their results as recorded in the run's message history. A call without a result stays `missing-result`. */
export function extractToolInvocations(messages: readonly Message[]): ToolInvocation[] {
  const calls = new Map<string, ToolInvocation>();
  for (const message of messages) {
    if (message.role === 'assistant' && typeof message.content !== 'string') {
      for (const part of message.content) {
        if (part.type === 'tool-call') {
          calls.set(part.toolCallId, {
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: part.input,
            status: 'missing-result',
            resultText: '',
          });
        }
      }
    }
    if (message.role === 'tool') {
      for (const part of message.content) {
        if (part.type !== 'tool-result') continue;
        const call = calls.get(part.toolCallId);
        if (call === undefined) continue;
        const out = part.output;
        call.status = out.type === 'error-text' || out.type === 'error-json' || out.type === 'execution-denied' ? 'error' : 'ok';
        call.resultText =
          out.type === 'content' ? out.value.map((p) => (p.type === 'text' ? p.text : '')).join('')
          : out.type === 'json' || out.type === 'error-json' ? JSON.stringify(out.value)
          : out.type === 'execution-denied' ? (out.reason ?? '')
          : out.value;
      }
    }
  }
  return [...calls.values()];
}

/** The shape `get_player_stats` returns (see packages/mcp-server/src/tools.ts). Parsed, never trusted blindly. */
export const StatsReadingSchema = z.object({
  key: z.string(),
  observed: z.boolean(),
  value: z.number().nullable(),
  sourceRecordId: z.string().nullable(),
});

export const PlayerStatsResultSchema = z.object({
  snapshotId: z.uuid(),
  playerId: z.uuid(),
  metrics: z.array(StatsReadingSchema),
});

export type PlayerStatsResult = z.infer<typeof PlayerStatsResultSchema>;

export function parsePlayerStatsResult(text: string): PlayerStatsResult | undefined {
  try {
    const parsed = PlayerStatsResultSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
