import type { QueryClient } from '@tanstack/react-query';
import { authClient } from '../../lib/auth-client';
import { NetworkError } from '../../lib/api';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

/** Query key for the current session. Every user-scoped query must be cleared when this identity changes. */
export const SESSION_QUERY_KEY = ['auth', 'session'] as const;

interface UserLike {
  id: string;
  name: string;
  email: string;
}

export function toSessionUser(user: UserLike): SessionUser {
  return { id: user.id, name: user.name, email: user.email };
}

/**
 * Reads the cookie-backed session through the Better Auth client.
 * Returns null for "signed out". Throws NetworkError when the session cannot be confirmed (offline, 5xx), so that a
 * transient failure is never reported as "signed out" or as invalid credentials.
 */
const SESSION_READ_ATTEMPTS = 2;
const SESSION_UNCONFIRMED = 'WonderScout could not confirm your session. Try again.';

/** Better Auth's client throws on network failure instead of returning an error, so the read is retried once here. */
async function readSession() {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await authClient.getSession();
    } catch {
      if (attempt >= SESSION_READ_ATTEMPTS) throw new NetworkError(SESSION_UNCONFIRMED);
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }
}

export async function fetchSessionUser(): Promise<SessionUser | null> {
  const result = await readSession();
  if (result.error) {
    const status = result.error.status;
    if (status === 401 || status === 403) return null;
    throw new NetworkError(SESSION_UNCONFIRMED);
  }
  const user = result.data?.user;
  return user ? toSessionUser(user) : null;
}

/** Route guard helper: uses the cached session when fresh, otherwise asks the API once. */
export function loadSession(queryClient: QueryClient): Promise<SessionUser | null> {
  return queryClient.ensureQueryData({
    queryKey: SESSION_QUERY_KEY,
    queryFn: fetchSessionUser,
    staleTime: 60_000,
  });
}
