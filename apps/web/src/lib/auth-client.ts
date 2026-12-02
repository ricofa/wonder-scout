import { createAuthClient } from 'better-auth/react';
import { API_BASE_URL } from './config';

/**
 * Official Better Auth React client. It talks to `${API_BASE_URL}/api/auth/*`, the mount point of the Hono API.
 * Sessions live in an httpOnly cookie set by the API. The client never stores a token in localStorage.
 */
export const authClient = createAuthClient({
  baseURL: API_BASE_URL,
  fetchOptions: { credentials: 'include' },
});
