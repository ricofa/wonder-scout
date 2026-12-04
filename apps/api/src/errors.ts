import { ScoutingServiceError } from '@wonderscout/scouting-service';
import { WorkflowError } from '@wonderscout/scouting-workflow';

export type ApiErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 500 | 503 | 504;

/**
 * A failure the client can act on. The message is always a fixed, controlled string; internal exception text is never
 * copied into a response (see `toApiError`).
 */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  constructor(
    readonly status: ApiErrorStatus,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const SERVICE_ERRORS: Record<string, { status: ApiErrorStatus; code: string }> = {
  request_invalid: { status: 400, code: 'request_invalid' },
  note_invalid: { status: 400, code: 'request_invalid' },
  role_config_invalid: { status: 422, code: 'role_config_invalid' },
  principal_not_found: { status: 401, code: 'unauthenticated' },
  snapshot_not_found: { status: 404, code: 'snapshot_not_found' },
  snapshot_not_active: { status: 409, code: 'snapshot_not_active' },
  real_data_blocked: { status: 422, code: 'real_data_blocked' },
  snapshot_inconsistent: { status: 422, code: 'snapshot_inconsistent' },
  season_mismatch: { status: 422, code: 'season_mismatch' },
  idempotency_conflict: { status: 409, code: 'idempotency_conflict' },
  idempotency_in_progress: { status: 409, code: 'in_progress' },
  run_not_found: { status: 404, code: 'not_found' },
  run_not_completed: { status: 409, code: 'run_not_completed' },
  discovery_run_not_saveable: { status: 409, code: 'discovery_run_not_saveable' },
  candidate_not_found: { status: 404, code: 'not_found' },
  watchlist_entry_not_found: { status: 404, code: 'not_found' },
};

const WORKFLOW_ERRORS: Record<string, { status: ApiErrorStatus; code: string; message: string }> = {
  request_invalid: { status: 400, code: 'request_invalid', message: 'the scouting request is invalid' },
  real_data_blocked: { status: 422, code: 'real_data_blocked', message: 'real data is not allowed in this build' },
  snapshot_not_found: { status: 404, code: 'snapshot_not_found', message: 'snapshot not found' },
  snapshot_not_active: { status: 409, code: 'snapshot_not_active', message: 'snapshot is not active' },
  principal_not_found: { status: 401, code: 'unauthenticated', message: 'session does not match a user' },
  season_mismatch: { status: 422, code: 'season_mismatch', message: 'snapshot does not match the season' },
  idempotency_conflict: { status: 409, code: 'idempotency_conflict', message: 'idempotency key was used for a different request' },
  in_progress: { status: 409, code: 'in_progress', message: 'the run is still in progress; retry with the same key' },
  run_not_found: { status: 404, code: 'not_found', message: 'run not found' },
  agent_timeout: { status: 504, code: 'agent_timeout', message: 'the assessment timed out; retry with the same key' },
  cancelled: { status: 503, code: 'cancelled', message: 'the assessment was cancelled; retry with the same key' },
  agent_unavailable: { status: 503, code: 'agent_unavailable', message: 'the assessment service is unavailable; retry later' },
  snapshot_inconsistent: {
    status: 422,
    code: 'snapshot_inconsistent',
    message: 'snapshot data is inconsistent and cannot be scouted',
  },
  mcp_unavailable: { status: 503, code: 'mcp_unavailable', message: 'the MCP producer is unavailable; retry later' },
  // Methodology retrieval fails closed: the run is not attempted, and no lexical fallback answers in its place.
  rag_unavailable: { status: 503, code: 'rag_unavailable', message: 'methodology retrieval is unavailable; retry later' },
};

/** Maps a known failure to an ApiError. Unknown failures return null and become a generic 500 upstream. */
export function toApiError(error: unknown): ApiError | null {
  if (error instanceof ApiError) return error;
  if (error instanceof ScoutingServiceError) {
    const mapped = SERVICE_ERRORS[error.code] ?? { status: 500 as const, code: 'internal_error' };
    if (mapped.status === 500) return null;
    return new ApiError(mapped.status, mapped.code, error.message);
  }
  if (error instanceof WorkflowError) {
    const mapped = WORKFLOW_ERRORS[error.code];
    if (!mapped) return null;
    return new ApiError(mapped.status, mapped.code, mapped.message);
  }
  return null;
}
