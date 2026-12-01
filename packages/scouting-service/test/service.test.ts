import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  completeRun,
  createUser,
  listRunCandidates,
  listSourceRecords,
  scoutingRuns,
  transitionSnapshot,
  type DbHandle,
  type ScoutingRun,
  type User,
} from '@wonderscout/db';
import { ADVANCED_PLAYMAKER, ROLE_REGISTRY, type RoleDefinition } from '@wonderscout/scouting-engine';
import { ScoutingServiceError, type ScoutingServiceErrorCode } from '../src/errors.js';
import { runScouting, type ScoutingRequest } from '../src/service.js';
import type { ScoutingContext } from '../src/context.js';
import { SCORER_VERSION, SYNTHETIC_URI_PREFIX } from '../src/constants.js';
import { errorOf, openDb, testDatabaseUrl } from './helpers.js';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '../src/synthetic/snapshot-builder.js';

/**
 * End-to-end integration: validated synthetic snapshot in PostgreSQL -> service -> engine -> persisted run.
 * Runs against the dedicated `_test` database that the global setup resets.
 */

let handle: DbHandle;
let user: User;
let main: BuiltSnapshot;
let next: BuiltSnapshot;
let small: BuiltSnapshot;
let firstRunId: string;

const MAIN_UNOBSERVED_INDEX = 3;

/** The trusted principal. Read lazily so it reflects the user created in beforeAll. */
const ctx: ScoutingContext = {
  get userId() {
    return user.id;
  },
};

function request(overrides: Partial<ScoutingRequest> = {}): ScoutingRequest {
  return {
    snapshotId: main.snapshot.id,
    season: '2025-26',
    roleId: 'advanced-playmaker',
    evaluationDate: '2026-06-30',
    ageMin: 16,
    ageMax: 25,
    limit: 5,
    ...overrides,
  };
}

async function runCount(): Promise<number> {
  const rows = await handle.db.select().from(scoutingRuns);
  return rows.length;
}

async function codeOfRun(
  promise: Promise<unknown>,
): Promise<ScoutingServiceErrorCode | 'no_error' | 'other'> {
  try {
    await promise;
    return 'no_error';
  } catch (error) {
    return error instanceof ScoutingServiceError ? error.code : 'other';
  }
}

beforeAll(async () => {
  handle = openDb(testDatabaseUrl());
  const db = handle.db;
  user = await createUser(db, { authSubject: 'service-test-user', displayName: 'Service test user' });
  main = await buildSyntheticSnapshot(db, {
    label: 'main',
    season: '2025-26',
    playersPerPosition: 40,
    seed: 7,
    unobservedAssistsIndex: MAIN_UNOBSERVED_INDEX,
  });
  next = await buildSyntheticSnapshot(db, {
    label: 'next',
    season: '2026-27',
    playersPerPosition: 6,
    seed: 11,
  });
  small = await buildSyntheticSnapshot(db, {
    label: 'small',
    season: '2025-26',
    playersPerPosition: 8,
    seed: 5,
  });
}, 300_000);

afterAll(async () => {
  await handle.close();
});

describe('successful run', () => {
  it('persists a completed run tied to its snapshot, versions and evidence', async () => {
    const result = await runScouting(handle.db, ctx, request({ idempotencyKey: 'success-1' }));
    firstRunId = result.runId;

    expect(result.created).toBe(true);
    expect(result.outcome).toBe('candidates_found');
    expect(result.candidateCount).toBeGreaterThanOrEqual(1);
    expect(result.candidateCount).toBeLessThanOrEqual(5);

    const runRow = (await handle.db.select().from(scoutingRuns)).find((r) => r.id === result.runId);
    expect(runRow).toBeDefined();
    expect(runRow?.runStatus).toBe('completed');
    expect(runRow?.scoutingOutcome).toBe('candidates_found');
    expect(runRow?.snapshotId).toBe(main.snapshot.id);
    expect(runRow?.roleId).toBe('advanced-playmaker');
    expect(runRow?.evaluationDate).toBe('2026-06-30');
    expect(runRow?.scorerVersion).toBe(SCORER_VERSION);
    expect(runRow?.kbVersion).toContain('advanced-playmaker@0.1.0');
    expect(runRow?.filters).toEqual({ ageMin: 16, ageMax: 25, minMinutes: null, limit: 5 });
    expect(runRow?.result).toMatchObject({ snapshotId: main.snapshot.id, contractVersion: '1.0.0' });
  });

  it('stores the canonical 2-decimal fit score without precision loss', async () => {
    const candidates = await listRunCandidates(handle.db, firstRunId);
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    for (const candidate of candidates) {
      expect(Math.round((candidate.fitScore ?? -1) * 100) / 100).toBe(candidate.fitScore);
      expect(candidate.fitScore).toBeGreaterThanOrEqual(0);
      expect(candidate.fitScore).toBeLessThanOrEqual(100);
      const coverage = candidate.coverage as { fitScoreExact: number; age: number; dobEvidenceRef: string | null };
      expect(candidate.fitScore).toBe(Number(coverage.fitScoreExact.toFixed(2)));
      expect(coverage.age).toBeGreaterThanOrEqual(16);
      expect(coverage.dobEvidenceRef).toEqual(expect.stringMatching(/^evidence:dob-review:/));
    }
  });

  it('keeps candidate rank order and every evidence reference inside the snapshot', async () => {
    const candidates = await listRunCandidates(handle.db, firstRunId);
    expect(candidates.map((c) => c.rank)).toEqual(candidates.map((_, i) => i + 1));

    const snapshotRecordIds = new Set(
      (await listSourceRecords(handle.db, { snapshotId: main.snapshot.id })).map((r) => r.id),
    );
    for (const candidate of candidates) {
      const evidence = candidate.evidence as { sourceRecordId: string; minutesSourceRecordId: string }[];
      expect(evidence.length).toBeGreaterThan(0);
      for (const ref of evidence) {
        expect(snapshotRecordIds.has(ref.sourceRecordId)).toBe(true);
        expect(snapshotRecordIds.has(ref.minutesSourceRecordId)).toBe(true);
      }
    }
  });
});

describe('reproducibility', () => {
  it('gives the same fingerprint, ranking and scores when the same request runs twice', async () => {
    const a = await runScouting(handle.db, ctx, request({ idempotencyKey: 'repro-a' }));
    const b = await runScouting(handle.db, ctx, request({ idempotencyKey: 'repro-b' }));

    expect(b.runId).not.toBe(a.runId);
    expect(b.result.run.inputFingerprint).toBe(a.result.run.inputFingerprint);
    expect(b.result.run.candidates).toEqual(a.result.run.candidates);
    expect(b.result.run.abstentions).toEqual(a.result.run.abstentions);
  });
});

describe('idempotency', () => {
  it('returns the stored run for the same key and request without writing again', async () => {
    const before = await runCount();
    const replay = await runScouting(handle.db, ctx, request({ idempotencyKey: 'success-1' }));
    expect(replay.created).toBe(false);
    expect(replay.runId).toBe(firstRunId);
    expect(await runCount()).toBe(before);
  });

  it('rejects a reused key on a different request', async () => {
    const error = await errorOf(() => runScouting(handle.db, ctx, request({ idempotencyKey: 'success-1', ageMax: 23 })));
    expect(error?.message).toContain('idempotency key was used before');
    expect(await codeOfRun(runScouting(handle.db, ctx, request({ idempotencyKey: 'success-1', ageMax: 23 })))).toBe(
      'idempotency_conflict',
    );
  });
});

describe('missing evidence', () => {
  it('abstains on the player whose metric was not recorded, with the reason, and never scores it as zero', async () => {
    const result = await runScouting(handle.db, ctx, request({ idempotencyKey: 'missing-evidence' }));
    const unobservedId = main.playerIds[MAIN_UNOBSERVED_INDEX];
    const abstention = result.result.run.abstentions.find(
      (a) => a.playerId === unobservedId && a.metricKey === 'assists',
    );
    expect(abstention).toEqual({
      playerId: unobservedId,
      outcome: 'insufficient_evidence',
      code: 'missing_metric',
      metricKey: 'assists',
      detail: 'assists not observed (reason: not_recorded)',
    });
    const scored = result.result.run.candidates.find((c) => c.playerId === unobservedId);
    expect(scored).toBeUndefined();
  });
});

describe('unsupported roles and seasons', () => {
  it('returns role_not_supported and persists it when the role id is not registered', async () => {
    const result = await runScouting(handle.db, ctx, request({ roleId: 'no-such-role', idempotencyKey: 'unregistered' }));
    expect(result.outcome).toBe('role_not_supported');
    expect(result.candidateCount).toBe(0);
    expect(result.result.run.runAbstention).toEqual({
      outcome: 'role_not_supported',
      code: 'role_not_registered',
    });
    const persisted = await listRunCandidates(handle.db, result.runId);
    expect(persisted).toHaveLength(0);
  });

  it('returns role_not_supported when the role is disabled', async () => {
    const disabled: RoleDefinition = { ...ADVANCED_PLAYMAKER, id: 'disabled-role', status: 'disabled' };
    const result = await runScouting(
      handle.db,
      ctx,
      request({ roleId: 'disabled-role', idempotencyKey: 'disabled-role' }),
      { roles: [...ROLE_REGISTRY, disabled] },
    );
    expect(result.outcome).toBe('role_not_supported');
    expect(result.result.run.runAbstention).toEqual({ outcome: 'role_not_supported', code: 'role_disabled' });
  });

  it('returns role_not_supported when the role does not cover the requested season', async () => {
    const result = await runScouting(
      handle.db,
      ctx,
      request({ snapshotId: next.snapshot.id, season: '2026-27', idempotencyKey: 'season-unsupported' }),
    );
    expect(result.outcome).toBe('role_not_supported');
    expect(result.result.run.runAbstention).toEqual({
      outcome: 'role_not_supported',
      code: 'season_not_supported_for_role',
    });
  });
});

describe('invalid snapshots and requests', () => {
  it('refuses a snapshot that is still in staging and persists nothing', async () => {
    const staging = await buildSyntheticSnapshot(handle.db, {
      label: 'staging',
      season: '2025-26',
      playersPerPosition: 2,
      seed: 2,
      finalStatus: 'staging',
    });
    const before = await runCount();
    expect(await codeOfRun(runScouting(handle.db, ctx, request({ snapshotId: staging.snapshot.id })))).toBe(
      'snapshot_not_active',
    );
    expect(await runCount()).toBe(before);
  });

  it('refuses a rejected snapshot', async () => {
    const rejected = await buildSyntheticSnapshot(handle.db, {
      label: 'rejected',
      season: '2025-26',
      playersPerPosition: 2,
      seed: 4,
      finalStatus: 'staging',
    });
    await transitionSnapshot(handle.db, { snapshotId: rejected.snapshot.id, to: 'rejected' });
    expect(await codeOfRun(runScouting(handle.db, ctx, request({ snapshotId: rejected.snapshot.id })))).toBe(
      'snapshot_not_active',
    );
  });

  it('reports a snapshot id that does not exist', async () => {
    expect(
      await codeOfRun(runScouting(handle.db, ctx, request({ snapshotId: '00000000-0000-4000-8000-00000000dead' }))),
    ).toBe('snapshot_not_found');
  });

  it('refuses a request whose season is not the season of the snapshot', async () => {
    expect(await codeOfRun(runScouting(handle.db, ctx, request({ season: '2026-27' })))).toBe('season_mismatch');
  });

  it('refuses an empty idempotency key and an unsupported season', async () => {
    expect(await codeOfRun(runScouting(handle.db, ctx, request({ idempotencyKey: '   ' })))).toBe('request_invalid');
    expect(await codeOfRun(runScouting(handle.db, ctx, request({ season: '2024-25' })))).toBe('request_invalid');
  });
});

describe('real-data blocking', () => {
  it('blocks a synthetic-looking source whose rights are not permitted, and persists no run', async () => {
    const restricted = await buildSyntheticSnapshot(handle.db, {
      label: 'restricted',
      season: '2025-26',
      playersPerPosition: 2,
      seed: 9,
      source: { name: 'synthetic-restricted-rights', uri: `${SYNTHETIC_URI_PREFIX}restricted`, rightsStatus: 'restricted' },
    });
    const before = await runCount();
    expect(await codeOfRun(runScouting(handle.db, ctx, request({ snapshotId: restricted.snapshot.id })))).toBe(
      'real_data_blocked',
    );
    expect(await runCount()).toBe(before);
  });

  it('blocks a permitted source that is not a registered synthetic fixture', async () => {
    const external = await buildSyntheticSnapshot(handle.db, {
      label: 'external',
      season: '2025-26',
      playersPerPosition: 2,
      seed: 13,
      source: { name: 'external-feed-outside-prefix', uri: 'urn:wonderscout:external:feed', rightsStatus: 'permitted' },
    });
    const before = await runCount();
    expect(await codeOfRun(runScouting(handle.db, ctx, request({ snapshotId: external.snapshot.id })))).toBe(
      'real_data_blocked',
    );
    expect(await runCount()).toBe(before);
  });
});

describe('insufficient data', () => {
  it('reports insufficient_evidence when the peer pool is below the minimum, with no candidates', async () => {
    const result = await runScouting(
      handle.db,
      ctx,
      request({ snapshotId: small.snapshot.id, limit: 3, idempotencyKey: 'small-pool' }),
    );
    expect(result.outcome).toBe('insufficient_evidence');
    expect(result.candidateCount).toBe(0);
    expect(result.result.run.runAbstention).toEqual({
      outcome: 'insufficient_evidence',
      code: 'no_scoreable_candidates',
    });
    expect(result.result.run.abstentions.some((a) => a.code === 'peer_pool_below_minimum')).toBe(true);

    const row = (await handle.db.select().from(scoutingRuns)).find((r: ScoutingRun) => r.id === result.runId);
    expect(row?.runStatus).toBe('completed');
    expect(row?.scoutingOutcome).toBe('insufficient_evidence');
  });
});

describe('final runs are immutable', () => {
  it('rejects any later change to a completed run', async () => {
    const error = await errorOf(() =>
      completeRun(handle.db, { runId: firstRunId, scoutingOutcome: 'insufficient_evidence', result: {} }),
    );
    expect(error).toBeDefined();
  });
});
