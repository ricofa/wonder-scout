import { McpClient, McpClientGroup, type McpServer } from '@anvia/mcp';

export interface McpConnection {
  readonly servers: readonly McpServer[];
  close(): Promise<void>;
}

/** Opens the read-only WonderScout MCP producer for one run. Injected so tests and hosts choose the transport. */
export type McpConnector = () => Promise<McpConnection>;

export interface StdioMcpConfig {
  /** Built entry of packages/mcp-server (dist/stdio.js). */
  entryPath: string;
  databaseUrl: string;
  /** Trusted principal the MCP server acts as. Never derived from model output. */
  principalId: string;
  /** Real-data read capability for this child only (`assessment`). Omitted for synthetic-only workflows. */
  readCapability?: 'assessment';
}

/**
 * Spawns the MCP producer over stdio with an explicit environment. The child receives the database URL and the
 * principal, and nothing else: in particular no model credentials.
 */
export function createStdioMcpConnector(config: StdioMcpConfig): McpConnector {
  return async () => {
    const group = await McpClientGroup.connect({
      clients: [
        new McpClient({
          name: 'wonderscout-workflow',
          transport: {
            type: 'stdio',
            command: process.execPath,
            args: [config.entryPath],
            env: {
              PATH: process.env['PATH'] ?? '',
              WONDERSCOUT_MCP_DATABASE_URL: config.databaseUrl,
              WONDERSCOUT_MCP_PRINCIPAL_ID: config.principalId,
              // Read capability for real data (set only by the discovery-assessment workflow). Absent: synthetic reads only.
              ...(config.readCapability === undefined ? {} : { WONDERSCOUT_MCP_READ_CAPABILITY: config.readCapability }),
            },
            stderr: 'pipe',
          },
        }),
      ],
    });
    return { servers: group.servers, close: () => group.close() };
  };
}
