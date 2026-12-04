/**
 * Exports stored discovery assessments as Eval fixtures (Prompt 25D). Read-only: it reads the run, candidates and stored
 * assessment from the database, and calls get_player_stats through the read-only MCP producer, the same connector the
 * workflow uses. No model call is made.
 *
 * Usage: node --env-file=../../.env dist/scripts/export-assessment-fixtures.js <out.json> <runId> [<runId>...]
 *
 * Writes only to the given output path. Prints counts and run IDs, never credentials or player names.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb, databaseUrlFromEnv, findAssessmentForRun, findRunById } from '@wonderscout/db';
import { createStdioMcpConnector, MAX_TOOL_CALLS_PER_RUN } from '@wonderscout/scouting-workflow';
import type { AssessmentFixture } from '../evals/assessment-eval.js';

/** The discovery metric set the workflow requests (packages/scouting-workflow DISCOVERY_METRIC_KEYS). */
const DISCOVERY_METRIC_KEYS = ['minutes'];
const MCP_ENTRY = fileURLToPath(new URL('../../../../packages/mcp-server/dist/stdio.js', import.meta.url));

type ToolLike = { name: string; call: (input: unknown, context: unknown) => unknown };

function textOf(value: unknown): unknown {
  if (typeof value === 'string') return JSON.parse(value);
  if (value !== null && typeof value === 'object' && Array.isArray((value as { content?: unknown }).content)) {
    const text = (value as { content: { text?: unknown }[] }).content.map((p) => (typeof p.text === 'string' ? p.text : '')).join('');
    return JSON.parse(text);
  }
  return value;
}

async function main(): Promise<void> {
  const [outPath, ...runIds] = process.argv.slice(2);
  if (outPath === undefined || runIds.length === 0) throw new Error('usage: export-assessment-fixtures.js <out.json> <runId>...');
  const databaseUrl = databaseUrlFromEnv();
  const handle = createDb(databaseUrl, { max: 2 });
  const fixtures: AssessmentFixture[] = [];
  try {
    for (const runId of runIds) {
      const run = await findRunById(handle.db, runId);
      if (run === undefined || run.runType !== 'discovery') throw new Error(`run ${runId} is not a discovery run`);
      const stored = await findAssessmentForRun(handle.db, runId);
      if (stored === undefined) throw new Error(`run ${runId} has no stored assessment`);
      const attempt = stored.attemptId
        ? (await handle.pool.query('select trace_id from scouting_assessment_attempts where id = $1', [stored.attemptId])).rows[0]
        : undefined;
      // The run stores every ranked candidate; the Agent describes only the first MAX_TOOL_CALLS_PER_RUN in rank order
      // (packages/scouting-workflow workflow.ts). The Eval scores that described subset, with the ages in its coverage.
      const rows = (
        await handle.pool.query('select player_id, rank, coverage from scouting_candidates where run_id = $1 order by rank', [runId])
      ).rows as { player_id: string; rank: number; coverage: { age?: unknown } | null }[];
      const described = rows.slice(0, MAX_TOOL_CALLS_PER_RUN);
      const runCandidates = described.map((r) => ({ playerId: r.player_id, rank: r.rank }));
      // Ages are given to the validator only when every described candidate has one (workflow discoveryAgeOf rule).
      const ages = described.map((r) => r.coverage?.age);
      const engineAges = ages.every((age): age is number => typeof age === 'number' && Number.isInteger(age)) ? ages : [];

      const connection = await createStdioMcpConnector({
        entryPath: MCP_ENTRY,
        databaseUrl,
        principalId: run.userId,
        readCapability: 'assessment',
      })();
      const toolResults: Record<string, unknown> = {};
      try {
        const tools = connection.servers.flatMap((s) => s.tools as unknown as ToolLike[]);
        const tool = tools.find((t) => t.name === 'get_player_stats');
        if (tool === undefined) throw new Error('get_player_stats is not exposed by the MCP producer');
        for (const c of runCandidates) {
          const result = await tool.call(
            { playerId: c.playerId, snapshotId: run.snapshotId, metricKeys: DISCOVERY_METRIC_KEYS },
            {},
          );
          toolResults[c.playerId] = textOf(result);
        }
      } finally {
        await connection.close();
      }

      fixtures.push({
        runId,
        assessmentTraceId: (attempt as { trace_id?: string | null } | undefined)?.trace_id ?? null,
        snapshotId: run.snapshotId,
        status: stored.status,
        toolCallCount: stored.toolCallCount,
        toolCallCap: MAX_TOOL_CALLS_PER_RUN,
        runCandidates,
        engineAges,
        toolResults,
        assessment: (stored.assessment as AssessmentFixture['assessment']) ?? null,
      });
      console.log(`exported run ${runId}: status=${stored.status} candidates=${runCandidates.length} tool_results=${Object.keys(toolResults).length}`);
    }
  } finally {
    await handle.close();
  }
  writeFileSync(outPath, JSON.stringify(fixtures, null, 2));
  console.log(`wrote ${fixtures.length} fixture(s)`);
}

await main();
