import type { RunSummary, ScoutingRequest } from '@wonderscout/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '../../lib/api';
import { AmbiguousSubmitError, matchesSubmission, SUBMIT_RETRY_DELAYS_MS, submitScoutingRun } from './submit-scouting';

const payload: ScoutingRequest = {
  snapshotId: '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e70',
  season: '2025-26',
  roleId: 'inside-forward',
  evaluationDate: '2026-05-31',
  ageMin: 18,
  ageMax: 23,
  limit: 3,
  brief: 'A quick inside forward who creates chances.',
  idempotencyKey: 'key-1',
};

const startedAt = Date.parse('2026-06-01T10:00:00.000Z');

function run(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    runId: '9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e',
    snapshotId: payload.snapshotId,
    season: '2025-26',
    criteria: { ageMin: 18, ageMax: 23, minMinutes: null, limit: 3, brief: payload.brief },
    roleId: payload.roleId,
    evaluationDate: '2026-05-31',
    runStatus: 'running',
    scoutingOutcome: null,
    createdAt: '2026-06-01T10:00:02.000Z',
    completedAt: null,
    ...overrides,
  };
}

const noSleep = async () => undefined;

describe('submitScoutingRun', () => {
  it('returns the accepted run on the first successful attempt', async () => {
    const post = vi.fn(async () => ({ runId: 'run-1' }));
    const listRecent = vi.fn(async () => []);
    await expect(submitScoutingRun(payload, { post, listRecent, sleep: noSleep }, startedAt)).resolves.toEqual({
      runId: 'run-1',
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(listRecent).not.toHaveBeenCalled();
  });

  it('does not create a second run when a dropped response left one behind', async () => {
    const post = vi.fn(async () => {
      throw new NetworkError();
    });
    const listRecent = vi.fn(async () => [run()]);
    await expect(submitScoutingRun(payload, { post, listRecent, sleep: noSleep }, startedAt)).resolves.toEqual({
      runId: run().runId,
    });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('retries an ambiguous failure with the same payload and key, then succeeds', async () => {
    const post = vi
      .fn<(p: ScoutingRequest) => Promise<{ runId: string }>>()
      .mockRejectedValueOnce(new ApiError(503, 'unavailable', 'x'))
      .mockResolvedValueOnce({ runId: 'run-2' });
    const listRecent = vi.fn(async () => []);
    const sleep = vi.fn(noSleep);
    await expect(submitScoutingRun(payload, { post, listRecent, sleep }, startedAt)).resolves.toEqual({ runId: 'run-2' });
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0]?.[0]).toEqual(payload);
    expect(post.mock.calls[1]?.[0]).toEqual(payload);
    expect(sleep).toHaveBeenCalledWith(SUBMIT_RETRY_DELAYS_MS[0]);
  });

  it('gives up with an ambiguous error after the bounded retries, leaving the intent retryable', async () => {
    const post = vi.fn(async () => {
      throw new NetworkError();
    });
    const listRecent = vi.fn(async () => []);
    await expect(submitScoutingRun(payload, { post, listRecent, sleep: noSleep }, startedAt)).rejects.toBeInstanceOf(
      AmbiguousSubmitError,
    );
    expect(post).toHaveBeenCalledTimes(SUBMIT_RETRY_DELAYS_MS.length + 1);
  });

  it('does not retry a definite answer such as a rate limit or validation failure', async () => {
    const post = vi.fn(async () => {
      throw new ApiError(429, 'rate_limited', 'slow down');
    });
    await expect(
      submitScoutingRun(payload, { post, listRecent: async () => [], sleep: noSleep }, startedAt),
    ).rejects.toMatchObject({ status: 429 });
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('matchesSubmission', () => {
  it('matches a run created by this intent with the same criteria', () => {
    expect(matchesSubmission(run(), payload, startedAt)).toBe(true);
  });

  it('ignores runs created before the intent started, beyond clock skew', () => {
    expect(matchesSubmission(run({ createdAt: '2026-06-01T09:00:00.000Z' }), payload, startedAt)).toBe(false);
  });

  it('ignores a run with a different brief, so an unrelated investigation is never reused', () => {
    const other = run({ criteria: { ageMin: 18, ageMax: 23, minMinutes: null, limit: 3, brief: 'Different brief here.' } });
    expect(matchesSubmission(other, payload, startedAt)).toBe(false);
  });
});
