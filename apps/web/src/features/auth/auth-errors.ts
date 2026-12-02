export type AuthMode = 'sign-in' | 'sign-up';

export const TRANSIENT_AUTH_MESSAGE = 'WonderScout could not be reached. Check your connection and try again.';
export const INVALID_CREDENTIALS_MESSAGE = 'Email or password is incorrect.';
export const EMAIL_TAKEN_MESSAGE = 'An account with this email already exists.';
export const RATE_LIMITED_MESSAGE = 'Too many attempts. Wait a few minutes and try again.';
const GENERIC_AUTH_MESSAGE = 'The request could not be completed. Check the details and try again.';

function readField(error: unknown, field: 'status' | 'code' | 'message'): unknown {
  if (typeof error !== 'object' || error === null) return undefined;
  return (error as Record<string, unknown>)[field];
}

/**
 * Maps a Better Auth error to user-facing text. Transient failures (status 0, 5xx) are reported as connectivity,
 * never as wrong credentials. Auth-specific messages are used only for the matching status or code.
 */
export function authFailureMessage(error: unknown, mode: AuthMode): string {
  const status = readField(error, 'status');
  const code = readField(error, 'code');
  const message = readField(error, 'message');

  if (typeof status !== 'number' || status === 0 || status >= 500) return TRANSIENT_AUTH_MESSAGE;
  if (status === 429) return RATE_LIMITED_MESSAGE;
  if (mode === 'sign-in' && (status === 401 || code === 'INVALID_EMAIL_OR_PASSWORD')) {
    return INVALID_CREDENTIALS_MESSAGE;
  }
  if (mode === 'sign-up' && (status === 422 || (typeof code === 'string' && code.includes('ALREADY_EXISTS')))) {
    return EMAIL_TAKEN_MESSAGE;
  }
  return typeof message === 'string' && message.length > 0 && message.length <= 200 ? message : GENERIC_AUTH_MESSAGE;
}
