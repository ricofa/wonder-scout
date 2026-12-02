import { fileURLToPath } from 'node:url';
import { OpenAIClient } from '@anvia/openai';
import { createUser, type DbHandle, type User } from '@wonderscout/db';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '@wonderscout/scouting-service';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStdioMcpConnector } from '../../src/mcp-connector.js';
import { runScoutingWorkflow } from '../../src/workflow.js';
import { createLensTelemetry, type LensTelemetry } from '../../src/telemetry.js';
import { loadTransformersEmbeddingModel, type LoadedTransformersEmbeddingModel } from '@anvia/transformers';
import { QdrantVectorClient, type QdrantVectorStore } from '@anvia/qdrant';
import {
  EMBEDDING,
  ingestChunks,
  KNOWLEDGE_BASE_VERSION,
  loadKnowledgeBase,
  QdrantMethodologyRetriever,
  type ChunkMetadata,
} from '@wonderscout/rag';
import { openDb, resetAndMigrate, testDatabaseUrl } from '../helpers.js';

/**
 * LIVE: one bounded workflow run against the real gateway, the real MCP producer, and the `_test` database.
 * Opt-in only: WONDERSCOUT_LIVE_TESTS=1 with TEST_DATABASE_URL, OPENAI_API_KEY, OPENAI_BASE_URL, OPENAI_MODEL_ID.
 * Never logs credentials. Logs only status, reason codes, and counts.
 */
const enabled = process.env['WONDERSCOUT_LIVE_TESTS'] === '1';
const MCP_ENTRY = fileURLToPath(new URL('../../../mcp-server/dist/stdio.js', import.meta.url));
const EXPECTED_MODEL = 'deepseek-v4.1-flash';
const LIVE_TIMEOUT_MS = 200_000;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for live workflow tests`);
  return value;
}

describe.skipIf(!enabled)('live scouting workflow (opt-in)', () => {
  let handle: DbHandle;
  let user: User;
  let snapshot: BuiltSnapshot;

  beforeAll(async () => {
    const url = testDatabaseUrl();
    requireEnv('OPENAI_API_KEY');
    requireEnv('OPENAI_BASE_URL');
    requireEnv('OPENAI_MODEL_ID');
    await resetAndMigrate(url);
    handle = openDb(url);
    user = await createUser(handle.db, { authSubject: 'live-workflow-user', displayName: 'Live workflow user' });
    snapshot = await buildSyntheticSnapshot(handle.db, { label: 'live-main', season: '2025-26', playersPerPosition: 40, seed: 7 });
  }, 300_000);

  afterAll(async () => {
    await handle?.close();
  });

  it('a real model calls WonderScout MCP tools and the workflow validates or abstains on the evidence', { timeout: LIVE_TIMEOUT_MS }, async () => {
    const modelId = requireEnv('OPENAI_MODEL_ID');
    expect(modelId).toBe(EXPECTED_MODEL);
    const model = new OpenAIClient({ apiKey: requireEnv('OPENAI_API_KEY'), baseUrl: requireEnv('OPENAI_BASE_URL') }).completionModel({
      modelId,
      api: 'chat',
    });

    // Production retrieval path: real MiniLM embeddings and a real Qdrant collection, dedicated to this live test.
    const embedder: LoadedTransformersEmbeddingModel = await loadTransformersEmbeddingModel({
      modelId: EMBEDDING.modelId,
      pooling: EMBEDDING.pooling,
      normalize: EMBEDDING.normalize,
    });
    const qdrantUrl = requireEnv('QDRANT_URL').replace(/\/+$/, '');
    const qdrantKey = requireEnv('QDRANT_API_KEY');
    const qdrant = new QdrantVectorClient({ url: qdrantUrl, apiKey: qdrantKey });
    const collection = 'wonderscout_knowledge_v1_wflive';
    const reset = await fetch(`${qdrantUrl}/collections/${collection}`, { method: 'DELETE', headers: { 'api-key': qdrantKey } });
    if (!reset.ok && reset.status !== 404) throw new Error(`Collection reset failed with HTTP ${reset.status}`);
    const store: QdrantVectorStore<string, ChunkMetadata> = qdrant.vectorStore<string, ChunkMetadata>({
      collectionName: collection,
      dimensions: EMBEDDING.dimensions,
      metric: 'cosine',
    });
    await store.ensure();
    const knowledge = loadKnowledgeBase();
    const ingest = await ingestChunks(knowledge.chunks, embedder, store, EMBEDDING.dimensions);
    expect(ingest.chunks).toBe(knowledge.chunks.length);

    // Lens credentials are read from the environment by name and never logged.
    const lens: LensTelemetry = createLensTelemetry({
      baseUrl: requireEnv('ANVIA_LENS_BASE_URL'),
      publicKey: requireEnv('ANVIA_LENS_PUBLIC_KEY'),
      secretKey: requireEnv('ANVIA_LENS_SECRET_KEY'),
      environment: 'live-test',
      release: 'prompt-15',
    });
    const result = await runScoutingWorkflow(
      {
        db: handle.db,
        model,
        telemetry: lens,
        connectMcp: createStdioMcpConnector({ entryPath: MCP_ENTRY, databaseUrl: testDatabaseUrl(), principalId: user.id }),
        methodology: new QdrantMethodologyRetriever(store, embedder, EMBEDDING.dimensions),
        knowledgeBaseVersion: KNOWLEDGE_BASE_VERSION,
        timeoutMs: LIVE_TIMEOUT_MS - 20_000,
        maxTokens: 1500,
        maxTurns: 20,
      },
      { userId: user.id },
      {
        snapshotId: snapshot.snapshot.id,
        season: '2025-26',
        roleId: 'advanced-playmaker',
        evaluationDate: '2026-06-30',
        ageMin: 16,
        ageMax: 25,
        limit: 3,
        brief: 'Shortlist synthetic playmakers for a fictional review',
        idempotencyKey: `live-${Date.now()}`,
      },
    );

    await lens.flush();
    await lens.shutdown();
    await qdrant.close();
    await embedder.close();
    console.info(
      '[live-workflow]',
      JSON.stringify({
        status: result.status,
        traceId: result.traceId,
        methodologyRefs: result.assessment?.methodologyRefs.length ?? 0,
        engineOutcome: result.engineOutcome,
        toolCallCount: result.toolCallCount,
        candidates: result.assessment?.candidates.length ?? 0,
        reasons: result.reasons.map((r) => r.code),
      }),
    );

    // The gateway model must actually use the MCP tools; a run with zero tool calls is not evidence of anything.
    expect(result.engineOutcome).toBe('candidates_found');
    expect(result.toolCallCount).toBeGreaterThanOrEqual(1);
    expect(['validated', 'abstained']).toContain(result.status);
    expect(result.traceId).toMatch(/^[0-9a-f]{32}$/);
    if (result.status === 'validated') {
      expect(result.assessment?.candidates.every((c) => c.claims.every((claim) => claim.sourceRecordId.length > 0))).toBe(true);
    }
  });
});
