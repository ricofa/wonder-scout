import { describe, expect, it } from 'vitest';
import { checkMetric } from '../src/index.js';
import type { MetricRequirement } from '../src/index.js';

/**
 * Null handling at the metric boundary (prompt 12 widened the input types so the service can pass genuine nulls).
 * A null value is "not observed" and carries its reason; an observed value must cite a source record.
 */
const REQUIREMENT: MetricRequirement = { key: 'assists', kind: 'count', direction: 'higher', weight: 1 };

describe('checkMetric null handling', () => {
  it('reports an unobserved metric with its null reason, never as zero', () => {
    const check = checkMetric(
      REQUIREMENT,
      { value: null, source: 'synthetic', sourceRecordId: null, nullReason: 'not_recorded' },
      'synthetic',
      900,
    );
    expect(check).toEqual({
      ok: false,
      code: 'missing_metric',
      detail: 'assists not observed (reason: not_recorded)',
    });
  });

  it('keeps the plain detail when no null reason is supplied', () => {
    const check = checkMetric(REQUIREMENT, { value: null, source: 'synthetic', sourceRecordId: null }, 'synthetic', 900);
    expect(check).toEqual({ ok: false, code: 'missing_metric', detail: 'assists not observed' });
  });

  it('rejects an observed value that cites no source record', () => {
    const check = checkMetric(REQUIREMENT, { value: 4, source: 'synthetic', sourceRecordId: null }, 'synthetic', 900);
    expect(check).toEqual({
      ok: false,
      code: 'invalid_metric_value',
      detail: 'assists has a value but cites no source record',
    });
  });

  it('accepts an observed value that cites its source record', () => {
    const check = checkMetric(REQUIREMENT, { value: 4, source: 'synthetic', sourceRecordId: 'sr-1' }, 'synthetic', 900);
    expect(check).toEqual({
      ok: true,
      normalizedValue: 4 * 90 / 900,
      normalization: 'per90',
      rawValue: 4,
      sourceRecordId: 'sr-1',
    });
  });
});
