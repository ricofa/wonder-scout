import { serve } from '@hono/node-server';
import { createDb } from '@wonderscout/db';
import { assertMethodologyReady, loadKnowledgeBase, openMethodologyRuntime } from '@wonderscout/rag';
import { createApp } from './app.js';
import { createAuth } from './auth.js';
import { parseTrustedProxies } from './client-ip.js';
import { loadConfig } from './config.js';
import { createConfiguredDeepScout, createConfiguredDiscoveryAssessmentRunner, createConfiguredRunner, telemetryFromConfig } from './runner.js';

function log(event: string, fields: Record<string, unknown> = {}): void {
  console.error(JSON.stringify({ event, ...fields }));
}

/**
 * Startup order matters: configuration, then the methodology collection, then traffic. If Qdrant is unreachable or the
 * collection does not hold the full active knowledge base, the process exits before it serves any request.
 */
async function main(): Promise<void> {
  const config = loadConfig();
  const trustedProxies = parseTrustedProxies(config.trustedProxies);

  const methodology = await openMethodologyRuntime({
    qdrantUrl: config.qdrant.url,
    qdrantApiKey: config.qdrant.apiKey,
    collection: config.qdrant.collection,
  });
  const expectedChunks = loadKnowledgeBase().chunks.length;
  await assertMethodologyReady(methodology, expectedChunks);

  const handle = createDb(config.databaseUrl);
  const auth = createAuth(handle.db, config.auth);
  const telemetry = telemetryFromConfig(config.lens);
  const app = createApp({
    db: handle.db,
    auth,
    trustedOrigins: config.auth.trustedOrigins,
    trustedProxies,
    runner: createConfiguredRunner(handle.db, config.databaseUrl, config.agent, methodology.retriever, telemetry),
    deepScout: createConfiguredDeepScout(config.agent, config.deepScout, telemetry),
    discoveryAssessmentRunner: createConfiguredDiscoveryAssessmentRunner(handle.db, config.databaseUrl, config.agent, methodology.retriever, telemetry),
    log: (entry) => log('request_error', { ...entry }),
  });

  log('startup', {
    collection: methodology.collection,
    activeMethodologyChunks: expectedChunks,
    agentConfigured: config.agent.openaiApiKey !== undefined,
    lensEnabled: telemetry !== undefined,
    deepScoutEnabled: config.deepScout !== undefined,
    trustedProxies: trustedProxies.size,
    production: config.auth.production,
  });

  const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
    log('listening', { port: info.port });
  });

  const shutdown = async (): Promise<void> => {
    server.close();
    await handle.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((error: unknown) => {
  // Only the error class and a fixed message are printed. Configuration values and connection strings are never echoed.
  const name = error instanceof Error ? error.name : 'UnknownError';
  const message = error instanceof Error ? error.message : 'startup failed';
  log('startup_failed', { name, message });
  process.exit(1);
});
