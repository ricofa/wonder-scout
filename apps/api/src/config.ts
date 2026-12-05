import { databaseUrlFromEnv } from '@wonderscout/db';
import { METHODOLOGY_COLLECTION } from '@wonderscout/rag';
import type { AuthSettings } from './auth.js';
import type { AgentConfig } from './runner.js';

export interface LensConfig {
  baseUrl: string;
  publicKey: string;
  secretKey: string;
  environment: string;
  release: string;
  /** Lens capture: `safe` (default, no bodies) or `full` (bodies, redacted before export). */
  captureMode: 'safe' | 'full';
}

export interface QdrantConfig {
  url: string;
  apiKey: string;
  /** Fixed production collection. Not configurable from the environment, so it cannot point at spike or test data. */
  collection: typeof METHODOLOGY_COLLECTION;
}

export interface ApiConfig {
  port: number;
  databaseUrl: string;
  auth: AuthSettings;
  /** Proxy addresses or CIDR ranges whose `X-Forwarded-For` is honoured. Empty means no header is trusted. */
  trustedProxies: string[];
  agent: AgentConfig;
  /** Required in every environment: retrieval never falls back to lexical search. */
  qdrant: QdrantConfig;
  /** Optional. When absent, scouting runs are not traced to Lens; when partly set, startup fails. */
  lens: LensConfig | undefined;
  /** Optional web research. Undefined unless DEEP_SCOUT_ENABLED=true; the endpoint then answers 503. */
  deepScout: DeepScoutSettings | undefined;
}

export interface DeepScoutSettings {
  tavilyApiKey: string;
  /** Optional MCP endpoint override (TAVILY_MCP_URL). Undefined means the documented default endpoint. Always https. */
  mcpUrl: string | undefined;
  timeoutMs: number;
  /** In-memory, per process, reset at UTC midnight. */
  dailyCreditLimit: number;
}

function intSetting(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

function optional(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const raw = env[name];
  return raw === undefined || raw === '' ? undefined : raw;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = optional(env, name);
  if (value === undefined) throw new Error(`${name} is required`);
  return value;
}

function list(env: NodeJS.ProcessEnv, name: string): string[] {
  return (optional(env, name) ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function lensFrom(env: NodeJS.ProcessEnv): LensConfig | undefined {
  const names = ['ANVIA_LENS_BASE_URL', 'ANVIA_LENS_PUBLIC_KEY', 'ANVIA_LENS_SECRET_KEY'] as const;
  const present = names.filter((name) => optional(env, name) !== undefined);
  if (present.length === 0) return undefined;
  if (present.length !== names.length) {
    throw new Error('ANVIA_LENS_BASE_URL, ANVIA_LENS_PUBLIC_KEY and ANVIA_LENS_SECRET_KEY must be set together');
  }
  return {
    baseUrl: required(env, 'ANVIA_LENS_BASE_URL'),
    publicKey: required(env, 'ANVIA_LENS_PUBLIC_KEY'),
    secretKey: required(env, 'ANVIA_LENS_SECRET_KEY'),
    environment: optional(env, 'NODE_ENV') ?? 'development',
    release: 'api-16b',
    captureMode: lensCaptureMode(optional(env, 'ANVIA_LENS_CAPTURE_MODE')),
  };
}

function lensCaptureMode(value: string | undefined): 'safe' | 'full' {
  if (value === undefined || value === 'safe') return 'safe';
  if (value === 'full') return 'full';
  throw new Error('ANVIA_LENS_CAPTURE_MODE must be "safe" or "full"');
}

function tavilyMcpUrl(env: NodeJS.ProcessEnv): string | undefined {
  const raw = optional(env, 'TAVILY_MCP_URL');
  if (raw === undefined) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('TAVILY_MCP_URL must be a valid URL');
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
    throw new Error('TAVILY_MCP_URL must be an https URL without credentials');
  }
  return parsed.toString();
}

function deepScoutFrom(env: NodeJS.ProcessEnv): DeepScoutSettings | undefined {
  const enabled = optional(env, 'DEEP_SCOUT_ENABLED');
  if (enabled === undefined || enabled === 'false') return undefined;
  if (enabled !== 'true') throw new Error('DEEP_SCOUT_ENABLED must be true or false');
  return {
    tavilyApiKey: required(env, 'TAVILY_API_KEY'),
    mcpUrl: tavilyMcpUrl(env),
    timeoutMs: intSetting(env, 'DEEP_SCOUT_TIMEOUT_MS', 30_000),
    dailyCreditLimit: intSetting(env, 'DEEP_SCOUT_DAILY_CREDIT_LIMIT', 100),
  };
}

/**
 * Reads API settings from the environment. Secrets are never logged. Validation of the auth secret and origins happens in
 * `createAuth`, and trusted-proxy entries are validated when the app is built, so a bad configuration stops the process
 * before it accepts traffic.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const production = env['NODE_ENV'] === 'production';
  const trustedOrigins = list(env, 'API_TRUSTED_ORIGINS');
  return {
    port: intSetting(env, 'PORT', 3000),
    databaseUrl: databaseUrlFromEnv(env),
    auth: {
      secret: env['API_AUTH_SECRET'] ?? '',
      baseURL: optional(env, 'API_BASE_URL') ?? 'http://localhost:3000',
      trustedOrigins: trustedOrigins.length > 0 ? trustedOrigins : ['http://localhost:5173'],
      production,
      signInMaxAttempts: intSetting(env, 'API_SIGN_IN_MAX_ATTEMPTS', 10),
      signUpMaxAttempts: intSetting(env, 'API_SIGN_UP_MAX_ATTEMPTS', 5),
    },
    trustedProxies: list(env, 'API_TRUSTED_PROXIES'),
    agent: {
      openaiApiKey: optional(env, 'OPENAI_API_KEY'),
      openaiBaseUrl: optional(env, 'OPENAI_BASE_URL'),
      openaiModelId: optional(env, 'OPENAI_MODEL_ID'),
      assessmentMaxOutputTokens: intSetting(env, 'ASSESSMENT_MAX_OUTPUT_TOKENS', 4096),
    },
    qdrant: {
      url: required(env, 'QDRANT_URL'),
      apiKey: required(env, 'QDRANT_API_KEY'),
      collection: METHODOLOGY_COLLECTION,
    },
    lens: lensFrom(env),
    deepScout: deepScoutFrom(env),
  };
}
