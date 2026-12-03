import type { RunStatus } from '@wonderscout/shared';
import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '../../lib/api';
import {
  isAmbiguousSubmitError,
  isTerminalRun,
  POLL_INTERVAL_MS,
  POLL_WINDOW_MS,
  pollDelayMs,
  pollFailureMessage,
} from './scouting-logic';

function status(runStatus: RunStatus['run']['runStatus'], assessmentState: RunStatus['assessmentState']): RunStatus {
  return {
    run: {
      runId: '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e6f',
      snapshotId: '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e70',
      season: '2025-26',
      criteria: null,
      roleId: 'inside-forward',
      evaluationDate: '2026-05-31',
      runStatus,
      scoutingOutcome: null,
      createdAt: '2026-06-01T10:00:00.000Z',
      completedAt: null,
    },
    assessmentState,
    measuredComparisons: [],
    assessment: null,
  };
}

describe('terminal run detection', () => {
  it('treats a completed run with a stored assessment as terminal', () => {
    expect(isTerminalRun(status('completed', 'stored'))).toBe(true);
  });

  it('keeps polling a completed run whose assessment is still pending', () => {
    expect(isTerminalRun(status('completed', 'pending'))).toBe(false);
    expect(isTerminalRun(status('completed', 'running'))).toBe(false);
  });

  it('treats a failed run as terminal regardless of assessment', () => {
    expect(isTerminalRun(status('failed', 'pending'))).toBe(true);
  });

  it('keeps polling a run that has not finished', () => {
    expect(isTerminalRun(status('running', 'pending'))).toBe(false);
  });
});

describe('poll delay', () => {
  const start = 1_000_000;

  it('polls at the conservative interval while the run is in progress', () => {
    expect(pollDelayMs(status('running', 'pending'), start, start + 1000)).toBe(POLL_INTERVAL_MS);
  });

  it('polls before the first response arrives', () => {
    expect(pollDelayMs(undefined, start, start)).toBe(POLL_INTERVAL_MS);
  });

  it('stops on a terminal state', () => {
    expect(pollDelayMs(status('completed', 'stored'), start, start + 1000)).toBe(false);
  });

  it('stops once the bounded window has elapsed, so a stuck run does not poll forever', () => {
    expect(pollDelayMs(status('running', 'pending'), start, start + POLL_WINDOW_MS)).toBe(false);
  });
});

describe('ambiguous submission classification', () => {
  it('treats network loss and server failures as ambiguous', () => {
    expect(isAmbiguousSubmitError(new NetworkError())).toBe(true);
    expect(isAmbiguousSubmitError(new ApiError(502, 'bad_gateway', 'x'))).toBe(true);
    expect(isAmbiguousSubmitError(new ApiError(500, 'internal_error', 'x'))).toBe(true);
    expect(isAmbiguousSubmitError(new ApiError(409, 'idempotency_in_progress', 'x'))).toBe(true);
  });

  it('treats definite answers as not ambiguous, so they are never retried automatically', () => {
    expect(isAmbiguousSubmitError(new ApiError(400, 'validation_failed', 'x'))).toBe(false);
    expect(isAmbiguousSubmitError(new ApiError(401, 'unauthorized', 'x'))).toBe(false);
    expect(isAmbiguousSubmitError(new ApiError(429, 'rate_limited', 'x'))).toBe(false);
  });
});

describe('poll failure messages', () => {
  it('never shows raw error text and names the session problem', () => {
    expect(pollFailureMessage(new ApiError(401, 'unauthorized', 'secret detail'))).toMatch(/Sign in again/);
    expect(pollFailureMessage(new ApiError(404, 'run_not_found', 'x'))).toMatch(/not available to your account/);
    expect(pollFailureMessage(new NetworkError())).toMatch(/Check your connection/);
  });
});
