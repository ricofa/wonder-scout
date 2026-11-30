import { type CalendarDate, compareDates, completedAge, parseIsoDate } from './age.js';
import type { AbstentionCode, DobRecord } from './types.js';

export type DobCheck =
  | { ok: true; birth: CalendarDate; age: number }
  | { ok: false; code: Extract<AbstentionCode, 'dob_unverified' | 'dob_invalid'>; detail: string };

/**
 * Only a `verified` DOB establishes age. Anything else abstains (never imputed, never silently skipped).
 * A verified DOB that is not a real date, or lies after the evaluation date, is `dob_invalid`.
 */
export function checkDob(dob: DobRecord, evaluationDate: CalendarDate): DobCheck {
  if (dob.status === 'missing') {
    return { ok: false, code: 'dob_unverified', detail: 'date of birth is missing' };
  }
  if (dob.status === 'unverified_source_value') {
    return { ok: false, code: 'dob_unverified', detail: 'date of birth is not verified' };
  }
  if (dob.status === 'invalid') {
    return { ok: false, code: 'dob_invalid', detail: 'date of birth is marked invalid by source' };
  }
  const birth = parseIsoDate(dob.isoDate);
  if (!birth) {
    return { ok: false, code: 'dob_invalid', detail: 'verified date of birth is not a real calendar date' };
  }
  if (compareDates(birth, evaluationDate) > 0) {
    return { ok: false, code: 'dob_invalid', detail: 'date of birth is after the evaluation date' };
  }
  return { ok: true, birth, age: completedAge(birth, evaluationDate) };
}

export type MinutesCheck = { ok: true; value: number } | { ok: false; detail: string };

export function checkMinutes(minutes: { value: number | null }): MinutesCheck {
  const value = minutes.value;
  if (value === null) return { ok: false, detail: 'minutes played not observed' };
  if (!Number.isInteger(value) || value < 0) return { ok: false, detail: 'minutes played must be a non-negative integer' };
  return { ok: true, value };
}
