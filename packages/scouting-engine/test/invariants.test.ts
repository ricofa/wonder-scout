import { describe, expect, it } from 'vitest';
import { evaluateScouting, ROLE_REGISTRY } from '../src/index.js';
import type { PlayerRecord, RoleDefinition, ScoutingQuery } from '../src/index.js';
import { generatedPool } from './fixtures/synthetic.js';

/**
 * Property checks over reproducible random synthetic pools. These do not fix exact numbers; they assert the
 * invariants the TDD requires for every output: no fabricated scores, full traceability, ordering, and bounds.
 */

const SEEDS = [1, 2, 3, 4, 5];
const queries = (role: RoleDefinition): ScoutingQuery[] =>
  (role.supportedSeasons as readonly ScoutingQuery['season'][]).flatMap((season) =>
    ([3, 5] as const).map((limit) => ({
      season,
      roleId: role.id,
      evaluationDate: '2026-05-24',
      ageMin: 18,
      ageMax: 23,
      limit,
    })),
  );

describe.each(SEEDS)('invariants on generated synthetic pool, seed %i', (seed) => {
  const pool: PlayerRecord[] = generatedPool(seed, 600);
  const byId = new Map(pool.map((p) => [p.playerId, p]));

  for (const role of ROLE_REGISTRY) {
    for (const query of queries(role)) {
      it(`${role.id} ${query.season} limit ${query.limit}`, () => {
        const run = evaluateScouting(pool, query, ROLE_REGISTRY);

        // Outcome and run-level abstention agree.
        expect(run.runAbstention === null).toBe(run.outcome === 'recommended');
        expect(run.scoredCandidateCount > 0).toBe(run.outcome === 'recommended');

        // Limit respected, never padded.
        expect(run.candidates.length).toBe(Math.min(query.limit, run.scoredCandidateCount));

        // Ranks are contiguous and fit scores are non-increasing.
        run.candidates.forEach((c, index) => expect(c.rank).toBe(index + 1));
        for (let i = 1; i < run.candidates.length; i += 1) {
          expect(run.candidates[i - 1]?.fitScore ?? 0).toBeGreaterThanOrEqual(run.candidates[i]?.fitScore ?? 0);
        }

        // Each player appears in at most one of candidates / abstentions / exclusions.
        const seen = new Set<string>();
        for (const id of [
          ...run.candidates.map((c) => c.playerId),
          ...run.abstentions.map((a) => a.playerId),
          ...run.exclusions.map((e) => e.playerId),
        ]) {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }

        for (const candidate of run.candidates) {
          const source = byId.get(candidate.playerId);
          if (!source) throw new Error(`candidate ${candidate.playerId} not in input`);

          // Eligibility holds for every candidate.
          expect(source.season).toBe(query.season);
          expect(role.allowedPositions).toContain(source.position);
          expect(source.dob.status).toBe('verified');
          expect(candidate.age).toBeGreaterThanOrEqual(query.ageMin);
          expect(candidate.age).toBeLessThanOrEqual(query.ageMax);
          expect(candidate.minutesPlayed).toBeGreaterThanOrEqual(role.minimumMinutes);

          // Fit score is in bounds and equals the weighted mean of its evidence percentiles.
          expect(candidate.fitScore).toBeGreaterThanOrEqual(0);
          expect(candidate.fitScore).toBeLessThanOrEqual(100);
          const weighted = role.requiredMetrics.reduce((acc, metric) => {
            const e = candidate.evidence.find((x) => x.metricKey === metric.key);
            return acc + metric.weight * (e?.percentile ?? Number.NaN);
          }, 0);
          // Each evidence percentile is rounded to 2 dp (≤ 0.005 per metric, weights sum to 1), and the fit is rounded
          // again (≤ 0.005), so the bound is 0.01 in total, plus float noise.
          expect(Math.abs(weighted - candidate.fitScore)).toBeLessThanOrEqual(0.01 + 1e-9);

          // Every required metric has evidence, traced to the exact input record and never to a null.
          expect(candidate.evidence.map((e) => e.metricKey).sort()).toEqual(
            role.requiredMetrics.map((m) => m.key).sort(),
          );
          for (const evidence of candidate.evidence) {
            const metric = source.metrics[evidence.metricKey];
            expect(metric?.value).toBe(evidence.rawValue);
            expect(metric?.sourceRecordId).toBe(evidence.sourceRecordId);
            expect(source.minutes.sourceRecordId).toBe(evidence.minutesSourceRecordId);
            expect(evidence.rawValue).toBeGreaterThanOrEqual(0);
            expect(evidence.percentile).toBeGreaterThanOrEqual(0);
            expect(evidence.percentile).toBeLessThanOrEqual(100);
            expect(evidence.peerCount).toBeGreaterThanOrEqual(role.minimumPeerCount);
          }
        }

        // Every abstention is typed and carries a reason; no abstained player has a fit score.
        for (const abstention of run.abstentions) {
          expect(abstention.outcome).toBe('insufficient_evidence');
          expect(abstention.detail.length).toBeGreaterThan(0);
          expect(run.candidates.map((c) => c.playerId)).not.toContain(abstention.playerId);
        }

        // Determinism on repeated runs.
        expect(evaluateScouting(pool, query, ROLE_REGISTRY)).toEqual(run);
      });
    }
  }
});

describe('generated pools exercise the gates (sanity, so the invariants above are not vacuous)', () => {
  it('the generated pool contains scored, abstained and excluded players for the advanced playmaker', () => {
    const run = evaluateScouting(generatedPool(1, 600), {
      season: '2025-26',
      roleId: 'advanced-playmaker',
      evaluationDate: '2026-05-24',
      ageMin: 18,
      ageMax: 23,
      limit: 5,
    });
    expect(run.scoredCandidateCount).toBeGreaterThan(0);
    expect(run.abstentions.length).toBeGreaterThan(0);
    expect(run.exclusions.length).toBeGreaterThan(0);
    expect(run.abstentions.some((a) => a.code === 'dob_unverified')).toBe(true);
  });
});
