import { McpClient, McpClientGroup } from '@anvia/mcp';
import { createTavilySearchClient, SearchToolError } from './search.js';
import type { SearchConnector } from './service.js';

export const TAVILY_MCP_URL = 'https://mcp.tavily.com/mcp/';

/**
 * Opens the Tavily remote MCP server for one request. The key is sent only as a bearer header to that endpoint and is
 * never placed in an error message, a log line or a span. Not exercised against the live service in this milestone:
 * live calls need owner approval.
 */
export function createTavilyMcpConnector(options: { apiKey: string; url?: string }): SearchConnector {
  return async () => {
    const group = await McpClientGroup.connect({
      clients: [
        new McpClient({
          name: 'wonderscout-deep-scout',
          transport: {
            type: 'streamableHttp',
            url: options.url ?? TAVILY_MCP_URL,
            headers: { Authorization: `Bearer ${options.apiKey}` },
            ssrfProtection: 'strict',
          },
        }),
      ],
    });
    try {
      const [server] = group.servers;
      if (server === undefined) throw new SearchToolError('the search MCP server did not connect');
      const client = createTavilySearchClient(server);
      return { ...client, close: () => group.close() };
    } catch (error) {
      await group.close().catch(() => undefined);
      throw error;
    }
  };
}
