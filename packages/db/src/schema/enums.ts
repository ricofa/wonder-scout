import { pgEnum } from 'drizzle-orm/pg-core';

// Values mirror TDD §3.4, §4.1 and §3.5. Changing a value is a schema migration, never a silent edit.

export const dobVerificationStatus = pgEnum('dob_verification_status', [
  'verified',
  'unverified_source_value',
  'missing',
  'invalid',
]);

export const rightsStatus = pgEnum('rights_status', ['permitted', 'restricted', 'unknown']);

export const snapshotStatus = pgEnum('snapshot_status', ['staging', 'validated', 'active', 'rejected']);

export const positionGroup = pgEnum('position_group', ['GK', 'DEF', 'MID', 'FWD']);

export const runStatus = pgEnum('run_status', ['created', 'running', 'completed', 'failed']);

export const scoutingOutcome = pgEnum('scouting_outcome', [
  'candidates_found',
  'insufficient_evidence',
  'role_not_supported',
]);

export const assessmentStatus = pgEnum('assessment_status', ['validated', 'abstained', 'failed']);

/**
 * Lifecycle of one Agent-phase attempt. `running` holds the lease; `completed` stored the assessment;
 * `released` ended without one (cancelled, timed out, failed) so a retry can claim at once; `superseded` lost its
 * lease to a newer attempt.
 */
export const assessmentAttemptStatus = pgEnum('assessment_attempt_status', [
  'running',
  'completed',
  'released',
  'superseded',
]);
