import { ScoutingRequestSchema } from '@wonderscout/shared';
import { describe, expect, it } from 'vitest';
import { AGE_RANGE_MESSAGE, buildScoutingRequest, type DiscoverFormValues, discoverFormSchema } from './discover-schema';

const valid: DiscoverFormValues = {
  season: '2025-26',
  roleId: 'inside-forward',
  ageMin: 18,
  ageMax: 23,
  limit: 3,
  brief: 'A quick inside forward who creates chances.',
};

const snapshot = { snapshotId: '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e70', dataAsOf: '2026-05-31' };

describe('discover form schema', () => {
  it('accepts the default-shaped valid form', () => {
    expect(discoverFormSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects an inverted age range on the upper field with the shared message', () => {
    const result = discoverFormSchema.safeParse({ ...valid, ageMin: 24, ageMax: 20 });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(AGE_RANGE_MESSAGE);
      expect(result.error.issues[0]?.path).toEqual(['ageMax']);
    }
  });

  it('rejects ages outside 16 to 25', () => {
    expect(discoverFormSchema.safeParse({ ...valid, ageMin: 15 }).success).toBe(false);
    expect(discoverFormSchema.safeParse({ ...valid, ageMax: 26 }).success).toBe(false);
  });

  it('rejects a candidate limit outside the supported three to five', () => {
    expect(discoverFormSchema.safeParse({ ...valid, limit: 6 }).success).toBe(false);
  });

  it('requires a brief between 10 and 300 characters after trimming', () => {
    expect(discoverFormSchema.safeParse({ ...valid, brief: '   short   ' }).success).toBe(false);
    expect(discoverFormSchema.safeParse({ ...valid, brief: 'x'.repeat(301) }).success).toBe(false);
  });

  it('builds a request that the shared scouting schema accepts, using the catalog data-as-of date', () => {
    const request = buildScoutingRequest({ ...valid, brief: '  A quick inside forward.  ' }, snapshot, 'key-1');
    expect(request.evaluationDate).toBe('2026-05-31');
    expect(request.brief).toBe('A quick inside forward.');
    expect(ScoutingRequestSchema.safeParse(request).success).toBe(true);
  });
});
