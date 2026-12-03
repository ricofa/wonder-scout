import { type RunStatus } from '@wonderscout/shared';
import { type RefObject, useCallback, useEffect, useState } from 'react';
import { pollDelayMs } from './scouting-logic';

/** How often the page re-reads the clock while the polling window is open. Only drives the waiting message. */
export const WAIT_CLOCK_TICK_MS = 1000;

/**
 * Tracks the bounded polling window as reactive state. `stillWaiting` turns on when the window has closed without a
 * terminal result, so the page can say the work is taking longer and offer a manual check.
 *
 * The clock runs only while the window is open. It stops as soon as the run is ready or the window closes, and the
 * interval is cleared on unmount, so nothing keeps ticking after the page no longer needs it.
 */
export function usePollWindow(status: RunStatus | undefined, startedAt: RefObject<number>, ready: boolean) {
  // A fresh object on every update, so a restart in the same millisecond as the last tick still re-renders.
  const [clock, setClock] = useState(() => ({ at: Date.now() }));
  const open = !ready && pollDelayMs(status, startedAt.current, clock.at) !== false;

  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => setClock({ at: Date.now() }), WAIT_CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, [open]);

  const restart = useCallback(() => {
    startedAt.current = Date.now();
    setClock({ at: startedAt.current });
  }, [startedAt]);

  return { stillWaiting: !ready && !open, restart };
}
