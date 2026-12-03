import type { MetricRow } from './compare-model';

/**
 * Presentation helpers for the Compare view. They read the comparison model and never change it: the model decides what
 * is comparable, and these functions only decide how to show it.
 */

/**
 * Indexes of the best value of one comparable metric, by the metric's direction. Ties share the best, so every tied
 * player is marked. Nothing is marked when the row is not comparable, when a value is missing, or when every value is
 * equal (no value is better than another).
 */
export function bestIndexes(row: MetricRow): Set<number> {
  if (row.issue !== null || row.direction === null || row.cells.length < 2) return new Set();
  const values = row.cells.map((cell) => cell.value);
  if (values.some((value) => value === null)) return new Set();
  const numbers = values as number[];
  if (numbers.every((value) => value === numbers[0])) return new Set();
  const best = row.direction === 'higher' ? Math.max(...numbers) : Math.min(...numbers);
  return new Set(numbers.flatMap((value, index) => (value === best ? [index] : [])));
}

/** Splits a label into lines of at most `max` characters at word boundaries, so chart labels do not run off the chart. */
export function wrapLabel(label: string, max = 16): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of label.split(/\s+/).filter((w) => w.length > 0)) {
    const next = current.length === 0 ? word : `${current} ${word}`;
    if (next.length <= max || current.length === 0) {
      current = next;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines.length > 0 ? lines : [label];
}
