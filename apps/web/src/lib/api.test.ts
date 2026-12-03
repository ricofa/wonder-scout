import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, NetworkError } from './api';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('apiRequest', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('unwraps the success envelope and sends the session cookie', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: { userId: 'u1' }, request_id: 'r1' }));

    const data = await apiRequest<{ userId: string }>('/api/me');

    expect(data).toEqual({ userId: 'u1' });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toMatch(/\/api\/me$/);
    expect(init?.credentials).toBe('include');
  });

  it('maps an error envelope to ApiError with the backend code and request id', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(403, { error: { code: 'csrf_rejected', message: 'request origin is not allowed' }, request_id: 'req-9' }),
    );

    const error = await apiRequest('/api/me').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, code: 'csrf_rejected', requestId: 'req-9' });
  });

  it('reports an unreachable API as NetworkError, not as an auth failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(apiRequest('/api/me')).rejects.toBeInstanceOf(NetworkError);
  });

  it('rejects a 2xx body that is not a success envelope', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { unexpected: true }));

    await expect(apiRequest('/api/me')).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('retries safe GET reads on 503 with backoff, then succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(503, { error: { code: 'unavailable', message: 'busy' } }))
      .mockResolvedValueOnce(jsonResponse(200, { data: { ok: true }, request_id: 'r2' }));

    await expect(apiRequest<{ ok: boolean }>('/api/me', { retries: 2, retryDelayMs: 1 })).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never retries an auth failure, even when retries are requested', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { error: { code: 'unauthorized', message: 'sign in' } }));

    await expect(apiRequest('/api/me', { retries: 3, retryDelayMs: 1 })).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never retries a mutation, even on a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(apiRequest('/api/x', { method: 'POST', body: { a: 1 }, retries: 3, retryDelayMs: 1 })).rejects.toBeInstanceOf(
      NetworkError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never writes to localStorage or sessionStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: { userId: 'u1' }, request_id: 'r1' }));

    await apiRequest('/api/me');

    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});

describe('apiRequest no-content answers', () => {
  it('accepts a 204 No Content answer only when the call opts in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
    await expect(apiRequest<void>('/api/watchlist/x', { method: 'DELETE', noContent: true })).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('still rejects an empty success body when the call does not opt in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
    await expect(apiRequest<void>('/api/watchlist/x', { method: 'DELETE' })).rejects.toBeInstanceOf(ApiError);
    vi.unstubAllGlobals();
  });
});
