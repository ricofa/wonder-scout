import { API_BASE_URL } from './config';

/** A non-2xx response from the Hono API, carrying the backend error envelope. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

/** The API could not be reached at all (offline, DNS, CORS failure before a response). Not an auth failure. */
export class NetworkError extends Error {
  constructor(message = 'The WonderScout API could not be reached.') {
    super(message);
    this.name = 'NetworkError';
  }
}

/** Success envelope: `{ data, request_id }`. */
export interface SuccessEnvelope<T> {
  data: T;
  request_id: string;
}

/** Error envelope: `{ error: { code, message, details? }, request_id }`. */
interface ErrorEnvelope {
  error: { code: string; message: string; details?: unknown };
  request_id?: string;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /**
   * Retries for safe reads only (GET). Retries network errors and 502/503/504 with exponential backoff.
   * Never retries auth, authorization, validation, or rate-limit responses, and never retries mutations.
   */
  retries?: number;
  retryDelayMs?: number;
  /** For endpoints that answer 204 No Content (for example DELETE). Only then is an empty body accepted. */
  noContent?: boolean;
}

const RETRYABLE_STATUSES = new Set([502, 503, 504]);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  if (!isObject(value) || !isObject(value['error'])) return false;
  const error = value['error'];
  return typeof error['code'] === 'string' && typeof error['message'] === 'string';
}

function isSuccessEnvelope<T>(value: unknown): value is SuccessEnvelope<T> {
  return isObject(value) && 'data' in value;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '');
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function toApiError(status: number, body: unknown): ApiError {
  if (isErrorEnvelope(body)) {
    return new ApiError(status, body.error.code, body.error.message, body.request_id);
  }
  const code = status >= 500 ? 'internal_error' : 'http_error';
  return new ApiError(status, code, `Request failed with HTTP ${status}.`);
}

async function send<T>(method: string, path: string, options: ApiRequestOptions): Promise<T> {
  const headers: Record<string, string> = {};
  const init: RequestInit = { method, credentials: 'include', headers };
  if (options.signal !== undefined) init.signal = options.signal;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, init);
  } catch {
    throw new NetworkError();
  }

  const body = await readJson(response);
  if (!response.ok) throw toApiError(response.status, body);
  if (options.noContent === true && response.status === 204) return undefined as T;
  if (!isSuccessEnvelope<T>(body)) {
    throw new ApiError(response.status, 'invalid_response', 'The WonderScout API returned an unexpected response.');
  }
  return body.data;
}

/**
 * Typed call to the Hono API. Sends the session cookie (credentials: include); never reads or writes tokens itself.
 * Unwraps the success envelope and throws ApiError for error envelopes and NetworkError when the API is unreachable.
 */
export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const retries = method === 'GET' ? (options.retries ?? 0) : 0;
  const baseDelay = options.retryDelayMs ?? 300;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send<T>(method, path, options);
    } catch (error) {
      const retryable =
        error instanceof NetworkError || (error instanceof ApiError && RETRYABLE_STATUSES.has(error.status));
      if (!retryable || attempt >= retries) throw error;
      await sleep(baseDelay * 2 ** attempt);
    }
  }
}
