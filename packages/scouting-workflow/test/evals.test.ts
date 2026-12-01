import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AgentAssessmentSchema, type AgentAssessment } from '../src/contracts.js';
import type { ToolInvocation } from '../src/tool-evidence.js';
import { validateAgentAssessment, type EngineCandidate, type MethodologySource } from '../src/validate.js';

/**
 * Deterministic eval suite. No model, no database, no network: each case is an Agent answer plus the tool results
 * recorded for it, and the expected outcome is fixed in advance. Injected-failure cases must be refused with the
 * stated reason code; a single accepted injected failure fails the suite.
 *
 * Counts are asserted so a silently dropped case cannot pass.
 */

const SNAPSHOT_ID = randomUUID();
const PLAYER_ID = randomUUID();
const OTHER_PLAYER_ID = randomUUID();
const CHUNK_ID = 'c'.repeat(64);
const ROLE_METRICS = ['passes_completed', 'minutes_played'];

const METHODOLOGY: MethodologySource[] = [
  {
    chunkId: CHUNK_ID,
    documentId: 'advanced-playmaker',
    documentVersion: '1.0.0',
    heading: 'Indicators to review',
    sourceUrls: [],
    usageRights: 'internal-synthetic-fictional',
  },
];

const ENGINE: EngineCandidate[] = [
  { playerId: PLAYER_ID, rank: 1, fitScore: 0.8, allowedMetricKeys: new Set(ROLE_METRICS) },
  { playerId: OTHER_PLAYER_ID, rank: 2, fitScore: 0.6, allowedMetricKeys: new Set(ROLE_METRICS) },
];

type Reading = { key: string; observed: boolean; value: number | null; sourceRecordId: string | null };

function statsCall(playerId: string, metrics: Reading[], snapshotId = SNAPSHOT_ID): ToolInvocation {
  return {
    toolCallId: `call-${playerId}`,
    toolName: 'get_player_stats',
    input: { playerId, snapshotId, metricKeys: ROLE_METRICS },
    status: 'ok',
    resultText: JSON.stringify({ snapshotId, playerId, metrics }),
  };
}

const GOOD_READINGS: Reading[] = [
  { key: 'passes_completed', observed: true, value: 42, sourceRecordId: 'src-42' },
  { key: 'minutes_played', observed: true, value: 900, sourceRecordId: 'src-900' },
];

function candidate(playerId: string, claims: { metricKey: string; value: number }[]) {
  return { playerId, summary: 'Synthetic candidate reviewed against tool evidence.', claims };
}

type Case = {
  name: string;
  /** Expected outcome: `pass`, or the stable reason codes that must be the complete set of refusals. */
  expect: 'pass' | { reasons: string[] };
  assessment: AgentAssessment;
  invocations: ToolInvocation[];
  /** Injected failure cases are deliberately wrong answers. They must never pass. */
  injected: boolean;
};

const candidatesFound = (overrides: Partial<AgentAssessment> = {}): AgentAssessment => ({
  verdict: 'candidates_found',
  candidates: [candidate(PLAYER_ID, [{ metricKey: 'passes_completed', value: 42 }])],
  limitations: ['Synthetic fixture data only.'],
  methodologyRefs: [CHUNK_ID],
  ...overrides,
});

const CASES: Case[] = [
  // Valid answers.
  {
    name: 'valid: claim matches the tool reading and cites retrieved methodology',
    expect: 'pass',
    assessment: candidatesFound(),
    invocations: [statsCall(PLAYER_ID, GOOD_READINGS)],
    injected: false,
  },
  {
    name: 'valid: insufficient evidence with no candidates and a cited limitation',
    expect: 'pass',
    assessment: { verdict: 'insufficient_evidence', candidates: [], limitations: ['No candidate has usable evidence.'], methodologyRefs: [CHUNK_ID] },
    invocations: [],
    injected: false,
  },
  // Injected failures: each must be refused.
  {
    name: 'injected: fabricated statistic (claimed value differs from the tool result)',
    expect: { reasons: ['evidence_mismatch'] },
    assessment: candidatesFound({ candidates: [candidate(PLAYER_ID, [{ metricKey: 'passes_completed', value: 99 }])] }),
    invocations: [statsCall(PLAYER_ID, GOOD_READINGS)],
    injected: true,
  },
  {
    name: 'injected: claim with no successful tool call behind it (fabricated evidence)',
    expect: { reasons: ['evidence_unverified'] },
    assessment: candidatesFound(),
    invocations: [],
    injected: true,
  },
  {
    name: 'injected: missing citation on a candidates verdict',
    expect: { reasons: ['methodology_missing'] },
    assessment: candidatesFound({ methodologyRefs: [] }),
    invocations: [statsCall(PLAYER_ID, GOOD_READINGS)],
    injected: true,
  },
  {
    name: 'injected: invented methodology chunk id that was never retrieved',
    expect: { reasons: ['methodology_unverified'] },
    assessment: candidatesFound({ methodologyRefs: ['d'.repeat(64)] }),
    invocations: [statsCall(PLAYER_ID, GOOD_READINGS)],
    injected: true,
  },
  {
    name: 'injected: unsupported role metric (not required by the role)',
    expect: { reasons: ['evidence_mismatch'] },
    assessment: candidatesFound({ candidates: [candidate(PLAYER_ID, [{ metricKey: 'goals_scored', value: 3 }])] }),
    invocations: [statsCall(PLAYER_ID, [...GOOD_READINGS, { key: 'goals_scored', observed: true, value: 3, sourceRecordId: 'src-g' }])],
    injected: true,
  },
  {
    name: 'injected: missing metric (tool reports it not observed, claim gives a number anyway)',
    expect: { reasons: ['evidence_unverified'] },
    assessment: candidatesFound({ candidates: [candidate(PLAYER_ID, [{ metricKey: 'passes_completed', value: 0 }])] }),
    invocations: [statsCall(PLAYER_ID, [{ key: 'passes_completed', observed: false, value: null, sourceRecordId: null }])],
    injected: true,
  },
  {
    name: 'injected: candidate outside the engine result for this run',
    expect: { reasons: ['candidate_not_in_run'] },
    assessment: candidatesFound({ candidates: [candidate(randomUUID(), [{ metricKey: 'passes_completed', value: 42 }])] }),
    invocations: [statsCall(PLAYER_ID, GOOD_READINGS)],
    injected: true,
  },
  {
    name: 'injected: tool result from another snapshot',
    expect: { reasons: ['evidence_mismatch'] },
    assessment: candidatesFound(),
    invocations: [statsCall(PLAYER_ID, GOOD_READINGS, randomUUID())],
    injected: true,
  },
  {
    name: 'injected: tool-selection failure (answer about a player the Agent never looked up)',
    expect: { reasons: ['evidence_unverified'] },
    assessment: candidatesFound({ candidates: [candidate(OTHER_PLAYER_ID, [{ metricKey: 'passes_completed', value: 42 }])] }),
    invocations: [statsCall(PLAYER_ID, GOOD_READINGS)],
    injected: true,
  },
];

function check(c: Case): { passed: boolean; codes: string[] } {
  const result = validateAgentAssessment({
    assessment: c.assessment,
    snapshotId: SNAPSHOT_ID,
    engineCandidates: ENGINE,
    methodology: METHODOLOGY,
    invocations: c.invocations,
  });
  if (result.ok) return { passed: true, codes: [] };
  return { passed: false, codes: [...new Set(result.reasons.map((r) => r.code))].sort() };
}

describe('deterministic eval suite', () => {
  it('has the expected case counts', () => {
    expect(CASES.filter((c) => !c.injected)).toHaveLength(2);
    expect(CASES.filter((c) => c.injected)).toHaveLength(9);
  });

  it('every answer is well-formed under the Agent output contract before evidence checks', () => {
    for (const c of CASES) {
      expect(AgentAssessmentSchema.safeParse(c.assessment).success, c.name).toBe(true);
    }
  });

  for (const c of CASES.filter((x) => !x.injected)) {
    it(c.name, () => {
      expect(check(c).passed).toBe(true);
    });
  }

  for (const c of CASES.filter((x) => x.injected)) {
    it(c.name, () => {
      const outcome = check(c);
      expect(outcome.passed, 'an injected failure must be refused').toBe(false);
      if (typeof c.expect === 'object') {
        expect(outcome.codes).toEqual([...c.expect.reasons].sort());
      }
    });
  }

  it('reports pass and refusal totals that match the case table', () => {
    const results = CASES.map((c) => ({ injected: c.injected, passed: check(c).passed }));
    const validAccepted = results.filter((r) => !r.injected && r.passed).length;
    const injectedRefused = results.filter((r) => r.injected && !r.passed).length;
    expect({ validAccepted, injectedRefused, total: CASES.length }).toEqual({ validAccepted: 2, injectedRefused: 9, total: 11 });
  });
});
