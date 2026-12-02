import { describe, expect, it } from 'vitest';
import { resolveApiBaseUrl } from './config';

describe('resolveApiBaseUrl', () => {
  it('defaults to the local API when unset or blank', () => {
    expect(resolveApiBaseUrl(undefined)).toBe('http://localhost:3000');
    expect(resolveApiBaseUrl('   ')).toBe('http://localhost:3000');
  });

  it('trims whitespace and trailing slashes', () => {
    expect(resolveApiBaseUrl(' http://localhost:3100/// ')).toBe('http://localhost:3100');
  });
});
