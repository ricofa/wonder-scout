/**
 * Calendar-date helpers and the completed-age rule (TDD §3.5, data contracts §age).
 *
 * Age = whole completed years from a verified birth date to the evaluation date.
 * Leap-day rule (frozen here by tests): a 29 February birthday is recognized on 1 March in non-leap years.
 */

export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days[month - 1] ?? 0;
}

/** Parses a strict YYYY-MM-DD string into a real calendar date. Returns null for anything else. */
export function parseIsoDate(value: string): CalendarDate | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

/** Negative when a < b, zero when equal, positive when a > b. */
export function compareDates(a: CalendarDate, b: CalendarDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

/** Whole completed years from `birth` to `evaluation`. Callers must ensure birth <= evaluation. */
export function completedAge(birth: CalendarDate, evaluation: CalendarDate): number {
  let birthMonth = birth.month;
  let birthDay = birth.day;
  if (birthMonth === 2 && birthDay === 29 && !isLeapYear(evaluation.year)) {
    birthMonth = 3;
    birthDay = 1;
  }
  let age = evaluation.year - birth.year;
  if (evaluation.month < birthMonth || (evaluation.month === birthMonth && evaluation.day < birthDay)) {
    age -= 1;
  }
  return age;
}
