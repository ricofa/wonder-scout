/** Stable codes for workflow callers. Messages never include model output, tokens, or database URLs. */
export const WORKFLOW_ERROR_CODES = [
  'request_invalid',
  'real_data_blocked',
  'snapshot_not_found',
  'snapshot_not_active',
  'principal_not_found',
  'season_mismatch',
  'idempotency_conflict',
  'in_progress',
  'run_not_found',
  'agent_timeout',
  'cancelled',
  'agent_unavailable',
  'mcp_unavailable',
  'snapshot_inconsistent',
  'rag_unavailable',
] as const;

export type WorkflowErrorCode = (typeof WORKFLOW_ERROR_CODES)[number];

/**
 * Raised for failures the caller can act on. Retryable failures (timeout, cancellation, transport) are never
 * persisted as assessments, so a retry is possible; deterministic outcomes are persisted instead.
 */
export class WorkflowError extends Error {
  override readonly name = 'WorkflowError';
  constructor(
    readonly code: WorkflowErrorCode,
    message: string,
  ) {
    super(message);
  }
}
