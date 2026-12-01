import { ScoutingServiceError } from '@wonderscout/scouting-service';

/** Every failure a tool can return. Codes are stable so the Agent and callers can branch on them. */
export const TOOL_ERROR_CODES = [
  'invalid_input',
  'principal_missing',
  'principal_not_found',
  'no_active_snapshot',
  'snapshot_not_found',
  'snapshot_not_active',
  'real_data_blocked',
  'snapshot_inconsistent',
  'player_not_found',
  'role_unavailable',
  'internal_error',
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

export class ToolError extends Error {
  constructor(
    readonly code: ToolErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ToolError';
  }
}

const PASS_THROUGH = new Set<string>(TOOL_ERROR_CODES);

/** Maps service errors to tool codes. Anything unexpected becomes a generic internal error with no detail. */
export function toToolError(error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  if (error instanceof ScoutingServiceError) {
    if (error.code === 'request_invalid') return new ToolError('invalid_input', error.message);
    if (PASS_THROUGH.has(error.code)) return new ToolError(error.code as ToolErrorCode, error.message);
  }
  return new ToolError('internal_error', 'the scouting service could not complete the request');
}
