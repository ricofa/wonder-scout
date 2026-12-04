export type ScoutingServiceErrorCode =
  | 'request_invalid'
  | 'role_config_invalid'
  | 'principal_not_found'
  | 'snapshot_not_found'
  | 'snapshot_not_active'
  | 'real_data_blocked'
  | 'snapshot_inconsistent'
  | 'season_mismatch'
  | 'idempotency_conflict'
  | 'idempotency_in_progress'
  | 'run_not_found'
  | 'run_not_completed'
  | 'discovery_run_not_saveable'
  | 'candidate_not_found'
  | 'watchlist_entry_not_found'
  | 'note_invalid';

/**
 * Typed error raised at the service boundary. Each code is a stable contract for callers and tests.
 * Nothing is persisted when one of these is thrown before a run is created.
 */
export class ScoutingServiceError extends Error {
  readonly code: ScoutingServiceErrorCode;

  constructor(code: ScoutingServiceErrorCode, message: string) {
    super(message);
    this.name = 'ScoutingServiceError';
    this.code = code;
  }
}
