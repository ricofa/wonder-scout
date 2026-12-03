import { act, renderHook } from '@testing-library/react';
import type { RunStatus } from '@wonderscout/shared';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_WINDOW_MS } from './scouting-logic';
import { usePollWindow } from './poll-window';

function running(runStatus: RunStatus['run']['runStatus'] = 'running'): RunStatus {
  return {
    run: {
      runId: '9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e',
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
    assessmentState: 'pending',
    measuredComparisons: [],
    assessment: null,
  };
}

function setup(initial: { status: RunStatus | undefined; ready: boolean }) {
  return renderHook(
    ({ status, ready }: { status: RunStatus | undefined; ready: boolean }) => {
      const startedAt = useRef(Date.now());
      return { ...usePollWindow(status, startedAt, ready), startedAt };
    },
    { initialProps: initial },
  );
}

describe('usePollWindow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not show the waiting message before the window closes', () => {
    const { result } = setup({ status: running(), ready: false });
    act(() => {
      vi.advanceTimersByTime(POLL_WINDOW_MS - 2000);
    });
    expect(result.current.stillWaiting).toBe(false);
  });

  it('shows the waiting message once the bounded window has elapsed without a result', () => {
    const { result } = setup({ status: running(), ready: false });
    act(() => {
      vi.advanceTimersByTime(POLL_WINDOW_MS + 1000);
    });
    expect(result.current.stillWaiting).toBe(true);
  });

  it('restarts the window on demand and hides the message until it closes again', () => {
    const { result } = setup({ status: running(), ready: false });
    act(() => {
      vi.advanceTimersByTime(POLL_WINDOW_MS + 1000);
    });
    expect(result.current.stillWaiting).toBe(true);

    act(() => result.current.restart());
    expect(result.current.stillWaiting).toBe(false);

    act(() => {
      vi.advanceTimersByTime(POLL_WINDOW_MS + 1000);
    });
    expect(result.current.stillWaiting).toBe(true);
  });

  it('stops its clock and the waiting message when the run reaches a terminal state', () => {
    const { result, rerender } = setup({ status: running(), ready: false });
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    rerender({ status: running('completed'), ready: true });
    expect(result.current.stillWaiting).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears its interval on unmount', () => {
    const { unmount } = setup({ status: running(), ready: false });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
