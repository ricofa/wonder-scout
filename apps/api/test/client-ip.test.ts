import { describe, expect, it } from 'vitest';
import { normalizeAddress, parseTrustedProxies, resolveClientIp } from '../src/client-ip.js';

const NONE = parseTrustedProxies([]);
const PROXY = parseTrustedProxies(['198.51.100.10', '10.0.0.0/8', '2001:db8::/32']);

describe('client address resolution (no header trust by default)', () => {
  it('ignores X-Forwarded-For entirely when no proxy is trusted', () => {
    expect(resolveClientIp('192.0.2.44', '1.2.3.4', NONE)).toBe('192.0.2.44');
    expect(resolveClientIp('192.0.2.44', '1.2.3.4, 5.6.7.8', NONE)).toBe('192.0.2.44');
  });

  it('ignores X-Forwarded-For from a peer that is not a trusted proxy (spoofing attempt)', () => {
    expect(resolveClientIp('192.0.2.44', '203.0.113.9', PROXY)).toBe('192.0.2.44');
  });

  it('falls back to the socket peer when no peer address is known', () => {
    expect(resolveClientIp(undefined, undefined, NONE)).toBe('unknown');
  });
});

describe('client address resolution behind trusted proxies', () => {
  it('uses the rightmost untrusted hop, so a spoofed leftmost entry has no effect', () => {
    expect(resolveClientIp('198.51.100.10', '1.1.1.1, 203.0.113.9', PROXY)).toBe('203.0.113.9');
    expect(resolveClientIp('198.51.100.10', '9.9.9.9, 203.0.113.9', PROXY)).toBe('203.0.113.9');
  });

  it('skips trusted hops in the middle of the chain', () => {
    expect(resolveClientIp('10.1.2.3', '203.0.113.9, 10.4.4.4', PROXY)).toBe('203.0.113.9');
  });

  it('falls back to the peer when every hop is trusted', () => {
    expect(resolveClientIp('10.1.2.3', '10.4.4.4, 10.5.5.5', PROXY)).toBe('10.1.2.3');
  });

  it('falls back to the peer for malformed or over-long chains', () => {
    expect(resolveClientIp('198.51.100.10', 'not-an-ip', PROXY)).toBe('198.51.100.10');
    expect(resolveClientIp('198.51.100.10', '', PROXY)).toBe('198.51.100.10');
    const long = Array.from({ length: 11 }, (_, i) => `203.0.113.${i + 1}`).join(',');
    expect(resolveClientIp('198.51.100.10', long, PROXY)).toBe('198.51.100.10');
  });

  it('compares IPv4-mapped IPv6 peers as their IPv4 form', () => {
    expect(resolveClientIp('::ffff:198.51.100.10', '203.0.113.9', PROXY)).toBe('203.0.113.9');
    expect(normalizeAddress('::ffff:192.0.2.1')).toBe('192.0.2.1');
  });

  it('matches IPv6 proxy ranges', () => {
    expect(resolveClientIp('2001:db8::5', '2001:4860::1', PROXY)).toBe('2001:4860::1');
  });
});

describe('trusted proxy configuration', () => {
  it('rejects malformed entries instead of silently dropping them', () => {
    expect(() => parseTrustedProxies(['not-an-address'])).toThrow(/invalid trusted proxy address/);
    expect(() => parseTrustedProxies(['10.0.0.0/33'])).toThrow(/invalid trusted proxy prefix/);
    expect(() => parseTrustedProxies(['10.0.0.0/8/8'])).toThrow(/invalid trusted proxy entry/);
  });

  it('counts configured entries', () => {
    expect(parseTrustedProxies(['198.51.100.10', '10.0.0.0/8']).size).toBe(2);
    expect(NONE.size).toBe(0);
  });
});
