import type { McpServer } from '@anvia/mcp';
import { describe, expect, it } from 'vitest';
import { CANDIDATE_NOT_IN_RUN, guardCandidateTools } from '../src/candidate-refs.js';

const A = '0b1fc4a2-9b3a-4152-a09d-bdbc85ee8f48';
const B = '206be1b7-fd5e-4f8e-a24f-70ff138d64fc';
const OUTSIDER = '00000000-0000-4000-8000-000000000001';
const CANDIDATES = [
  { playerId: A, rank: 1 },
  { playerId: B, rank: 2 },
];

/** A fake MCP server whose single tool records every call it receives. */
function fakeServer(received: unknown[]): McpServer {
  const tool = {
    name: 'get_player_stats',
    description: 'fake',
    call: async (input: unknown) => {
      received.push(input);
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] };
    },
  };
  return { name: 'fake', tools: [tool] } as unknown as McpServer;
}

async function callFirstTool(server: McpServer, input: unknown): Promise<{ text: string }> {
  const tool = server.tools[0] as unknown as { call: (input: unknown, context: unknown) => Promise<unknown> };
  const result = (await tool.call(input, {})) as { content: { text: string }[] };
  return { text: result.content[0]?.text ?? '' };
}

describe('guardCandidateTools (Prompt 25D)', () => {
  it('resolves a C<rank> reference to the canonical playerId before the server is called', async () => {
    const received: unknown[] = [];
    const [guarded] = guardCandidateTools([fakeServer(received)], CANDIDATES);
    await callFirstTool(guarded!, { playerId: 'C2', snapshotId: 'snap', metricKeys: ['minutes'] });
    expect(received).toEqual([{ playerId: B, snapshotId: 'snap', metricKeys: ['minutes'] }]);
  });

  it('passes a canonical candidate playerId through unchanged', async () => {
    const received: unknown[] = [];
    const [guarded] = guardCandidateTools([fakeServer(received)], CANDIDATES);
    await callFirstTool(guarded!, { playerId: A, snapshotId: 'snap' });
    expect(received).toEqual([{ playerId: A, snapshotId: 'snap' }]);
  });

  it('refuses any other playerId with an error and never calls the server', async () => {
    const received: unknown[] = [];
    const [guarded] = guardCandidateTools([fakeServer(received)], CANDIDATES);
    const error = await callFirstTool(guarded!, { playerId: OUTSIDER, snapshotId: 'snap' }).catch((e: Error) => e);
    expect(received).toEqual([]);
    expect(error).toBeInstanceOf(Error);
    expect(JSON.parse((error as Error).message)).toMatchObject({ error: { code: CANDIDATE_NOT_IN_RUN } });
    expect((error as Error).message).not.toContain(OUTSIDER);
  });

  it('refuses a reference that names no candidate of the run (C9)', async () => {
    const received: unknown[] = [];
    const [guarded] = guardCandidateTools([fakeServer(received)], CANDIDATES);
    const error = await callFirstTool(guarded!, { playerId: 'C9', snapshotId: 'snap' }).catch((e: Error) => e);
    expect(received).toEqual([]);
    expect(JSON.parse((error as Error).message)).toMatchObject({ error: { code: CANDIDATE_NOT_IN_RUN } });
  });

  it('passes calls without a playerId argument through unchanged, and keeps the tool name', async () => {
    const received: unknown[] = [];
    const [guarded] = guardCandidateTools([fakeServer(received)], CANDIDATES);
    expect(guarded?.tools[0]?.name).toBe('get_player_stats');
    await callFirstTool(guarded!, { snapshotId: 'snap' });
    expect(received).toEqual([{ snapshotId: 'snap' }]);
  });
});
