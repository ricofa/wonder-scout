import { describe, expect, it } from 'vitest';
import {
  discoveryMetricKeysFor,
  familyOfExactLabel,
  FAMILY_EXACT_LABELS,
  NINE_POSITION_FAMILIES,
  POSITION_METRIC_KEYS,
  UNVALIDATED_OPENPLAY_METRICS,
  VALIDATED_OPENPLAY_METRICS,
} from '../src/index.js';

/** Position-aware metric policy (Prompt 25E-C): only validated OpenPlay measures reach the Agent. */
describe('discovery metric policy', () => {
  it('selects only validated measures for every family', () => {
    for (const family of NINE_POSITION_FAMILIES) {
      for (const key of POSITION_METRIC_KEYS[family]) {
        expect(VALIDATED_OPENPLAY_METRICS).toContain(key);
      }
    }
  });

  it('never selects the unvalidated measures', () => {
    const selected = NINE_POSITION_FAMILIES.flatMap((f) => [...POSITION_METRIC_KEYS[f]]);
    for (const key of UNVALIDATED_OPENPLAY_METRICS) {
      expect(selected).not.toContain(key);
    }
  });

  it('gives goalkeepers and centre-backs no performance measure', () => {
    expect(POSITION_METRIC_KEYS.GK).toEqual([]);
    expect(POSITION_METRIC_KEYS.CB).toEqual([]);
    expect(discoveryMetricKeysFor('GK')).toEqual(['minutes']);
    expect(discoveryMetricKeysFor('CB')).toEqual(['minutes']);
  });

  it('always requests minutes first, then the family measures in sorted order', () => {
    expect(discoveryMetricKeysFor('FW')).toEqual(['minutes', 'assists', 'big_chances', 'goals', 'shots']);
    expect(discoveryMetricKeysFor(null)).toEqual(['minutes']);
  });

  it('maps every exact source label to its family and returns null for labels outside the nine', () => {
    for (const family of NINE_POSITION_FAMILIES) {
      for (const label of FAMILY_EXACT_LABELS[family]) {
        expect(familyOfExactLabel(label)).toBe(family);
      }
    }
    expect(familyOfExactLabel('Sub')).toBeNull();
    expect(familyOfExactLabel(null)).toBeNull();
    expect(familyOfExactLabel(undefined)).toBeNull();
  });
});
