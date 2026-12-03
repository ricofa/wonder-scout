import { describe, expect, it } from 'vitest';
import { humanizeMetricKey } from './metric-label';

describe('humanizeMetricKey', () => {
  it('turns catalog-style keys into readable labels', () => {
    expect(humanizeMetricKey('tackles_per90')).toBe('Tackles per 90');
    expect(humanizeMetricKey('xg_per90')).toBe('xG per 90');
    expect(humanizeMetricKey('pass_pct')).toBe('Pass %');
    expect(humanizeMetricKey('progressive_carries_per90')).toBe('Progressive carries per 90');
  });

  it('keeps the key when it has no usable tokens', () => {
    expect(humanizeMetricKey('__')).toBe('__');
  });
});
