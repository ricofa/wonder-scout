import { FAMILY_EXACT_LABELS, NINE_POSITION_FAMILIES, type NinePositionFamily } from './discovery.js';

/**
 * Position-aware metric policy for discovery assessment (Prompt 25E-C).
 *
 * Only OpenPlay measures that passed counting-rule validation (Prompt 23H-E B4) may reach the Agent. `big_chances_created`
 * and `through_balls` are in the source but unvalidated, so they are never selected. `dribbles` counts all take-on
 * attempts (the catalogue label is "Dribble attempts"). Minutes come from the player record and are always included.
 * This is evidence selection only. Nothing here is a score, a weight or a fit judgement.
 */
export const VALIDATED_OPENPLAY_METRICS: readonly string[] = ['assists', 'big_chances', 'dribbles', 'goals', 'key_passes', 'shots'];
export const UNVALIDATED_OPENPLAY_METRICS: readonly string[] = ['big_chances_created', 'through_balls'];

/** Measures selected per position family, from the validated set only. An empty list means no validated performance measure. */
export const POSITION_METRIC_KEYS: Readonly<Record<NinePositionFamily, readonly string[]>> = {
  GK: [],
  CB: [],
  FB: ['assists', 'dribbles', 'key_passes'],
  DMF: ['dribbles', 'key_passes'],
  CMF: ['assists', 'dribbles', 'key_passes', 'shots'],
  AMF: ['assists', 'big_chances', 'goals', 'key_passes', 'shots'],
  RWF: ['assists', 'big_chances', 'dribbles', 'goals', 'key_passes', 'shots'],
  LWF: ['assists', 'big_chances', 'dribbles', 'goals', 'key_passes', 'shots'],
  FW: ['assists', 'big_chances', 'goals', 'shots'],
};

/** The family of an exact source label, or null when the label is absent or belongs to no family (for example `Sub`). */
export function familyOfExactLabel(label: string | null | undefined): NinePositionFamily | null {
  if (label === null || label === undefined) return null;
  for (const family of NINE_POSITION_FAMILIES) {
    if (FAMILY_EXACT_LABELS[family].includes(label)) return family;
  }
  return null;
}

/** Metric keys to request for one candidate: minutes first, then the validated measures for its family, in a fixed order. */
export function discoveryMetricKeysFor(family: NinePositionFamily | null): string[] {
  const selected = family === null ? [] : POSITION_METRIC_KEYS[family];
  return ['minutes', ...[...selected].sort()];
}
