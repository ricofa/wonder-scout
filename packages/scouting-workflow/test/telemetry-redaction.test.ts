import { describe, expect, it } from 'vitest';
import { redactForCapture } from '../src/telemetry.js';

describe('Lens capture redaction', () => {
  it('replaces exact secret values and credential-shaped strings, recursively', () => {
    const input = {
      prompt: 'use key sk-live-abcdef123456 and the public key pk-lens-111111',
      headers: { authorization: 'Bearer abc.def-ghi', cookie: 'session_token=xyz123' },
      nested: ['Basic dXNlcjpwYXNz', { note: 'secret-value-99 appears here' }],
      count: 3,
    };
    const out = JSON.stringify(redactForCapture(input, ['pk-lens-111111', 'secret-value-99']));
    expect(out).not.toMatch(/sk-live-abcdef123456|pk-lens-111111|Bearer abc|session_token=xyz123|dXNlcjpwYXNz|secret-value-99/);
    expect(out).toContain('[REDACTED]');
    expect(out).toContain('"count":3');
  });

  it('leaves ordinary text and short exact values alone', () => {
    expect(redactForCapture('2025-26 Premier League, 1530 minutes', ['abc'])).toBe('2025-26 Premier League, 1530 minutes');
  });
});
