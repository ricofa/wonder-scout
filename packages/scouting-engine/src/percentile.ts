import type { RoleDirection } from './types.js';

/**
 * Mid-rank percentile of `value` within `peerValues` (which must include the value itself when it is a peer).
 *
 *   percentile = (count(p < v) + 0.5 * count(p = v)) / n * 100        for direction `higher`
 *   percentile = 100 - that                                           for direction `lower`
 *
 * Tie policy: tied values share the mid-rank, so an all-equal distribution yields exactly 50 for every member.
 * Output is always within [0, 100].
 */
export function midRankPercentile(value: number, peerValues: readonly number[], direction: RoleDirection): number {
  const n = peerValues.length;
  if (n === 0) {
    throw new RangeError('midRankPercentile requires at least one peer value');
  }
  let below = 0;
  let equal = 0;
  for (const peer of peerValues) {
    if (peer < value) below += 1;
    else if (peer === value) equal += 1;
  }
  const higherPercentile = ((below + 0.5 * equal) / n) * 100;
  return direction === 'higher' ? higherPercentile : 100 - higherPercentile;
}

/** Rounds to 2 decimal places using a fixed, platform-independent rule. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
