import type { RunSummary } from '@wonderscout/shared';

/**
 * Display labels for the three separate run fields. Execution status, scouting outcome and assessment state are never
 * merged into one status word.
 */
export const RUN_STATUS_LABEL: Record<RunSummary['runStatus'], string> = {
  created: 'Starting',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
};

export const OUTCOME_LABEL: Record<NonNullable<RunSummary['scoutingOutcome']>, string> = {
  candidates_found: 'Candidates found',
  insufficient_evidence: 'Insufficient evidence',
  role_not_supported: 'Role not supported',
};

export function outcomeLabel(outcome: RunSummary['scoutingOutcome']): string {
  return outcome === null ? 'Outcome pending' : OUTCOME_LABEL[outcome];
}

/** Shows a missing measured value as N/A. A missing value is never displayed as zero. */
export function formatMeasure(value: number | null | undefined, fractionDigits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A';
  return value.toFixed(fractionDigits);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'N/A';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'N/A';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'N/A';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'N/A';
  return date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
}

/** Season codes like 2025-26 are shown as 2025/26, matching the Design System. */
export function formatSeasonCode(code: string | null | undefined): string {
  return code ? code.replace('-', '/') : 'Unknown season';
}
