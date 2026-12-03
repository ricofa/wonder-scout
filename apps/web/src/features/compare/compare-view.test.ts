import { describe, expect, it } from 'vitest';
import type { MetricRow } from './compare-model';
import { bestIndexes, wrapLabel } from './compare-view';

function row(overrides: Partial<MetricRow> & { values: (number | null)[] }): MetricRow {
  const { values, ...rest } = overrides;
  return {
    metricKey: 'goals_per90',
    label: 'Goals per 90',
    direction: 'higher',
    basis: 'per90',
    peerCount: 40,
    issue: null,
    cells: values.map((value) => ({ value, rawValue: value, percentile: 50, peerCount: 40, minutesPlayed: 900 })),
    ...rest,
  };
}

describe('bestIndexes', () => {
  it('marks the highest value when higher is better', () => {
    expect([...bestIndexes(row({ values: [0.2, 0.5, 0.3] }))]).toEqual([1]);
  });

  it('marks the lowest value when lower is better', () => {
    expect([...bestIndexes(row({ values: [0.2, 0.5, 0.3], direction: 'lower' }))]).toEqual([0]);
  });

  it('marks every tied best player', () => {
    expect([...bestIndexes(row({ values: [0.5, 0.2, 0.5] }))]).toEqual([0, 2]);
    expect([...bestIndexes(row({ values: [0.1, 0.4, 0.1], direction: 'lower' }))]).toEqual([0, 2]);
  });

  it('marks nothing when all values are equal', () => {
    expect(bestIndexes(row({ values: [0.4, 0.4, 0.4] })).size).toBe(0);
  });

  it('marks nothing when the metric is not comparable, has no direction, or a value is missing', () => {
    expect(bestIndexes(row({ values: [0.2, 0.5], issue: 'population_mismatch' })).size).toBe(0);
    expect(bestIndexes(row({ values: [0.2, 0.5], direction: null })).size).toBe(0);
    expect(bestIndexes(row({ values: [0.2, null] })).size).toBe(0);
  });
});

describe('wrapLabel', () => {
  it('keeps a short label on one line', () => {
    expect(wrapLabel('Goals per 90')).toEqual(['Goals per 90']);
  });

  it('wraps a long label at word boundaries without losing words', () => {
    const lines = wrapLabel('Successful dribbles and progressive carries per 90', 16);
    expect(lines.every((line) => line.length <= 16 || !line.includes(' '))).toBe(true);
    expect(lines.join(' ')).toBe('Successful dribbles and progressive carries per 90');
  });

  it('keeps a single overlong word whole', () => {
    expect(wrapLabel('Supercalifragilistic', 8)).toEqual(['Supercalifragilistic']);
  });
});
