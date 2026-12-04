import { describe, expect, it } from 'vitest';
import { discoverCandidates, ScoutingInputError } from '../src/index.js';
import type { DiscoveryQuery } from '../src/index.js';
import { syntheticPlayer, verifiedDob } from './fixtures/synthetic.js';

const QUERY: DiscoveryQuery = { season: '2025-26', positions: ['DMC', 'DMR', 'DML'], evaluationDate: '2026-12-04', ageMin: 16, ageMax: 25, minMinutes: 900 };

describe('position-first discovery (no tactical role needed)', () => {
  it('returns players whose exact label is in the requested set and who meet age and minutes', () => {
    const players = [
      syntheticPlayer({ metrics: {}, playerId: 'p-dmr', position: 'DMR', minutes: 1000 }),
      syntheticPlayer({ metrics: {}, playerId: 'p-amc', position: 'AMC', minutes: 1000 }),
    ];
    const out = discoverCandidates(players, QUERY);
    expect(out.candidates.map((c) => c.playerId)).toEqual(['p-dmr']);
    expect(out.candidates[0]).toMatchObject({ position: 'DMR', minutes: 1000 });
  });

  it('applies the minutes floor, excluding players below it', () => {
    const players = [syntheticPlayer({ metrics: {}, playerId: 'p-low', position: 'DMC', minutes: 899 })];
    expect(discoverCandidates(players, QUERY).exclusions).toEqual([{ playerId: 'p-low', code: 'below_minimum_minutes' }]);
    expect(discoverCandidates(players, { ...QUERY, minMinutes: 450 }).candidates).toHaveLength(1);
    expect(discoverCandidates(players, { ...QUERY, minMinutes: 1350 }).exclusions).toHaveLength(1);
  });

  it('abstains, and never infers an age, when the DOB is unverified', () => {
    const players = [
      syntheticPlayer({
        metrics: {}, playerId: 'p-unv',
        position: 'DMC',
        minutes: 1000,
        dob: { status: 'unverified_source_value', isoDate: '2005-01-01', sourceRecordId: 'src:x' },
      }),
    ];
    const out = discoverCandidates(players, QUERY);
    expect(out.candidates).toHaveLength(0);
    expect(out.abstentions).toEqual([expect.objectContaining({ playerId: 'p-unv', code: 'dob_unverified' })]);
  });

  it('excludes players outside the age range on a verified DOB', () => {
    const players = [syntheticPlayer({ metrics: {}, playerId: 'p-old', position: 'DMC', minutes: 1000, dob: verifiedDob('1990-01-01', 'old') })];
    expect(discoverCandidates(players, { ...QUERY, ageMax: 25 }).exclusions).toEqual([{ playerId: 'p-old', code: 'age_out_of_range' }]);
  });

  it('rejects an empty position set and a non-integer minutes floor', () => {
    expect(() => discoverCandidates([], { ...QUERY, positions: [] })).toThrow(ScoutingInputError);
    expect(() => discoverCandidates([], { ...QUERY, minMinutes: 900.5 })).toThrow(ScoutingInputError);
  });
});
