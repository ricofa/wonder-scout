import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, findRunById, listRunCandidates, type DbHandle, type User } from '@wonderscout/db';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '@wonderscout/scouting-service';
import type { ScoutingContext } from '@wonderscout/scouting-service';
import { LexicalMethodologyRetriever, loadKnowledgeBase } from '@wonderscout/rag';
import { fileURLToPath } from 'node:url';
import { createStdioMcpConnector, type McpConnector } from '../src/mcp-connector.js';
import { discoveryEngineLimitations, runDiscoveryAssessment, type ScoutingWorkflowDeps } from '../src/workflow.js';
import { extractToolInvocations } from '../src/tool-evidence.js';
import { openDb, testDatabaseUrl } from './helpers.js';
import {
  ScriptedModel,
  answerDiscoveryFromEvidence,
  notJson,
  requestStatsByCandidateRef,
  requestStatsForAllCandidates,
  requestStatsForOutsider,
  type ScriptStep,
} from './scripted-model.js';

/**
 * Discovery-based AI assessment (Prompt 24C), end to end on the synthetic fixture with a ScriptedModel: no network, no
 * paid call. Discovery runs have no role, no fit scores, and the Agent sees only the `minutes` metric.
 */
const MCP_ENTRY = fileURLToPath(new URL('../../mcp-server/dist/stdio.js', import.meta.url));

let handle: DbHandle;
let snapshot: BuiltSnapshot;
let user: User;
const ctx = (): ScoutingContext => ({ userId: user.id });
const knowledge = loadKnowledgeBase();
const methodology = new LexicalMethodologyRetriever(knowledge.chunks);

function depsFor(model: ScriptedModel, extra: Partial<ScoutingWorkflowDeps> = {}): ScoutingWorkflowDeps {
  const connectMcp: McpConnector = createStdioMcpConnector({
    entryPath: MCP_ENTRY,
    databaseUrl: testDatabaseUrl(),
    principalId: user.id,
  });
  return { db: handle.db, model, connectMcp, methodology, timeoutMs: 60_000, ...extra };
}

/** Discovery has no idempotency key: every call creates its own run. The label only names the test. */
function requestFor(_label: string, overrides: Record<string, unknown> = {}) {
  return {
    discovery: {
      snapshotId: snapshot.snapshot.id,
      season: '2025-26',
      families: ['FW', 'AMF'],
      evaluationDate: '2026-06-30',
      ageMin: 16,
      ageMax: 25,
      minutes: 450,
      ...overrides,
    },
    brief: 'Find synthetic forwards for a review shortlist',
  };
}

/** Records every prompt the model is given, so the test can inspect what the Agent was told. */
function recording(step: ScriptStep, into: string[]): ScriptStep {
  return (request, options) => {
    into.push(JSON.stringify(request.chatHistory));
    return step(request, options);
  };
}

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  user = await createUser(handle.db, { authSubject: 'discovery-assessment-user', displayName: 'Discovery assessment' });
  snapshot = await buildSyntheticSnapshot(handle.db, {
    label: 'discovery-assessment',
    season: '2025-26',
    playersPerPosition: 40,
    seed: 11,
  });
});

afterAll(async () => {
  await handle.close();
});

describe('discovery-based AI assessment (ScriptedModel, synthetic fixture)', () => {
  it('stores a validated discovery assessment on a discovery run with no role and no fit scores', async () => {
    const model = new ScriptedModel('scripted-discovery-ok', [requestStatsForAllCandidates, answerDiscoveryFromEvidence()]);
    const result = await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-ok-1'));

    expect(result.engineOutcome).toBe('candidates_found');
    expect(result.status).toBe('validated');
    expect(result.assessment?.candidates.length).toBeGreaterThan(0);

    const run = await findRunById(handle.db, result.runId);
    expect(run?.runType).toBe('discovery');
    expect(run?.roleId).toBeNull();

    const candidates = await listRunCandidates(handle.db, result.runId);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((c) => c.fitScore === null)).toBe(true);
  });

  it('gives the Agent a discovery prompt with no role and position-selected, validated metrics only', async () => {
    const seen: string[] = [];
    const model = new ScriptedModel('scripted-discovery-prompt', [
      recording(requestStatsForAllCandidates, seen),
      recording(answerDiscoveryFromEvidence(), seen),
    ]);
    const result = await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-prompt-1'));

    expect(result.status).toBe('validated');
    const prompt = seen.join('\n');
    // The chat history stores the prompt as escaped JSON text.
    expect(prompt).toContain('\\"mode\\":\\"discovery\\"');
    expect(prompt).not.toContain('advanced-playmaker');
    expect(prompt).not.toContain('fitScore');
    // Each candidate carries its own list: minutes plus the validated measures for its family (Prompt 25E-C).
    expect(prompt).toContain('\\"metricKeys\\":[\\"minutes\\"');
    expect(prompt).toContain('\\"big_chances\\"');
    expect(prompt).not.toContain('through_balls');
    expect(prompt).not.toContain('big_chances_created');
  });

  it('refuses a claim for a metric outside the candidate family list', async () => {
    const base = answerDiscoveryFromEvidence();
    const withUnlistedClaim: ScriptStep = (request, options) => {
      const parts = base(request, options) as { type: string; text?: string }[];
      return parts.map((part) => {
        if (part.type !== 'text' || part.text === undefined) return part;
        const answer = JSON.parse(part.text) as { candidates: { claims: { metricKey: string; value: number }[] }[] };
        for (const c of answer.candidates) c.claims.push({ metricKey: 'through_balls', value: 1 });
        return { type: 'text', text: JSON.stringify(answer) };
      }) as never;
    };
    const model = new ScriptedModel('scripted-discovery-unlisted', [requestStatsForAllCandidates, withUnlistedClaim]);
    const result = await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-unlisted-1'));

    expect(result.status).not.toBe('validated');
  });

  it('records the unvalidated-measures line before the Agent limitations in the stored assessment', async () => {
    const model = new ScriptedModel('scripted-discovery-limitations', [
      requestStatsForAllCandidates,
      answerDiscoveryFromEvidence(),
    ]);
    const result = await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-limits-1'));

    expect(result.status).toBe('validated');
    // Order: population facts, then engine lines, then the Agent's own limitations (Prompt 25E-B composition).
    const limitations = result.assessment?.limitations ?? [];
    const engineLine = limitations.indexOf(
      'Measures not yet validated against provider data (through balls and big chances created) were not requested.',
    );
    const agentLine = limitations.indexOf('Synthetic fixture data only; no real players are referenced.');
    expect(engineLine).toBeGreaterThanOrEqual(0);
    expect(engineLine).toBeLessThan(agentLine);
  });

  it('records the no-validated-measure line for goalkeepers and centre-backs', () => {
    expect(discoveryEngineLimitations(['GK', 'DC', 'FW', 'Sub', null])).toEqual([
      'Measures not yet validated against provider data (through balls and big chances created) were not requested.',
      'No validated performance measure is available for centre-backs, so only minutes were retrieved for them.',
      'No validated performance measure is available for goalkeepers, so only minutes were retrieved for them.',
    ]);
  });

  it('makes no automatic retry when the Agent output is invalid', async () => {
    let answers = 0;
    const invalid: ScriptStep = (request, options) => {
      answers += 1;
      return notJson(request, options);
    };
    const model = new ScriptedModel('scripted-discovery-no-retry', [requestStatsForAllCandidates, invalid]);
    const result = await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-no-retry-1'));

    expect(result.status).not.toBe('validated');
    expect(answers).toBe(1);
  });

  it('abstains when a discovery claim does not match the tool reading', async () => {
    const model = new ScriptedModel('scripted-discovery-mismatch', [
      requestStatsForAllCandidates,
      answerDiscoveryFromEvidence({ shiftValue: 1 }),
    ]);
    const result = await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-mismatch-1'));

    expect(result.status).toBe('abstained');
    expect(result.reasons.length).toBeGreaterThan(0);
  });

  it('refuses a summary that contains digits: every number must come from a claim', async () => {
    const model = new ScriptedModel('scripted-discovery-digits', [
      requestStatsForAllCandidates,
      answerDiscoveryFromEvidence({ summary: 'The player logged 987654 minutes in the fixture.' }),
    ]);
    const result = await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-digits-1'));

    expect(result.status).not.toBe('validated');
    expect(result.reasons.map((r) => r.code)).toContain('agent_output_invalid');
  });

  it('rejects a request with an unknown family before any run is created', async () => {
    const model = new ScriptedModel('scripted-unused', [requestStatsForAllCandidates]);
    await expect(
      runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-bad-family-1', { families: ['XX'] })),
    ).rejects.toMatchObject({ code: 'request_invalid' });
    expect(model.calls).toBe(0);
  });
});

describe('candidate references in discovery tool calls (Prompt 25D, ScriptedModel, real stdio MCP)', () => {
  it('resolves C<rank> references to the canonical ids and stores a validated assessment', async () => {
    const model = new ScriptedModel('scripted-discovery-refs', [requestStatsByCandidateRef, answerDiscoveryFromEvidence()]);
    const result = await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-refs-1'));

    expect(result.status).toBe('validated');
    expect(result.toolCallCount).toBe(result.assessment?.candidates.length);
  });

  it('refuses a playerId that is not a candidate of the run, and the MCP server never sees it', async () => {
    const outsider = '00000000-0000-4000-8000-000000000001';
    const seen: { status: string; resultText: string }[] = [];
    const capture: ScriptStep = (request, options) => {
      for (const i of extractToolInvocations(request.chatHistory)) seen.push({ status: i.status, resultText: i.resultText });
      return answerDiscoveryFromEvidence()(request, options);
    };
    const model = new ScriptedModel('scripted-discovery-outsider', [requestStatsForOutsider(outsider), capture]);
    await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-outsider-1'));

    const refusal = seen.find((s) => s.resultText.includes('candidate_not_in_run'));
    expect(refusal?.status).toBe('error');
    expect(seen.some((s) => s.resultText.includes(outsider))).toBe(false);
  });
});


describe('discovery assessment candidate limit (Prompt 25E)', () => {
  it('describes 3 candidates when no limit is sent, and stores every discovered candidate', async () => {
    const model = new ScriptedModel('scripted-discovery-limit-default', [
      requestStatsForAllCandidates,
      answerDiscoveryFromEvidence(),
    ]);
    const result = await runDiscoveryAssessment(depsFor(model), ctx(), requestFor('disc-limit-default'));

    expect(result.status).toBe('validated');
    expect(result.assessment?.candidates).toHaveLength(3);
    // Discovery is never capped by the assessment limit: every candidate stays on the run.
    expect((await listRunCandidates(handle.db, result.runId)).length).toBeGreaterThan(5);
  });

  it('describes exactly 5 candidates when 5 is requested', async () => {
    const model = new ScriptedModel('scripted-discovery-limit-five', [
      requestStatsForAllCandidates,
      answerDiscoveryFromEvidence(),
    ]);
    const result = await runDiscoveryAssessment(
      depsFor(model),
      ctx(),
      { ...requestFor('disc-limit-five'), candidateLimit: 5 },
    );

    expect(result.status).toBe('validated');
    expect(result.assessment?.candidates).toHaveLength(5);
  });

  it('rejects a limit outside 3 or 5 before any run is created', async () => {
    const model = new ScriptedModel('scripted-discovery-limit-bad', []);
    await expect(
      runDiscoveryAssessment(depsFor(model), ctx(), { ...requestFor('disc-limit-bad'), candidateLimit: 4 }),
    ).rejects.toThrow();
  });
});
