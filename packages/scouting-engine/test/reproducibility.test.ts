import { describe, expect, it } from 'vitest';
import { canonicalJson, evaluateScouting, ROLE_REGISTRY } from '../src/index.js';
import type { PlayerRecord, ScoutingQuery } from '../src/index.js';
import { BASE_QUERY, amcGoldenPool, generatedPool, syntheticPlayer } from './fixtures/synthetic.js';

describe('reproducibility: identical inputs and configuration give identical outputs', () => {
  it('returns deep-equal results and the same fingerprint on repeated runs', () => {
    const pool = generatedPool(20261130, 600);
    const first = evaluateScouting(pool, BASE_QUERY);
    const second = evaluateScouting(pool, BASE_QUERY);
    expect(second).toEqual(first);
    expect(second.inputFingerprint).toBe(first.inputFingerprint);
  });

  it('is independent of input order (the engine sorts by canonical playerId)', () => {
    const pool = generatedPool(7, 600);
    const forward = evaluateScouting(pool, BASE_QUERY);
    const reversed = evaluateScouting([...pool].reverse(), BASE_QUERY);
    expect(reversed).toEqual(forward);
  });

  it('does not mutate its input', () => {
    const pool = generatedPool(11, 300);
    const snapshot = JSON.stringify(pool);
    evaluateScouting(pool, BASE_QUERY);
    expect(JSON.stringify(pool)).toBe(snapshot);
  });

  it('changes the fingerprint and the outcome when one source value changes', () => {
    const pool = amcGoldenPool(20);
    const base = evaluateScouting(pool, BASE_QUERY);

    const target = pool.find((p) => p.playerId === 'syn-amc-20');
    if (!target) throw new Error('fixture');
    const changed: PlayerRecord[] = pool.map((p) =>
      p.playerId === 'syn-amc-20'
        ? { ...p, metrics: { ...p.metrics, key_passes: { value: 1, source: 'openplay', sourceRecordId: 'src:edit' } } }
        : p,
    );
    const after = evaluateScouting(changed, BASE_QUERY);
    expect(after.inputFingerprint).not.toBe(base.inputFingerprint);
    expect(after.candidates[0]?.playerId).not.toBe('syn-amc-20');
  });

  it('fingerprint changes when the role configuration changes (version pinning)', () => {
    const pool = amcGoldenPool(20);
    const [ap] = ROLE_REGISTRY;
    if (!ap) throw new Error('fixture');
    const bumped = evaluateScouting(pool, BASE_QUERY, [{ ...ap, version: '0.1.1' }]);
    const original = evaluateScouting(pool, BASE_QUERY);
    expect(bumped.roleVersion).toBe('0.1.1');
    expect(bumped.inputFingerprint).not.toBe(original.inputFingerprint);
  });

  it('a smaller limit returns exactly the prefix of a larger limit (stable ranking)', () => {
    const pool = generatedPool(3, 600);
    const top5 = evaluateScouting(pool, { ...BASE_QUERY, limit: 5 });
    const top3 = evaluateScouting(pool, { ...BASE_QUERY, limit: 3 });
    expect(top3.candidates).toEqual(top5.candidates.slice(0, 3));
  });

  it('canonical JSON ignores key order, so equivalent queries fingerprint identically', () => {
    const a: ScoutingQuery = { ...BASE_QUERY };
    const b = Object.fromEntries(Object.entries(BASE_QUERY).reverse()) as unknown as ScoutingQuery;
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    const pool = [syntheticPlayer({ playerId: 'syn-x', position: 'AMC', metrics: { key_passes: 1 } })];
    expect(evaluateScouting(pool, a).inputFingerprint).toBe(evaluateScouting(pool, b).inputFingerprint);
  });
});
