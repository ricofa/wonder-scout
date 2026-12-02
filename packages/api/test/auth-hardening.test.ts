import { randomUUID } from 'node:crypto';
import { createAuthClient } from 'better-auth/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, SIGN_IN_LIMIT, call, createHarness, cookieFrom, ORIGIN, randomIp, type Harness } from './harness.js';

const PROXY = '198.51.100.10';

function signIn(h: Harness, email: string, peer: string, forwardedFor?: string) {
  return call(h, 'POST', '/api/auth/sign-in/email', {
    ip: peer,
    headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor },
    body: { email, password: 'wrong-password-value' },
  });
}

describe('rate limits cannot be bypassed by spoofing X-Forwarded-For', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  it('keeps one bucket per socket peer when the client rotates X-Forwarded-For', async () => {
    const peer = randomIp();
    const email = `spoof-${randomUUID()}@example.test`;
    let last: Response | undefined;
    for (let attempt = 0; attempt <= SIGN_IN_LIMIT; attempt += 1) {
      // A different forged client address on every attempt; the socket peer never changes.
      last = await signIn(h, email, peer, `203.0.113.${attempt + 1}`);
    }
    expect(last?.status).toBe(429);
    expect(((await last?.json()) as { error: { code: string } }).error.code).toBe('rate_limited');
  });

  it('returns 429 with the spoofed address unchanged for a forged-header-only client', async () => {
    const email = `spoof2-${randomUUID()}@example.test`;
    const peer = randomIp();
    // Same forged value every time must not be treated as a fresh client either.
    for (let attempt = 0; attempt < SIGN_IN_LIMIT; attempt += 1) {
      const res = await signIn(h, email, peer, '198.18.0.1');
      expect(res.status).toBe(401);
    }
    expect((await signIn(h, email, peer, '198.18.0.2')).status).toBe(429);
  });
});

describe('trusted proxy configuration', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness({ trustedProxies: [PROXY] });
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  it('honours X-Forwarded-For only from a trusted proxy, and keeps each real client in its own bucket', async () => {
    const email = `proxy-${randomUUID()}@example.test`;
    const clientA = `203.0.113.${20 + Math.floor(Math.random() * 100)}`;
    const clientB = `198.19.${Math.floor(Math.random() * 200)}.7`;
    for (let attempt = 0; attempt <= SIGN_IN_LIMIT; attempt += 1) {
      await signIn(h, email, PROXY, clientA);
    }
    expect((await signIn(h, email, PROXY, clientA)).status).toBe(429);
    // Another real client behind the same proxy is not affected by client A's failures.
    expect((await signIn(h, email, PROXY, clientB)).status).toBe(401);
  });

  it('resists a client that forges a leftmost entry in front of its real address', async () => {
    const email = `forged-${randomUUID()}@example.test`;
    const real = `203.0.113.${150 + Math.floor(Math.random() * 90)}`;
    for (let attempt = 0; attempt <= SIGN_IN_LIMIT; attempt += 1) {
      // The proxy appends the real address; the client prepends a different fake one each time.
      await signIn(h, email, PROXY, `192.0.2.${attempt + 1}, ${real}`);
    }
    expect((await signIn(h, email, PROXY, `192.0.2.99, ${real}`)).status).toBe(429);
  });

  it('ignores X-Forwarded-For from a direct peer that is not the proxy', async () => {
    const email = `direct-${randomUUID()}@example.test`;
    const peer = randomIp();
    for (let attempt = 0; attempt <= SIGN_IN_LIMIT; attempt += 1) {
      await signIn(h, email, peer, `203.0.113.${attempt + 1}`);
    }
    expect((await signIn(h, email, peer, '203.0.113.200')).status).toBe(429);
  });
});

describe('session cookie attributes', () => {
  it('uses the development cookie name and a seven-day Max-Age over plain HTTP', async () => {
    const h = await createHarness();
    try {
      const res = await call(h, 'POST', '/api/auth/sign-up/email', {
        body: { email: `dev-${randomUUID()}@example.test`, password: PASSWORD, name: 'Dev Cookie' },
      });
      const cookie = res.headers.getSetCookie().find((value) => value.includes('session_token='));
      expect(cookie).toMatch(/^better-auth\.session_token=/);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Max-Age=604800/);
      expect(cookie).not.toMatch(/Secure/i);
    } finally {
      await h.close();
    }
  }, 120_000);

  it('uses the __Secure- prefix and the Secure flag in production', async () => {
    const h = await createHarness({ production: true, baseURL: 'https://api.example.test' });
    try {
      const res = await call(h, 'POST', '/api/auth/sign-up/email', {
        body: { email: `prod-${randomUUID()}@example.test`, password: PASSWORD, name: 'Prod Cookie' },
      });
      expect(res.status).toBe(200);
      const cookie = res.headers.getSetCookie().find((value) => value.includes('session_token='));
      expect(cookie).toMatch(/^__Secure-better-auth\.session_token=/);
      expect(cookie).toMatch(/Secure/);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookieFrom(res)).toMatch(/^__Secure-better-auth\.session_token=/);
    } finally {
      await h.close();
    }
  }, 120_000);
});

describe('official Better Auth client compatibility', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  }, 120_000);

  afterAll(async () => {
    await h.close();
  });

  /** A client that behaves like a browser cookie jar: stores Set-Cookie and replays it, and sends the allowed Origin. */
  function clientWithJar(jar: Map<string, string>, peer: string) {
    return createAuthClient({
      baseURL: 'http://localhost:3000',
      basePath: '/api/auth',
      fetchOptions: {
        customFetchImpl: async (input: string | URL | Request, init?: RequestInit) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          const headers = new Headers(init?.headers);
          headers.set('origin', ORIGIN);
          headers.set('x-test-peer', peer);
          if (jar.size > 0) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
          const res = await h.app.request(url, {
            method: init?.method ?? 'GET',
            headers,
            ...(typeof init?.body === 'string' ? { body: init.body } : {}),
          });
          for (const setCookie of res.headers.getSetCookie()) {
            const [pair = ''] = setCookie.split(';');
            const eq = pair.indexOf('=');
            if (eq <= 0) continue;
            const name = pair.slice(0, eq);
            const value = pair.slice(eq + 1);
            if (value === '' || /Max-Age=0/i.test(setCookie)) jar.delete(name);
            else jar.set(name, value);
          }
          return res;
        },
      },
    });
  }

  it('signs up, reads the session, and signs out through the official client with cookie sessions', async () => {
    const jar = new Map<string, string>();
    const client = clientWithJar(jar, randomIp());
    const email = `client-${randomUUID()}@example.test`;

    const up = await client.signUp.email({ email, password: PASSWORD, name: 'Client Check' });
    expect(up.error).toBeNull();
    expect(up.data?.user.email).toBe(email);
    expect([...jar.keys()].some((name) => name.endsWith('session_token'))).toBe(true);

    const session = await client.getSession();
    expect(session.data?.user.email).toBe(email);

    const out = await client.signOut();
    expect(out.error).toBeNull();
    const after = await client.getSession();
    expect(after.data).toBeNull();
  }, 120_000);

  it('surfaces the API error envelope through the official client with its HTTP status', async () => {
    const jar = new Map<string, string>();
    const client = clientWithJar(jar, randomIp());
    const email = `client-err-${randomUUID()}@example.test`;
    await client.signUp.email({ email, password: PASSWORD, name: 'Client Errors' });
    await client.signOut();

    const wrong = await client.signIn.email({ email, password: 'wrong-password-value' });
    expect(wrong.data).toBeNull();
    expect(wrong.error?.status).toBe(401);
    // The official client reads the envelope under `error`; the stable code is nested one level down.
    const envelope = wrong.error as unknown as { error?: { code?: string }; request_id?: string };
    expect(envelope.error?.code).toBe('invalid_email_or_password');
    expect(envelope.request_id).toMatch(/^[0-9a-f-]{36}$/);
  }, 120_000);
});
