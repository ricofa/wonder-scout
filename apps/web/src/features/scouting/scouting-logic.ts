import type { RunStatus } from '@wonderscout/shared';
import { ApiError, NetworkError } from '../../lib/api';

/** Polling cadence and window. The Design System suggests 2–3 seconds; polling stops at the window, not forever. */
export const POLL_INTERVAL_MS = 2500;
export const POLL_WINDOW_MS = 3 * 60_000;

/**
 * A run is done for the page once execution has ended and the assessment is stored, or the run failed. A completed
 * run whose assessment is still pending keeps polling until the window closes.
 */
export function isTerminalRun(status: RunStatus): boolean {
  if (status.run.runStatus === 'failed') return true;
  return status.run.runStatus === 'completed' && status.assessmentState === 'stored';
}

/** Returns the next poll delay, or false to stop. Stops on a terminal state or once the window has elapsed. */
export function pollDelayMs(status: RunStatus | undefined, windowStartedAt: number, now: number): number | false {
  if (status !== undefined && isTerminalRun(status)) return false;
  if (now - windowStartedAt >= POLL_WINDOW_MS) return false;
  return POLL_INTERVAL_MS;
}

/** The session check or the API could not be reached. Never a sign of bad credentials. */
export function isNetworkFailure(error: unknown): boolean {
  return error instanceof NetworkError;
}

/** A 401 means the session is gone. The page should ask the person to sign in again. */
export function isSessionExpired(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

/** A run that the server does not expose to this person, or that does not exist. Shown the same way on purpose. */
export function isRunNotVisible(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/**
 * Submission outcomes that do not prove whether a run was created: the connection dropped, the server failed, or the
 * same idempotency key is still in progress. These may be retried with the same key and payload. Everything else
 * (validation, authorization, rate limit) is a definite answer and is not retried.
 */
export function isAmbiguousSubmitError(error: unknown): boolean {
  if (error instanceof NetworkError) return true;
  if (error instanceof ApiError) {
    return error.status >= 500 || error.code === 'idempotency_in_progress';
  }
  return false;
}

/** Message for a failed poll. Transient fetch errors keep the last known state and say the page can refresh. */
export function pollFailureMessage(error: unknown): string {
  if (isSessionExpired(error)) return 'Your session has ended. Sign in again to see this investigation.';
  if (isRunNotVisible(error)) return 'This investigation is not available to your account.';
  if (isNetworkFailure(error)) return 'WonderScout could not refresh this investigation. Check your connection and try again.';
  return 'WonderScout could not load this investigation. Try again.';
}
