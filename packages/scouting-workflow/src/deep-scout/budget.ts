/**
 * In-memory daily credit guard for web search. It resets at UTC midnight. It is per process, so a multi-instance deployment
 * needs a shared counter before it is enabled there (see docs/deep-scout/README.md).
 */
export interface CreditGuard {
  /** Reserves credits before any search is sent. Reservations are not refunded when a search fails. */
  reserve(credits: number): boolean;
  readonly usedToday: number;
}

export function createCreditGuard(options: { dailyLimit: number; now?: () => Date }): CreditGuard {
  const now = options.now ?? (() => new Date());
  let day = '';
  let used = 0;
  const roll = (): void => {
    const today = now().toISOString().slice(0, 10);
    if (today !== day) {
      day = today;
      used = 0;
    }
  };
  return {
    reserve(credits) {
      roll();
      if (credits < 0 || used + credits > options.dailyLimit) return false;
      used += credits;
      return true;
    },
    get usedToday() {
      roll();
      return used;
    },
  };
}
