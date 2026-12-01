import type { MetricInput, MetricRequirement, SourceId } from './types.js';

export type MetricCheck =
  | {
      ok: true;
      normalizedValue: number;
      normalization: 'per90' | 'rate_passthrough';
      rawValue: number;
      sourceRecordId: string;
    }
  | { ok: false; code: 'missing_metric' | 'invalid_metric_value' | 'source_mismatch'; detail: string };

/**
 * Validates one metric observation and normalizes it.
 *
 * - `null` or absent → `missing_metric` (not observed; never zero).
 * - Metric source must equal the player's minutes source → otherwise `source_mismatch`.
 * - Counts: non-negative integers, normalized as `count * 90 / minutes` (minutes must be > 0; callers gate minutes first).
 * - Rates: 0..100, passed through unchanged (never per-90 normalized).
 */
export function checkMetric(
  requirement: MetricRequirement,
  input: MetricInput | undefined,
  playerSource: SourceId,
  minutesPlayed: number,
): MetricCheck {
  if (!input || input.value === null) {
    const reason = input?.nullReason ? ` (reason: ${input.nullReason})` : '';
    return { ok: false, code: 'missing_metric', detail: `${requirement.key} not observed${reason}` };
  }
  if (input.source !== playerSource) {
    return { ok: false, code: 'source_mismatch', detail: `${requirement.key} source differs from minutes source` };
  }
  if (input.sourceRecordId === null) {
    return { ok: false, code: 'invalid_metric_value', detail: `${requirement.key} has a value but cites no source record` };
  }
  const raw = input.value;
  if (!Number.isFinite(raw) || raw < 0) {
    return { ok: false, code: 'invalid_metric_value', detail: `${requirement.key} must be finite and non-negative` };
  }
  if (requirement.kind === 'count') {
    if (!Number.isInteger(raw)) {
      return { ok: false, code: 'invalid_metric_value', detail: `${requirement.key} count must be an integer` };
    }
    if (minutesPlayed <= 0) {
      return { ok: false, code: 'invalid_metric_value', detail: 'per-90 requires positive minutes' };
    }
    return {
      ok: true,
      normalizedValue: (raw * 90) / minutesPlayed,
      normalization: 'per90',
      rawValue: raw,
      sourceRecordId: input.sourceRecordId,
    };
  }
  if (raw > 100) {
    return { ok: false, code: 'invalid_metric_value', detail: `${requirement.key} rate must be within 0..100` };
  }
  return {
    ok: true,
    normalizedValue: raw,
    normalization: 'rate_passthrough',
    rawValue: raw,
    sourceRecordId: input.sourceRecordId,
  };
}
