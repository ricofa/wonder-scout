import { randomUUID } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { ensureUserForAuthSubject, type Db } from '@wonderscout/db';
import {
  getAssessmentForPrincipal,
  getRunForPrincipal,
  getScoutingCatalog,
  runDiscovery,
  getPlayerDossierForPrincipal,
  listSyntheticActiveSnapshots,
  getRunStatusForPrincipal,
  isUuid,
  listRunsForPrincipal,
  listWatchlistForPrincipal,
  removeWatchlistEntryForPrincipal,
  saveCandidateToWatchlist,
  updateWatchlistNoteForPrincipal,
  type ScoutingContext,
} from '@wonderscout/scouting-service';
import { DiscoveryAssessmentRequestSchema, WorkflowRequestSchema } from '@wonderscout/scouting-workflow';
import type { Auth } from './auth.js';
import { CLIENT_IP_HEADER, parseTrustedProxies, resolveClientIp, type TrustedProxies } from './client-ip.js';
import { ApiError, toApiError } from './errors.js';
import type { DeepScoutRunner, DiscoveryAssessmentRunner, ScoutingRunner } from './runner.js';

export interface LogEntry {
  requestId: string;
  event: string;
  /** Error class name only. Messages and stacks are not logged here, they can contain request data. */
  name: string;
  /** Stable workflow or service code for typed errors only, never a free-text message. */
  code?: string | null;
}

export interface AppOptions {
  db: Db;
  auth: Auth;
  runner: ScoutingRunner;
  /** Optional web research. Absent means the endpoint answers 503 `deep_scout_disabled`. */
  deepScout?: DeepScoutRunner | undefined;
  /** Optional discovery-based AI assessment (Prompt 24C). Absent means the endpoint answers 503. */
  discoveryAssessmentRunner?: DiscoveryAssessmentRunner | undefined;
  /** Exact origins allowed for CORS and for state-changing requests. Same list as Better Auth `trustedOrigins`. */
  trustedOrigins: readonly string[];
  log?: (entry: LogEntry) => void;
  /** Proxies whose `X-Forwarded-For` is honoured for rate limiting. Defaults to none. */
  trustedProxies?: TrustedProxies;
  /** Socket peer address. Defaults to the Node connection; tests inject one because there is no socket under `app.request`. */
  peerAddress?: (c: Context) => string | undefined;
}

function socketPeer(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
}

type AppEnv = { Variables: { requestId: string; principal: ScoutingContext } };
type AppContext = Context<AppEnv>;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const MAX_BODY_BYTES = 16 * 1024;

const PageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
const RunsQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });
const SaveWatchlistBody = z.strictObject({
  runId: z.string(),
  playerId: z.string(),
  note: z.string().nullish(),
});
const UpdateWatchlistBody = z.strictObject({ note: z.string().nullable() });

function errorBody(requestId: string, error: ApiError) {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    },
    request_id: requestId,
  };
}

function ok<T>(c: AppContext, data: T, status: 200 | 201 | 202 = 200) {
  return c.json({ data, request_id: c.get('requestId') }, status);
}

function principalOf(c: AppContext): ScoutingContext {
  const principal = c.get('principal');
  if (principal === undefined) throw new ApiError(401, 'unauthenticated', 'sign in required');
  return principal;
}

function parseWith<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiError(400, 'request_invalid', 'request validation failed', {
      issues: result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    });
  }
  return result.data;
}

async function readJson(c: AppContext): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ApiError(400, 'request_invalid', 'body must be valid JSON');
  }
}

/** Unknown or malformed ids are reported as not found, so the response never reveals whether another user owns them. */
function requireUuid(value: string): string {
  if (!isUuid(value)) throw new ApiError(404, 'not_found', 'resource not found');
  return value;
}

/** Converts Better Auth error bodies into the API error envelope. Success responses pass through unchanged. */
async function toEnvelopedAuthResponse(response: Response, requestId: string): Promise<Response> {
  if (response.status < 400) return response;
  let upstream: { code?: unknown; message?: unknown } = {};
  try {
    upstream = (await response.json()) as typeof upstream;
  } catch {
    upstream = {};
  }
  const status = response.status;
  const error =
    status === 429
      ? new ApiError(429, 'rate_limited', 'too many attempts, try again later')
      : status >= 500
        ? new ApiError(500, 'internal_error', 'internal error')
        : new ApiError(
            status as 400 | 401 | 403 | 404 | 409 | 422,
            typeof upstream.code === 'string' ? upstream.code.toLowerCase() : 'auth_failed',
            typeof upstream.message === 'string' ? upstream.message : 'request failed',
          );
  const headers = new Headers({ 'content-type': 'application/json', 'x-request-id': requestId });
  const retryAfter = response.headers.get('retry-after');
  if (retryAfter !== null) headers.set('retry-after', retryAfter);
  return new Response(JSON.stringify(errorBody(requestId, error)), { status: error.status, headers });
}

export function createApp(options: AppOptions) {
  const { db, auth, runner } = options;
  const allowed = new Set(options.trustedOrigins);
  const log = options.log ?? (() => undefined);
  const trustedProxies = options.trustedProxies ?? parseTrustedProxies([]);
  const peerAddress = options.peerAddress ?? socketPeer;
  const app = new Hono<AppEnv>();

  const requireSession = createMiddleware<AppEnv>(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) throw new ApiError(401, 'unauthenticated', 'sign in required');
    // The domain user is provisioned from the authenticated subject; the body never supplies the user id.
    const user = await ensureUserForAuthSubject(db, { authSubject: session.user.id, displayName: session.user.name });
    c.set('principal', { userId: user.id });
    await next();
  });

  app.use('*', async (c, next) => {
    c.set('requestId', randomUUID());
    c.header('X-Request-Id', c.get('requestId'));
    await next();
  });

  app.use(
    '/api/*',
    cors({
      origin: (origin) => (allowed.has(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowHeaders: ['Content-Type'],
      credentials: true,
      maxAge: 600,
    }),
  );

  app.use('/api/*', bodyLimit({ maxSize: MAX_BODY_BYTES }));

  // Cookie sessions are ambient credentials, so every state-changing request must come from an allowed origin. The
  // built-in Hono CSRF check only covers form content types, so JSON requests need this explicit check.
  app.use('/api/*', async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const origin = c.req.header('origin');
    if (origin === undefined || !allowed.has(origin)) {
      throw new ApiError(403, 'csrf_rejected', 'request origin is not allowed');
    }
    return next();
  });

  app.get('/api/health', (c) => ok(c, { status: 'ok' }));

  app.all('/api/auth/*', async (c) => {
    const requestId = c.get('requestId');
    // Overwrite the internal header with the address this API resolved. A client-supplied copy never survives.
    const clientIp = resolveClientIp(peerAddress(c), c.req.header('x-forwarded-for'), trustedProxies);
    c.req.raw.headers.set(CLIENT_IP_HEADER, clientIp);
    return toEnvelopedAuthResponse(await auth.handler(c.req.raw), requestId);
  });

  app.get('/api/me', requireSession, (c) => ok(c, { userId: principalOf(c).userId }));

  app.post('/api/scouting/runs', requireSession, async (c) => {
    const ctx = principalOf(c);
    const request = parseWith(WorkflowRequestSchema, await readJson(c));
    const requestId = c.get('requestId');

    let markReady: (runId: string) => void = () => undefined;
    const ready = new Promise<string>((resolve) => {
      markReady = resolve;
    });
    // The run keeps going after the response. It is not tied to the request signal, so a disconnected client does not
    // cancel an accepted run. Retrying with the same idempotency key resumes or replays it.
    let responded = false;
    const pending = runner(ctx, request, { onRunReady: (runId) => markReady(runId) });
    pending.catch((error: unknown) => {
      if (responded) log({ requestId, event: 'run_background_failed', name: errorName(error) });
    });

    const outcome = await Promise.race([
      ready.then((runId) => ({ kind: 'accepted' as const, runId })),
      pending.then((result) => ({ kind: 'settled' as const, result })),
    ]);
    responded = true;

    if (outcome.kind === 'accepted') {
      const statusUrl = `/api/scouting/runs/${outcome.runId}`;
      c.header('Location', statusUrl);
      return ok(c, { runId: outcome.runId, status: 'accepted', statusUrl }, 202);
    }
    const { result } = outcome;
    const statusUrl = `/api/scouting/runs/${result.runId}`;
    c.header('Location', statusUrl);
    return ok(
      c,
      {
        runId: result.runId,
        status: result.status,
        replayed: result.replayed,
        engineOutcome: result.engineOutcome,
        statusUrl,
      },
      result.status === 'in_progress' ? 202 : 200,
    );
  });

  app.get('/api/scouting/catalog', requireSession, async (c) => {
    return ok(c, await getScoutingCatalog(db, principalOf(c)));
  });

  // Position-first discovery. Read-only: nothing is stored. Needs no role. Real data only with recorded activation.
  app.post('/api/scouting/discovery', requireSession, async (c) => {
    return ok(c, await runDiscovery(db, principalOf(c), await readJson(c)));
  });

  // Discovery-based AI assessment (Prompt 24C). Synchronous: the response carries the stored result. Each accepted call
  // creates a new discovery run and makes at most one paid Agent run; there is no automatic retry and no idempotency key.
  app.post('/api/scouting/discovery/assessments', requireSession, async (c) => {
    const run = options.discoveryAssessmentRunner;
    if (run === undefined) {
      throw new ApiError(503, 'discovery_assessment_disabled', 'discovery assessment is not enabled on this server');
    }
    const request = parseWith(DiscoveryAssessmentRequestSchema, await readJson(c));
    return ok(c, await run(principalOf(c), request, {}));
  });

  app.get('/api/scouting/runs', requireSession, async (c) => {
    const query = parseWith(RunsQuery, c.req.query());
    return ok(c, await listRunsForPrincipal(db, principalOf(c), { limit: query.limit }));
  });

  app.get('/api/scouting/runs/:runId', requireSession, async (c) => {
    const runId = requireUuid(c.req.param('runId'));
    return ok(c, await getRunStatusForPrincipal(db, principalOf(c), runId));
  });

  app.get('/api/scouting/runs/:runId/candidates', requireSession, async (c) => {
    const runId = requireUuid(c.req.param('runId'));
    const detail = await getRunForPrincipal(db, principalOf(c), runId);
    return ok(c, detail.candidates);
  });

  app.get('/api/scouting/runs/:runId/players/:playerId', requireSession, async (c) => {
    const runId = requireUuid(c.req.param('runId'));
    const playerId = requireUuid(c.req.param('playerId'));
    return ok(c, await getPlayerDossierForPrincipal(db, principalOf(c), runId, playerId));
  });

  // Optional, on-demand web research for one candidate. Read-only with respect to the run: it never changes the stored
  // assessment, the tactical fit score, the ranking or the statistical evidence. Synthetic players and real players are
  // refused in the service, before any search.
  app.post('/api/scouting/runs/:runId/players/:playerId/deep-scout', requireSession, async (c) => {
    const runId = requireUuid(c.req.param('runId'));
    const playerId = requireUuid(c.req.param('playerId'));
    if (options.deepScout === undefined) {
      throw new ApiError(503, 'deep_scout_disabled', 'web research is not enabled on this server');
    }
    const ctx = principalOf(c);
    const dossier = await getPlayerDossierForPrincipal(db, ctx, runId, playerId);
    const syntheticSnapshotIds = new Set((await listSyntheticActiveSnapshots(db)).map((s) => s.id));
    const result = await options.deepScout({
      runId,
      player: {
        playerId,
        isSynthetic: syntheticSnapshotIds.has(dossier.run.snapshotId),
        displayName: dossier.candidate.displayName,
        teamName: dossier.candidate.teamName,
        position: dossier.candidate.position,
        season: dossier.run.season,
      },
    });
    return ok(c, result);
  });

  app.get('/api/scouting/runs/:runId/assessment', requireSession, async (c) => {
    const runId = requireUuid(c.req.param('runId'));
    const assessment = await getAssessmentForPrincipal(db, principalOf(c), runId);
    if (assessment === null) throw new ApiError(404, 'assessment_not_found', 'assessment is not stored yet');
    return ok(c, assessment);
  });

  app.get('/api/watchlist', requireSession, async (c) => {
    const query = parseWith(PageQuery, c.req.query());
    const page = await listWatchlistForPrincipal(db, principalOf(c), { limit: query.limit, offset: query.offset });
    return ok(c, { entries: page.entries, total: page.total, limit: query.limit, offset: query.offset });
  });

  app.post('/api/watchlist', requireSession, async (c) => {
    const body = parseWith(SaveWatchlistBody, await readJson(c));
    const { entry, created } = await saveCandidateToWatchlist(db, principalOf(c), body);
    return ok(c, entry, created ? 201 : 200);
  });

  app.patch('/api/watchlist/:entryId', requireSession, async (c) => {
    const entryId = requireUuid(c.req.param('entryId'));
    const body = parseWith(UpdateWatchlistBody, await readJson(c));
    return ok(c, await updateWatchlistNoteForPrincipal(db, principalOf(c), { entryId, note: body.note }));
  });

  app.delete('/api/watchlist/:entryId', requireSession, async (c) => {
    const entryId = requireUuid(c.req.param('entryId'));
    await removeWatchlistEntryForPrincipal(db, principalOf(c), entryId);
    return c.body(null, 204);
  });

  app.notFound((c) =>
    c.json(errorBody(c.get('requestId'), new ApiError(404, 'not_found', 'route not found')), 404),
  );

  app.onError((error, c) => {
    const requestId = c.get('requestId');
    if (error instanceof HTTPException && error.status === 413) {
      return c.json(errorBody(requestId, new ApiError(413, 'payload_too_large', 'request body is too large')), 413);
    }
    const apiError = toApiError(error);
    if (apiError !== null) return c.json(errorBody(requestId, apiError), apiError.status);
    log({ requestId, event: 'unhandled_error', name: errorName(error), code: errorCode(error) });
    return c.json(errorBody(requestId, new ApiError(500, 'internal_error', 'internal error')), 500);
  });

  return app;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

/** Stable machine code for typed errors only; messages are never logged. */
function errorCode(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const code = (error as unknown as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}
