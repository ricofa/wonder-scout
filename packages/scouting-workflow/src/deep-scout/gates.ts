import type { DeepScoutResult } from '@wonderscout/shared';

/**
 * Gate B (real-data rights) is blocked. Until the owner records a sufficient rights decision, no real player may be sent
 * to a web search provider. This is a code constant on purpose: it is not read from configuration.
 */
export const GATE_B_APPROVED = false;

export type DeepScoutRefusal = 'synthetic_player' | 'gate_b_blocked';

export type EligibilityOptions = {
  /** Test-only: lets the mocked verification path research a synthetic player. Never set in production. */
  allowSyntheticForVerification: boolean;
  gateBApproved: boolean;
};

/**
 * Synthetic players are fictional, so searching for them is meaningless and only leaks names. Real players need Gate B.
 * Returns the refusal reason, or undefined when research may proceed.
 */
export function eligibilityRefusal(
  player: { isSynthetic: boolean },
  options: EligibilityOptions,
): DeepScoutRefusal | undefined {
  if (player.isSynthetic) return options.allowSyntheticForVerification ? undefined : 'synthetic_player';
  return options.gateBApproved ? undefined : 'gate_b_blocked';
}

export const REFUSAL_TEXT: Record<DeepScoutRefusal | 'credit_limit', string> = {
  synthetic_player: 'web research is not run for synthetic fixture players',
  gate_b_blocked: 'web research for real players is blocked until Gate B (data rights) is approved',
  credit_limit: 'the daily web search credit limit has been reached',
};

export function refusedResult(reason: DeepScoutRefusal | 'credit_limit', generatedAt: Date): DeepScoutResult {
  return {
    status: 'refused',
    refusalReason: reason,
    observations: [],
    sources: [],
    limitations: [REFUSAL_TEXT[reason]],
    searchCalls: 0,
    generatedAt: generatedAt.toISOString(),
  };
}
