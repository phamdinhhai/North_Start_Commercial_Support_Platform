import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ModelProviderError } from '../../ports/model-provider';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export type ModelProviderEgressMode = 'openai_compatible' | 'test_double';

/**
 * SSRF-safe base URL validator:
 * - `test_double`: loopback hosts only (`127.0.0.1`, `localhost`, `[::1]`).
 * - `openai_compatible`: HTTPS only + explicit non-empty hostname allowlist (zero IP literals/internal hosts).
 */
export function validateModelBaseUrl(
  rawUrl: string,
  mode: ModelProviderEgressMode,
  allowedHttpsHosts: readonly string[] = [],
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ModelProviderError('PROVIDER_UNAVAILABLE', 400, 'Invalid model provider base URL');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new ModelProviderError('FORBIDDEN', 403, 'Model base URL must not contain credentials, query, or fragment');
  }
  const host = parsed.hostname.toLowerCase();
  if (mode === 'test_double') {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ModelProviderError('FORBIDDEN', 403, 'Test double model URL must use http or https');
    }
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new ModelProviderError('FORBIDDEN', 403, 'Test double mode restricts model URL to loopback only');
    }
    return parsed;
  }
  if (parsed.protocol !== 'https:') {
    throw new ModelProviderError('FORBIDDEN', 403, 'External OpenAI-compatible provider requires HTTPS');
  }
  if (
    LOOPBACK_HOSTS.has(host) ||
    IPV4_RE.test(host) ||
    host.includes(':') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new ModelProviderError('FORBIDDEN', 403, 'External model host violates SSRF boundary');
  }
  const allowlist = new Set(
    allowedHttpsHosts.map((item) => item.trim().toLowerCase()).filter((item) => item.length > 0),
  );
  if (allowlist.size === 0 || !allowlist.has(host)) {
    throw new ModelProviderError('FORBIDDEN', 403, 'Model provider host is not in the explicit HTTPS allowlist');
  }
  return parsed;
}

export type DnsLookupAllFn = (
  hostname: string,
) => Promise<ReadonlyArray<{ readonly address: string; readonly family: number }>>;

const DEFAULT_DNS_LOOKUP: DnsLookupAllFn = (hostname) =>
  dnsLookup(hostname, { all: true, verbatim: true });

function isPrivateOrDisallowedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((octet) => Number.parseInt(octet, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function isDisallowedExternalIp(address: string): boolean {
  const ip = address.trim().toLowerCase();
  const kind = isIP(ip);
  if (kind === 4) {
    return isPrivateOrDisallowedIpv4(ip);
  }
  if (kind === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
      return isPrivateOrDisallowedIpv4(ip.slice('::ffff:'.length));
    }
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // link-local fe80::/10
    }
    if (ip.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

/**
 * DNS-rebinding & SSRF defense for external OpenAI-compatible endpoints (AIA-02 / AIP-01).
 * Rejects any resolved loopback, private RFC1918, link-local, metadata, or ULA IP before dispatch.
 */
export async function assertSafeResolvedModelHost(
  hostname: string,
  mode: 'openai_compatible' | 'test_double',
  lookupImpl: DnsLookupAllFn = DEFAULT_DNS_LOOKUP,
): Promise<void> {
  if (mode === 'test_double') return;
  let records: ReadonlyArray<{ readonly address: string; readonly family: number }>;
  try {
    records = await lookupImpl(hostname);
  } catch {
    throw new ModelProviderError('PROVIDER_UNAVAILABLE', 502, 'Model provider host DNS resolution failed');
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new ModelProviderError('FORBIDDEN', 403, 'Model provider host resolved no addresses');
  }
  for (const record of records) {
    if (isDisallowedExternalIp(record.address)) {
      throw new ModelProviderError(
        'FORBIDDEN',
        403,
        'Model provider host resolved to a disallowed private, loopback, or metadata IP address',
      );
    }
  }
}

/**
 * Deterministic circuit breaker for ModelProvider egress (AIA-02 / AIP-02).
 * Opens after `failureThreshold` consecutive transport/timeout failures for `cooldownMs`.
 */
export class ModelCircuitBreaker {
  private consecutiveFailures = 0;
  private openUntilMs = 0;

  constructor(
    private readonly failureThreshold = 3,
    private readonly cooldownMs = 30_000,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  assertClosed(): void {
    const now = this.clock();
    if (this.openUntilMs > now) {
      throw new ModelProviderError(
        'PROVIDER_UNAVAILABLE',
        503,
        'Model provider circuit breaker is open; degrading to deterministic rules',
      );
    }
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openUntilMs = 0;
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.openUntilMs = this.clock() + this.cooldownMs;
    }
  }

  isOpen(): boolean {
    return this.openUntilMs > this.clock();
  }
}
