import { describe, expect, it } from 'vitest';
import { ADVANCED_PLAYMAKER, INSIDE_FORWARD, POLICY_MIN_PEER_COUNT, ROLE_REGISTRY, ScoutingConfigError, validateRoleDefinition } from '../src/index.js';
import type { RoleDefinition } from '../src/index.js';

const withMetrics = (metrics: RoleDefinition['requiredMetrics']): RoleDefinition => ({
  ...ADVANCED_PLAYMAKER,
  requiredMetrics: metrics,
});

describe('built-in provisional roles', () => {
  it('both MVP roles validate and are labelled provisional with a version', () => {
    for (const role of ROLE_REGISTRY) {
      expect(() => validateRoleDefinition(role)).not.toThrow();
      expect(role.status).toBe('provisional');
      expect(role.version).toMatch(/^\d+\.\d+\.\d+$/);
    }
    expect(ROLE_REGISTRY.map((r) => r.id)).toEqual(['advanced-playmaker', 'inside-forward']);
  });

  it('weights sum to 1.0 for both roles (exact up to floating tolerance)', () => {
    for (const role of [ADVANCED_PLAYMAKER, INSIDE_FORWARD]) {
      const sum = role.requiredMetrics.reduce((acc, m) => acc + m.weight, 0);
      expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
    }
  });

  it('uses the 900-minute provisional floor and the policy peer floor of 20', () => {
    expect(ADVANCED_PLAYMAKER.minimumMinutes).toBe(900);
    expect(INSIDE_FORWARD.minimumMinutes).toBe(900);
    expect(ADVANCED_PLAYMAKER.minimumPeerCount).toBe(POLICY_MIN_PEER_COUNT);
    expect(POLICY_MIN_PEER_COUNT).toBe(20);
  });

  it('never requires an excluded metric (xP, xG, xA)', () => {
    for (const role of ROLE_REGISTRY) {
      for (const metric of role.requiredMetrics) {
        expect(metric.key).not.toMatch(/^(xg|xa|xp)$/i);
      }
    }
  });
});

describe('validateRoleDefinition rejects unsafe configurations', () => {
  it('rejects weights that do not sum to 1.0', () => {
    const role = withMetrics(ADVANCED_PLAYMAKER.requiredMetrics.map((m) => ({ ...m, weight: m.weight / 2 })));
    expect(() => validateRoleDefinition(role)).toThrow(ScoutingConfigError);
  });

  it('rejects a non-positive weight', () => {
    const [first, ...rest] = ADVANCED_PLAYMAKER.requiredMetrics;
    if (!first) throw new Error('fixture');
    expect(() => validateRoleDefinition(withMetrics([{ ...first, weight: 0 }, ...rest]))).toThrow(/positive finite/);
  });

  it('rejects expected-goals and expected-assists style metrics, in any casing', () => {
    for (const key of ['xG', 'xa', 'xP', 'expected_goals']) {
      const [first, ...rest] = ADVANCED_PLAYMAKER.requiredMetrics;
      if (!first) throw new Error('fixture');
      expect(() => validateRoleDefinition(withMetrics([{ ...first, key }, ...rest]))).toThrow(/forbidden/);
    }
  });

  it('rejects duplicate metric keys', () => {
    const [first] = ADVANCED_PLAYMAKER.requiredMetrics;
    if (!first) throw new Error('fixture');
    expect(() => validateRoleDefinition(withMetrics([first, first]))).toThrow(/duplicate metric/);
  });

  it('rejects a peer floor below the policy minimum of 20', () => {
    expect(() => validateRoleDefinition({ ...ADVANCED_PLAYMAKER, minimumPeerCount: 19 })).toThrow(ScoutingConfigError);
    expect(() => validateRoleDefinition({ ...ADVANCED_PLAYMAKER, minimumPeerCount: 20 })).not.toThrow();
  });

  it('rejects empty positions, seasons and metric lists', () => {
    expect(() => validateRoleDefinition({ ...ADVANCED_PLAYMAKER, allowedPositions: [] })).toThrow(/allowedPositions/);
    expect(() => validateRoleDefinition({ ...ADVANCED_PLAYMAKER, supportedSeasons: [] })).toThrow(/supportedSeasons/);
    expect(() => validateRoleDefinition({ ...ADVANCED_PLAYMAKER, requiredMetrics: [] })).toThrow(/requiredMetrics/);
  });
});
