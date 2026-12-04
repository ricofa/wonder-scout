import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { Db, DbHandle } from '@wonderscout/db';
import { buildSyntheticSnapshot, type BuiltSnapshot } from '@wonderscout/scouting-service';
import { LexicalMethodologyRetriever, loadKnowledgeBase } from '@wonderscout/rag';
import { createApp } from '../src/app.js';
import { createAuth, type Auth } from '../src/auth.js';
import { parseTrustedProxies } from '../src/client-ip.js';
import { createScoutingRunner, type DeepScoutRunner, type DiscoveryAssessmentRunner, type ScoutingRunner } from '../src/runner.js';
import { openDb, testDatabaseUrl } from './helpers.js';
import { ScriptedModel, answerFromEvidence, requestStatsForAllCandidates, type ScriptStep } from './scripted-model.js';

export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'correct-horse-battery-staple';
export const SIGN_IN_LIMIT = 3;

export interface HarnessOptions {
  /** Proxy addresses or CIDRs whose X-Forwarded-For is honoured. Default: none. */
  trustedProxies?: string[];
  /** Production cookie settings (Secure, __Secure- prefix). Default: development. */
  production?: boolean;
  baseURL?: string;
  /** Database to use instead of the shared `_test` database. Must end with `_test` and already have the schema. */
  databaseUrl?: string;
  /** Players per position in the synthetic snapshot. Default 40 (enough peers for every role). */
  playersPerPosition?: number;
  /** Web research handler. Absent by default, so the endpoint answers 503 as in a server without the feature. */
  deepScout?: DeepScoutRunner;
}

export interface DiscoveryCall {
  userId: string;
  input: unknown;
}

export interface Harness {
  app: ReturnType<typeof createApp>;
  /** Discovery assessment calls the server made (the runner is a fake: no model, no MCP). */
  discoveryCalls: DiscoveryCall[];
  auth: Auth;
  db: Db;
  pool: DbHandle['pool'];
  snapshot: BuiltSnapshot;
  /** Scripted Agent steps for the next run. Tests replace these to simulate hangs and failures. */
  steps: ScriptStep[];
  /** Per-run Agent timeout in milliseconds. Undefined keeps the workflow default. */
  timeoutMs: number | undefined;
  close(): Promise<void>;
}

/**
 * Full API stack on the `_test` database. The Agent is scripted, so no paid model call is made. Retrieval uses the
 * lexical test double; the Qdrant production path is covered by methodology-runtime.test.ts.
 */
export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const databaseUrl = options.databaseUrl ?? testDatabaseUrl();
  const handle = openDb(databaseUrl);
  const methodology = new LexicalMethodologyRetriever(loadKnowledgeBase().chunks);
  const state: { steps: ScriptStep[]; timeoutMs: number | undefined } = {
    steps: [requestStatsForAllCandidates, answerFromEvidence()],
    timeoutMs: undefined,
  };
  const runner: ScoutingRunner = (ctx, input, workflowOptions) =>
    createScoutingRunner({
      db: handle.db,
      model: new ScriptedModel('api-scripted', state.steps),
      methodology,
      databaseUrl,
      ...(state.timeoutMs === undefined ? {} : { timeoutMs: state.timeoutMs }),
    })(ctx, input, workflowOptions);

  // Fake-data runner: records the principal and the validated body, and returns a fixed abstention. No model runs.
  const discoveryCalls: DiscoveryCall[] = [];
  const discoveryAssessmentRunner: DiscoveryAssessmentRunner = async (ctx, input) => {
    discoveryCalls.push({ userId: ctx.userId, input });
    return {
      runId: '00000000-0000-4000-8000-0000000000d1',
      engineOutcome: 'candidates_found',
      status: 'abstained',
      replayed: false,
      assessment: null,
      reasons: [{ code: 'insufficient_evidence', message: 'fake runner' }],
      businessOutcome: 'abstained',
      modelId: 'fake-discovery',
      toolCallCount: 0,
      methodologyKbVersion: null,
      attemptNumber: 1,
      traceId: null,
    };
  };

  const auth = createAuth(handle.db, {
    secret: 'api-test-secret-'.padEnd(40, 'x'),
    baseURL: options.baseURL ?? 'http://localhost:3000',
    trustedOrigins: [ORIGIN],
    production: options.production ?? false,
    signInMaxAttempts: SIGN_IN_LIMIT,
    signUpMaxAttempts: 100,
  });
  // Tests supply the socket peer through a header that only this harness reads. Production reads the real socket.
  const app = createApp({
    db: handle.db,
    auth,
    trustedOrigins: [ORIGIN],
    runner,
    discoveryAssessmentRunner,
    ...(options.deepScout === undefined ? {} : { deepScout: options.deepScout }),
    trustedProxies: parseTrustedProxies(options.trustedProxies ?? []),
    peerAddress: (c) => c.req.header('x-test-peer') ?? '127.0.0.1',
  });
  const snapshot = await buildSyntheticSnapshot(handle.db, {
    label: `api-${randomUUID()}`,
    season: '2025-26',
    playersPerPosition: options.playersPerPosition ?? 40,
    seed: 11,
  });
  return {
    discoveryCalls,
    app,
    auth,
    db: handle.db,
    pool: handle.pool,
    snapshot,
    get steps() {
      return state.steps;
    },
    set steps(value: ScriptStep[]) {
      state.steps = value;
    },
    get timeoutMs() {
      return state.timeoutMs;
    },
    set timeoutMs(value: number | undefined) {
      state.timeoutMs = value;
    },
    close: () => handle.close(),
  };
}

/** Each request gets its own socket peer, so auth rate limits do not leak between tests. */
export function randomIp(): string {
  const octet = () => 1 + Math.floor(Math.random() * 254);
  return `10.${octet()}.${octet()}.${octet()}`;
}

export interface CallOptions {
  cookie?: string;
  body?: unknown;
  rawBody?: string;
  origin?: string | null;
  /** Socket peer for this request (test-only header). */
  ip?: string;
  headers?: Record<string, string>;
}

export async function call(h: Harness, method: string, path: string, options: CallOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-test-peer': options.ip ?? randomIp(), ...(options.headers ?? {}) };
  if (options.origin !== null) headers['origin'] = options.origin ?? ORIGIN;
  if (options.cookie !== undefined) headers['cookie'] = options.cookie;
  const init: RequestInit = { method, headers };
  if (options.rawBody !== undefined) {
    init.body = options.rawBody;
    headers['content-type'] = 'application/json';
  } else if (options.body !== undefined) {
    init.body = JSON.stringify(options.body);
    headers['content-type'] = 'application/json';
  }
  return await h.app.request(path, init);
}

/** The session cookie pair (`name=value`) from the response, ready to send back in a `cookie` header. */
export function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((value) => value.split(';')[0] ?? '')
    .filter((pair) => pair.includes('session_token='))
    .join('; ');
}

export interface Account {
  cookie: string;
  email: string;
  userId: string;
}

/** Signs a new account up through the public endpoint and resolves its domain user id from `/api/me`. */
export async function registerAccount(h: Harness, name: string): Promise<Account> {
  const email = `${name.toLowerCase()}-${randomUUID()}@example.test`;
  const res = await call(h, 'POST', '/api/auth/sign-up/email', {
    body: { email, password: PASSWORD, name },
  });
  expect(res.status).toBe(200);
  const cookie = cookieFrom(res);
  expect(cookie).not.toBe('');
  const me = await call(h, 'GET', '/api/me', { cookie });
  expect(me.status).toBe(200);
  const body = (await me.json()) as { data: { userId: string } };
  return { cookie, email, userId: body.data.userId };
}

export function runBody(snapshotId: string, key: string) {
  return {
    snapshotId,
    season: '2025-26',
    roleId: 'advanced-playmaker',
    evaluationDate: '2026-06-30',
    ageMin: 16,
    ageMax: 25,
    limit: 5,
    brief: 'Synthetic API shortlist for the verification run',
    idempotencyKey: key,
  };
}

/** Polls the status endpoint until the Agent phase has stored an assessment. */
export async function waitForAssessment(h: Harness, cookie: string, runId: string): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const res = await call(h, 'GET', `/api/scouting/runs/${runId}`, { cookie });
    const body = (await res.json()) as { data: { assessmentState: string } };
    if (body.data.assessmentState === 'stored') return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`assessment for run ${runId} was not stored in time`);
}
