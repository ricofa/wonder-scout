import { z } from 'zod';
import type { McpServer } from '@anvia/mcp';

export const TAVILY_SEARCH_TOOL = 'tavily_search';
export const MAX_RESULTS_PER_QUERY = 5;

export type SearchHit = { url: string; title: string; content: string; publishedDate: string | null };

/**
 * Search only. The model never chooses queries: the service builds them in code. There is no Extract, Crawl or Research
 * capability behind this interface.
 */
export interface WebSearchClient {
  search(query: string, signal: AbortSignal): Promise<SearchHit[]>;
}

export class SearchToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchToolError';
  }
}

const TavilyResultsSchema = z.object({
  results: z.array(
    z.object({
      url: z.string(),
      title: z.string().optional(),
      content: z.string().optional(),
      published_date: z.string().nullable().optional(),
    }),
  ),
});

/** Parses the tool's JSON payload. Anything else is a tool failure, never guessed at. */
export function parseTavilyResults(text: string): SearchHit[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SearchToolError('search result is not JSON');
  }
  const result = TavilyResultsSchema.safeParse(parsed);
  if (!result.success) throw new SearchToolError('search result has an unexpected shape');
  return result.data.results.slice(0, MAX_RESULTS_PER_QUERY).map((r) => ({
    url: r.url,
    title: r.title ?? '',
    content: r.content ?? '',
    publishedDate: r.published_date ?? null,
  }));
}

function textOf(output: unknown): string {
  if (typeof output === 'string') return output;
  if (typeof output === 'object' && output !== null && 'content' in output && Array.isArray(output.content)) {
    return output.content
      .map((part: unknown) =>
        typeof part === 'object' && part !== null && 'type' in part && part.type === 'text' && 'text' in part
          ? String(part.text)
          : '',
      )
      .join('');
  }
  throw new SearchToolError('search result has an unsupported format');
}

/**
 * Wraps the Tavily MCP tool. Basic depth only: one credit per query. The arguments are fixed here, so only the query
 * text varies, and it comes from the code-built search plan.
 */
export function createTavilySearchClient(server: McpServer): WebSearchClient {
  const tool = server.tools.find((t) => t.mcp.remoteName === TAVILY_SEARCH_TOOL);
  if (tool === undefined) throw new SearchToolError('the search MCP server does not expose tavily_search');
  return {
    async search(query, signal) {
      const output = await tool.call(
        { query, search_depth: 'basic', max_results: MAX_RESULTS_PER_QUERY, include_raw_content: false },
        { abortSignal: signal },
      );
      return parseTavilyResults(textOf(output));
    },
  };
}
