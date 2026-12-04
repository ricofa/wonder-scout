/**
 * Stdio entry point. Launched by a trusted parent process (the Anvia consumer or a launcher) that sets:
 *   WONDERSCOUT_MCP_DATABASE_URL  connection string of the scouting database
 *   WONDERSCOUT_MCP_PRINCIPAL_ID  id of the existing user this server acts for
 * stdout is the protocol channel: diagnostics go to stderr only, and never include the database URL.
 */
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createDb } from '@wonderscout/db';
import { ROLE_REGISTRY } from '@wonderscout/scouting-engine';
import { ASSESSMENT_CAPABILITY, requirePrincipal } from '@wonderscout/scouting-service';
import { ToolError } from './errors.js';
import { principalFromEnv } from './principal.js';
import { SnapshotReadCache } from './read-cache.js';
import { createScoutingMcpServer } from './server.js';

function fail(message: string): never {
  process.stderr.write(`[wonderscout-mcp] ${message}\n`);
  process.exit(1);
}

const databaseUrl = process.env.WONDERSCOUT_MCP_DATABASE_URL;
if (!databaseUrl) fail('WONDERSCOUT_MCP_DATABASE_URL is not set');

let ctx;
try {
  ctx = principalFromEnv(process.env);
} catch (error) {
  fail(error instanceof ToolError ? error.message : 'principal configuration is invalid');
}

const handle = createDb(databaseUrl, { max: 4 });
try {
  // Fail at startup if the principal does not exist; every call re-checks it as well.
  await requirePrincipal(handle.db, ctx);
} catch {
  await handle.close();
  fail('principal does not match an existing user');
}

const readCapability = process.env.WONDERSCOUT_MCP_READ_CAPABILITY;
if (readCapability !== undefined && readCapability !== ASSESSMENT_CAPABILITY) {
  await handle.close();
  fail('read capability is not one this server may serve');
}
const deps = {
  db: handle.db,
  ctx,
  cache: new SnapshotReadCache(handle.db, readCapability),
  roles: ROLE_REGISTRY,
};
const stdio = serveStdio(() => createScoutingMcpServer(deps), {
  onerror: (error) => process.stderr.write(`[wonderscout-mcp] ${error.message}\n`),
});

let closing = false;
const shutdown = () => {
  if (closing) return;
  closing = true;
  void stdio
    .close()
    .then(() => handle.close())
    .finally(() => process.exit(0));
};
process.stdin.on('end', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
