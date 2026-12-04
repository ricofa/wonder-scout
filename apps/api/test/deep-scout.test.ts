import { randomUUID } from 'node:crypto';
import { createCreditGuard, createDeepScout, type DeepScoutDeps, type SearchHit, type WebSearchClient } from '@wonderscout/scouting-workflow';
import { DeepScoutResultSchema, PlayerDossierSchema } from '@wonderscout/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, ORIGIN, registerAccount, runBody, waitForAssessment, type Account, type Harness } from './harness.js';
import { ScriptedModel, type ScriptStep } from './scripted-model.js';

type Envelope<T> = { data: T; request_id: string };
type ErrorEnvelope = { error: { code: string; message: string }; request_id: string };

const deepScoutPath = (runId: string, playerId: string) => `/api/scouting/runs/${runId}/players/${playerId}/deep-scout`;

/** Search fake that records every query and returns one page that names the candidate, so identity matches. */
function fakeSearch(subject: () => { name: string; team: string | null } | undefined) {
  const queries: string[] = [];
  const client: WebSearchClient = {
    async search(query): Promise<SearchHit[]> {
      queries.push(query);
      const s = subject();
      if (s === undefined) return [];
      const team = s.team ?? 'Unknown Club';
      return [
        {
          url: `https://news.example.test/${encodeURIComponent(s.name)}-${queries.length}`,
          title: `${s.name} profile`,
          content: `${s.name} plays for ${team} as a central midfielder who links play between the lines.`,
          publishedDate: null,
        },
      ];
    },
  };
  return { client, queries };
}

const GROUNDED_DRAFT: ScriptStep = () => [
  {
    type: 'text',
    text: JSON.stringify({
      verdict: 'observations',
      observations: [{ text: 'A central midfielder who links play between the lines.', sourceIds: ['S1'] }],
      limitations: ['Only one source page was available.'],
    }),
  },
];

function scoutWith(allowSyntheticForVerification: boolean, subject: () => { name: string; team: string | null } | undefined) {
  const search = fakeSearch(subject);
  const deps: DeepScoutDeps = {
    model: new ScriptedModel('api-deep-scout', [GROUNDED_DRAFT]),
    connectSearch: async () => ({ ...search.client, close: async () => undefined }),
    creditGuard: createCreditGuard({ dailyLimit: 100 }),
    allowSyntheticForVerification,
  };
  return { run: createDeepScout(deps).run, search, deps };
}

describe('POST deep-scout endpoint', () => {
  describe('when the feature is off', () => {
    let h: Harness;
    let alice: Account;

    beforeAll(async () => {
      h = await createHarness();
      alice = await registerAccount(h, 'Alice');
    });

    afterAll(async () => {
      await h.close();
    });

    it('requires a session', async () => {
      const res = await call(h, 'POST', deepScoutPath(randomUUID(), randomUUID()));
      expect(res.status).toBe(401);
    });

    it('answers 503 deep_scout_disabled without starting any search', async () => {
      const res = await call(h, 'POST', deepScoutPath(randomUUID(), randomUUID()), { cookie: alice.cookie });
      expect(res.status).toBe(503);
      expect(((await res.json()) as ErrorEnvelope).error.code).toBe('deep_scout_disabled');
    });
  });

  describe('when the feature is on in production mode (synthetic refused, real refused by Gate B)', () => {
    let h: Harness;
    let alice: Account;
    let runId: string;
    let playerId: string;
    let search: ReturnType<typeof fakeSearch>;

    beforeAll(async () => {
      const scout = scoutWith(false, () => undefined);
      search = scout.search;
      h = await createHarness({ deepScout: scout.run });
      alice = await registerAccount(h, 'Alice');
      const res = await call(h, 'POST', '/api/scouting/runs', {
        cookie: alice.cookie,
        body: runBody(h.snapshot.snapshot.id, `deep-scout-prod-${randomUUID()}`),
      });
      runId = ((await res.json()) as Envelope<{ runId: string }>).data.runId;
      await waitForAssessment(h, alice.cookie, runId);
      const candidates = (await (
        await call(h, 'GET', `/api/scouting/runs/${runId}/candidates`, { cookie: alice.cookie })
      ).json()) as Envelope<Array<{ playerId: string }>>;
      playerId = candidates.data[0]?.playerId ?? '';
    }, 180_000);

    afterAll(async () => {
      await h.close();
    });

    it('rejects a cross-site request before any work is done', async () => {
      const res = await call(h, 'POST', deepScoutPath(runId, playerId), { cookie: alice.cookie, origin: 'https://evil.example.test' });
      expect(res.status).toBe(403);
      expect(((await res.json()) as ErrorEnvelope).error.code).toBe('csrf_rejected');
    });

    it('refuses the synthetic fixture player before any search, and returns a refusal rather than an error', async () => {
      const res = await call(h, 'POST', deepScoutPath(runId, playerId), { cookie: alice.cookie });
      expect(res.status).toBe(200);
      const body = ((await res.json()) as Envelope<unknown>).data;
      expect(DeepScoutResultSchema.parse(body)).toMatchObject({
        status: 'refused',
        refusalReason: 'synthetic_player',
        searchCalls: 0,
        sources: [],
      });
      expect(search.queries).toHaveLength(0);
    });
  });

  describe('when the feature is on with the test-only verification flag (mocked provider and Agent)', () => {
    let h: Harness;
    let alice: Account;
    let bob: Account;
    let runId: string;
    let playerId: string;
    let subject: { name: string; team: string | null } | undefined;
    let search: ReturnType<typeof fakeSearch>;

    beforeAll(async () => {
      const scout = scoutWith(true, () => subject);
      search = scout.search;
      h = await createHarness({ deepScout: scout.run });
      alice = await registerAccount(h, 'Alice');
      bob = await registerAccount(h, 'Bob');
      const res = await call(h, 'POST', '/api/scouting/runs', {
        cookie: alice.cookie,
        body: runBody(h.snapshot.snapshot.id, `deep-scout-verify-${randomUUID()}`),
      });
      runId = ((await res.json()) as Envelope<{ runId: string }>).data.runId;
      await waitForAssessment(h, alice.cookie, runId);
      const candidates = (await (
        await call(h, 'GET', `/api/scouting/runs/${runId}/candidates`, { cookie: alice.cookie })
      ).json()) as Envelope<Array<{ playerId: string }>>;
      playerId = candidates.data[0]?.playerId ?? '';
    }, 180_000);

    afterAll(async () => {
      await h.close();
    });

    it('returns a cited result, and leaves the dossier, ranking and stored assessment unchanged', async () => {
      const dossierPath = `/api/scouting/runs/${runId}/players/${playerId}`;
      const before = {
        dossier: PlayerDossierSchema.parse(((await (await call(h, 'GET', dossierPath, { cookie: alice.cookie })).json()) as Envelope<unknown>).data),
        assessment: ((await (await call(h, 'GET', `/api/scouting/runs/${runId}/assessment`, { cookie: alice.cookie })).json()) as Envelope<unknown>).data,
      };
      subject = { name: before.dossier.candidate.displayName ?? '', team: before.dossier.candidate.teamName };
      expect(subject.name.length).toBeGreaterThan(0);

      const res = await call(h, 'POST', deepScoutPath(runId, playerId), { cookie: alice.cookie });
      expect(res.status).toBe(200);
      const result = DeepScoutResultSchema.parse(((await res.json()) as Envelope<unknown>).data);
      expect(result.status).toBe('completed');
      expect(result.searchCalls).toBe(3);
      expect(result.sources[0]).toMatchObject({ id: 'S1' });
      expect(result.sources[0]?.url.startsWith('https://')).toBe(true);
      expect(result.observations[0]?.sourceIds).toEqual(['S1']);

      const after = {
        dossier: PlayerDossierSchema.parse(((await (await call(h, 'GET', dossierPath, { cookie: alice.cookie })).json()) as Envelope<unknown>).data),
        assessment: ((await (await call(h, 'GET', `/api/scouting/runs/${runId}/assessment`, { cookie: alice.cookie })).json()) as Envelope<unknown>).data,
      };
      expect(after.dossier.candidate.fitScore).toBe(before.dossier.candidate.fitScore);
      expect(after.dossier.candidate.rank).toBe(before.dossier.candidate.rank);
      expect(after.dossier.candidate.evidence).toEqual(before.dossier.candidate.evidence);
      expect(after.assessment).toEqual(before.assessment);
    });

    it('sends exactly the code-built queries, with the candidate name quoted', () => {
      expect(search.queries).toHaveLength(3);
      expect(search.queries.slice(-3).every((q) => q.startsWith(`"${subject?.name}"`))).toBe(true);
    });

    it('does not let another principal research a run they do not own', async () => {
      const res = await call(h, 'POST', deepScoutPath(runId, playerId), { cookie: bob.cookie });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).not.toBe(200);
    });

    it('keeps the origin list in one place: the same origin is accepted', async () => {
      const res = await call(h, 'POST', deepScoutPath(runId, playerId), { cookie: alice.cookie, origin: ORIGIN });
      expect(res.status).toBe(200);
    });
  });
});
