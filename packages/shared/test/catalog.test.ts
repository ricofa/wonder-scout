import { describe, expect, it } from 'vitest';
import { CatalogResponseSchema, RunStatusSchema, VerifiedAssessmentSchema } from '../src/index.js';

describe('catalog and run response schemas', () => {
  it('rejects a role availability that carries an unknown reason code', () => {
    const bad = {
      ageBounds: { min: 16, max: 25, defaultMin: 18, defaultMax: 23 },
      candidateLimits: [3, 4, 5],
      briefBounds: { min: 10, max: 300 },
      seasons: [],
      positions: [],
      roles: [
        {
          id: 'x',
          version: '0.1.0',
          label: 'X',
          status: 'provisional',
          allowedPositions: ['AMC'],
          minimumMinutes: 900,
          minimumPeerCount: 20,
          metrics: [],
          availability: [{ season: '2025-26', available: true, reasonCode: 'guessed', reason: '' }],
        },
      ],
    };
    expect(CatalogResponseSchema.safeParse(bad).success).toBe(false);
  });

  it('keeps execution status, scouting outcome and assessment state as separate fields', () => {
    const parsed = RunStatusSchema.parse({
      run: {
        runId: '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e6f',
        snapshotId: '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e70',
        season: '2025-26',
        criteria: { ageMin: 18, ageMax: 23, minMinutes: null, limit: 3, brief: null },
        roleId: 'inside-forward',
        evaluationDate: '2025-12-01',
        runStatus: 'completed',
        scoutingOutcome: 'insufficient_evidence',
        createdAt: '2025-12-01T10:00:00.000Z',
        completedAt: '2025-12-01T10:00:02.000Z',
      },
      assessmentState: 'stored',
      measuredComparisons: [],
      assessment: {
        status: 'abstained',
        modelId: 'none',
        methodologyKbVersion: null,
        toolCallCount: 0,
        assessment: null,
        reasons: [{ code: 'insufficient_evidence', message: 'x' }],
        createdAt: '2025-12-01T10:00:02.000Z',
        legacy: false,
        currentRuleFindings: [],
      },
    });
    expect(parsed.run.runStatus).toBe('completed');
    expect(parsed.run.scoutingOutcome).toBe('insufficient_evidence');
    expect(parsed.assessment?.status).toBe('abstained');
  });

  it('accepts a validated assessment with metric-backed claims and no digits in prose', () => {
    const result = VerifiedAssessmentSchema.safeParse({
      verdict: 'candidates_found',
      candidates: [
        {
          playerId: '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e6f',
          rank: 1,
          fitScore: 71.2,
          summary: 'Strong creator',
          claims: [{ metricKey: 'assists', value: 4, sourceRecordId: 'r1' }],
        },
      ],
      limitations: ['Synthetic data'],
      methodologyRefs: [],
    });
    expect(result.success).toBe(true);
  });
});
