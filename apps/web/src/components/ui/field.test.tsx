import { describe, expect, it } from 'vitest';
import { describedBy, fieldAria } from './field';

describe('fieldAria', () => {
  it('marks a field invalid and links the error text only when there is an error', () => {
    expect(fieldAria('email', { error: 'Enter a valid email address.' })).toEqual({
      'aria-invalid': true,
      'aria-describedby': 'email-error',
    });
  });

  it('leaves a valid field unmarked, keeping only the hint link', () => {
    const aria = fieldAria('password', { hint: 'At least 8 characters.' });
    expect(aria['aria-invalid']).toBeUndefined();
    expect(aria['aria-describedby']).toBe('password-hint');
  });

  it('links hint and error together when both are present', () => {
    expect(fieldAria('password', { hint: 'At least 8 characters.', error: 'Too short.' })).toEqual({
      'aria-invalid': true,
      'aria-describedby': 'password-hint password-error',
    });
  });

  it('matches describedBy for the description links', () => {
    const parts = { hint: 'Hint', error: 'Error' };
    expect(fieldAria('x', parts)['aria-describedby']).toBe(describedBy('x', parts));
  });
});
