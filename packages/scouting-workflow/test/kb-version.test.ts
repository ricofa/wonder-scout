import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, findRunById, scoutingAssessments, type DbHandle, type User } from '@wonderscout/db';
import { buildSyntheticSnapshot, type BuiltSnapshot, type ScoutingContext } from '@wonderscout/scouting-service';
import { LexicalMethodologyRetriever, loadKnowledgeBase, KNOWLEDGE_BASE_VERSION, type MethodologyRetriever } from '@wonderscout/rag';
import { createStdioMcpConnector } from '../src/mcp-connector.js';
import { runScoutingWorkflow, type ScoutingWorkflowDeps } from '../src/workflow.js';
import { openDb, testDatabaseUrl } from './helpers.js';
import { ScriptedModel, answerFromEvidence, requestStatsForAllCandidates } from './scripted-model.js';

/**
 * Methodology knowledge base version provenance. The methodology version is persisted with the assessment,
 * separately from the scoring version on the run. Synthetic data only; the Agent is scripted (no paid calls).
 */
const MCP_ENTRY = fileURLToPath(new URL('../../mcp-server/dist/stdio.js', import.meta.url));
const RELABELLED_VERSION = 'kb-methodology-relabelled-test';

let handle: DbHandle;
let user: User;
let snapshot: BuiltSnapshot;
const knowledge = loadKnowledgeBase();
const lexical = new LexicalMethodologyRetriever(knowledge.chunks);
// Same chunks and text, but labelled as a different knowledge base version. Retrieval is filtered by that label.
const relabelled = new LexicalMethodologyRetriever(knowledge.chunks.map((c) => ({ ...c, knowledgeBaseVersion: RELABELLED_VERSION })));

const ctx = (): ScoutingContext => ({ userId: user.id });

function depsFor(model: ScriptedModel, extra: Partial<ScoutingWorkflowDeps>): ScoutingWorkflowDeps {
  return {
    db: handle.db,
    model,
    connectMcp: createStdioMcpConnector({ entryPath: MCP_ENTRY, databaseUrl: testDatabaseUrl(), principalId: user.id }),
    methodology: lexical,
    timeoutMs: 60_000,
    ...extra,
  };
}

function requestFor(key: string) {
  return {
    snapshotId: snapshot.snapshot.id,
    season: '2025-26',
    roleId: 'advanced-playmaker',
    evaluationDate: '2026-06-30',
    ageMin: 16,
    ageMax: 25,
    limit: 5,
    brief: 'Methodology version provenance check',
    idempotencyKey: key,
  };
}

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  user = await createUser(handle.db, { authSubject: `kb-version-${randomUUID()}`, displayName: 'KB version user' });
  snapshot = await buildSyntheticSnapshot(handle.db, { label: 'kb-version', season: '2025-26', playersPerPosition: 40, seed: 13 });
}, 300_000);

afterAll(async () => {
  await handle?.close();
});

describe('methodology version mismatch (fail closed)', () => {
  it('abstains with methodology_unverified when retrieved passages carry a different version, and stores no version', async () => {
    const stale: MethodologyRetriever = {
      retrieve: async (query) => (await lexical.retrieve(query)).map((p) => ({ ...p, knowledgeBaseVersion: 'kb-stale-other' })),
    };
    const model = new ScriptedModel('kb-mismatch', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(depsFor(model, { methodology: stale }), ctx(), requestFor('kb-mismatch-1'));

    expect(result.status).toBe('abstained');
    expect(result.reasons.map((r) => r.code)).toEqual(['methodology_unverified']);
    expect(result.methodologyKbVersion).toBeNull();
    expect(model.calls).toBe(0);
    const rows = await handle.db.select().from(scoutingAssessments);
    expect(rows.find((r) => r.runId === result.runId)?.methodologyKbVersion).toBeNull();
  }, 120_000);
});

describe('methodology version persistence', () => {
  it('persists the methodology version separately from the scoring version, and replays the stored value', async () => {
    const model = new ScriptedModel('kb-persist', [requestStatsForAllCandidates, answerFromEvidence()]);
    const key = 'kb-persist-1';
    const first = await runScoutingWorkflow(
      depsFor(model, { methodology: relabelled, knowledgeBaseVersion: RELABELLED_VERSION }),
      ctx(),
      requestFor(key),
    );

    expect(first.status).toBe('validated');
    expect(first.methodologyKbVersion).toBe(RELABELLED_VERSION);
    const run = await findRunById(handle.db, first.runId);
    // The scoring version on the run is the engine's role version, not the methodology knowledge base version.
    expect(run?.kbVersion).not.toBe(RELABELLED_VERSION);
    expect(run?.kbVersion).not.toBe(KNOWLEDGE_BASE_VERSION);

    const rows = await handle.db.select().from(scoutingAssessments);
    expect(rows.find((r) => r.runId === first.runId)?.methodologyKbVersion).toBe(RELABELLED_VERSION);

    // Replay with a different configured version must return what was stored, not the current configuration.
    const replay = await runScoutingWorkflow(depsFor(model, { methodology: lexical }), ctx(), requestFor(key));
    expect(replay.replayed).toBe(true);
    expect(replay.methodologyKbVersion).toBe(RELABELLED_VERSION);
    expect(model.calls).toBe(2);
  }, 120_000);

  it('records the requested version for a missing-methodology abstention and makes no model call', async () => {
    const empty: MethodologyRetriever = { retrieve: async () => [] };
    const model = new ScriptedModel('kb-empty', [requestStatsForAllCandidates, answerFromEvidence()]);
    const result = await runScoutingWorkflow(
      depsFor(model, { methodology: empty, knowledgeBaseVersion: RELABELLED_VERSION }),
      ctx(),
      requestFor('kb-empty-1'),
    );

    expect(result.reasons.map((r) => r.code)).toEqual(['missing_methodology']);
    expect(result.methodologyKbVersion).toBe(RELABELLED_VERSION);
    expect(model.calls).toBe(0);
  }, 120_000);
});
