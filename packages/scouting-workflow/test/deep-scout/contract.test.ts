import { describe, expect, it, vi } from 'vitest';
import { createTavilySearchClient, TAVILY_SEARCH_TOOL, validateObservations, identityOf } from '../../src/deep-scout/index.js';
import { SUBJECT_NAME, SUBJECT_TEAM } from './fixtures.js';
import type { McpServer } from '@anvia/mcp';

/** The live tool is `tavily_search` (confirmed by tools/list). Only query and basic options are sent. */
function fakeServer(
  remoteNames: string[],
  call = vi.fn(async (_args: Record<string, unknown>, _options?: unknown) => ({ content: [{ type: 'text', text: '{"results":[]}' }] })),
) {
  const tools = remoteNames.map((remoteName) => ({ mcp: { remoteName }, call }));
  return { server: { tools } as unknown as McpServer, call };
}

describe('Tavily search contract', () => {
  it('uses the live tool name tavily_search', () => {
    expect(TAVILY_SEARCH_TOOL).toBe('tavily_search');
  });

  it('calls only tavily_search with the documented basic arguments and no unsupported options', async () => {
    const { server, call } = fakeServer(['tavily_extract', 'tavily_search']);
    await createTavilySearchClient(server).search('a query', new AbortController().signal);
    expect(call).toHaveBeenCalledTimes(1);
    const args = call.mock.calls[0]?.[0];
    expect(args).toEqual({ query: 'a query', search_depth: 'basic', max_results: 5, include_raw_content: false });
    expect(args).not.toHaveProperty('include_answer');
  });

  it('fails closed when the server does not expose tavily_search (never falls back to another tool)', () => {
    const { server } = fakeServer(['tavily_extract', 'tavily_crawl']);
    expect(() => createTavilySearchClient(server)).toThrow(/does not expose tavily_search/);
  });
});

describe('identity: same-sentence rule', () => {
  const subject = { displayName: SUBJECT_NAME, teamName: SUBJECT_TEAM, season: '2025-26' };

  it('does not confirm when the name and the team appear in different sentences', () => {
    expect(
      identityOf({ title: 'Transfer news', content: `${SUBJECT_NAME} signed a deal. ${SUBJECT_TEAM} won on Sunday.` }, subject),
    ).toBe('unconfirmed');
  });

  it('confirms when both appear in the same sentence', () => {
    expect(identityOf({ title: 'Profile', content: `${SUBJECT_NAME} plays for ${SUBJECT_TEAM}.` }, subject)).toBe('confirmed');
  });

  it('fails closed for a team written with dots', () => {
    expect(identityOf({ title: 'Profile', content: `${SUBJECT_NAME} plays for Lisbon Harbour F.C.` }, subject)).toBe('unconfirmed');
  });
});

describe('numbers: whole-token grounding', () => {
  const sources = [{ id: 'S1', title: 'Season review', content: 'He made 2025 appearances in total.' }];

  it('rejects a number that only occurs inside a longer number in the source', () => {
    const { rejected } = validateObservations([{ text: 'Made 5 appearances.', sourceIds: ['S1'] }], sources);
    expect(rejected).toEqual([{ index: 0, reason: 'number_not_in_source' }]);
  });

  it('keeps a number that appears as a whole token in a cited source', () => {
    const { kept } = validateObservations([{ text: 'Made 2025 appearances.', sourceIds: ['S1'] }], sources);
    expect(kept).toHaveLength(1);
  });
});
