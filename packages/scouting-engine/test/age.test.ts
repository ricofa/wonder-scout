import { describe, expect, it } from 'vitest';
import { completedAge, parseIsoDate } from '../src/age.js';
import { checkDob } from '../src/eligibility.js';
import { EVAL_DATE } from './fixtures/synthetic.js';

const age = (birth: string, evaluation: string): number => {
  const b = parseIsoDate(birth);
  const e = parseIsoDate(evaluation);
  if (!b || !e) throw new Error(`bad fixture date ${birth} / ${evaluation}`);
  return completedAge(b, e);
};

describe('parseIsoDate', () => {
  it('accepts real calendar dates, including 29 February in a leap year', () => {
    expect(parseIsoDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseIsoDate('2026-03-01')).toEqual({ year: 2026, month: 3, day: 1 });
  });

  it('rejects impossible dates and non-ISO shapes', () => {
    expect(parseIsoDate('2026-02-29')).toBeNull();
    expect(parseIsoDate('2026-02-30')).toBeNull();
    expect(parseIsoDate('2026-13-01')).toBeNull();
    expect(parseIsoDate('2026-1-01')).toBeNull();
    expect(parseIsoDate('01/02/2026')).toBeNull();
  });
});

describe('completedAge (whole completed years)', () => {
  it('counts the birthday itself as completed: born 2003-05-24, age 23 on 2026-05-24', () => {
    expect(age('2003-05-24', '2026-05-24')).toBe(23);
  });

  it('is not yet 23 the day before the birthday: born 2003-05-25, age 22 on 2026-05-24', () => {
    expect(age('2003-05-25', '2026-05-24')).toBe(22);
  });

  it('age 24 is one year past the 23 boundary: born 2002-05-24, age 24 on 2026-05-24', () => {
    expect(age('2002-05-24', '2026-05-24')).toBe(24);
  });

  it('recognizes a 29 February birthday on 1 March in non-leap years', () => {
    expect(age('2004-02-29', '2026-02-28')).toBe(21);
    expect(age('2004-02-29', '2026-03-01')).toBe(22);
  });

  it('keeps 29 February as the birthday in leap years', () => {
    expect(age('2004-02-29', '2028-02-28')).toBe(23);
    expect(age('2004-02-29', '2028-02-29')).toBe(24);
  });

  it('computes the fixture evaluation date correctly for a 2005-06-01 birth (age 20)', () => {
    expect(age('2005-06-01', EVAL_DATE)).toBe(20);
  });
});

describe('checkDob', () => {
  const evaluation = parseIsoDate(EVAL_DATE);
  if (!evaluation) throw new Error('bad evaluation date');

  it('accepts a verified DOB and returns the completed age', () => {
    const result = checkDob({ status: 'verified', isoDate: '2003-05-24', sourceRecordId: 'src:x' }, evaluation);
    expect(result).toMatchObject({ ok: true, age: 23 });
  });

  it('abstains with dob_unverified for every non-verified state (no imputation)', () => {
    expect(checkDob({ status: 'unverified_source_value', isoDate: '2003-05-24', sourceRecordId: 's' }, evaluation))
      .toMatchObject({ ok: false, code: 'dob_unverified' });
    expect(checkDob({ status: 'missing', sourceRecordId: null }, evaluation))
      .toMatchObject({ ok: false, code: 'dob_unverified' });
  });

  it('abstains with dob_invalid for source-invalid, non-calendar, or future verified dates', () => {
    expect(checkDob({ status: 'invalid', rawValue: '31/02/2004', sourceRecordId: 's' }, evaluation))
      .toMatchObject({ ok: false, code: 'dob_invalid' });
    expect(checkDob({ status: 'verified', isoDate: '2026-02-30', sourceRecordId: 's' }, evaluation))
      .toMatchObject({ ok: false, code: 'dob_invalid' });
    expect(checkDob({ status: 'verified', isoDate: '2026-06-01', sourceRecordId: 's' }, evaluation))
      .toMatchObject({ ok: false, code: 'dob_invalid' });
  });
});
