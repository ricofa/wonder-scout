import { McpServer } from '@modelcontextprotocol/server';
import { toToolError, type ToolErrorCode } from './errors.js';
import { TOOL_CATALOG, TOOL_NAMES, callTool, type ToolDeps, type ToolName } from './tools.js';

export const MCP_SERVER_NAME = 'wonderscout-mcp';
export const MCP_SERVER_VERSION = '0.1.0';

interface ToolResponse {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** Converts a tool outcome into an MCP result. Errors carry a stable code and no internal detail. */
async function respond(run: () => Promise<unknown>): Promise<ToolResponse> {
  try {
    const data = await run();
    return {
      content: [{ type: 'text', text: JSON.stringify(data) }],
      structuredContent: data as Record<string, unknown>,
    };
  } catch (error) {
    const toolError = toToolError(error);
    const payload: { error: { code: ToolErrorCode; message: string } } = {
      error: { code: toolError.code, message: toolError.message },
    };
    return { isError: true, content: [{ type: 'text', text: JSON.stringify(payload) }] };
  }
}

/**
 * Builds the read-only MCP producer. Exposes exactly the five tools in TOOL_NAMES, each advertised as read-only.
 * The principal in `deps` comes from the launcher and is never changed by a request.
 */
export function createScoutingMcpServer(deps: ToolDeps): McpServer {
  const server = new McpServer({ name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION });
  for (const name of TOOL_NAMES) {
    const spec = TOOL_CATALOG[name];
    server.registerTool(
      name,
      {
        title: spec.title,
        description: spec.description,
        inputSchema: spec.input,
        outputSchema: spec.output,
        annotations: spec.annotations,
      } as never,
      (args: unknown) => respond(() => callTool(deps, name as ToolName, args)) as never,
    );
  }
  return server;
}
