import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLE_REGISTRY, type RoleDefinition } from '@wonderscout/scouting-engine';
import { PRINCIPAL_ENV, principalFromEnv } from '../src/principal.js';
import { SnapshotReadCache } from '../src/read-cache.js';
import { TOOL_ERROR_CODES, ToolError, type ToolErrorCode } from '../src/errors.js';
import { callTool, TOOL_NAMES, type ToolDeps, type ToolName } from '../src/tools.js';
import { seedFixtureWorld, type FixtureWorld } from './fixtures.js';
import { testDatabaseUrl } from './helpers.js';

/** In-process tests: the real tool layer against the real test database. No engine call, no run written. */

let world: FixtureWorld;
let deps: ToolDeps;

function depsFor(overrides: Partial<ToolDeps> = {}): ToolDeps {
  return { db: world.db, ctx: { userId: world.userId }, cache: new SnapshotReadCache(world.db), roles: ROLE_REGISTRY, ...overrides };
}

async function expectCode(action: Promise<unknown>, code: ToolErrorCode): Promise<void> {
  await expect(action).rejects.toBeInstanceOf(ToolError);
  await expect(action).rejects.toMatchObject({ code });
}

async function allPlayers(snapshotId?: string) {
  const args = snapshotId === undefined ? { limit: 50 } : { limit: 50, snapshotId };
  return (await callTool(deps, 'search_players', args)) as {
    snapshotId: string;
    totalMatched: number;
    players: { playerId: string; position: string; minutes: number | null; dobStatus: string; evidence: { minutesSourceRecordId: string; positionSourceRecordId: string; dobEvidenceRef: string | null } }[];
  };
}

beforeAll(async () => {
  world = await seedFixtureWorld(testDatabaseUrl());
  deps = depsFor();
}, 120_000);

afterAll(async () => {
  await world?.handle.close();
});

describe('search_players', () => {
  it('lists the synthetic snapshot in a stable order, each with source evidence', async () => {
    const result = await allPlayers();
    expect(result.snapshotId).toBe(world.main.snapshot.id);
    expect(result.players.length).toBe(result.totalMatched);
    expect(result.players.length).toBeGreaterThan(0);
    const ids = result.players.map((p) => p.playerId);
    expect([...ids].sort()).toEqual(ids);
    for (const player of result.players) {
      expect(player.evidence.minutesSourceRecordId).toMatch(/^[0-9a-f-]{36}$/);
      expect(player.evidence.positionSourceRecordId).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('defaults to the newest active synthetic snapshot and never picks the real-data one', async () => {
    const result = await allPlayers();
    expect(result.snapshotId).toBe(world.main.snapshot.id);
    expect(result.snapshotId).not.toBe(world.real.snapshot.id);
  });

  it('filters by role fit, name, minutes and limit', async () => {
    const role = ROLE_REGISTRY.find((r) => r.id === 'advanced-playmaker')!;
    const byRole = (await callTool(deps, 'search_players', { roleId: role.id, limit: 50 })) as { players: { position: string }[]; roleId: string };
    expect(byRole.roleId).toBe(role.id);
    expect(byRole.players.every((p) => role.allowedPositions.includes(p.position))).toBe(true);

    const none = (await callTool(deps, 'search_players', { minMinutes: 10_000 })) as { totalMatched: number; players: unknown[] };
    expect(none).toMatchObject({ totalMatched: 0, players: [] });

    const limited = (await callTool(deps, 'search_players', { limit: 2 })) as { players: unknown[]; totalMatched: number };
    expect(limited.players).toHaveLength(2);
    expect(limited.totalMatched).toBeGreaterThan(2);

    const named = (await callTool(deps, 'search_players', { query: 'zzz-no-such-name', limit: 50 })) as { totalMatched: number };
    expect(named.totalMatched).toBe(0);
  });

  it('rejects an unknown role and a role that is disabled or does not support the season', async () => {
    await expectCode(callTool(deps, 'search_players', { roleId: 'no-such-role' }), 'role_unavailable');

    const disabled: RoleDefinition[] = ROLE_REGISTRY.map((r) => ({ ...r, status: 'disabled' as const }));
    await expectCode(callTool(depsFor({ roles: disabled }), 'search_players', { roleId: 'advanced-playmaker' }), 'role_unavailable');

    const otherSeason: RoleDefinition[] = ROLE_REGISTRY.map((r) => ({ ...r, supportedSeasons: ['2026-27' as const] }));
    await expectCode(callTool(depsFor({ roles: otherSeason }), 'search_players', { roleId: 'advanced-playmaker' }), 'role_unavailable');
  });
});

describe('player tools', () => {
  it('shows a date of birth only when it is verified, with its evidence reference', async () => {
    const result = await allPlayers();
    let verified = 0;
    for (const player of result.players) {
      const profile = (await callTool(deps, 'get_player_profile', { playerId: player.playerId })) as {
        player: { dob: { status: string; isoDate: string | null } };
        evidence: { dobEvidenceRef: string | null };
      };
      if (profile.player.dob.status === 'verified') {
        verified += 1;
        expect(profile.player.dob.isoDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(profile.evidence.dobEvidenceRef).not.toBeNull();
      } else {
        expect(profile.player.dob.isoDate).toBeNull();
      }
    }
    expect(verified).toBeGreaterThan(0);
  });

  it('never reports an unobserved metric as zero, and marks unknown metric keys as not in the snapshot', async () => {
    const result = await allPlayers();
    let notObserved = 0;
    for (const player of result.players) {
      const stats = (await callTool(deps, 'get_player_stats', { playerId: player.playerId })) as {
        metrics: { key: string; observed: boolean; value: number | null; nullReason: string | null; sourceRecordId: string | null }[];
      };
      for (const metric of stats.metrics) {
        if (!metric.observed) {
          notObserved += 1;
          expect(metric.value).toBeNull();
          expect(metric.nullReason).not.toBeNull();
          expect(metric.sourceRecordId).toBeNull();
        } else {
          expect(metric.value).not.toBeNull();
          expect(metric.sourceRecordId).toMatch(/^[0-9a-f-]{36}$/);
        }
      }
    }
    expect(notObserved).toBeGreaterThan(0);

    const unknown = (await callTool(deps, 'get_player_stats', {
      playerId: result.players[0]!.playerId,
      metricKeys: ['no_such_metric'],
    })) as { metrics: { observed: boolean; value: number | null; nullReason: string | null }[] };
    expect(unknown.metrics[0]).toMatchObject({ observed: false, value: null, nullReason: 'metric_not_in_snapshot' });
  });

  it('reports minutes through get_player_stats with the same value and source record that search_players lists', async () => {
    const listed = (await allPlayers()).players[0]!;
    const stats = (await callTool(deps, 'get_player_stats', { playerId: listed.playerId, metricKeys: ['minutes'] })) as {
      metrics: { key: string; observed: boolean; value: number | null; sourceRecordId: string | null }[];
    };
    expect(stats.metrics[0]).toMatchObject({
      key: 'minutes',
      observed: true,
      value: listed.minutes,
      sourceRecordId: listed.evidence.minutesSourceRecordId,
    });
  });

  it('compares players in the requested order, with one reading per requested metric', async () => {
    const result = await allPlayers();
    const picked = [result.players[2]!.playerId, result.players[0]!.playerId, result.players[1]!.playerId];
    const comparison = (await callTool(deps, 'compare_players', {
      playerIds: picked,
      metricKeys: ['minutes', 'shots', 'no_such_metric'],
    })) as {
      metrics: { key: string }[];
      players: { playerId: string; values: { key: string }[] }[];
    };
    expect(comparison.players.map((p) => p.playerId)).toEqual(picked);
    expect(comparison.metrics.map((m) => m.key)).toEqual(['minutes', 'shots', 'no_such_metric']);
    for (const player of comparison.players) {
      expect(player.values.map((v) => v.key)).toEqual(['minutes', 'shots', 'no_such_metric']);
    }
  });

  it('refuses a comparison with duplicates, too few players, or an invalid metric key', async () => {
    const id = (await allPlayers()).players[0]!.playerId;
    await expectCode(callTool(deps, 'compare_players', { playerIds: [id, id], metricKeys: ['minutes'] }), 'invalid_input');
    await expectCode(callTool(deps, 'compare_players', { playerIds: [id], metricKeys: ['minutes'] }), 'invalid_input');
    await expectCode(callTool(deps, 'compare_players', { playerIds: [id, id], metricKeys: ['Bad-Key'] }), 'invalid_input');
  });

  it('keeps a player from another snapshot out of reach', async () => {
    const realPlayerId = world.real.playerIds[0]!;
    await expectCode(callTool(deps, 'get_player_profile', { playerId: realPlayerId }), 'player_not_found');
    await expectCode(callTool(deps, 'get_player_stats', { playerId: realPlayerId }), 'player_not_found');
    await expectCode(
      callTool(deps, 'get_player_profile', { playerId: '00000000-0000-4000-8000-000000000000' }),
      'player_not_found',
    );
  });
});

describe('get_data_coverage', () => {
  it('reports counts, synthetic source, and per-metric coverage that is consistent with the players', async () => {
    const coverage = (await callTool(deps, 'get_data_coverage', {})) as {
      snapshotId: string;
      source: { synthetic: boolean; rightsStatus: string };
      counts: { players: number };
      metrics: { key: string; observedForPlayers: number; notObservedForPlayers: number; coverageRatio: number }[];
    };
    expect(coverage.snapshotId).toBe(world.main.snapshot.id);
    expect(coverage.source).toMatchObject({ synthetic: true, rightsStatus: 'permitted' });
    expect(coverage.counts.players).toBe((await allPlayers()).totalMatched);
    const keys = coverage.metrics.map((m) => m.key);
    expect([...keys].sort()).toEqual(keys);
    for (const metric of coverage.metrics) {
      expect(metric.coverageRatio).toBeGreaterThanOrEqual(0);
      expect(metric.coverageRatio).toBeLessThanOrEqual(1);
    }
    expect(coverage.metrics.some((m) => m.notObservedForPlayers > 0)).toBe(true);
  });
});

describe('snapshot boundary', () => {
  it('refuses the real-data snapshot explicitly, for every tool', async () => {
    const real = world.real.snapshot.id;
    const playerId = world.real.playerIds[0]!;
    const calls: [ToolName, Record<string, unknown>][] = [
      ['search_players', { snapshotId: real }],
      ['get_player_profile', { snapshotId: real, playerId }],
      ['get_player_stats', { snapshotId: real, playerId }],
      ['compare_players', { snapshotId: real, playerIds: [playerId, world.real.playerIds[1]!], metricKeys: ['minutes'] }],
      ['get_data_coverage', { snapshotId: real }],
    ];
    for (const [name, args] of calls) {
      await expectCode(callTool(deps, name, args), 'real_data_blocked');
    }
  });

  it('refuses a snapshot that is not active', async () => {
    await expectCode(callTool(deps, 'get_data_coverage', { snapshotId: world.staging.snapshot.id }), 'snapshot_not_active');
  });

  it('refuses an unknown snapshot', async () => {
    await expectCode(callTool(deps, 'get_data_coverage', { snapshotId: '00000000-0000-4000-8000-000000000001' }), 'snapshot_not_found');
  });
});

describe('input and principal boundary', () => {
  it('rejects identity or unknown fields in tool arguments instead of ignoring them', async () => {
    await expectCode(callTool(deps, 'search_players', { userId: world.userId }), 'invalid_input');
    await expectCode(callTool(deps, 'get_data_coverage', { userId: world.userId }), 'invalid_input');
    await expectCode(callTool(deps, 'search_players', { limit: 0 }), 'invalid_input');
    await expectCode(callTool(deps, 'get_player_profile', { playerId: 'not-a-uuid' }), 'invalid_input');
    await expectCode(callTool(deps, 'search_players', 'not an object'), 'invalid_input');
  });

  it('re-checks the principal on every call, not only at startup', async () => {
    const unknown = depsFor({ ctx: { userId: '00000000-0000-4000-8000-0000000000ff' } });
    const playerId = world.main.playerIds[0]!;
    const validArgs: Record<ToolName, Record<string, unknown>> = {
      search_players: {},
      get_player_profile: { playerId },
      get_player_stats: { playerId },
      compare_players: { playerIds: [playerId, world.main.playerIds[1]!], metricKeys: ['minutes'] },
      get_data_coverage: {},
    };
    for (const name of TOOL_NAMES) {
      await expectCode(callTool(unknown, name, validArgs[name]), 'principal_not_found');
    }
    const malformed = depsFor({ ctx: { userId: 'bob' } });
    await expectCode(callTool(malformed, 'search_players', {}), 'principal_not_found');
  });

  it('reads the principal only from the launcher environment and refuses a missing or malformed one', () => {
    expect(principalFromEnv({ [PRINCIPAL_ENV]: world.userId })).toEqual({ userId: world.userId });
    expect(() => principalFromEnv({})).toThrow(ToolError);
    expect(() => principalFromEnv({ [PRINCIPAL_ENV]: '' })).toThrow(ToolError);
    expect(() => principalFromEnv({ [PRINCIPAL_ENV]: 'not-a-uuid' })).toThrow(ToolError);
  });

  it('exposes exactly the five read tools and only documented error codes', () => {
    expect([...TOOL_NAMES]).toEqual(['search_players', 'get_player_profile', 'get_player_stats', 'compare_players', 'get_data_coverage']);
    expect(TOOL_ERROR_CODES).toContain('real_data_blocked');
    expect(TOOL_ERROR_CODES).toContain('role_unavailable');
  });
});

describe('read-only guarantee', () => {
  it('writes no scouting runs or candidates while serving every tool', async () => {
    const count = async () => {
      const [runs, candidates] = await Promise.all([
        world.handle.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM scouting_runs'),
        world.handle.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM scouting_candidates'),
      ]);
      return [runs.rows[0]!.n, candidates.rows[0]!.n];
    };
    const before = await count();
    const players = (await allPlayers()).players.map((p) => p.playerId);
    await callTool(deps, 'get_player_profile', { playerId: players[0]! });
    await callTool(deps, 'get_player_stats', { playerId: players[0]! });
    await callTool(deps, 'compare_players', { playerIds: [players[0]!, players[1]!], metricKeys: ['minutes'] });
    await callTool(deps, 'get_data_coverage', {});
    expect(await count()).toEqual(before);
  });
});
