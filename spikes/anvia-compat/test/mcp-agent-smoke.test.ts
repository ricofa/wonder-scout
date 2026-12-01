/**
 * Anvia Agent smoke test against the REAL WonderScout MCP producer (packages/mcp-server, built entry over stdio),
 * seeded synthetic test database. The model is scripted, so this proves the wiring (Agent -> MCP tool -> evidence
 * -> structured output), not live model behaviour. Skipped when TEST_DATABASE_URL is unset. Live model is blocked.
 */
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { McpClient, McpClientGroup } from '@anvia/mcp';
import type { AssistantContentPart, CompletionRequest, JsonValue } from '@anvia/core';
import { createUser, createDb, runMigrations, type DbHandle } from '@wonderscout/db';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '@wonderscout/scouting-service';
import { createScoutingAgent } from '../src/agent.js';
import type { ScoutingAssessment } from '../src/schemas.js';
import { extractToolInvocations } from '../src/mcp/evidence.js';
import { runAgentWithLimits } from '../src/runtime.js';
import { ScriptedModel, text, type ScriptStep } from './helpers/scripted-model.js';

const MCP_ENTRY = fileURLToPath(new URL('../../../packages/mcp-server/dist/stdio.js', import.meta.url));
const databaseUrl = process.env['TEST_DATABASE_URL'];
const T = 60_000;

const mcpToolCall = (name: string, input: unknown): AssistantContentPart => ({
  type: 'tool-call',
  toolCallId: `mcp_${name}_${Math.random().toString(36).slice(2, 8)}`,
  toolName: name,
  input: input as JsonValue,
});

describe.skipIf(databaseUrl === undefined)('Anvia Agent with the WonderScout MCP producer (scripted model)', () => {
  let handle: DbHandle;
  let userId: string;
  let main: BuiltSnapshot;

  beforeAll(async () => {
    if (!existsSync(MCP_ENTRY)) {
      throw new Error('packages/mcp-server is not built: run `pnpm --filter @wonderscout/mcp-server run build` first');
    }
    const url = databaseUrl!;
    // Reset the schema the same way the mcp-server global setup does; this database must end in _test.
    if (!new URL(url).pathname.endsWith('_test')) throw new Error('refusing to run against a non-test database');
    const reset = createDb(url, { max: 1 });
    try {
      await reset.pool.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
      await reset.pool.query('DROP SCHEMA IF EXISTS public CASCADE');
      await reset.pool.query('CREATE SCHEMA public');
    } finally {
      await reset.close();
    }
    await runMigrations(url);
    handle = createDb(url, { max: 4 });
    const user = await createUser(handle.db, { authSubject: 'spike-smoke-user', displayName: 'Spike smoke user' });
    userId = user.id;
    main = await buildSyntheticSnapshot(handle.db, { label: 'spike-smoke', season: '2025-26', playersPerPosition: 2, seed: 301 });
  }, 120_000);

  afterAll(async () => {
    await handle?.close();
  });

  async function connectMcp(): Promise<McpClientGroup> {
    return McpClientGroup.connect({
      clients: [
        new McpClient({
          name: 'wonderscout-spike',
          transport: {
            type: 'stdio',
            command: process.execPath,
            args: [MCP_ENTRY],
            env: {
              PATH: process.env['PATH'] ?? '',
              WONDERSCOUT_MCP_DATABASE_URL: databaseUrl!,
              WONDERSCOUT_MCP_PRINCIPAL_ID: userId,
            },
            stderr: 'pipe',
          },
        }),
      ],
    });
  }

  it('calls a WonderScout MCP tool, cites its real source record, and returns structured output', { timeout: T }, async () => {
    const runsBefore = (await handle.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM scouting_runs')).rows[0]!.n;

    // Step 1: search. Step 2: stats for the first player whose minutes were observed. Step 3: answer from the tool results only.
    type SearchBody = { players: { playerId: string; minutes: number | null; evidence: { minutesSourceRecordId: string } }[] };
    type StatsBody = { playerId: string; metrics: { key: string; observed: boolean; value: number | null; sourceRecordId: string | null }[] };
    const resultOf = (request: CompletionRequest, tool: string) => {
      const call = extractToolInvocations(request.chatHistory).find((i) => i.toolName === tool && i.status === 'ok');
      if (!call) throw new Error(`expected a successful ${tool} result in the run history`);
      return JSON.parse(call.resultText) as unknown;
    };
    const step1: ScriptStep = () => [mcpToolCall('search_players', { limit: 50 })];
    const step2: ScriptStep = (request: CompletionRequest) => {
      const search = resultOf(request, 'search_players') as SearchBody;
      const pick = search.players.find((p) => p.minutes !== null);
      if (!pick) throw new Error('no synthetic player with observed minutes');
      return [mcpToolCall('get_player_stats', { playerId: pick.playerId, metricKeys: ['minutes'] })];
    };
    const step3: ScriptStep = (request: CompletionRequest) => {
      const stats = resultOf(request, 'get_player_stats') as StatsBody;
      const minutes = stats.metrics.find((m) => m.key === 'minutes' && m.observed);
      if (!minutes || minutes.value === null || minutes.sourceRecordId === null) {
        return [text({ verdict: 'insufficient_evidence', candidates: [], limitations: ['minutes not observed'], evidenceRefs: [] } satisfies ScoutingAssessment)];
      }
      const assessment: ScoutingAssessment = {
        verdict: 'candidates_found',
        candidates: [{ playerId: stats.playerId, rank: 1, summary: 'Minutes as recorded in the synthetic snapshot.', evidence: [{ metric: 'minutes', value: minutes.value }] }],
        limitations: ['synthetic data only; single metric'],
        evidenceRefs: [minutes.sourceRecordId],
      };
      return [text(assessment)];
    };
    const model = new ScriptedModel([step1, step2, step3]);

    const group = await connectMcp();
    try {
      expect(group.servers[0]!.serverInfo).toMatchObject({ name: 'wonderscout-mcp' });
      const { outcome, toolCalls } = await runAgentWithLimits(
        createScoutingAgent(model, { mcpServers: group.servers, maxTurns: 4 }),
        { prompt: JSON.stringify({ task: 'report minutes for one synthetic player' }) },
        { timeoutMs: 45_000 },
      );

      expect(outcome.type).toBe('response');
      if (outcome.type !== 'response') return;
      expect(toolCalls.filter((c) => c.status === 'allowed')).toHaveLength(2);
      expect(model.calls).toBe(3);
      expect(outcome.output.verdict).toBe('candidates_found');
      const stats = resultOf({ chatHistory: outcome.messages } as CompletionRequest, 'get_player_stats') as StatsBody;
      expect(outcome.output.candidates[0]!.playerId).toBe(stats.playerId);
      // Evidence must trace to a real synthetic source record that the tool itself returned.
      const invocations = extractToolInvocations(outcome.messages);
      expect(() => {
        const call = invocations.find((i) => i.toolName === 'get_player_stats')!;
        const body = JSON.parse(call.resultText) as { metrics: { key: string; sourceRecordId: string | null }[] };
        const cited = body.metrics.find((m) => m.key === 'minutes')!.sourceRecordId;
        if (outcome.output.evidenceRefs[0] !== cited) throw new Error('evidence ref does not match the tool result');
        // The stats record must be the same source record the search listing reported for this player.
        const search = JSON.parse(invocations.find((i) => i.toolName === 'search_players')!.resultText) as SearchBody;
        const listed = search.players.find((p) => p.playerId === stats.playerId)!;
        if (listed.evidence.minutesSourceRecordId !== cited) throw new Error('stats and search cite different source records');
      }).not.toThrow();
    } finally {
      await group.close();
    }

    const runsAfter = (await handle.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM scouting_runs')).rows[0]!.n;
    expect(runsAfter).toBe(runsBefore);
  });

  it('refuses the real-data boundary through the Agent path too: the tool error reaches the run as a tool failure', { timeout: T }, async () => {
    // A real-like snapshot is seeded last, so it must not be reachable by default selection; explicit id is refused.
    const real = await buildSyntheticSnapshot(handle.db, {
      label: 'spike-real-like',
      season: '2025-26',
      playersPerPosition: 1,
      seed: 302,
      source: { name: 'Real league feed', uri: 'urn:openplay:real', rightsStatus: 'restricted' },
    });
    const step1: ScriptStep = () => [mcpToolCall('get_data_coverage', { snapshotId: real.snapshot.id })];
    const step2: ScriptStep = (request: CompletionRequest) => {
      const call = extractToolInvocations(request.chatHistory).find((i) => i.toolName === 'get_data_coverage');
      if (!call || call.status !== 'error') throw new Error('expected the real-data request to fail as a tool error');
      return [text({ verdict: 'insufficient_evidence', candidates: [], limitations: ['real data refused by boundary'], evidenceRefs: [] } satisfies ScoutingAssessment)];
    };
    const group = await connectMcp();
    try {
      const { outcome } = await runAgentWithLimits(
        createScoutingAgent(new ScriptedModel([step1, step2]), { mcpServers: group.servers, maxTurns: 4 }),
        { prompt: 'coverage' },
        { timeoutMs: 45_000 },
      );
      expect(outcome.type).toBe('response');
      if (outcome.type === 'response') {
        const failed = extractToolInvocations(outcome.messages).find((i) => i.toolName === 'get_data_coverage')!;
        expect(failed.resultText).toContain('real_data_blocked');
      }
    } finally {
      await group.close();
    }
  });
});
