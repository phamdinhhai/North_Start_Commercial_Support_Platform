import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { lookup as dnsLookupDefault } from 'node:dns/promises';

export class MediaTransportError extends Error {
  constructor(readonly code: string, readonly status: number, message?: string) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'MediaTransportError';
  }
}

export const ALLOWED_MEDIA_HOST_SUFFIXES = [
  '.pages.fm', 'pages.fm', '.pancake.vn', 'pancake.vn', '.fbcdn.net', '.fbsbx.com',
  '.cdninstagram.com', '.tiktokcdn.com', '.tiktokcdn-us.com', '.tiktokv.com', '.byteoversea.com', '.ibytedtos.com',
] as const;

const FORBIDDEN_HOSTNAMES = new Set(['localhost', 'metadata.google.internal', 'metadata.goog']);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/** Rejects IPv4 private/reserved, IPv6 loopback/link-local/ULA/multicast, and IPv4-mapped IPv6 (::ffff:...). */
export function isPrivateOrReservedIp(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  const family = isIP(trimmed);
  if (family === 4) return isPrivateIpv4(trimmed);
  if (family === 6) {
    if (trimmed === '::' || trimmed === '::1') return true;
    if (trimmed.startsWith('fe8') || trimmed.startsWith('fe9') || trimmed.startsWith('fea') || trimmed.startsWith('feb')) return true;
    if (trimmed.startsWith('fc') || trimmed.startsWith('fd') || trimmed.startsWith('ff')) return true;
    const v4MappedDotted = trimmed.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
    if (v4MappedDotted) return isPrivateIpv4(v4MappedDotted[1]!);
    const v4MappedHex = trimmed.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1]!, 16);
      const lo = parseInt(v4MappedHex[2]!, 16);
      return isPrivateIpv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
    }
    return false;
  }
  return true;
}

export function validateSsrfSafeMediaUrl(
  rawUrl: string,
  options: { readonly allowLoopbackForSynthetic?: boolean; readonly resolvedIp?: string | null } = {},
): string {
  let parsed: URL;
  try { parsed = new URL(rawUrl.trim()); } catch { throw new MediaTransportError('URL_MALFORMED', 400); }
  if (parsed.username || parsed.password) throw new MediaTransportError('URL_CREDENTIALS_FORBIDDEN', 400);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (options.allowLoopbackForSynthetic && parsed.protocol === 'http:' && host === '127.0.0.1') {
    return parsed.toString();
  }
  if (parsed.protocol !== 'https:') throw new MediaTransportError('PROTOCOL_NOT_HTTPS', 400);
  if (parsed.port && parsed.port !== '443') throw new MediaTransportError('NON_STANDARD_PORT_FORBIDDEN', 400);
  if (FORBIDDEN_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new MediaTransportError('SSRF_PRIVATE_HOST_BLOCKED', 400);
  }
  if (isIP(host) !== 0 && isPrivateOrReservedIp(host)) {
    throw new MediaTransportError('SSRF_PRIVATE_HOST_BLOCKED', 400);
  }
  if (options.resolvedIp && isPrivateOrReservedIp(options.resolvedIp)) {
    throw new MediaTransportError('SSRF_DNS_REBIND_PRIVATE_IP_BLOCKED', 400);
  }
  const allowed = ALLOWED_MEDIA_HOST_SUFFIXES.some((s) => (s.startsWith('.') ? host.endsWith(s) : host === s));
  if (!allowed) throw new MediaTransportError('UNTRUSTED_MEDIA_HOST', 400);
  return parsed.toString();
}

export type SafeMediaFetcher = (
  url: string,
  init: {
    readonly redirect: 'manual';
    readonly signal?: AbortSignal;
    readonly pinnedIp?: { readonly address: string; readonly family: 4 | 6 } | null;
  },
) => Promise<{
  readonly status: number;
  readonly headers: { readonly get: (name: string) => string | null };
  readonly body?: { readonly getReader: () => { readonly read: () => Promise<{ readonly done: boolean; readonly value?: Uint8Array }>; readonly cancel: () => Promise<void> } } | null;
  readonly arrayBuffer?: () => Promise<ArrayBuffer>;
}>;

export type MediaDnsLookup = (hostname: string) => Promise<readonly { readonly address: string; readonly family?: number }[]>;

/**
 * Production Node http/https transport that binds the TCP socket DIRECTLY to the pre-validated IP
 * via custom lookup callback — eliminating TOCTOU DNS rebinding while preserving TLS SNI hostname verification!
 */
export function createPinnedIpMediaFetcher(options: { readonly timeoutMs?: number } = {}): SafeMediaFetcher {
  return async (url, init) => {
    const parsed = new URL(url);
    const mod = parsed.protocol === 'https:' ? https : http;
    const pinned = init.pinnedIp;

    return new Promise((resolve, reject) => {
      const customLookup = pinned
        ? (_host: string, opts: unknown, cb: (err: NodeJS.ErrnoException | null, addr: unknown, family?: number) => void) => {
            const wantAll = Boolean(opts && typeof opts === 'object' && (opts as { all?: boolean }).all);
            if (wantAll) {
              cb(null, [{ address: pinned.address, family: pinned.family }]);
            } else {
              cb(null, pinned.address, pinned.family);
            }
          }
        : undefined;

      const req = mod.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method: 'GET',
          headers: { Host: parsed.host, 'User-Agent': 'NorthStart-MediaFetcher/1.0' },
          lookup: customLookup as never,
          servername: parsed.protocol === 'https:' ? parsed.hostname : undefined,
          timeout: Math.max(500, options.timeoutMs ?? 15_000),
        },
        (res) => {
          const chunks: Buffer[] = [];
          const waiters: Array<() => void> = [];
          let ended = false;
          let streamErr: Error | null = null;

          res.on('data', (chunk: Buffer) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            while (waiters.length) waiters.shift()?.();
          });
          res.on('end', () => { ended = true; while (waiters.length) waiters.shift()?.(); });
          res.on('error', (err) => { streamErr = err; ended = true; while (waiters.length) waiters.shift()?.(); });

          resolve({
            status: res.statusCode ?? 0,
            headers: {
              get: (name: string) => {
                const v = res.headers[name.toLowerCase()];
                return Array.isArray(v) ? v.join(', ') : (v ?? null);
              },
            },
            body: {
              getReader: () => ({
                read: async () => {
                  while (chunks.length === 0 && !ended) {
                    await new Promise<void>((r) => waiters.push(r));
                  }
                  if (chunks.length > 0) return { done: false, value: chunks.shift()! };
                  if (streamErr) throw streamErr;
                  return { done: true };
                },
                cancel: async () => { req.destroy(); res.destroy(); ended = true; },
              }),
            },
          });
        },
      );

      const onAbort = () => { req.destroy(new MediaTransportError('MEDIA_FETCH_ABORTED', 504)); };
      if (init.signal) {
        if (init.signal.aborted) return onAbort();
        init.signal.addEventListener('abort', onAbort, { once: true });
      }
      req.on('timeout', () => { req.destroy(new MediaTransportError('MEDIA_FETCH_TIMEOUT', 504)); });
      req.on('error', (err) => reject(err instanceof MediaTransportError ? err : new MediaTransportError('UPSTREAM_MEDIA_ERROR', 502, err.message)));
      req.end();
    });
  };
}

/**
 * Production Redirect-Aware, Pinned-IP DNS-Rebind-Safe, Streaming Byte-Bounded Media Fetcher.
 * Resolves and validates ALL DNS records on EVERY redirect hop, pins the validated IP into the
 * transport socket lookup, and aborts incrementally before buffering if maxBytes or jobBudget is exceeded.
 */
export async function fetchMediaWithRedirectGuard(
  initialUrl: string,
  fetcher: SafeMediaFetcher,
  options: {
    readonly maxBytes: number;
    readonly maxRedirects?: number;
    readonly timeoutMs?: number;
    readonly allowLoopbackForSynthetic?: boolean;
    readonly dnsLookup?: MediaDnsLookup;
    readonly jobBudget?: { remainingBytes: number; remainingRequests?: number };
  },
): Promise<{
  readonly bytes: Buffer;
  readonly declaredMime: string | null;
  readonly finalUrl: string;
  readonly pinnedIp: string | null;
}> {
  const resolveAndPin = async (raw: string): Promise<{ url: string; pinnedIp: { address: string; family: 4 | 6 } | null }> => {
    const validated = validateSsrfSafeMediaUrl(raw, { allowLoopbackForSynthetic: options.allowLoopbackForSynthetic });
    const parsed = new URL(validated);
    if (options.allowLoopbackForSynthetic && parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1') {
      return { url: validated, pinnedIp: { address: '127.0.0.1', family: 4 } };
    }
    const lookupFn: MediaDnsLookup = options.dnsLookup ?? ((h) => dnsLookupDefault(h, { all: true }));
    const records = await lookupFn(parsed.hostname).catch(() => {
      throw new MediaTransportError('SSRF_DNS_RESOLUTION_FAILED', 400);
    });
    if (!records.length) throw new MediaTransportError('SSRF_DNS_RESOLUTION_FAILED', 400);
    for (const rec of records) {
      validateSsrfSafeMediaUrl(validated, { resolvedIp: rec.address });
    }
    const first = records[0]!;
    const fam = isIP(first.address);
    if (fam !== 4 && fam !== 6) throw new MediaTransportError('SSRF_DNS_RESOLUTION_FAILED', 400);
    return { url: validated, pinnedIp: { address: first.address, family: fam } };
  };

  let current = await resolveAndPin(initialUrl);
  const maxRedirects = options.maxRedirects ?? 3;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, options.timeoutMs ?? 15_000));

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (options.jobBudget?.remainingRequests !== undefined) {
        if (options.jobBudget.remainingRequests <= 0) throw new MediaTransportError('MEDIA_REQUEST_BUDGET_EXHAUSTED', 429);
        options.jobBudget.remainingRequests -= 1;
      }
      const res = await fetcher(current.url, { redirect: 'manual', signal: controller.signal, pinnedIp: current.pinnedIp });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || hop === maxRedirects) throw new MediaTransportError('SSRF_REDIRECT_BLOCKED', 400);
        current = await resolveAndPin(new URL(loc, current.url).toString());
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        throw new MediaTransportError(res.status === 404 || res.status === 410 ? 'UPSTREAM_MEDIA_EXPIRED' : 'UPSTREAM_MEDIA_ERROR', 502);
      }
      const contentLength = Number(res.headers.get('content-length') ?? 'NaN');
      const effectiveCap = options.jobBudget ? Math.min(options.maxBytes, options.jobBudget.remainingBytes) : options.maxBytes;
      if (effectiveCap <= 0 || (Number.isFinite(contentLength) && contentLength > effectiveCap)) {
        throw new MediaTransportError('MEDIA_SIZE_EXCEEDED', 413);
      }

      let buf: Buffer;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks: Buffer[] = [];
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > effectiveCap) {
            await reader.cancel().catch(() => undefined);
            throw new MediaTransportError('MEDIA_SIZE_EXCEEDED', 413);
          }
          chunks.push(Buffer.from(value));
        }
        buf = Buffer.concat(chunks, total);
      } else if (res.arrayBuffer) {
        buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > effectiveCap) throw new MediaTransportError('MEDIA_SIZE_EXCEEDED', 413);
      } else {
        throw new MediaTransportError('UPSTREAM_MEDIA_ERROR', 502);
      }
      if (options.jobBudget) options.jobBudget.remainingBytes = Math.max(0, options.jobBudget.remainingBytes - buf.byteLength);
      const declaredMime = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? null;
      return { bytes: buf, declaredMime, finalUrl: current.url, pinnedIp: current.pinnedIp?.address ?? null };
    }
    throw new MediaTransportError('SSRF_REDIRECT_BLOCKED', 400);
  } finally {
    clearTimeout(timer);
  }
}
