import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { authAccounts, authRateLimits, authSessions, authUsers, authVerifications, type Db } from '@wonderscout/db';
import { CLIENT_IP_HEADER } from './client-ip.js';

export interface AuthSettings {
  /** Signing secret for sessions and cookies. Must be at least 32 characters. */
  secret: string;
  /** Public base URL of this API, as seen by clients. */
  baseURL: string;
  /** Origins allowed to send credentialed requests, for example the web app origin. */
  trustedOrigins: string[];
  /** Production mode: Secure cookies (`__Secure-` prefix) and HTTPS-only transport. */
  production: boolean;
  /** Failed-or-not sign-in attempts allowed per client in the rate-limit window (15 minutes). */
  signInMaxAttempts: number;
  /** Sign-up attempts allowed per client per hour. */
  signUpMaxAttempts: number;
}

/** Sessions last 7 days; the expiry is refreshed at most once a day while the user is active. */
export const SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 7;
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24;
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
export const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_EMAIL_LENGTH = 254;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function assertAuthSettings(settings: AuthSettings): void {
  if (settings.secret.length < 32) throw new Error('auth secret must be at least 32 characters');
  if (settings.production && !settings.baseURL.startsWith('https://')) {
    throw new Error('production auth requires an https baseURL');
  }
  for (const origin of settings.trustedOrigins) {
    if (origin === '*' || origin.endsWith('/')) throw new Error(`trusted origin must be an exact origin: ${origin}`);
  }
}

/**
 * Better Auth on the Drizzle adapter. Credentials and sessions live in the `auth_*` tables; the domain identity stays in
 * `users`, linked by `users.auth_subject`. Password hashing is Better Auth's default scrypt.
 */
export function createAuth(db: Db, settings: AuthSettings) {
  assertAuthSettings(settings);
  return betterAuth({
    appName: 'WonderScout',
    baseURL: settings.baseURL,
    basePath: '/api/auth',
    secret: settings.secret,
    trustedOrigins: settings.trustedOrigins,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: authUsers,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
        rateLimit: authRateLimits,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      autoSignIn: true,
    },
    session: {
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
    },
    rateLimit: {
      // Enabled explicitly: Better Auth turns rate limiting on only in production by default.
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 900, max: settings.signInMaxAttempts },
        '/sign-up/email': { window: 3600, max: settings.signUpMaxAttempts },
      },
    },
    advanced: {
      useSecureCookies: settings.production,
      // Rate limits key on the address resolved by the API (`resolveClientIp`), not on Better Auth's default
      // `X-Forwarded-For` reading, which trusts a client-supplied header.
      ipAddress: {
        ipAddressHeaders: [CLIENT_IP_HEADER],
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-up/email') return;
        const body = (ctx.body ?? {}) as Record<string, unknown>;
        const email = typeof body['email'] === 'string' ? body['email'].trim() : '';
        const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
        if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) {
          throw new APIError('BAD_REQUEST', { code: 'INVALID_EMAIL', message: 'email must be a valid address' });
        }
        if (name.length === 0 || name.length > MAX_DISPLAY_NAME_LENGTH) {
          throw new APIError('BAD_REQUEST', {
            code: 'INVALID_NAME',
            message: `name must be 1 to ${MAX_DISPLAY_NAME_LENGTH} characters`,
          });
        }
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
