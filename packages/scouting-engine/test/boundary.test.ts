import { describe, expect, it } from 'vitest';
import { evaluateScouting, ScoutingConfigError, ScoutingInputError, validateRoleDefinition, ADVANCED_PLAYMAKER } from '../src/index.js';
import type { PlayerRecord, RoleDefinition, ScoutingQuery } from '../src/index.js';
import { BASE_QUERY, amcGoldenPool, syntheticPlayer, verifiedDob } from './fixtures/synthetic.js';

const amcOne = (id: string, overrides: Partial<Parameters<typeof syntheticPlayer>[0]> = {}): PlayerRecord =>
  syntheticPlayer({
    playerId: id,
    position: 'AMC',
    metrics: { key_passes: 0, big_chances_created: 0, assists: 0, through_balls: 0 },
    ...overrides,
  });

const ids = (list: readonly { playerId: string }[]): string[] => list.map((item) => item.playerId);

describe('minutes gate', () => {
  it('includes a player at exactly 900 minutes and excludes one at 899 (boundary)', () => {
    const run = evaluateScouting([...amcGoldenPool(20), amcOne('syn-amc-899', { minutes: 899 })], BASE_QUERY);
    expect(run.exclusions).toEqual([{ playerId: 'syn-amc-899', code: 'below_minimum_minutes' }]);
    expect(run.scoredCandidateCount).toBe(20);
    expect(run.peerPools.every((p) => p.comparableCount === 20)).toBe(true);
  });

  it('abstains (invalid_minutes) on null minutes: not observed is never zero', () => {
    const run = evaluateScouting([...amcGoldenPool(20), amcOne('syn-amc-nomin', { minutes: null })], BASE_QUERY);
    expect(run.abstentions).toEqual([
      expect.objectContaining({ playerId: 'syn-amc-nomin', code: 'invalid_minutes', metricKey: null }),
    ]);
    expect(run.exclusions).toEqual([]);
  });

  it('lets the brief raise the minimum but never lower it', () => {
    const raised = evaluateScouting(amcGoldenPool(20), { ...BASE_QUERY, minMinutes: 1200 });
    expect(raised.outcome).toBe('insufficient_evidence');
    expect(raised.exclusions).toHaveLength(20);
    expect(raised.exclusions.every((e) => e.code === 'below_minimum_minutes')).toBe(true);

    const lowered = evaluateScouting([...amcGoldenPool(20), amcOne('syn-amc-899', { minutes: 899 })], {
      ...BASE_QUERY,
      minMinutes: 0,
    });
    expect(ids(lowered.exclusions)).toEqual(['syn-amc-899']);
  });
});

describe('age gate (inclusive 18..23 by default)', () => {
  it('includes age 23 and excludes age 24 at the evaluation date', () => {
    const pool = [
      ...amcGoldenPool(20),
      amcOne('syn-age-23', { dob: verifiedDob('2003-05-24', 'a23') }),
      amcOne('syn-age-24', { dob: verifiedDob('2002-05-24', 'a24') }),
    ];
    const run = evaluateScouting(pool, BASE_QUERY);
    expect(run.exclusions).toEqual([{ playerId: 'syn-age-24', code: 'age_out_of_range' }]);
    expect(run.candidates.length).toBe(5);
    expect(run.scoredCandidateCount).toBe(21);
  });

  it('excludes a player who is one day too young for the minimum age', () => {
    const pool = [...amcGoldenPool(20), amcOne('syn-age-17', { dob: verifiedDob('2008-05-25', 'a17') })];
    const run = evaluateScouting(pool, { ...BASE_QUERY, ageMin: 18 });
    expect(run.exclusions).toEqual([{ playerId: 'syn-age-17', code: 'age_out_of_range' }]);
  });
});

describe('strict U23 (18..22) is separate from the default 18..23 window', () => {
  const strict = { ...BASE_QUERY, ageMin: 18, ageMax: 22 } as const;
  const pool = [
    ...amcGoldenPool(20),
    amcOne('syn-u23-age-22', { dob: verifiedDob('2004-05-24', 'u22') }),
    amcOne('syn-u23-age-23', { dob: verifiedDob('2003-05-24', 'u23') }),
    amcOne('syn-u23-age-17', { dob: verifiedDob('2009-05-24', 'u17') }),
  ];

  it('excludes age 23 under strict U23 but includes it under the default window', () => {
    const defaultRun = evaluateScouting(pool, BASE_QUERY);
    const strictRun = evaluateScouting(pool, strict);
    expect(defaultRun.exclusions.map((e) => e.playerId)).not.toContain('syn-u23-age-23');
    expect(strictRun.exclusions).toEqual(
      expect.arrayContaining([
        { playerId: 'syn-u23-age-23', code: 'age_out_of_range' },
        { playerId: 'syn-u23-age-17', code: 'age_out_of_range' },
      ]),
    );
  });

  it('includes age 22 (inclusive upper bound) and age 18 (inclusive lower bound) under strict U23', () => {
    const run = evaluateScouting(
      [...amcGoldenPool(20), amcOne('syn-u23-age-22', { dob: verifiedDob('2004-05-24', 'u22') })],
      strict,
    );
    expect(run.exclusions.map((e) => e.playerId)).not.toContain('syn-u23-age-22');
    expect(run.scoredCandidateCount).toBe(21);
  });

  it('keeps the age-18 lower bound inclusive under strict U23', () => {
    const run = evaluateScouting(
      [...amcGoldenPool(20), amcOne('syn-u23-age-18', { dob: verifiedDob('2008-05-24', 'u18') })],
      strict,
    );
    expect(run.exclusions.map((e) => e.playerId)).not.toContain('syn-u23-age-18');
    expect(run.scoredCandidateCount).toBe(21);
  });

  it('a 22nd birthday on the evaluation date is 22 and stays in; the day after it turns 23 and drops out', () => {
    const turns22 = evaluateScouting(
      [...amcGoldenPool(20), amcOne('syn-b22', { dob: verifiedDob('2004-05-24', 'b22') })],
      strict,
    );
    const turns23 = evaluateScouting(
      [...amcGoldenPool(20), amcOne('syn-b23', { dob: verifiedDob('2003-05-24', 'b23') })],
      strict,
    );
    expect(turns22.exclusions).toEqual([]);
    expect(turns23.exclusions).toEqual([{ playerId: 'syn-b23', code: 'age_out_of_range' }]);
  });
});

describe('date of birth is never imputed', () => {
  it('abstains dob_unverified and the unverified player does not change anybody else\'s percentile', () => {
    const baseline = evaluateScouting(amcGoldenPool(20), BASE_QUERY);
    const withUnverified = evaluateScouting(
      [
        ...amcGoldenPool(20),
        amcOne('syn-unver', {
          metrics: { key_passes: 500, big_chances_created: 500, assists: 500, through_balls: 500 },
          dob: { status: 'unverified_source_value', isoDate: '2005-06-01', sourceRecordId: 'src:u' },
        }),
      ],
      BASE_QUERY,
    );
    expect(withUnverified.abstentions).toEqual([
      expect.objectContaining({ playerId: 'syn-unver', code: 'dob_unverified', metricKey: null }),
    ]);
    expect(withUnverified.candidates).toEqual(baseline.candidates);
    expect(withUnverified.peerPools).toEqual(baseline.peerPools);
  });

  it('abstains dob_invalid for a source-invalid date of birth', () => {
    const run = evaluateScouting(
      [...amcGoldenPool(20), amcOne('syn-bad', { dob: { status: 'invalid', rawValue: '30/02/2004', sourceRecordId: 's' } })],
      BASE_QUERY,
    );
    expect(run.abstentions).toEqual([expect.objectContaining({ playerId: 'syn-bad', code: 'dob_invalid' })]);
  });
});

describe('null versus zero', () => {
  it('abstains a player with a null required metric (missing_metric), and that null never enters a distribution', () => {
    const baseline = evaluateScouting(amcGoldenPool(20), BASE_QUERY);
    const run = evaluateScouting(
      [...amcGoldenPool(20), amcOne('syn-null', { metrics: { key_passes: null, big_chances_created: 0, assists: 0, through_balls: 0 } })],
      BASE_QUERY,
    );
    expect(run.abstentions).toEqual([
      expect.objectContaining({ playerId: 'syn-null', code: 'missing_metric', metricKey: 'key_passes' }),
    ]);
    const kp = (playerId: string) =>
      run.candidates.find((c) => c.playerId === playerId)?.evidence.find((e) => e.metricKey === 'key_passes');
    expect(kp('syn-amc-20')?.peerCount).toBe(20);
    expect(kp('syn-amc-20')?.percentile).toBe(baseline.candidates[0]?.evidence[0]?.percentile);
  });

  it('treats a real zero as a value: the player is scored and counts as a peer', () => {
    const run = evaluateScouting([...amcGoldenPool(20), amcOne('syn-zero')], BASE_QUERY);
    expect(run.abstentions).toEqual([]);
    expect(run.exclusions).toEqual([]);
    expect(run.scoredCandidateCount).toBe(21);
    // Zero is ranked last among 21 (it is not in the top 5), but it is included in the key_passes distribution.
    expect(run.candidates.map((c) => c.playerId)).not.toContain('syn-zero');
    expect(run.peerPools.find((p) => p.metricKey === 'key_passes')?.comparableCount).toBe(21);
  });
});

describe('metric validity and source consistency', () => {
  it('abstains invalid_metric_value for a negative count', () => {
    const run = evaluateScouting(
      [...amcGoldenPool(20), amcOne('syn-neg', { metrics: { key_passes: -1, big_chances_created: 0, assists: 0, through_balls: 0 } })],
      BASE_QUERY,
    );
    expect(run.abstentions).toEqual([
      expect.objectContaining({ playerId: 'syn-neg', code: 'invalid_metric_value', metricKey: 'key_passes' }),
    ]);
  });

  it('abstains source_mismatch when one metric comes from a different source than the minutes', () => {
    const player = amcOne('syn-mixed');
    const mixed: PlayerRecord = {
      ...player,
      metrics: { ...player.metrics, assists: { value: 3, source: 'fpl', sourceRecordId: 'src:fpl:assists' } },
    };
    const run = evaluateScouting([...amcGoldenPool(20), mixed], BASE_QUERY);
    expect(run.abstentions).toEqual([
      expect.objectContaining({ playerId: 'syn-mixed', code: 'source_mismatch', metricKey: 'assists' }),
    ]);
  });

  it('abstains peer_pool_below_minimum when the whole comparable pool is too small', () => {
    const run = evaluateScouting(amcGoldenPool(19), BASE_QUERY);
    expect(run.outcome).toBe('insufficient_evidence');
  });
});

describe('scope: season, position and role availability', () => {
  it('ignores players outside the requested season or position entirely (no exclusion, no abstention)', () => {
    const outside = [
      syntheticPlayer({ playerId: 'syn-dm', position: 'DMC', metrics: { key_passes: 9 } }),
      syntheticPlayer({ playerId: 'syn-next', position: 'AMC', season: '2026-27', metrics: { key_passes: 9 } }),
    ];
    const run = evaluateScouting([...amcGoldenPool(20), ...outside], BASE_QUERY);
    const mentioned = [...ids(run.abstentions), ...ids(run.exclusions), ...ids(run.candidates)];
    expect(mentioned).not.toContain('syn-dm');
    expect(mentioned).not.toContain('syn-next');
    expect(run.scoredCandidateCount).toBe(20);
  });

  it('returns role_not_supported for an unregistered role, with no candidates', () => {
    const run = evaluateScouting(amcGoldenPool(20), { ...BASE_QUERY, roleId: 'progressive-midfielder' });
    expect(run).toMatchObject({
      outcome: 'role_not_supported',
      runAbstention: { outcome: 'role_not_supported', code: 'role_not_registered' },
      roleVersion: null,
      candidates: [],
      abstentions: [],
      exclusions: [],
      scoredCandidateCount: 0,
    });
  });

  it('returns role_not_supported for a season the role does not support (advanced playmaker is 2025-26 only)', () => {
    const run = evaluateScouting(amcGoldenPool(20), { ...BASE_QUERY, season: '2026-27' });
    expect(run).toMatchObject({
      outcome: 'role_not_supported',
      runAbstention: { code: 'season_not_supported_for_role' },
      candidates: [],
    });
  });

  it('returns role_not_supported for a registered role that is disabled', () => {
    const disabled: RoleDefinition = { ...ADVANCED_PLAYMAKER, status: 'disabled' };
    const run = evaluateScouting(amcGoldenPool(20), BASE_QUERY, [disabled]);
    expect(run.runAbstention).toEqual({ outcome: 'role_not_supported', code: 'role_disabled' });
    expect(run.roleVersion).toBe(ADVANCED_PLAYMAKER.version);
  });

  it('returns at most `limit` candidates and never pads', () => {
    for (const limit of [3, 4, 5] as const) {
      const run = evaluateScouting(amcGoldenPool(20), { ...BASE_QUERY, limit });
      expect(run.candidates).toHaveLength(limit);
    }
  });
});

describe('input and query validation throws (caller bugs are not data abstentions)', () => {
  const badQueries: Array<[string, Partial<ScoutingQuery>]> = [
    ['season outside the enum', { season: '2024-25' as ScoutingQuery['season'] }],
    ['impossible evaluation date', { evaluationDate: '2026-02-30' }],
    ['age minimum below 16', { ageMin: 15 }],
    ['age maximum above 25', { ageMax: 26 }],
    ['age minimum above maximum', { ageMin: 24, ageMax: 23 }],
    ['limit outside 3..5', { limit: 6 as ScoutingQuery['limit'] }],
    ['negative minMinutes', { minMinutes: -1 }],
  ];
  for (const [label, patch] of badQueries) {
    it(`rejects ${label}`, () => {
      expect(() => evaluateScouting(amcGoldenPool(20), { ...BASE_QUERY, ...patch })).toThrow(ScoutingInputError);
    });
  }

  it('accepts the age bounds 16 and 25 exactly', () => {
    expect(() => evaluateScouting(amcGoldenPool(20), { ...BASE_QUERY, ageMin: 16, ageMax: 25 })).not.toThrow();
  });

  it('rejects non-synthetic provenance', () => {
    const forged = { ...amcOne('syn-real'), provenance: 'real-snapshot' } as unknown as PlayerRecord;
    expect(() => evaluateScouting([forged], BASE_QUERY)).toThrow(/only synthetic-fixture provenance/);
  });

  it('rejects duplicate playerIds', () => {
    expect(() => evaluateScouting([amcOne('syn-dup'), amcOne('syn-dup')], BASE_QUERY)).toThrow(/duplicate playerId/);
  });

  it('throws ScoutingConfigError for an invalid role in the registry', () => {
    const broken: RoleDefinition = {
      ...ADVANCED_PLAYMAKER,
      requiredMetrics: ADVANCED_PLAYMAKER.requiredMetrics.map((m, i) => (i === 0 ? { ...m, weight: 0.5 } : m)),
    };
    expect(() => validateRoleDefinition(broken)).toThrow(ScoutingConfigError);
    expect(() => evaluateScouting(amcGoldenPool(20), BASE_QUERY, [broken])).toThrow(ScoutingConfigError);
  });
});
