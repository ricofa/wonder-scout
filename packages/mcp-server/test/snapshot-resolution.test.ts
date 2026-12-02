import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLE_REGISTRY, type RoleDefinition } from '@wonderscout/scouting-engine';
import { buildSyntheticSnapshot } from '@wonderscout/scouting-service';
import { SnapshotReadCache } from '../src/read-cache.js';
import { ToolError, type ToolErrorCode } from '../src/errors.js';
import { callTool, type ToolDeps } from '../src/tools.js';
import { seedFixtureWorld, type FixtureWorld } from './fixtures.js';
import { testDatabaseUrl } from './helpers.js';

/**
 * Default snapshot resolution (role-aware and season-aware). The world holds:
 *   main      2025-26, active, activated first
 *   staging   2025-26, not active
 *   real      real-data source, active
 *   newer     2026-27, active, activated last (so it is the newest synthetic snapshot)
 */

let world: FixtureWorld;
let newer: { snapshot: { id: string } };

const ADVANCED = ROLE_REGISTRY.find((r) => r.id === 'advanced-playmaker')!;
const FUTURE_ONLY: RoleDefinition = { ...ADVANCED, id: 'future-playmaker', supportedSeasons: ['2027-28'] as never };
const DISABLED: RoleDefinition = { ...ADVANCED, id: 'disabled-playmaker', status: 'disabled' };

function depsFor(roles: readonly RoleDefinition[] = [...ROLE_REGISTRY, FUTURE_ONLY, DISABLED]): ToolDeps {
  return { db: world.db, ctx: { userId: world.userId }, cache: new SnapshotReadCache(world.db), roles };
}

async function expectCode(action: Promise<unknown>, code: ToolErrorCode): Promise<void> {
  await expect(action).rejects.toBeInstanceOf(ToolError);
  await expect(action).rejects.toMatchObject({ code });
}

beforeAll(async () => {
  world = await seedFixtureWorld(testDatabaseUrl());
  newer = await buildSyntheticSnapshot(world.db, {
    label: 'mcp-2026',
    season: '2026-27',
    playersPerPosition: 3,
    seed: 204,
  });
});

afterAll(async () => {
  await world.handle.close();
});

describe('default snapshot resolution without a role', () => {
  it('uses the newest active synthetic snapshot, which may be a later season', async () => {
    const result = (await callTool(depsFor(), 'search_players', { limit: 5 })) as { snapshotId: string; seasonCode: string };
    expect(result.snapshotId).toBe(newer.snapshot.id);
    expect(result.seasonCode).toBe('2026-27');
  });
});

describe('default snapshot resolution with a role', () => {
  it('selects the newest snapshot of a season the role supports, not the newest snapshot overall', async () => {
    const result = (await callTool(depsFor(), 'search_players', { roleId: 'advanced-playmaker', limit: 5 })) as {
      snapshotId: string;
      seasonCode: string;
      roleId: string;
    };
    expect(result.snapshotId).toBe(world.main.snapshot.id);
    expect(result.seasonCode).toBe('2025-26');
    expect(result.roleId).toBe('advanced-playmaker');
  });

  it('never selects the real-data or the staging snapshot, even when a role is given', async () => {
    const result = (await callTool(depsFor(), 'search_players', { roleId: 'advanced-playmaker', limit: 5 })) as {
      snapshotId: string;
    };
    expect(result.snapshotId).not.toBe(world.real.snapshot.id);
    expect(result.snapshotId).not.toBe(world.staging.snapshot.id);
  });

  it('refuses when no active synthetic snapshot is of a season the role supports', async () => {
    await expectCode(callTool(depsFor(), 'search_players', { roleId: 'future-playmaker', limit: 5 }), 'role_unavailable');
  });

  it('refuses a disabled role instead of falling back to another role or season', async () => {
    await expectCode(callTool(depsFor(), 'search_players', { roleId: 'disabled-playmaker', limit: 5 }), 'role_unavailable');
  });

  it('refuses an unknown role', async () => {
    await expectCode(callTool(depsFor(), 'search_players', { roleId: 'no-such-role', limit: 5 }), 'role_unavailable');
  });
});

describe('explicit snapshot with a role', () => {
  it('accepts a role on a snapshot of a season it supports', async () => {
    const result = (await callTool(depsFor(), 'search_players', {
      snapshotId: world.main.snapshot.id,
      roleId: 'advanced-playmaker',
      limit: 5,
    })) as { snapshotId: string; seasonCode: string };
    expect(result.snapshotId).toBe(world.main.snapshot.id);
    expect(result.seasonCode).toBe('2025-26');
  });

  it('refuses a role on a snapshot of a season the role does not support, without switching snapshot', async () => {
    await expectCode(
      callTool(depsFor(), 'search_players', { snapshotId: newer.snapshot.id, roleId: 'advanced-playmaker', limit: 5 }),
      'role_unavailable',
    );
  });

  it('refuses an explicit snapshot with an unknown role', async () => {
    await expectCode(
      callTool(depsFor(), 'search_players', { snapshotId: world.main.snapshot.id, roleId: 'no-such-role', limit: 5 }),
      'role_unavailable',
    );
  });

  it('still refuses an explicit real-data snapshot, with or without a role', async () => {
    await expectCode(
      callTool(depsFor(), 'search_players', { snapshotId: world.real.snapshot.id, roleId: 'advanced-playmaker', limit: 5 }),
      'real_data_blocked',
    );
  });
});

describe('resolution is deterministic', () => {
  it('returns the same snapshot for the same role across repeated calls', async () => {
    const first = (await callTool(depsFor(), 'search_players', { roleId: 'advanced-playmaker', limit: 5 })) as { snapshotId: string };
    const second = (await callTool(depsFor(), 'search_players', { roleId: 'advanced-playmaker', limit: 5 })) as { snapshotId: string };
    expect(second.snapshotId).toBe(first.snapshotId);
  });
});
