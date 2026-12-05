import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validateAgentAssessment, type EngineCandidate } from '../src/validate.js';
import type { ToolInvocation } from '../src/tool-evidence.js';
import type { AgentAssessment } from '../src/contracts.js';
import type { MethodologySource } from '../src/validate.js';

/**
 * Deterministic evidence rules, no database or model. Each case is one way an Agent claim can fail to be backed by
 * the tool results recorded in the run. A failure refuses the whole assessment.
 */
const SNAPSHOT_ID = randomUUID();
const PLAYER_ID = randomUUID();

/** One retrieved methodology passage. Assessments cite it by chunk id; anything else must be refused. */
const CHUNK_ID = 'a'.repeat(64);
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

const engine: EngineCandidate[] = [
  { playerId: PLAYER_ID, rank: 1, fitScore: null, allowedMetricKeys: new Set(['passes_completed', 'minutes_played']) },
];

function statsInvocation(metrics: { key: string; observed: boolean; value: number | null; sourceRecordId: string | null }[]): ToolInvocation {
  return {
    toolCallId: 'call_1',
    toolName: 'get_player_stats',
    input: { playerId: PLAYER_ID, snapshotId: SNAPSHOT_ID, metricKeys: ['passes_completed', 'minutes_played'] },
    status: 'ok',
    resultText: JSON.stringify({ snapshotId: SNAPSHOT_ID, playerId: PLAYER_ID, metrics }),
  };
}

function assessmentWithClaim(metricKey: string, value: number): AgentAssessment {
  return {
    verdict: 'candidates_found',
    candidates: [{ playerId: PLAYER_ID, summary: 'Synthetic candidate reviewed.', claims: [{ metricKey, value }] }],
    limitations: ['Synthetic data only.'],
    methodologyRefs: [CHUNK_ID],
  };
}

describe('evidence validation rules', () => {
  it('accepts a claim that matches an observed reading and carries its source record', () => {
    const result = validateAgentAssessment({
      assessment: assessmentWithClaim('passes_completed', 42),
      snapshotId: SNAPSHOT_ID,
      engineCandidates: engine,
      methodology: METHODOLOGY,
      invocations: [
        statsInvocation([{ key: 'passes_completed', observed: true, value: 42, sourceRecordId: 'src-1' }]),
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.assessment.candidates[0]?.claims[0]?.sourceRecordId).toBe('src-1');
  });

  it('refuses a claim for a metric the tool reports as not observed, even when a number is given', () => {
    const result = validateAgentAssessment({
      assessment: assessmentWithClaim('passes_completed', 0),
      snapshotId: SNAPSHOT_ID,
      engineCandidates: engine,
      methodology: METHODOLOGY,
      invocations: [statsInvocation([{ key: 'passes_completed', observed: false, value: null, sourceRecordId: null }])],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.map((r) => r.code)).toEqual(['evidence_unverified']);
  });

  it('refuses an observed reading that has no source record', () => {
    const result = validateAgentAssessment({
      assessment: assessmentWithClaim('passes_completed', 42),
      snapshotId: SNAPSHOT_ID,
      engineCandidates: engine,
      methodology: METHODOLOGY,
      invocations: [statsInvocation([{ key: 'passes_completed', observed: true, value: 42, sourceRecordId: null }])],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.map((r) => r.code)).toEqual(['evidence_unverified']);
  });

  it('refuses a candidate that the engine did not return for this run', () => {
    const stranger = randomUUID();
    const result = validateAgentAssessment({
      assessment: {
        verdict: 'candidates_found',
        candidates: [{ playerId: stranger, summary: 'Not in the run.', claims: [] }],
        limitations: ['Synthetic data only.'],
        methodologyRefs: [CHUNK_ID],
      },
      snapshotId: SNAPSHOT_ID,
      engineCandidates: engine,
      methodology: METHODOLOGY,
      invocations: [statsInvocation([{ key: 'passes_completed', observed: true, value: 42, sourceRecordId: 'src-1' }])],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.map((r) => r.code)).toEqual(['candidate_not_in_run']);
  });

  it('refuses a metric the role does not require', () => {
    const result = validateAgentAssessment({
      assessment: assessmentWithClaim('goals_scored', 3),
      snapshotId: SNAPSHOT_ID,
      engineCandidates: engine,
      methodology: METHODOLOGY,
      invocations: [statsInvocation([{ key: 'goals_scored', observed: true, value: 3, sourceRecordId: 'src-2' }])],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.map((r) => r.code)).toEqual(['evidence_mismatch']);
  });
  it('refuses a methodology chunk that was not retrieved for this run (fabricated citation)', () => {
    const result = validateAgentAssessment({
      assessment: { ...assessmentWithClaim('passes_completed', 42), methodologyRefs: ['b'.repeat(64)] },
      snapshotId: SNAPSHOT_ID,
      engineCandidates: engine,
      methodology: METHODOLOGY,
      invocations: [statsInvocation([{ key: 'passes_completed', observed: true, value: 42, sourceRecordId: 'src-1' }])],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.map((r) => r.code)).toEqual(['methodology_unverified']);
  });

  it('refuses a candidates verdict that cites no methodology', () => {
    const result = validateAgentAssessment({
      assessment: { ...assessmentWithClaim('passes_completed', 42), methodologyRefs: [] },
      snapshotId: SNAPSHOT_ID,
      engineCandidates: engine,
      methodology: METHODOLOGY,
      invocations: [statsInvocation([{ key: 'passes_completed', observed: true, value: 42, sourceRecordId: 'src-1' }])],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.map((r) => r.code)).toEqual(['methodology_missing']);
  });

  it('copies the retrieved source metadata into the verified methodology refs', () => {
    const result = validateAgentAssessment({
      assessment: assessmentWithClaim('passes_completed', 42),
      snapshotId: SNAPSHOT_ID,
      engineCandidates: engine,
      methodology: METHODOLOGY,
      invocations: [statsInvocation([{ key: 'passes_completed', observed: true, value: 42, sourceRecordId: 'src-1' }])],
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.assessment.methodologyRefs).toEqual(METHODOLOGY);
  });
});

describe('numerical grounding of the summary', () => {
  const withSummary = (summary: string): AgentAssessment => ({
    verdict: 'candidates_found',
    candidates: [{ playerId: PLAYER_ID, summary, claims: [{ metricKey: 'passes_completed', value: 42 }] }],
    limitations: ['Synthetic data only.'],
    methodologyRefs: [CHUNK_ID],
  });
  const run = (summary: string) =>
    validateAgentAssessment({
      assessment: withSummary(summary),
      snapshotId: SNAPSHOT_ID,
      engineCandidates: engine,
      methodology: METHODOLOGY,
      invocations: [statsInvocation([{ key: 'passes_completed', observed: true, value: 42, sourceRecordId: 'src-1' }])],
    });

  it('accepts a summary whose numbers are the returned reading, the engine rank or the claimed value', () => {
    expect(run('He completed 42 passes, ranked 1 on the engine list.').ok).toBe(true);
  });

  it('refuses a summary that states a figure the run never retrieved', () => {
    const result = run('He completed 42 passes and 9 key passes.');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.map((r) => r.code)).toEqual(['numeric_unverified']);
  });
});

/**
 * Prompt 25E-B. Two verified candidates with stored ages, alongside a population whose other players the engine could
 * not check for age (date of birth not verified). The engine's population facts are deterministic; the Agent may not
 * restate them, but its analytical limitations stay.
 */
describe('population-scoped limitations (Prompt 25E-B)', () => {
  const SECOND_PLAYER_ID = randomUUID();
  const twoCandidates: EngineCandidate[] = [
    { playerId: PLAYER_ID, rank: 1, fitScore: null, allowedMetricKeys: new Set(['minutes_played']), age: 21 },
    { playerId: SECOND_PLAYER_ID, rank: 2, fitScore: null, allowedMetricKeys: new Set(['minutes_played']), age: 23 },
  ];
  const minutesInvocation = (playerId: string): ToolInvocation => ({
    toolCallId: `call_${playerId}`,
    toolName: 'get_player_stats',
    input: { playerId, snapshotId: SNAPSHOT_ID, metricKeys: ['minutes_played'] },
    status: 'ok',
    resultText: JSON.stringify({
      snapshotId: SNAPSHOT_ID,
      playerId,
      metrics: [{ key: 'minutes_played', observed: true, value: 1240, sourceRecordId: `src-${playerId}` }],
    }),
  });
  const invocations = [minutesInvocation(PLAYER_ID), minutesInvocation(SECOND_PLAYER_ID)];
  const verifiedPair: AgentAssessment = {
    verdict: 'candidates_found',
    candidates: [
      { playerId: PLAYER_ID, summary: 'Synthetic candidate reviewed.', claims: [] },
      { playerId: SECOND_PLAYER_ID, summary: 'Synthetic candidate reviewed.', claims: [] },
    ],
    limitations: ['Only the minutes measure was retrieved for these candidates.'],
    methodologyRefs: [CHUNK_ID],
  };
  // Thirty-nine players were not checked for age because their date of birth is not verified. The population is the
  // engine's, so the text below restates a fact the engine already records.
  const dobRestatement = 'Thirty-nine players lack date of birth evidence, so their age cannot be checked.';
  const thirtyNineDobGaps = Array.from({ length: 39 }, () => ({ code: 'dob_unverified' }));

  it('drops the Agent restatement and records the engine DOB fact when two verified candidates sit beside 39 DOB gaps', () => {
    const result = validateAgentAssessment({
      assessment: { ...verifiedPair, limitations: [dobRestatement, ...verifiedPair.limitations] },
      snapshotId: SNAPSHOT_ID,
      engineCandidates: twoCandidates,
      methodology: METHODOLOGY,
      invocations,
      population: { exclusions: [], abstentions: thirtyNineDobGaps },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assessment.limitations).toContain(
      '39 players could not be checked for age: date of birth is not verified, so age cannot be checked. They are not listed.',
    );
    expect(result.assessment.limitations).not.toContain(dobRestatement);
    expect(result.assessment.limitations).toContain('Only the minutes measure was retrieved for these candidates.');
    expect(result.assessment.limitations).toContain('The engine recorded ages from 21 to 23 for the shortlisted players.');
  });

  it('still refuses an age-absence limitation when the engine recorded no date-of-birth gap (genuine contradiction)', () => {
    const result = validateAgentAssessment({
      assessment: { ...verifiedPair, limitations: [dobRestatement] },
      snapshotId: SNAPSHOT_ID,
      engineCandidates: twoCandidates,
      methodology: METHODOLOGY,
      invocations,
      population: { exclusions: [{ code: 'age_out_of_range' }], abstentions: [] },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.map((r) => r.code)).toEqual(['limitation_contradicts_evidence']);
  });

  it('records the population exclusions as deterministic limitations and keeps analytical limitations', () => {
    const result = validateAgentAssessment({
      assessment: verifiedPair,
      snapshotId: SNAPSHOT_ID,
      engineCandidates: twoCandidates,
      methodology: METHODOLOGY,
      invocations,
      population: {
        exclusions: [{ code: 'age_out_of_range' }, { code: 'age_out_of_range' }, { code: 'below_minimum_minutes' }],
        abstentions: thirtyNineDobGaps,
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assessment.limitations).toEqual(
      expect.arrayContaining([
        '2 players left out: outside the requested age range.',
        '1 player left out: below the minimum minutes.',
      ]),
    );
    // Engine lines come first, then the Agent's own analytical limitation.
    expect(result.assessment.limitations.indexOf('Only the minutes measure was retrieved for these candidates.')).toBeGreaterThan(
      result.assessment.limitations.indexOf('2 players left out: outside the requested age range.'),
    );
  });

  it('drops a DOB restatement on an insufficient-evidence verdict and keeps the engine population lines', () => {
    const result = validateAgentAssessment({
      assessment: {
        verdict: 'insufficient_evidence',
        candidates: [],
        limitations: [dobRestatement, 'No candidate has usable minutes evidence.'],
        methodologyRefs: [],
      },
      snapshotId: SNAPSHOT_ID,
      engineCandidates: twoCandidates,
      methodology: METHODOLOGY,
      invocations: [],
      population: { exclusions: [], abstentions: thirtyNineDobGaps },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assessment.limitations).toEqual([
      '39 players could not be checked for age: date of birth is not verified, so age cannot be checked. They are not listed.',
      'No candidate has usable minutes evidence.',
    ]);
  });
});
