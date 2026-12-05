import { describe, expect, it } from 'vitest';
import { METHODOLOGY_COLLECTION, LexicalMethodologyRetriever, loadKnowledgeBase } from '@wonderscout/rag';
import { createDb } from '@wonderscout/db';
import { loadConfig } from '../src/config.js';
import { createConfiguredRunner, telemetryFromConfig } from '../src/runner.js';

const DATABASE_URL = 'postgres://wonderscout:not-a-secret@127.0.0.1:5432/wonderscout_test';
const BASE_ENV = {
  DATABASE_URL,
  API_AUTH_SECRET: 'x'.repeat(40),
  QDRANT_URL: 'https://qdrant.example.test',
  QDRANT_API_KEY: 'qdrant-key-for-tests',
};

describe('API configuration', () => {

describe('assessment output budget configuration (Prompt 25E)', () => {
  it('defaults the AI assessment output limit to 4096 tokens and accepts an override', () => {
    expect(loadConfig({ ...BASE_ENV }).agent.assessmentMaxOutputTokens).toBe(4096);
    expect(loadConfig({ ...BASE_ENV, ASSESSMENT_MAX_OUTPUT_TOKENS: '6000' }).agent.assessmentMaxOutputTokens).toBe(6000);
  });

  it('refuses a non-positive or non-integer assessment output limit', () => {
    expect(() => loadConfig({ ...BASE_ENV, ASSESSMENT_MAX_OUTPUT_TOKENS: '0' })).toThrow(/ASSESSMENT_MAX_OUTPUT_TOKENS/);
    expect(() => loadConfig({ ...BASE_ENV, ASSESSMENT_MAX_OUTPUT_TOKENS: 'lots' })).toThrow(/ASSESSMENT_MAX_OUTPUT_TOKENS/);
  });
});

  it('requires the Qdrant URL and key in every environment, so retrieval never silently degrades', () => {
    expect(() => loadConfig({ ...BASE_ENV, QDRANT_URL: undefined })).toThrow(/QDRANT_URL is required/);
    expect(() => loadConfig({ ...BASE_ENV, QDRANT_API_KEY: '' })).toThrow(/QDRANT_API_KEY is required/);
  });

  it('always uses the production methodology collection, even when an environment variable names another', () => {
    const config = loadConfig({ ...BASE_ENV, QDRANT_COLLECTION: 'spike_collection' });
    expect(config.qdrant.collection).toBe(METHODOLOGY_COLLECTION);
    expect(config.qdrant.collection).toBe('wonderscout_knowledge_v1');
  });

  it('treats trusted proxies as an empty list unless configured, and splits comma-separated entries', () => {
    expect(loadConfig(BASE_ENV).trustedProxies).toEqual([]);
    expect(loadConfig({ ...BASE_ENV, API_TRUSTED_PROXIES: ' 10.0.0.1 , 10.0.0.0/8 ,' }).trustedProxies).toEqual([
      '10.0.0.1',
      '10.0.0.0/8',
    ]);
  });

  it('keeps Lens optional, but refuses a partial Lens configuration', () => {
    expect(loadConfig(BASE_ENV).lens).toBeUndefined();
    expect(() => loadConfig({ ...BASE_ENV, ANVIA_LENS_BASE_URL: 'https://lens.example.test' })).toThrow(
      /must be set together/,
    );
    const full = loadConfig({
      ...BASE_ENV,
      ANVIA_LENS_BASE_URL: 'https://lens.example.test',
      ANVIA_LENS_PUBLIC_KEY: 'pk',
      ANVIA_LENS_SECRET_KEY: 'sk',
    });
    expect(full.lens?.release).toBe('api-16b');
  });

  it('rejects non-positive or non-numeric numeric settings', () => {
    expect(() => loadConfig({ ...BASE_ENV, PORT: '0' })).toThrow(/PORT must be a positive integer/);
    expect(() => loadConfig({ ...BASE_ENV, API_SIGN_IN_MAX_ATTEMPTS: 'many' })).toThrow(
      /API_SIGN_IN_MAX_ATTEMPTS must be a positive integer/,
    );
  });

  it('builds no Lens exporter when Lens is not configured', () => {
    expect(telemetryFromConfig(undefined)).toBeUndefined();
  });

  it('defaults Lens capture to safe and accepts only safe or full', () => {
    const lens = { ...BASE_ENV, ANVIA_LENS_BASE_URL: 'https://lens.example.test', ANVIA_LENS_PUBLIC_KEY: 'pk', ANVIA_LENS_SECRET_KEY: 'sk' };
    expect(loadConfig(lens).lens?.captureMode).toBe('safe');
    expect(loadConfig({ ...lens, ANVIA_LENS_CAPTURE_MODE: 'full' }).lens?.captureMode).toBe('full');
    expect(() => loadConfig({ ...lens, ANVIA_LENS_CAPTURE_MODE: 'verbose' })).toThrow(/must be "safe" or "full"/);
  });
});

describe('deep scout configuration', () => {
  const ON = { ...BASE_ENV, DEEP_SCOUT_ENABLED: 'true', TAVILY_API_KEY: 'tvly-test-key-not-real' };

  it('is off by default and when DEEP_SCOUT_ENABLED=false', () => {
    expect(loadConfig(BASE_ENV).deepScout).toBeUndefined();
    expect(loadConfig({ ...ON, DEEP_SCOUT_ENABLED: 'false' }).deepScout).toBeUndefined();
  });

  it('uses the default endpoint (undefined override) when TAVILY_MCP_URL is unset', () => {
    expect(loadConfig(ON).deepScout?.mcpUrl).toBeUndefined();
  });

  it('accepts an https override and rejects http, credentials and malformed URLs', () => {
    expect(loadConfig({ ...ON, TAVILY_MCP_URL: 'https://mcp.example.test/mcp/' }).deepScout?.mcpUrl).toBe('https://mcp.example.test/mcp/');
    expect(() => loadConfig({ ...ON, TAVILY_MCP_URL: 'http://mcp.example.test/mcp/' })).toThrow(/must be an https URL/);
    expect(() => loadConfig({ ...ON, TAVILY_MCP_URL: 'https://user:pw@mcp.example.test/' })).toThrow(/without credentials/);
    expect(() => loadConfig({ ...ON, TAVILY_MCP_URL: 'not a url' })).toThrow(/valid URL/);
  });
});

describe('production scouting runner wiring', () => {
  const db = createDb(DATABASE_URL).db;
  const methodology = new LexicalMethodologyRetriever(loadKnowledgeBase().chunks);

  it('fails each request with agent_unavailable when the model is not configured, instead of starting a run', async () => {
    const runner = createConfiguredRunner(db, DATABASE_URL, {}, methodology);
    await expect(
      runner({ userId: '00000000-0000-4000-8000-000000000001' } as never, {}, {} as never),
    ).rejects.toMatchObject({ code: 'agent_unavailable' });
  });

  it('builds the Anvia-backed runner from complete Agent settings without calling the model', () => {
    const runner = createConfiguredRunner(
      db,
      DATABASE_URL,
      {
        openaiApiKey: 'sk-test-not-used',
        openaiBaseUrl: 'https://gateway.example.test/v1',
        openaiModelId: 'deepseek-v4.1-flash',
      },
      methodology,
    );
    expect(typeof runner).toBe('function');
  });
});
