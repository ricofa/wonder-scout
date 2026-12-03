import { describe, expect, it } from 'vitest';
import { ScoutingRequestSchema } from '../src/index.js';

const valid = {
  snapshotId: '3f6c2a1e-8b4d-4c9a-9e2f-1a2b3c4d5e6f',
  season: '2025-26',
  roleId: 'advanced-playmaker',
  evaluationDate: '2025-12-01',
  ageMin: 18,
  ageMax: 23,
  limit: 3,
  brief: 'Creative 10 for a possession side',
  idempotencyKey: 'key-1',
};

describe('ScoutingRequestSchema (browser-safe, shared with the API)', () => {
  it('accepts a complete request', () => {
    expect(ScoutingRequestSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ['an age below 16', { ageMin: 15 }],
    ['an age above 25', { ageMax: 26 }],
    ['an inverted age range', { ageMin: 24, ageMax: 20 }],
    ['a candidate limit other than 3, 4 or 5', { limit: 6 }],
    ['a brief shorter than 10 characters', { brief: 'too short' }],
    ['a brief longer than 300 characters', { brief: 'x'.repeat(301) }],
    ['a malformed evaluation date', { evaluationDate: '01/12/2025' }],
    ['a non-uuid snapshot id', { snapshotId: 'not-a-uuid' }],
  ])('rejects %s', (_label, override) => {
    expect(ScoutingRequestSchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });

  it('rejects unknown fields so a client cannot smuggle a user or position into the request', () => {
    expect(ScoutingRequestSchema.safeParse({ ...valid, userId: 'someone-else' }).success).toBe(false);
    expect(ScoutingRequestSchema.safeParse({ ...valid, position: 'AMC' }).success).toBe(false);
  });

  it('trims the brief before the length check', () => {
    const parsed = ScoutingRequestSchema.parse({ ...valid, brief: '   Creative 10 for a team   ' });
    expect(parsed.brief).toBe('Creative 10 for a team');
  });
});
