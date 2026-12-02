import { describe, expect, it } from 'vitest';
import {
  authFailureMessage,
  EMAIL_TAKEN_MESSAGE,
  INVALID_CREDENTIALS_MESSAGE,
  RATE_LIMITED_MESSAGE,
  TRANSIENT_AUTH_MESSAGE,
} from './auth-errors';

describe('authFailureMessage', () => {
  it('reports a wrong password as invalid credentials on sign-in', () => {
    expect(authFailureMessage({ status: 401, message: 'Invalid email or password' }, 'sign-in')).toBe(INVALID_CREDENTIALS_MESSAGE);
  });

  it('never reports a transient failure as invalid credentials', () => {
    expect(authFailureMessage({ status: 0 }, 'sign-in')).toBe(TRANSIENT_AUTH_MESSAGE);
    expect(authFailureMessage({ status: 500 }, 'sign-in')).toBe(TRANSIENT_AUTH_MESSAGE);
    expect(authFailureMessage(new TypeError('Failed to fetch'), 'sign-in')).toBe(TRANSIENT_AUTH_MESSAGE);
    expect(authFailureMessage(undefined, 'sign-in')).toBe(TRANSIENT_AUTH_MESSAGE);
  });

  it('shows the rate-limit message for HTTP 429', () => {
    expect(authFailureMessage({ status: 429 }, 'sign-in')).toBe(RATE_LIMITED_MESSAGE);
  });

  it('reports a taken email on sign-up', () => {
    expect(authFailureMessage({ status: 422, code: 'USER_ALREADY_EXISTS' }, 'sign-up')).toBe(EMAIL_TAKEN_MESSAGE);
  });

  it('passes a short server message through for other rejections', () => {
    expect(authFailureMessage({ status: 400, message: 'Password too short' }, 'sign-up')).toBe('Password too short');
  });

  it('does not pass a long or empty server message through', () => {
    const long = 'x'.repeat(300);
    expect(authFailureMessage({ status: 400, message: long }, 'sign-up')).not.toBe(long);
    expect(authFailureMessage({ status: 400, message: '' }, 'sign-up')).not.toBe('');
  });
});
