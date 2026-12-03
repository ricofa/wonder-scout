/**
 * No-cost Bruno verification server (test-only tooling, never shipped).
 *
 * It serves the real Hono application on the isolated `_test` database, with ScriptedModel as the Agent. Safety by
 * construction:
 *   - The database comes from `testDatabaseUrl()`, which refuses any database whose name does not end in `_test`.
 *   - Configuration is built from an explicit allow-list of variables. Provider settings (`OPENAI_*`) are never read,
 *     This file does not import `@anvia/openai`. `src/runner.ts` loads that package as a module, but only
 *     `createConfiguredRunner` constructs a client, and this harness never calls it. The Agent is always ScriptedModel.
 *   - Retrieval is the lexical test double, so Qdrant is never contacted. The Qdrant placeholders below are only there
 *     to satisfy configuration validation.
 *   - A fresh ScriptedModel is built per run, so every run starts at the first scripted step.
 *   - The `/__harness/stats` route reports model calls and run counts. It binds to 127.0.0.1 only.
 *
 * Start it with `pnpm --filter @wonderscout/api run bruno:harness` (see bruno/README.md).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createDb } from '@wonderscout/db';
import { LexicalMethodologyRetriever, loadKnowledgeBase } from '@wonderscout/rag';
import { buildSyntheticSnapshot } from '@wonderscout/scouting-service';
import { createApp } from '../../src/app.js';
import { createAuth } from '../../src/auth.js';
import { parseTrustedProxies } from '../../src/client-ip.js';
import { loadConfig } from '../../src/config.js';
import { createScoutingRunner } from '../../src/runner.js';
import { testDatabaseUrl } from '../helpers.js';
import { ScriptedModel, answerFromEvidence, requestStatsForAllCandidates } from '../scripted-model.js';

const databaseUrl = testDatabaseUrl();
const port = Number(process.env['HARNESS_PORT'] ?? 3100);
// The browser origin allowed to call the harness. Defaults to the stubbed-test web server; the integration run sets its own.
const originAllowed = process.env['HARNESS_ORIGIN'] ?? 'http://localhost:5173';

// Allow-list only: no OPENAI_* variable, no Lens variable, nothing else from the host environment.
const config = loadConfig({
  DATABASE_URL: databaseUrl,
  QDRANT_URL: 'http://127.0.0.1:1',
  QDRANT_API_KEY: 'placeholder-not-contacted',
  PORT: String(port),
  API_BASE_URL: `http://localhost:${port}`,
  API_TRUSTED_ORIGINS: originAllowed,
  API_AUTH_SECRET: process.env['API_AUTH_SECRET'] ?? randomBytes(32).toString('hex'),
  API_SIGN_UP_MAX_ATTEMPTS: process.env['API_SIGN_UP_MAX_ATTEMPTS'] ?? '1000',
  API_SIGN_IN_MAX_ATTEMPTS: process.env['API_SIGN_IN_MAX_ATTEMPTS'] ?? '1000',
});

// Pass the built stdio server explicitly, resolved through the workspace package rather than the working directory, so
// the harness runs the same way from any folder and from its compiled output location.
const mcpEntryPath = join(dirname(createRequire(import.meta.url).resolve('@wonderscout/mcp-server')), 'stdio.js');
if (!existsSync(mcpEntryPath)) {
  throw new Error(`MCP stdio server is not built at ${mcpEntryPath}; run pnpm --filter @wonderscout/mcp-server run build`);
}

const handle = createDb(databaseUrl);
const stats = { modelCalls: 0 };
const methodology = new LexicalMethodologyRetriever(loadKnowledgeBase().chunks);

const runner = (ctx: Parameters<ReturnType<typeof createScoutingRunner>>[0], input: unknown, options: Parameters<ReturnType<typeof createScoutingRunner>>[2]) => {
  const model = new ScriptedModel('scripted-harness', [requestStatsForAllCandidates, answerFromEvidence()]);
  const realCompletion = model.completion.bind(model);
  model.completion = async (request, callOptions) => {
    stats.modelCalls += 1;
    return realCompletion(request, callOptions);
  };
  return createScoutingRunner({ db: handle.db, model, methodology, databaseUrl, mcpEntryPath })(ctx, input, options);
};

const auth = createAuth(handle.db, config.auth);
const app = createApp({
  db: handle.db,
  auth,
  trustedOrigins: config.auth.trustedOrigins,
  trustedProxies: parseTrustedProxies(config.trustedProxies),
  runner,
  log: (entry) => console.error(JSON.stringify({ ...entry, event: 'request_error' })),
});

const built = await buildSyntheticSnapshot(handle.db, {
  label: `bruno-${randomUUID()}`,
  season: '2025-26',
  playersPerPosition: 40,
  seed: 11,
});

const outer = new Hono();
outer.get('/__harness/stats', async (c) => {
  const rows = await handle.pool.query<{ n: number }>('select count(*)::int as n from scouting_runs');
  return c.json({ modelCalls: stats.modelCalls, runCount: rows.rows[0]?.n ?? 0, agent: 'ScriptedModel' });
});
outer.all('*', (c) => app.fetch(c.req.raw));

const server = serve({ fetch: outer.fetch, port, hostname: '127.0.0.1' }, () => {
  console.error(
    JSON.stringify({ event: 'ready', port, snapshotId: built.snapshot.id, agent: 'ScriptedModel', database: 'test' }),
  );
});

const shutdown = async (): Promise<void> => {
  server.close();
  await handle.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
