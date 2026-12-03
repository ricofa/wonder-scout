import type { RunSummary, ScoutingRequest } from '@wonderscout/shared';
import { isAmbiguousSubmitError } from './scouting-logic';

/** Backoff between retries of an ambiguous submission. The retry reuses the same key and payload. */
export const SUBMIT_RETRY_DELAYS_MS = [1000, 2000] as const;

/** Tolerates small clock differences between the browser and the API when matching a just-created run. */
const CLOCK_SKEW_MS = 5000;

export interface SubmitDeps {
  /** POST /api/scouting/runs. Resolves with the run id the server accepted or settled. */
  post: (payload: ScoutingRequest) => Promise<{ runId: string }>;
  /** Recent runs for this person, used to find a run an earlier attempt already created. */
  listRecent: () => Promise<RunSummary[]>;
  sleep: (ms: number) => Promise<void>;
}

/** The submission could not be confirmed after the bounded retries. The same intent may be retried safely. */
export class AmbiguousSubmitError extends Error {
  constructor() {
    super('WonderScout could not confirm whether the investigation started.');
    this.name = 'AmbiguousSubmitError';
  }
}

/**
 * Whether a run in the recent list is the one this submission created. Matches the stored criteria, not the key, since
 * the list does not expose the key. Only runs created at or after the intent started can match.
 */
export function matchesSubmission(run: RunSummary, payload: ScoutingRequest, intentStartedAt: number): boolean {
  if (run.snapshotId !== payload.snapshotId || run.roleId !== payload.roleId) return false;
  if (run.criteria?.brief !== payload.brief) return false;
  return Date.parse(run.createdAt) >= intentStartedAt - CLOCK_SKEW_MS;
}

/**
 * Submits one investigation intent. The caller creates the idempotency key once per intent and passes the same payload
 * on every attempt. Before any retry, it looks for a run the earlier attempt may already have created, so a dropped
 * response never produces a second investigation.
 */
export async function submitScoutingRun(
  payload: ScoutingRequest,
  deps: SubmitDeps,
  intentStartedAt: number,
): Promise<{ runId: string }> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await deps.post(payload);
    } catch (error) {
      if (!isAmbiguousSubmitError(error)) throw error;

      const recent = await deps.listRecent().catch((): RunSummary[] => []);
      const existing = recent.find((run) => matchesSubmission(run, payload, intentStartedAt));
      if (existing) return { runId: existing.runId };

      const delay = SUBMIT_RETRY_DELAYS_MS[attempt];
      if (delay === undefined) throw new AmbiguousSubmitError();
      await deps.sleep(delay);
    }
  }
}
