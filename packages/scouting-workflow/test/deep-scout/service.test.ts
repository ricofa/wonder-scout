import { DeepScoutResultSchema } from '@wonderscout/shared';
import { describe, expect, it } from 'vitest';
import { createDeepScout, type DeepScoutDeps } from '../../src/deep-scout/index.js';
import { ScriptedModel } from '../scripted-model.js';
import { answerJson, connectorFor, creditGuard, FixtureSearch, hit, input, SUBJECT_NAME, SUBJECT_TEAM } from './fixtures.js';

const VALID_DRAFT = {
  verdict: 'observations',
  observations: [{ text: 'A central midfielder who links play between the lines.', sourceIds: ['S1'] }],
  limitations: ['Only one page was available.'],
};

function service(overrides: Partial<DeepScoutDeps> & { search?: FixtureSearch; steps?: Parameters<typeof answerJson>[0][] } = {}) {
  const search = overrides.search ?? new FixtureSearch(() => [hit({ url: 'https://news.example.test/a' })]);
  const connector = connectorFor(search);
  const model = new ScriptedModel('scripted-service', [answerJson(VALID_DRAFT)]);
  const deps: DeepScoutDeps = {
    model,
    connectSearch: connector.connect,
    creditGuard: creditGuard(),
    allowSyntheticForVerification: true,
    gateBApproved: false,
    timeoutMs: 5_000,
    ...overrides,
  };
  return { scout: createDeepScout(deps), search, model, connector: connector.state };
}

describe('deep scout service: gates', () => {
  it('refuses a synthetic player in production mode, before any connection or search', async () => {
    const { scout, search, connector, model } = service({ allowSyntheticForVerification: false });
    const result = await scout.run(input({ isSynthetic: true }));
    expect(result.status).toBe('refused');
    expect(result.refusalReason).toBe('synthetic_player');
    expect(result.searchCalls).toBe(0);
    expect(search.queries).toHaveLength(0);
    expect(connector.opened).toBe(0);
    expect(model.calls).toBe(0);
  });

  it('refuses any real player while Gate B is blocked', async () => {
    const { scout, search, connector } = service({ allowSyntheticForVerification: true });
    const result = await scout.run(input({ isSynthetic: false }));
    expect(result.status).toBe('refused');
    expect(result.refusalReason).toBe('gate_b_blocked');
    expect(search.queries).toHaveLength(0);
    expect(connector.opened).toBe(0);
  });

  it('refuses with credit_limit and makes no search once the daily guard is exhausted', async () => {
    const { scout, search, connector } = service({ creditGuard: creditGuard(2) });
    const result = await scout.run(input());
    expect(result.status).toBe('refused');
    expect(result.refusalReason).toBe('credit_limit');
    expect(search.queries).toHaveLength(0);
    expect(connector.closed).toBe(1);
  });

  it('does not search for a candidate without a name', async () => {
    const { scout, search } = service();
    const result = await scout.run(input({ displayName: null }));
    expect(result.status).toBe('insufficient_evidence');
    expect(search.queries).toHaveLength(0);
  });
});

describe('deep scout service: happy path (mocked provider, scripted Agent)', () => {
  it('returns a completed, cited result and closes the connection', async () => {
    const { scout, search, connector, model } = service();
    const result = await scout.run(input());
    expect(result.status).toBe('completed');
    expect(result.refusalReason).toBeNull();
    expect(result.searchCalls).toBe(3);
    expect(search.queries).toHaveLength(3);
    expect(result.sources).toEqual([
      expect.objectContaining({ id: 'S1', url: 'https://news.example.test/a', publishedDate: null }),
    ]);
    expect(result.observations[0]?.sourceIds).toEqual(['S1']);
    expect(model.calls).toBe(1);
    expect(connector).toEqual({ opened: 1, closed: 1 });
    expect(DeepScoutResultSchema.safeParse(result).success).toBe(true);
  });

  it('keeps every limitation that is always true, and never mentions statistics it did not receive', async () => {
    const { scout } = service();
    const result = await scout.run(input());
    const text = result.limitations.join(' ');
    expect(text).toMatch(/Identity was matched on the player's name and team only/);
    expect(text).toMatch(/does not change the tactical fit score, the ranking or the run evidence/);
    expect(result.observations.every((o) => !/\d/.test(o.text))).toBe(true);
  });

  it('drops non-HTTPS and duplicate results and records that it did so', async () => {
    const url = 'https://news.example.test/a';
    const { scout } = service({
      search: new FixtureSearch((_q, i) =>
        i === 0
          ? [hit({ url }), hit({ url: `${url}#section` }), hit({ url: 'http://insecure.example.test/a' })]
          : [],
      ),
    });
    const result = await scout.run(input());
    expect(result.sources).toHaveLength(1);
    expect(result.limitations.join(' ')).toMatch(/1 results were not HTTPS/);
    expect(result.limitations.join(' ')).toMatch(/1 duplicate results were merged/);
  });

  it('gives the same player the same three queries every time, built from the run data only', async () => {
    const a = service();
    const b = service();
    await a.scout.run(input());
    await b.scout.run(input());
    expect(a.search.queries).toEqual(b.search.queries);
    expect(a.search.queries.every((q) => q.includes(`"${SUBJECT_NAME}"`))).toBe(true);
    expect(a.search.queries[0]).toContain(SUBJECT_TEAM);
    expect(a.search.queries[2]).toContain(SUBJECT_TEAM);
  });
});
