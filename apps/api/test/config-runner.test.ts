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
