import { BlockList, isIP } from 'node:net';

/**
 * Internal header that carries the resolved client address into Better Auth. Better Auth reads only this header for rate
 * limiting, so a client-supplied value of it is always overwritten before the request reaches the auth handler.
 */
export const CLIENT_IP_HEADER = 'x-wonderscout-client-ip';

/** Upper bound on the forwarded chain we inspect. Longer chains are treated as untrusted and ignored. */
const MAX_FORWARDED_HOPS = 10;

export interface TrustedProxies {
  /** Returns true when the address belongs to a configured proxy hop. */
  contains(address: string): boolean;
  readonly size: number;
}

/**
 * Parses `API_TRUSTED_PROXIES` (comma-separated IPv4/IPv6 addresses or CIDR ranges). An empty setting trusts no proxy, so
 * `X-Forwarded-For` is never honoured. Invalid entries fail startup instead of being silently dropped.
 */
export function parseTrustedProxies(raw: readonly string[]): TrustedProxies {
  const list = new BlockList();
  let size = 0;
  for (const entry of raw) {
    const [address, prefixText, ...rest] = entry.split('/');
    if (address === undefined || rest.length > 0) throw new Error(`invalid trusted proxy entry: ${entry}`);
    const family = isIP(address);
    if (family === 0) throw new Error(`invalid trusted proxy address: ${entry}`);
    const type = family === 4 ? 'ipv4' : 'ipv6';
    const maxPrefix = family === 4 ? 32 : 128;
    const prefix = prefixText === undefined ? maxPrefix : Number(prefixText);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix) {
      throw new Error(`invalid trusted proxy prefix: ${entry}`);
    }
    list.addSubnet(address, prefix, type);
    size += 1;
  }
  return {
    size,
    contains: (address) => {
      const normalized = normalizeAddress(address);
      const family = isIP(normalized);
      if (family === 0) return false;
      return list.check(normalized, family === 4 ? 'ipv4' : 'ipv6');
    },
  };
}

/** IPv4-mapped IPv6 (`::ffff:203.0.113.5`) is the same client as its IPv4 form, so compare on the IPv4 form. */
export function normalizeAddress(address: string): string {
  const trimmed = address.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(trimmed);
  return mapped?.[1] ?? trimmed;
}

/**
 * Resolves the client address used for rate limiting.
 *
 * - The socket peer is the default. A header never changes it unless the peer is a trusted proxy.
 * - When the peer is a trusted proxy, `X-Forwarded-For` is walked from the right, skipping trusted hops. The first
 *   untrusted address is the client. The leftmost entry is client-controlled, so it is never used directly.
 * - Malformed or over-long chains fall back to the peer address.
 */
export function resolveClientIp(
  peer: string | undefined,
  forwardedFor: string | undefined,
  trusted: TrustedProxies,
): string {
  const peerAddress = normalizeAddress(peer ?? 'unknown');
  if (forwardedFor === undefined || trusted.size === 0 || !trusted.contains(peerAddress)) return peerAddress;

  const hops = forwardedFor
    .split(',')
    .map((hop) => normalizeAddress(hop))
    .filter((hop) => hop.length > 0);
  if (hops.length === 0 || hops.length > MAX_FORWARDED_HOPS) return peerAddress;
  if (hops.some((hop) => isIP(hop) === 0)) return peerAddress;

  for (let i = hops.length - 1; i >= 0; i -= 1) {
    const hop = hops[i];
    if (hop === undefined) return peerAddress;
    if (!trusted.contains(hop)) return hop;
  }
  return peerAddress;
}
