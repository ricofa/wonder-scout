import { describe, expect, it } from 'vitest';
import { discoverSchema } from './discover-schema';

const base = { season: '2025-26', ageMin: 18, ageMax: 23 };

describe('discoverSchema', () => {
  it('accepts the default filters', () => {
    expect(discoverSchema.safeParse(base).success).toBe(true);
  });

  it('accepts the full adjustable age range 16-25', () => {
    expect(discoverSchema.safeParse({ ...base, ageMin: 16, ageMax: 25 }).success).toBe(true);
  });

  it('rejects ages outside 16-25', () => {
    expect(discoverSchema.safeParse({ ...base, ageMin: 15 }).success).toBe(false);
    expect(discoverSchema.safeParse({ ...base, ageMax: 26 }).success).toBe(false);
  });

  it('rejects a minimum above the maximum', () => {
    const result = discoverSchema.safeParse({ ...base, ageMin: 24, ageMax: 20 });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['ageMax']);
  });

  it('rejects an unknown season', () => {
    expect(discoverSchema.safeParse({ ...base, season: '2030-31' }).success).toBe(false);
  });

  it('rejects a position outside GK, DEF, MID, FWD', () => {
    expect(discoverSchema.safeParse({ ...base, position: 'ST' }).success).toBe(false);
    expect(discoverSchema.safeParse({ ...base, position: 'FWD' }).success).toBe(true);
  });
});
