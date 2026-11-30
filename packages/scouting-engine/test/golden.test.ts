import { describe, expect, it } from 'vitest';
import { evaluateScouting, INSIDE_FORWARD, ROLE_REGISTRY } from '../src/index.js';
import type { ScoutingQuery } from '../src/index.js';
import { BASE_QUERY, amcGoldenPool, amcTiedPool, fwlGoldenPool, syntheticPlayer } from './fixtures/synthetic.js';

/*
 * Golden expectations are derived by hand:
 *  - Golden AMC pool: 20 players, all metrics = i, 900 minutes. Per-90 = i/10.
 *    Percentile(i) = (i - 0.5) * 5, because each value has (i - 1) below and one equal (itself) among 20 peers.
 *    Role fit = sum(weights) * percentile = percentile, since weights sum to 1.0.
 *  - Ranking: fitScore desc, minutes desc, playerId asc.
 */

const ap = ROLE_REGISTRY[0];

describe('golden: advanced playmaker on 20 AMC synthetic players', () => {
  const run = evaluateScouting(amcGoldenPool(20), BASE_QUERY);

  it('is recommended with 20 scored candidates and no abstentions or exclusions', () => {
    expect(run.outcome).toBe('recommended');
    expect(run.runAbstention).toBeNull();
    expect(run.scoredCandidateCount).toBe(20);
    expect(run.abstentions).toEqual([]);
    expect(run.exclusions).toEqual([]);
  });

  it('returns the top 5 by fit score with the hand-derived scores (i - 0.5) * 5', () => {
    expect(run.candidates.map((c) => [c.rank, c.playerId, c.fitScore])).toEqual([
      [1, 'syn-amc-20', 97.5],
      [2, 'syn-amc-19', 92.5],
      [3, 'syn-amc-18', 87.5],
      [4, 'syn-amc-17', 82.5],
      [5, 'syn-amc-16', 77.5],
    ]);
  });

  it('traces the top candidate to its synthetic inputs, per-90 values and peer counts', () => {
    const top = run.candidates[0];
    expect(top).toBeDefined();
    const keyPasses = top?.evidence.find((e) => e.metricKey === 'key_passes');
    expect(keyPasses).toEqual({
      type: 'player_stat',
      playerId: 'syn-amc-20',
      season: '2025-26',
      position: 'AMC',
      metricKey: 'key_passes',
      normalization: 'per90',
      rawValue: 20,
      normalizedValue: 2,
      sourceRecordId: 'src:syn-amc-20:key_passes',
      minutesSourceRecordId: 'src:syn-amc-20:minutes',
      minutesPlayed: 900,
      direction: 'higher',
      percentile: 97.5,
      peerCount: 20,
    });
  });

  it('reports one evidence entry per required metric', () => {
    for (const candidate of run.candidates) {
      expect(candidate.evidence.map((e) => e.metricKey)).toEqual(ap?.requiredMetrics.map((m) => m.key));
    }
  });

  it('reports the comparable peer pool per metric (20 each, all AMC, openplay)', () => {
    expect(run.peerPools).toEqual(
      ['assists', 'big_chances_created', 'key_passes', 'through_balls'].map((metricKey) => ({
        position: 'AMC',
        source: 'openplay',
        metricKey,
        comparableCount: 20,
      })),
    );
  });

  it('exposes the full ranking shape when limit is 3, without padding', () => {
    const top3 = evaluateScouting(amcGoldenPool(20), { ...BASE_QUERY, limit: 3 });
    expect(top3.candidates.map((c) => c.playerId)).toEqual(['syn-amc-20', 'syn-amc-19', 'syn-amc-18']);
    expect(top3.scoredCandidateCount).toBe(20);
  });
});

describe('golden: peer floor is exactly 20', () => {
  it('abstains every AMC player when only 19 comparable peers exist', () => {
    const run = evaluateScouting(amcGoldenPool(19), BASE_QUERY);
    expect(run.outcome).toBe('insufficient_evidence');
    expect(run.runAbstention).toEqual({ outcome: 'insufficient_evidence', code: 'no_scoreable_candidates' });
    expect(run.candidates).toEqual([]);
    expect(run.abstentions).toHaveLength(19);
    for (const abstention of run.abstentions) {
      expect(abstention).toMatchObject({
        outcome: 'insufficient_evidence',
        code: 'peer_pool_below_minimum',
        metricKey: 'key_passes',
      });
    }
    expect(run.peerPools.every((p) => p.comparableCount === 19)).toBe(true);
  });

  it('scores normally at exactly 20 comparable peers', () => {
    const run = evaluateScouting(amcGoldenPool(20), BASE_QUERY);
    expect(run.outcome).toBe('recommended');
  });
});

describe('golden: tied per-90 values share the mid-rank and break ties deterministically', () => {
  it('gives every tied player a fit of 50 and ranks by minutes desc, then playerId asc', () => {
    const run = evaluateScouting(amcTiedPool(), { ...BASE_QUERY, limit: 3 });
    expect(run.candidates.map((c) => [c.rank, c.playerId, c.fitScore, c.minutesPlayed])).toEqual([
      [1, 'syn-amc-tie-11', 50, 1800],
      [2, 'syn-amc-tie-12', 50, 1800],
      [3, 'syn-amc-tie-13', 50, 1800],
    ]);
    for (const candidate of run.candidates) {
      expect(candidate.evidence.every((e) => e.normalizedValue === 1 && e.percentile === 50)).toBe(true);
    }
  });
});

describe('golden: inside forward on 20 FWL synthetic players', () => {
  it('uses the inside-forward registry entry and produces the same percentile structure', () => {
    const run = evaluateScouting(fwlGoldenPool(20), {
      ...BASE_QUERY,
      roleId: INSIDE_FORWARD.id,
      limit: 3,
    } satisfies ScoutingQuery);
    expect(run.roleVersion).toBe(INSIDE_FORWARD.version);
    expect(run.candidates.map((c) => [c.playerId, c.fitScore])).toEqual([
      ['syn-fwl-20', 97.5],
      ['syn-fwl-19', 92.5],
      ['syn-fwl-18', 87.5],
    ]);
  });
});

describe('golden: source-specific peer groups are never mixed', () => {
  it('keeps an FPL player out of the openplay peer pool and out of openplay percentiles', () => {
    const fplOutlier = syntheticPlayer({
      playerId: 'syn-amc-fpl',
      position: 'AMC',
      source: 'fpl',
      metrics: { key_passes: 999, big_chances_created: 999, assists: 999, through_balls: 999 },
    });
    const run = evaluateScouting([...amcGoldenPool(20), fplOutlier], BASE_QUERY);

    const openplayTop = run.candidates[0];
    expect(openplayTop).toMatchObject({ playerId: 'syn-amc-20', fitScore: 97.5 });
    expect(run.peerPools.filter((p) => p.source === 'openplay').every((p) => p.comparableCount === 20)).toBe(true);
    expect(run.peerPools.filter((p) => p.source === 'fpl').every((p) => p.comparableCount === 1)).toBe(true);
    expect(run.abstentions).toEqual([
      expect.objectContaining({ playerId: 'syn-amc-fpl', code: 'peer_pool_below_minimum', metricKey: 'key_passes' }),
    ]);
  });
});
