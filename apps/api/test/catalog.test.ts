import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CatalogResponseSchema, RunStatusSchema } from '@wonderscout/shared';
import { call, createHarness, registerAccount, runBody, waitForAssessment, type Account, type Harness } from './harness.js';

type Envelope<T> = { data: T; request_id: string };

describe('scouting catalog and candidate view', () => {
  let h: Harness;
  let alice: Account;
  let catalog: ReturnType<typeof CatalogResponseSchema.parse>;

  beforeAll(async () => {
    h = await createHarness();
    alice = await registerAccount(h, 'CatalogAlice');
    const res = await call(h, 'GET', '/api/scouting/catalog', { cookie: alice.cookie });
    expect(res.status).toBe(200);
    catalog = CatalogResponseSchema.parse(((await res.json()) as Envelope<unknown>).data);
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  it('requires a session', async () => {
    const res = await call(h, 'GET', '/api/scouting/catalog');
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthenticated');
  });

  it('fixes the age bounds, defaults and candidate limits to the contract values', () => {
    expect(catalog.ageBounds).toEqual({ min: 16, max: 25, defaultMin: 18, defaultMax: 23 });
    expect(catalog.candidateLimits).toEqual([3, 4, 5]);
    expect(catalog.briefBounds).toEqual({ min: 10, max: 300 });
  });

  it('offers 2025/26 with the active synthetic snapshot and 2026/27 without one', () => {
    const s2526 = catalog.seasons.find((s) => s.code === '2025-26');
    const s2627 = catalog.seasons.find((s) => s.code === '2026-27');
    expect(s2526?.label).toBe('2025/26');
    expect(s2526?.snapshot?.snapshotId).toBe(h.snapshot.snapshot.id);
    expect(s2526?.snapshot?.provenance).toBe('synthetic');
    expect(s2627?.snapshot).toBeNull();
  });

  it('lists the registered roles with metrics derived from the engine definitions', () => {
    const ids = catalog.roles.map((r) => r.id).sort();
    expect(ids).toEqual(['advanced-playmaker', 'inside-forward']);
    const playmaker = catalog.roles.find((r) => r.id === 'advanced-playmaker');
    expect(playmaker?.allowedPositions).toEqual(['AMC', 'AMR', 'AML']);
    expect(playmaker?.metrics.map((m) => m.key)).toEqual(['key_passes', 'big_chances_created', 'assists', 'through_balls']);
    expect(playmaker?.metrics.find((m) => m.key === 'big_chances_created')?.label).toBe('Big chances created');
  });

  it('marks a role available for 2025/26 when the coverage check passes, and unsupported for 2026/27', () => {
    for (const role of catalog.roles) {
      const current = role.availability.find((a) => a.season === '2025-26');
      const next = role.availability.find((a) => a.season === '2026-27');
      expect(current, `${role.id} has a 2025-26 verdict`).toMatchObject({ available: true, reasonCode: 'available' });
      expect(next, `${role.id} has a 2026-27 verdict`).toMatchObject({ available: false, reasonCode: 'season_not_supported' });
      expect(next?.reason).not.toMatch(/\d+\.\d+/);
    }
  });

  it('derives the position list from role definitions, never from free text', () => {
    const codes = catalog.positions.map((p) => p.code);
    expect(codes).toContain('AMC');
    const amc = catalog.positions.find((p) => p.code === 'AMC');
    expect(amc?.roleIds).toEqual(['advanced-playmaker']);
    expect(codes).toEqual([...codes].sort());
  });

  it('serves run candidates with display name, age, position and minutes, and the run stays separate from assessment state', async () => {
    const key = `catalog-${randomUUID()}`;
    const started = await call(h, 'POST', '/api/scouting/runs', {
      cookie: alice.cookie,
      body: runBody(h.snapshot.snapshot.id, key),
    });
    expect([200, 202]).toContain(started.status);
    const runId = ((await started.json()) as Envelope<{ runId: string }>).data.runId;
    await waitForAssessment(h, alice.cookie, runId);

    const status = await call(h, 'GET', `/api/scouting/runs/${runId}`, { cookie: alice.cookie });
    const parsed = RunStatusSchema.parse(((await status.json()) as Envelope<unknown>).data);
    expect(parsed.run.runStatus).toBe('completed');
    expect(parsed.assessmentState).toBe('stored');

    const candidates = await call(h, 'GET', `/api/scouting/runs/${runId}/candidates`, { cookie: alice.cookie });
    const rows = ((await candidates.json()) as Envelope<Array<Record<string, unknown>>>).data;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(typeof row['displayName']).toBe('string');
      expect(typeof row['age']).toBe('number');
      expect(typeof row['position']).toBe('string');
      expect(typeof row['minutesPlayed']).toBe('number');
    }
  }, 150_000);
});
