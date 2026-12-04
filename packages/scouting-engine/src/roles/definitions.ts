import { ScoutingConfigError } from '../errors.js';
import type { RoleDefinition } from '../types.js';

/**
 * Versioned role registry (TDD §4.2 step 5; tactical-role-feasibility-report, MVP scoreable roles).
 *
 * Every weight below is PROVISIONAL. They are a documented starting point for arithmetic and review,
 * not a validated scouting model. They must not be presented as validated fit until methodology review (Gate B).
 * Metric keys are engine-canonical names; mapping from provider event names is the data layer's job.
 */

/** Policy floor for comparable peers (prompt 11, data contracts). Role configs cannot go below it. */
export const POLICY_MIN_PEER_COUNT = 20;

/** Provisional minimum minutes for scoring (data contracts: 900, not yet approved). */
const PROVISIONAL_MIN_MINUTES = 900;

export const ADVANCED_PLAYMAKER: RoleDefinition = {
  id: 'advanced-playmaker',
  version: '0.1.0',
  label: 'Advanced playmaker',
  status: 'provisional',
  allowedPositions: ['AMC', 'AMR', 'AML'],
  supportedSeasons: ['2025-26'],
  requiredMetrics: [
    { key: 'key_passes', kind: 'count', direction: 'higher', weight: 0.3 },
    { key: 'big_chances_created', kind: 'count', direction: 'higher', weight: 0.25 },
    { key: 'assists', kind: 'count', direction: 'higher', weight: 0.2 },
    { key: 'through_balls', kind: 'count', direction: 'higher', weight: 0.25 },
  ],
  minimumMinutes: PROVISIONAL_MIN_MINUTES,
  minimumPeerCount: POLICY_MIN_PEER_COUNT,
  // Only 2 of 4 counting rules validated against provider data (Prompt 23H-E B4). Synthetic use only.
  realDataScoring: 'not_validated',
};

export const INSIDE_FORWARD: RoleDefinition = {
  id: 'inside-forward',
  version: '0.1.0',
  label: 'Inside forward',
  status: 'provisional',
  allowedPositions: ['AML', 'AMR', 'ML', 'MR', 'FWL', 'FWR'],
  supportedSeasons: ['2025-26'],
  requiredMetrics: [
    { key: 'shots', kind: 'count', direction: 'higher', weight: 0.25 },
    { key: 'goals', kind: 'count', direction: 'higher', weight: 0.25 },
    { key: 'big_chances', kind: 'count', direction: 'higher', weight: 0.25 },
    { key: 'dribbles', kind: 'count', direction: 'higher', weight: 0.25 },
  ],
  minimumMinutes: PROVISIONAL_MIN_MINUTES,
  minimumPeerCount: POLICY_MIN_PEER_COUNT,
  // All four counting rules validated; `dribbles` is the source's attempt count (all outcomes). Prompt 23H-E B4.
  realDataScoring: 'validated',
};

/** Only roles whose inputs the feasibility report marks SUPPORTED at data level are registered. */
export const ROLE_REGISTRY: readonly RoleDefinition[] = [ADVANCED_PLAYMAKER, INSIDE_FORWARD];

/** Metric keys that must never feed a score (data contracts: xP excluded; xG/xA not used). */
const FORBIDDEN_METRIC_PATTERN = /^(x[gap]|expected[_a-z]*)$/i;

const WEIGHT_TOLERANCE = 1e-9;

/** Validates one role definition. Throws ScoutingConfigError on any violation. */
export function validateRoleDefinition(role: RoleDefinition): void {
  const fail = (reason: string): never => {
    throw new ScoutingConfigError(`role ${role.id}@${role.version}: ${reason}`);
  };

  if (role.id.trim() === '' || role.version.trim() === '') fail('id and version must be non-empty');
  if (role.allowedPositions.length === 0) fail('allowedPositions must not be empty');
  if (role.supportedSeasons.length === 0) fail('supportedSeasons must not be empty');
  if (role.requiredMetrics.length === 0) fail('requiredMetrics must not be empty');
  if (!Number.isInteger(role.minimumMinutes) || role.minimumMinutes < 0) {
    fail('minimumMinutes must be a non-negative integer');
  }
  if (!Number.isInteger(role.minimumPeerCount) || role.minimumPeerCount < POLICY_MIN_PEER_COUNT) {
    fail(`minimumPeerCount must be an integer >= ${POLICY_MIN_PEER_COUNT}`);
  }

  const seen = new Set<string>();
  let weightSum = 0;
  for (const metric of role.requiredMetrics) {
    if (FORBIDDEN_METRIC_PATTERN.test(metric.key)) {
      fail(`metric ${metric.key} is forbidden (xP, xG and xA are excluded from scoring)`);
    }
    if (seen.has(metric.key)) fail(`duplicate metric ${metric.key}`);
    seen.add(metric.key);
    if (!Number.isFinite(metric.weight) || metric.weight <= 0) {
      fail(`weight for ${metric.key} must be a positive finite number`);
    }
    weightSum += metric.weight;
  }
  if (Math.abs(weightSum - 1) > WEIGHT_TOLERANCE) {
    fail(`weights must sum to 1.0 (got ${weightSum})`);
  }
}
