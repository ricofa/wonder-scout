import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { McpClient, McpClientGroup } from '@anvia/mcp';
import { TOOL_NAMES } from '../src/tools.js';
import { seedFixtureWorld, type FixtureWorld } from './fixtures.js';
import { testDatabaseUrl } from './helpers.js';

/**
 * Protocol tests over real stdio: the built server runs as a child process and is driven by the Anvia MCP consumer.
 * The child gets an explicit minimal environment, so only the two WonderScout variables and PATH reach it.
 */

const SERVER_ENTRY = fileURLToPath(new URL('../dist/stdio.js', import.meta.url));
const T = 30_000;

let world: FixtureWorld;
let databaseUrl: string;

function clientFor(env: Record<string, string>): McpClient {
  return new McpClient({
    name: 'wonderscout-test',
    transport: { type: 'stdio', command: process.execPath, args: [SERVER_ENTRY], env, stderr: 'pipe' },
  });
}

function launchEnv(principalId: string): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '',
    WONDERSCOUT_MCP_DATABASE_URL: databaseUrl,
    WONDERSCOUT_MCP_PRINCIPAL_ID: principalId,
  };
}

async function withServer<T>(env: Record<string, string>, fn: (group: McpClientGroup) => Promise<T>): Promise<T> {
  const group = await McpClientGroup.connect({ clients: [clientFor(env)] });
  try {
    return await fn(group);
  } finally {
    await group.close();
  }
}

/** Runs the server directly with a given environment and returns its exit code and stderr. */
function runServerOnce(env: Record<string, string>): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER_ENTRY], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.stdout.resume();
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code, stderr }));
    setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('server did not exit on its own'));
    }, 15_000).unref();
  });
}

/**
 * The Anvia consumer throws on `isError` results, carrying the server's JSON error body as the message. Success
 * comes back as the MCP result. Both are normalised here so assertions read the same way.
 */
async function callJson(group: McpClientGroup, name: string, args: unknown): Promise<{ isError: boolean; body: unknown }> {
  const tool = group.servers[0]!.tools.find((t) => t.name === name);
  if (!tool) throw new Error(`tool ${name} not discovered`);
  try {
    const result = (await tool.call(args)) as { content: { type: string; text?: string }[] };
    const text = result.content.map((p) => p.text ?? '').join('');
    return { isError: false, body: JSON.parse(text) as unknown };
  } catch (error) {
    return { isError: true, body: JSON.parse((error as Error).message) as unknown };
  }
}

beforeAll(async () => {
  world = await seedFixtureWorld(testDatabaseUrl());
  databaseUrl = testDatabaseUrl();
}, 120_000);

afterAll(async () => {
  await world?.handle.close();
});

describe('stdio MCP producer', () => {
  it('completes the handshake and discovers exactly the five read tools', { timeout: T }, async () => {
    await withServer(launchEnv(world.userId), async (group) => {
      const server = group.servers[0]!;
      expect(server.serverInfo).toMatchObject({ name: 'wonderscout-mcp', version: '0.1.0' });
      expect(server.tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());

      const definition = await server.tools.find((t) => t.name === 'search_players')!.definition('');
      const schema = definition.parameters as { additionalProperties?: unknown; properties?: Record<string, unknown> };
      expect(schema.additionalProperties).toBe(false);
      expect(Object.keys(schema.properties ?? {})).not.toContain('userId');
    });
  });

  it('executes a tool and returns structured, evidence-bearing synthetic data', { timeout: T }, async () => {
    await withServer(launchEnv(world.userId), async (group) => {
      const result = await callJson(group, 'search_players', { limit: 3 });
      expect(result.isError).toBe(false);
      const body = result.body as { snapshotId: string; players: { evidence: { minutesSourceRecordId: string } }[] };
      expect(body.snapshotId).toBe(world.main.snapshot.id);
      expect(body.players.length).toBeGreaterThan(0);
      expect(body.players.length).toBeLessThanOrEqual(3);
      expect(body.players[0]!.evidence.minutesSourceRecordId).toMatch(/^[0-9a-f-]{36}$/);
    });
  });

  it('rejects a user id smuggled into the arguments', { timeout: T }, async () => {
    await withServer(launchEnv(world.userId), async (group) => {
      const tool = group.servers[0]!.tools.find((t) => t.name === 'search_players')!;
      let message: string;
      try {
        const value = (await tool.call({ userId: world.userId })) as { isError?: boolean };
        message = JSON.stringify(value);
        expect(value.isError).toBe(true);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/invalid_input|userId|Input validation/i);
      expect(message).not.toContain(world.userId);
    });
  });

  it('returns a typed error for an unknown role and keeps serving afterwards', { timeout: T }, async () => {
    await withServer(launchEnv(world.userId), async (group) => {
      const bad = await callJson(group, 'search_players', { roleId: 'no-such-role' });
      expect(bad.isError).toBe(true);
      expect(bad.body).toMatchObject({ error: { code: 'role_unavailable' } });

      const good = await callJson(group, 'get_data_coverage', {});
      expect(good.isError).toBe(false);
    });
  });

  it('refuses the real-data snapshot over the wire with its typed code', { timeout: T }, async () => {
    await withServer(launchEnv(world.userId), async (group) => {
      const result = await callJson(group, 'get_data_coverage', { snapshotId: world.real.snapshot.id });
      expect(result.isError).toBe(true);
      expect(result.body).toMatchObject({ error: { code: 'real_data_blocked' } });
      expect(JSON.stringify(result.body)).not.toContain(databaseUrl);
    });
  });
});

/** Child processes of this test process whose command line is the stdio entry. Linux only, read from /proc. */
function serverChildPids(): number[] {
  const pids: number[] = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const status = readFileSync(`/proc/${entry}/status`, 'utf8');
      if (!status.includes(`PPid:\t${process.pid}\n`)) continue;
      const cmdline = readFileSync(`/proc/${entry}/cmdline`, 'utf8');
      if (cmdline.includes('stdio.js')) pids.push(Number(entry));
    } catch {
      // process exited while scanning
    }
  }
  return pids;
}

describe.runIf(process.platform === 'linux')('stdio MCP producer environment', () => {
  it('gives the server only the explicit launch environment, never model credentials', { timeout: T }, async () => {
    const canary = 'canary-should-not-leak';
    process.env['OPENAI_API_KEY'] = canary;
    try {
      await withServer(launchEnv(world.userId), async () => {
        const pids = serverChildPids();
        expect(pids.length).toBeGreaterThan(0);
        for (const pid of pids) {
          const names = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').map((kv) => kv.split('=')[0] ?? '');
          expect(names.some((n) => n.startsWith('OPENAI'))).toBe(false);
          expect(names).toContain('WONDERSCOUT_MCP_DATABASE_URL');
          expect(names).toContain('WONDERSCOUT_MCP_PRINCIPAL_ID');
          const values = readFileSync(`/proc/${pid}/environ`, 'utf8');
          expect(values).not.toContain(canary);
        }
      });
    } finally {
      delete process.env['OPENAI_API_KEY'];
    }
  });
});

describe('stdio MCP producer startup refusals', () => {
  it('refuses to start without a principal and does not print the database url', { timeout: T }, async () => {
    const { code, stderr } = await runServerOnce({ PATH: process.env.PATH ?? '', WONDERSCOUT_MCP_DATABASE_URL: databaseUrl });
    expect(code).toBe(1);
    expect(stderr).toContain('WONDERSCOUT_MCP_PRINCIPAL_ID');
    expect(stderr).not.toContain(databaseUrl);
  });

  it('refuses a principal that is not an existing user', { timeout: T }, async () => {
    const { code, stderr } = await runServerOnce(launchEnv('00000000-0000-4000-8000-0000000000ff'));
    expect(code).toBe(1);
    expect(stderr).toContain('does not match an existing user');
    expect(stderr).not.toContain(databaseUrl);
  });

  it('refuses to start without a database url', { timeout: T }, async () => {
    const { code, stderr } = await runServerOnce({ PATH: process.env.PATH ?? '', WONDERSCOUT_MCP_PRINCIPAL_ID: world.userId });
    expect(code).toBe(1);
    expect(stderr).toContain('WONDERSCOUT_MCP_DATABASE_URL');
  });
});
