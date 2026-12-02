import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PASSWORD,
  SIGN_IN_LIMIT,
  call,
  cookieFrom,
  createHarness,
  ORIGIN,
  randomIp,
  registerAccount,
  type Harness,
} from './harness.js';

describe('authentication, sessions, CORS, CSRF and rate limits', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  it('registers a user, sets an HttpOnly session cookie, and resolves /api/me', async () => {
    const email = `cookie-${Date.now()}@example.test`;
    const res = await call(h, 'POST', '/api/auth/sign-up/email', {
      body: { email, password: PASSWORD, name: 'Cookie Check' },
    });
    expect(res.status).toBe(200);
    const sessionCookie = res.headers.getSetCookie().find((value) => value.includes('session_token='));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toMatch(/HttpOnly/i);
    expect(sessionCookie).toMatch(/SameSite=Lax/i);

    const me = await call(h, 'GET', '/api/me', { cookie: cookieFrom(res) });
    expect(me.status).toBe(200);
    const body = (await me.json()) as { data: { userId: string }; request_id: string };
    expect(body.data.userId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.request_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('signs in with the password, and rejects a wrong password with a stable error code', async () => {
    const account = await registerAccount(h, 'Login');
    const ok = await call(h, 'POST', '/api/auth/sign-in/email', {
      body: { email: account.email, password: PASSWORD },
    });
    expect(ok.status).toBe(200);
    expect(cookieFrom(ok)).not.toBe('');

    const wrong = await call(h, 'POST', '/api/auth/sign-in/email', {
      body: { email: account.email, password: 'wrong-password-value' },
    });
    expect(wrong.status).toBe(401);
    const body = (await wrong.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('invalid_email_or_password');
    expect(JSON.stringify(body)).not.toMatch(/\n\s+at /);
  });

  it('ends the session on sign-out, so the old cookie stops working', async () => {
    const account = await registerAccount(h, 'Logout');
    const out = await call(h, 'POST', '/api/auth/sign-out', { cookie: account.cookie, body: {} });
    expect(out.status).toBe(200);

    const after = await call(h, 'GET', '/api/me', { cookie: account.cookie });
    expect(after.status).toBe(401);
    const body = (await after.json()) as { error: { code: string } };
    expect(body.error.code).toBe('unauthenticated');
  });

  it('rejects an expired session with 401', async () => {
    const account = await registerAccount(h, 'Expired');
    // auth_session.user_id holds the Better Auth subject (users.auth_subject), not the domain uuid.
    const updated = await h.pool.query(
      `UPDATE auth_session SET expires_at = now() - interval '1 day'
       WHERE user_id = (SELECT auth_subject FROM users WHERE id = $1)`,
      [account.userId],
    );
    expect(updated.rowCount).toBe(1);
    const res = await call(h, 'GET', '/api/me', { cookie: account.cookie });
    expect(res.status).toBe(401);
  });

  it('requires a session for protected routes', async () => {
    const runs = await call(h, 'GET', '/api/scouting/runs');
    expect(runs.status).toBe(401);
    const watchlist = await call(h, 'GET', '/api/watchlist');
    expect(watchlist.status).toBe(401);
  });

  it('answers CORS preflight only for allowed origins', async () => {
    const allowed = await call(h, 'GET', '/api/health', { origin: ORIGIN });
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(allowed.headers.get('access-control-allow-credentials')).toBe('true');

    const denied = await call(h, 'GET', '/api/health', { origin: 'https://evil.example' });
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
    expect(denied.status).toBe(200);
  });

  it('rejects state-changing requests without an allowed origin (CSRF)', async () => {
    const noOrigin = await call(h, 'POST', '/api/auth/sign-in/email', {
      origin: null,
      body: { email: 'x@example.test', password: PASSWORD },
    });
    expect(noOrigin.status).toBe(403);
    expect(((await noOrigin.json()) as { error: { code: string } }).error.code).toBe('csrf_rejected');

    const foreign = await call(h, 'POST', '/api/auth/sign-up/email', {
      origin: 'https://evil.example',
      body: { email: 'y@example.test', password: PASSWORD, name: 'Evil' },
    });
    expect(foreign.status).toBe(403);
  });

  it('answers 429 after too many sign-in attempts from one client', async () => {
    const ip = randomIp();
    const account = await registerAccount(h, 'Limited');
    let last: Response | undefined;
    for (let attempt = 0; attempt <= SIGN_IN_LIMIT; attempt += 1) {
      last = await call(h, 'POST', '/api/auth/sign-in/email', {
        ip,
        body: { email: account.email, password: 'wrong-password-value' },
      });
    }
    expect(last?.status).toBe(429);
    const body = (await last?.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('rate_limited');
  });

  it('validates sign-up input with a consistent error envelope', async () => {
    const badEmail = await call(h, 'POST', '/api/auth/sign-up/email', {
      body: { email: 'not-an-email', password: PASSWORD, name: 'Bad Email' },
    });
    expect(badEmail.status).toBe(400);
    expect(((await badEmail.json()) as { error: { code: string } }).error.code).toBe('invalid_email');

    const shortPassword = await call(h, 'POST', '/api/auth/sign-up/email', {
      body: { email: `short-${Date.now()}@example.test`, password: 'short', name: 'Short' },
    });
    expect(shortPassword.status).toBe(400);
    const body = (await shortPassword.json()) as { error: { code: string; message: string }; request_id: string };
    expect(body.error.code).toBeTruthy();
    expect(body.request_id).toBeTruthy();
  });

  it('does not issue a session for a duplicate email', async () => {
    const account = await registerAccount(h, 'Duplicate');
    const again = await call(h, 'POST', '/api/auth/sign-up/email', {
      body: { email: account.email, password: PASSWORD, name: 'Duplicate Again' },
    });
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(cookieFrom(again)).toBe('');
  });

  it('rejects oversized bodies with 413 and the error envelope', async () => {
    const res = await call(h, 'POST', '/api/scouting/runs', {
      cookie: (await registerAccount(h, 'Big')).cookie,
      rawBody: JSON.stringify({ brief: 'x'.repeat(20_000) }),
    });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('payload_too_large');
  });

  it('returns a JSON error without a stack trace for malformed JSON', async () => {
    const account = await registerAccount(h, 'Malformed');
    const res = await call(h, 'POST', '/api/watchlist', { cookie: account.cookie, rawBody: '{not json' });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toMatch(/\n\s+at /);
    expect(JSON.parse(text)).toMatchObject({ error: { code: 'request_invalid' } });
  });

  it('returns a consistent 404 envelope for unknown routes', async () => {
    const res = await call(h, 'GET', '/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_found');
  });
});
