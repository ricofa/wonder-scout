import { evaluateScouting, ROLE_REGISTRY } from '@wonderscout/scouting-engine';
import { describe, expect, it } from 'vitest';
import { realDataGate, verdictForOutcome } from '../src/catalog.js';

/**
 * The insufficient-coverage branch of the Discover catalog. This test does not touch the database: it runs the real
 * deterministic engine on an empty comparable pool, which is what a thin synthetic snapshot produces, and checks the
 * verdict the catalog would publish for it.
 */
describe('catalog coverage verdicts', () => {
  const role = ROLE_REGISTRY.find((r) => r.id === 'inside-forward');

  it('makes a role selectable only when the engine recommends it', () => {
    expect(verdictForOutcome('Inside forward', 'recommended')).toEqual({
      available: true,
      reasonCode: 'available',
      reason: 'Enough comparable players for Inside forward.',
    });
  });

  it('reports a thin pool as insufficient coverage, using the engine result rather than a guess', () => {
    expect(role).toBeDefined();
    const run = evaluateScouting(
      [],
      { season: '2025-26', roleId: 'inside-forward', evaluationDate: '2026-06-01', ageMin: 16, ageMax: 25, limit: 3 },
      ROLE_REGISTRY,
    );
    expect(run.outcome).not.toBe('recommended');

    const verdict = verdictForOutcome('Inside forward', run.outcome);
    expect(verdict).toEqual({
      available: false,
      reasonCode: 'insufficient_coverage',
      reason: 'Too few comparable players for Inside forward in this data. Try another role or season.',
    });
  });

  it('never publishes invented numbers in the coverage reason', () => {
    expect(verdictForOutcome('Advanced playmaker', 'insufficient_evidence').reason).not.toMatch(/\d/);
  });
});

describe('real-data role gate (Prompt 23H-G)', () => {
  const [advancedPlaymaker, insideForward] = ROLE_REGISTRY;
  const advanced = ROLE_REGISTRY.find((r) => r.id === 'advanced-playmaker')!;
  const inside = ROLE_REGISTRY.find((r) => r.id === 'inside-forward')!;

  it('keeps every role available on synthetic data, whatever its real-data status', () => {
    expect(realDataGate(advanced, 'synthetic')).toBeUndefined();
    expect(realDataGate(inside, 'synthetic')).toBeUndefined();
    expect(advancedPlaymaker).toBe(advanced);
    expect(insideForward).toBe(inside);
  });

  it('blocks the unvalidated Advanced Playmaker on real data and allows the validated Inside Forward', () => {
    expect(realDataGate(advanced, 'real')).toMatchObject({ available: false, reasonCode: 'not_validated_for_real_data' });
    expect(realDataGate(inside, 'real')).toBeUndefined();
  });

  it('fails closed when a role has no real-data status', () => {
    const { realDataScoring: _omitted, ...undeclared } = inside;
    expect(_omitted).toBe('validated');
    expect(realDataGate(undeclared, 'real')).toMatchObject({ reasonCode: 'not_validated_for_real_data' });
  });
});
