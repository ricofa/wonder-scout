import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '../../lib/api';

const getSession = vi.fn();

vi.mock('../../lib/auth-client', () => ({
  authClient: { getSession: (...args: unknown[]) => getSession(...args) },
}));

const { fetchSessionUser } = await import('./session');

describe('fetchSessionUser', () => {
  beforeEach(() => {
    getSession.mockReset();
  });

  it('returns the session user when signed in', async () => {
    getSession.mockResolvedValue({ data: { user: { id: 'u1', name: 'Ana', email: 'ana@example.test' } }, error: null });

    await expect(fetchSessionUser()).resolves.toEqual({ id: 'u1', name: 'Ana', email: 'ana@example.test' });
  });

  it('returns null when there is no session', async () => {
    getSession.mockResolvedValue({ data: null, error: null });

    await expect(fetchSessionUser()).resolves.toBeNull();
  });

  it('returns null for an explicit 401, meaning signed out', async () => {
    getSession.mockResolvedValue({ data: null, error: { status: 401, message: 'unauthorized' } });

    await expect(fetchSessionUser()).resolves.toBeNull();
  });

  it('throws NetworkError for a transient failure instead of reporting signed out', async () => {
    getSession.mockResolvedValue({ data: null, error: { status: 0, message: 'Failed to fetch' } });

    await expect(fetchSessionUser()).rejects.toBeInstanceOf(NetworkError);
  });

  it('throws NetworkError for a 5xx response', async () => {
    getSession.mockResolvedValue({ data: null, error: { status: 503, message: 'busy' } });

    await expect(fetchSessionUser()).rejects.toBeInstanceOf(NetworkError);
  });

  it('retries a thrown network failure once and then succeeds', async () => {
    getSession
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ data: { user: { id: 'u1', name: 'Ana', email: 'ana@example.test' } }, error: null });

    await expect(fetchSessionUser()).resolves.toEqual({ id: 'u1', name: 'Ana', email: 'ana@example.test' });
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it('turns a thrown failure that persists into NetworkError, never signed out', async () => {
    getSession.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(fetchSessionUser()).rejects.toBeInstanceOf(NetworkError);
    expect(getSession).toHaveBeenCalledTimes(2);
  });
});
