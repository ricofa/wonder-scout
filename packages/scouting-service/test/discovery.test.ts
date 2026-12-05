import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, type DbHandle, type User } from '@wonderscout/db';
import { DiscoveryResultSchema, exactLabelsFor } from '@wonderscout/shared';
import { runDiscovery } from '../src/discovery.js';
import { assertCapabilityPermitted } from '../src/guards.js';
import { ScoutingServiceError } from '../src/errors.js';
import type { ScoutingContext } from '../src/context.js';
import { SYNTHETIC_URI_PREFIX } from '../src/constants.js';
import { openDb, testDatabaseUrl } from './helpers.js';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '../src/synthetic/snapshot-builder.js';

let handle: DbHandle;
let user: User;
let main: BuiltSnapshot;

const ctx: ScoutingContext = {
  get userId() {
    return user.id;
  },
};

const BASE = { evaluationDate: '2026-06-30', ageMin: 16, ageMax: 25 };

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  user = await createUser(handle.db, { authSubject: 'discovery-test-user', displayName: 'Discovery test user' });
  main = await buildSyntheticSnapshot(handle.db, { label: 'discovery', season: '2025-26', playersPerPosition: 40, seed: 7 });
}, 300_000);

afterAll(async () => {
  await handle.close();
});

describe('runDiscovery (position-first, no role)', () => {
  it('returns only players in the requested nine-position family (AMF = AMC in the fixture), at the default 900-minute floor', async () => {
    const result = await runDiscovery(handle.db, ctx, {
      snapshotId: main.snapshot.id,
      season: '2025-26',
      families: ['AMF'],
      ...BASE,
    });
    expect(result.minimumMinutes).toBe(900);
    expect(result.candidates.length).toBeGreaterThan(0);
    const labels = new Set(exactLabelsFor(['AMF']));
    for (const c of result.candidates) {
      expect(labels.has(c.position)).toBe(true);
      expect(c.minutes).toBeGreaterThanOrEqual(900);
    }
  });

  it('returns a response the shared DiscoveryResultSchema accepts after a JSON round-trip (Prompt 25E regression)', async () => {
    const result = await runDiscovery(handle.db, ctx, { snapshotId: main.snapshot.id, season: '2025-26', families: ['AMF'], ...BASE });
    expect(result.candidates.length).toBeGreaterThan(0);
    const parsed = DiscoveryResultSchema.safeParse(JSON.parse(JSON.stringify(result)));
    expect(parsed.success).toBe(true);
    for (const c of result.candidates) {
      expect(c.displayName === null || typeof c.displayName === 'string').toBe(true);
      expect(c.teamName === null || typeof c.teamName === 'string').toBe(true);
    }
  });

  it('honours a custom minutes setting', async () => {
    const strict = await runDiscovery(handle.db, ctx, {
      snapshotId: main.snapshot.id,
      season: '2025-26',
      families: ['LWF'],
      minutes: { custom: 2000 },
      ...BASE,
    });
    expect(strict.minimumMinutes).toBe(2000);
    expect(strict.candidates.every((c) => c.minutes >= 2000)).toBe(true);
  });

  it('rejects a season that does not match the snapshot', async () => {
    await expect(
      runDiscovery(handle.db, ctx, { snapshotId: main.snapshot.id, season: '2026-27', families: ['DMF'], ...BASE }),
    ).rejects.toMatchObject({ code: 'season_mismatch' });
  });

  it('rejects an invalid request before touching data', async () => {
    await expect(
      runDiscovery(handle.db, ctx, { snapshotId: main.snapshot.id, season: '2025-26', families: ['XX'], ...BASE }),
    ).rejects.toBeInstanceOf(ScoutingServiceError);
  });
});

describe('assertCapabilityPermitted (real-data guard, pure)', () => {
  const realSource = { name: 'real provider', uri: 'https://example.invalid/feed', rightsStatus: 'permitted' as const };
  const syntheticSource = { name: 'fixture', uri: `${SYNTHETIC_URI_PREFIX}main`, rightsStatus: 'permitted' as const };
  const approvedPopulation = [{ playerId: 'p-1', birthDate: '2004-01-01', dobSourceRef: 'fixture:dob' }];
  const evidence = {
    manifestChecksum: 'sum-1',
    capabilities: ['discovery'],
    identityReviewRecorded: true,
    metricValidationRecorded: true,
    methodologyApproved: true,
    approvedPopulation,
    populationChecksum: 'fixture-checksum',
  };
  const snapshot = { id: 'snap-1', sourceChecksum: 'sum-1', activationEvidence: evidence };

  it('lets a registered synthetic source through for any capability', () => {
    expect(() => assertCapabilityPermitted({ ...snapshot, activationEvidence: null }, syntheticSource, 'discovery')).not.toThrow();
  });

  it('blocks real data with no recorded activation', () => {
    expect(() => assertCapabilityPermitted({ ...snapshot, activationEvidence: null }, realSource, 'discovery')).toThrow(/real_data_blocked|no recorded activation/);
  });

  it('blocks real data whose evidence is bound to another manifest', () => {
    expect(() => assertCapabilityPermitted({ ...snapshot, sourceChecksum: 'other' }, realSource, 'discovery')).toThrow(/not bound/);
  });

  it('blocks a capability that was not approved', () => {
    expect(() => assertCapabilityPermitted(snapshot, realSource, 'assessment')).toThrow(/not approved/);
  });

  it('allows real data only for the approved capability with matching evidence', () => {
    expect(() => assertCapabilityPermitted(snapshot, realSource, 'discovery')).not.toThrow();
  });

  it('blocks real data whose rights are not permitted, even with evidence', () => {
    expect(() => assertCapabilityPermitted(snapshot, { ...realSource, rightsStatus: 'restricted' as const }, 'discovery')).toThrow(/no recorded activation/);
  });
});
