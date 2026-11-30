import { describe, expect, it } from 'vitest';
import { checkMetric } from '../src/normalize.js';
import { midRankPercentile, round2 } from '../src/percentile.js';
import type { MetricRequirement } from '../src/types.js';

const count: MetricRequirement = { key: 'key_passes', kind: 'count', direction: 'higher', weight: 1 };
const rate: MetricRequirement = { key: 'pass_completion', kind: 'rate', direction: 'higher', weight: 1 };
const input = (value: number | null, source: 'openplay' | 'fpl' = 'openplay') => ({
  value,
  source,
  sourceRecordId: 'src:m',
});

describe('checkMetric: per-90 normalization and strict null handling', () => {
  it('normalizes counts as count * 90 / minutes', () => {
    expect(checkMetric(count, input(9), 'openplay', 900)).toMatchObject({ ok: true, normalizedValue: 0.9 });
    expect(checkMetric(count, input(20), 'openplay', 1800)).toMatchObject({ ok: true, normalizedValue: 1 });
    expect(checkMetric(count, input(0), 'openplay', 900)).toMatchObject({ ok: true, normalizedValue: 0 });
  });

  it('never normalizes rates per 90 (pass-through, unchanged)', () => {
    expect(checkMetric(rate, input(84), 'openplay', 1800)).toMatchObject({
      ok: true,
      normalizedValue: 84,
      normalization: 'rate_passthrough',
    });
  });

  it('treats null as not observed (missing_metric), never as zero', () => {
    expect(checkMetric(count, input(null), 'openplay', 900)).toMatchObject({ ok: false, code: 'missing_metric' });
    expect(checkMetric(count, undefined, 'openplay', 900)).toMatchObject({ ok: false, code: 'missing_metric' });
  });

  it('rejects negative, non-finite, and non-integer counts as invalid_metric_value', () => {
    expect(checkMetric(count, input(-1), 'openplay', 900)).toMatchObject({ ok: false, code: 'invalid_metric_value' });
    expect(checkMetric(count, input(Number.NaN), 'openplay', 900)).toMatchObject({ ok: false, code: 'invalid_metric_value' });
    expect(checkMetric(count, input(Number.POSITIVE_INFINITY), 'openplay', 900)).toMatchObject({
      ok: false,
      code: 'invalid_metric_value',
    });
    expect(checkMetric(count, input(2.5), 'openplay', 900)).toMatchObject({ ok: false, code: 'invalid_metric_value' });
  });

  it('rejects rates outside 0..100', () => {
    expect(checkMetric(rate, input(101), 'openplay', 900)).toMatchObject({ ok: false, code: 'invalid_metric_value' });
  });

  it('refuses to mix sources: a metric from another source is source_mismatch', () => {
    expect(checkMetric(count, input(9, 'fpl'), 'openplay', 900)).toMatchObject({ ok: false, code: 'source_mismatch' });
  });
});

describe('midRankPercentile', () => {
  it('places the strict maximum of 20 distinct values at 97.5 and the minimum at 2.5', () => {
    const peers = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(midRankPercentile(20, peers, 'higher')).toBeCloseTo(97.5, 10);
    expect(midRankPercentile(1, peers, 'higher')).toBeCloseTo(2.5, 10);
  });

  it('gives an all-equal distribution exactly 50 for every member', () => {
    const peers = [4, 4, 4, 4];
    expect(midRankPercentile(4, peers, 'higher')).toBe(50);
    expect(midRankPercentile(4, peers, 'lower')).toBe(50);
  });

  it('shares the mid-rank across ties: [1,2,2,3] gives 50 to both 2s', () => {
    expect(midRankPercentile(2, [1, 2, 2, 3], 'higher')).toBe(50);
  });

  it('inverts for lower-is-better metrics', () => {
    const peers = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(midRankPercentile(1, peers, 'lower')).toBeCloseTo(97.5, 10);
    expect(midRankPercentile(20, peers, 'lower')).toBeCloseTo(2.5, 10);
  });

  it('stays within [0, 100] and throws on an empty distribution', () => {
    const peers = [0, 5, 10];
    for (const v of peers) {
      const p = midRankPercentile(v, peers, 'higher');
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(100);
    }
    expect(() => midRankPercentile(1, [], 'higher')).toThrow(RangeError);
  });

  it('round2 uses a fixed rule (half up at the second decimal)', () => {
    expect(round2(2.38095238)).toBe(2.38);
    expect(round2(97.49999999999)).toBe(97.5);
  });
});
