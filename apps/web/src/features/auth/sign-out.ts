import type { QueryClient } from '@tanstack/react-query';
import { authClient } from '../../lib/auth-client';

/**
 * Signs out through Better Auth, then drops every cached query so no user-scoped data survives the session.
 * Returns false when the server could not confirm sign-out; the cache is kept in that case so the UI can retry.
 */
export async function signOutAndClear(queryClient: QueryClient): Promise<boolean> {
  let result: Awaited<ReturnType<typeof authClient.signOut>>;
  try {
    result = await authClient.signOut();
  } catch {
    return false;
  }
  if (result.error && result.error.status !== 401) return false;
  queryClient.clear();
  return true;
}
