import { createHash, randomUUID } from 'node:crypto';
import { lookup as dnsLookupDefault } from 'node:dns/promises';
import type { AuthContext, AuthRole } from '../../ports/auth';
import type { PostgresService } from '../postgres/postgres.service';

export type PgMediaDomain = 'avatar' | 'conversation_attachment' | 'ad_creative' | 'knowledge_asset';
export type PgMediaStorageMode = 'reference_only' | 'temporary_cache' | 'durable_storage';
export type PgMediaState = 'available' | 'reference_only' | 'expired' | 'unavailable' | 'unsupported' | 'revoked';

export interface PgMediaAssetRecord {
  readonly assetId: string;
  readonly workspaceId: string;
  readonly domain: PgMediaDomain;
  readonly storageMode: PgMediaStorageMode;
  readonly state: PgMediaState;
  readonly provider: string;
  readonly sourceObjectRef: string;
  readonly sourceUrl: string | null;
  readonly redactedSourceUrl: string | null;
  readonly mimeType: string | null;
  readonly detectedMimeType: string | null;
  readonly sizeBytes: number | null;
  readonly sha256: string | null;
  readonly thumbnailAssetId: string | null;
  readonly retentionExpiresAt: string | null;
  readonly ownerLeadId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revokedAt: string | null;
}

export class PgMediaAssetError extends Error {
  constructor(readonly code: string, readonly status: number, message?: string) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'PgMediaAssetError';
  }
}

const ALLOWED_ROLES: ReadonlySet<AuthRole> = new Set(['admin', 'manager', 'sales', 'viewer']);
const ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'video/mp4', 'video/webm', 'audio/mpeg', 'audio/ogg', 'audio/wav',
  'application/pdf', 'text/plain', 'text/csv',
]);
const ALLOWED_HOST_SUFFIXES = [
  '.pages.fm', 'pages.fm', '.pancake.vn', '.fbcdn.net', '.fbsbx.com',
  '.cdninstagram.com', '.tiktokcdn.com', '.tiktokcdn-us.com', '.tiktokv.com', '.byteoversea.com',
];
const PRIVATE_IP_RE =
  /^(?:localhost|.*\.localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[::1\]|::1|\[fe80:.*\]|fc[0-9a-f]{2}:|fd[0-9a-f]{2}:|metadata\.google\.internal)$/i;

/** Magic-byte MIME verification against actual binary content (prevents Content-Type spoofing). */
export function detectMimeTypeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'application/pdf';
  if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'video/mp4';
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return 'audio/ogg';
  if (bytes.length >= 3 && ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] === 0xfb || bytes[1] === 0xf3)))) return 'audio/mpeg';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45) return 'audio/wav';
  const headText = Buffer.from(bytes.slice(0, 64)).toString('utf8').trimStart().toLowerCase();
  if (headText.startsWith('<!doctype') || headText.startsWith('<html') || headText.startsWith('<script') || headText.startsWith('<svg')) {
    return 'text/html';
  }
  return null;
}

export function redactUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}${u.search ? '?[REDACTED]' : ''}`;
  } catch {
    return '[INVALID_URL]';
  }
}

export function validateSsrfSafeMediaUrl(
  rawUrl: string,
  options: { readonly allowLoopbackForSynthetic?: boolean; readonly resolvedIp?: string | null } = {},
): string {
  let parsed: URL;
  try { parsed = new URL(rawUrl.trim()); } catch { throw new PgMediaAssetError('URL_MALFORMED', 400); }
  if (parsed.username || parsed.password) throw new PgMediaAssetError('URL_CREDENTIALS_FORBIDDEN', 400);
  const host = parsed.hostname.toLowerCase();

  if (options.allowLoopbackForSynthetic && parsed.protocol === 'http:' && host === '127.0.0.1') {
    return parsed.toString();
  }
  if (parsed.protocol !== 'https:') throw new PgMediaAssetError('PROTOCOL_NOT_HTTPS', 400);
  if (parsed.port && parsed.port !== '443') throw new PgMediaAssetError('NON_STANDARD_PORT_FORBIDDEN', 400);
  if (PRIVATE_IP_RE.test(host)) throw new PgMediaAssetError('SSRF_PRIVATE_HOST_BLOCKED', 400);
  if (options.resolvedIp && PRIVATE_IP_RE.test(options.resolvedIp.trim())) {
    throw new PgMediaAssetError('SSRF_DNS_REBIND_PRIVATE_IP_BLOCKED', 400);
  }
  const allowed = ALLOWED_HOST_SUFFIXES.some((s) => (s.startsWith('.') ? host.endsWith(s) : host === s));
  if (!allowed) throw new PgMediaAssetError('UNTRUSTED_MEDIA_HOST', 400);
  return parsed.toString();
}

export type SafeMediaFetcher = (
  url: string,
  init: { readonly redirect: 'manual'; readonly signal?: AbortSignal },
) => Promise<{
  readonly status: number;
  readonly headers: { readonly get: (name: string) => string | null };
  readonly body?: { readonly getReader: () => { readonly read: () => Promise<{ readonly done: boolean; readonly value?: Uint8Array }>; readonly cancel: () => Promise<void> } } | null;
  readonly arrayBuffer?: () => Promise<ArrayBuffer>;
}>;

export type MediaDnsLookup = (hostname: string) => Promise<readonly { readonly address: string }[]>;

/**
 * AG-05 Production-Hardened Redirect-Aware, DNS/IP-Checked, Streaming Byte-Bounded Media Fetcher.
 * Validates host & resolved IPs on EVERY redirect hop, enforces AbortController timeout,
 * and aborts incrementally BEFORE buffering full response in RAM if maxBytes or job budget is exceeded!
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
    readonly jobBudget?: { remainingBytes: number };
  },
): Promise<{ readonly bytes: Buffer; readonly declaredMime: string | null; readonly finalUrl: string }> {
  const resolveHost = async (raw: string): Promise<string> => {
    const validated = validateSsrfSafeMediaUrl(raw, { allowLoopbackForSynthetic: options.allowLoopbackForSynthetic });
    const parsed = new URL(validated);
    if (!(options.allowLoopbackForSynthetic && parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1')) {
      const lookupFn: MediaDnsLookup = options.dnsLookup ?? ((h) => dnsLookupDefault(h, { all: true }));
      const records = await lookupFn(parsed.hostname).catch(() => {
        throw new PgMediaAssetError('SSRF_DNS_RESOLUTION_FAILED', 400);
      });
      if (!records.length) throw new PgMediaAssetError('SSRF_DNS_RESOLUTION_FAILED', 400);
      for (const rec of records) {
        validateSsrfSafeMediaUrl(validated, { resolvedIp: rec.address });
      }
    }
    return validated;
  };

  let currentUrl = await resolveHost(initialUrl);
  const maxRedirects = options.maxRedirects ?? 3;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, options.timeoutMs ?? 15_000));

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const res = await fetcher(currentUrl, { redirect: 'manual', signal: controller.signal });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || hop === maxRedirects) throw new PgMediaAssetError('SSRF_REDIRECT_BLOCKED', 400);
        currentUrl = await resolveHost(new URL(loc, currentUrl).toString());
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        throw new PgMediaAssetError(res.status === 404 || res.status === 410 ? 'UPSTREAM_MEDIA_EXPIRED' : 'UPSTREAM_MEDIA_ERROR', 502);
      }
      const contentLength = Number(res.headers.get('content-length') ?? 'NaN');
      const effectiveCap = options.jobBudget ? Math.min(options.maxBytes, options.jobBudget.remainingBytes) : options.maxBytes;
      if (Number.isFinite(contentLength) && contentLength > effectiveCap) {
        throw new PgMediaAssetError('MEDIA_SIZE_EXCEEDED', 413);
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
            throw new PgMediaAssetError('MEDIA_SIZE_EXCEEDED', 413);
          }
          chunks.push(Buffer.from(value));
        }
        buf = Buffer.concat(chunks, total);
      } else if (res.arrayBuffer) {
        buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > effectiveCap) throw new PgMediaAssetError('MEDIA_SIZE_EXCEEDED', 413);
      } else {
        throw new PgMediaAssetError('UPSTREAM_MEDIA_ERROR', 502);
      }
      if (options.jobBudget) options.jobBudget.remainingBytes = Math.max(0, options.jobBudget.remainingBytes - buf.byteLength);
      const declaredMime = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? null;
      return { bytes: buf, declaredMime, finalUrl: currentUrl };
    }
    throw new PgMediaAssetError('SSRF_REDIRECT_BLOCKED', 400);
  } finally {
    clearTimeout(timer);
  }
}

interface MediaRow {
  asset_id: string; workspace_id: string; domain: PgMediaDomain; storage_mode: PgMediaStorageMode;
  state: PgMediaState; provider: string; source_object_ref: string; source_url: string | null;
  redacted_source_url: string | null; mime_type: string | null; detected_mime_type: string | null;
  size_bytes: number | null; sha256: string | null; thumbnail_asset_id: string | null;
  cached_content_b64: string | null; retention_expires_at: Date | string | null;
  owner_lead_id: string | null; created_at: Date | string; updated_at: Date | string;
  revoked_at: Date | string | null;
}

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

function mapMedia(r: MediaRow): PgMediaAssetRecord {
  return Object.freeze({
    assetId: r.asset_id, workspaceId: r.workspace_id, domain: r.domain, storageMode: r.storage_mode,
    state: r.state, provider: r.provider, sourceObjectRef: r.source_object_ref, sourceUrl: r.source_url,
    redactedSourceUrl: r.redacted_source_url, mimeType: r.mime_type, detectedMimeType: r.detected_mime_type,
    sizeBytes: r.size_bytes, sha256: r.sha256, thumbnailAssetId: r.thumbnail_asset_id,
    retentionExpiresAt: iso(r.retention_expires_at), ownerLeadId: r.owner_lead_id,
    createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!, revokedAt: iso(r.revoked_at),
  });
}

function requireActor(actor: AuthContext | null): AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) throw new PgMediaAssetError('UNAUTHORIZED', 401);
  if (actor.isDemo || !ALLOWED_ROLES.has(actor.role)) throw new PgMediaAssetError('FORBIDDEN', 403);
  return actor;
}

/**
 * §9 Persistent PostgreSQL Media Asset Store.
 * Supports durable records, magic-byte MIME validation, DNS/IP & redirect-aware SSRF controls,
 * authorized byte streaming, thumbnails, expired URL refresh, revocation, and retention expiry.
 */
export class PgMediaAssetStore {
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
    private readonly maxBytes = 10 * 1024 * 1024,
  ) {}

  async registerOrFetch(
    actor: AuthContext | null,
    input: {
      readonly domain: PgMediaDomain;
      readonly storageMode: PgMediaStorageMode;
      readonly provider: string;
      readonly sourceObjectRef: string;
      readonly sourceUrl?: string | null;
      readonly mimeType?: string | null;
      readonly contentBytes?: Buffer | null;
      readonly fetcher?: SafeMediaFetcher;
      readonly dnsLookup?: MediaDnsLookup;
      readonly allowLoopbackForSynthetic?: boolean;
      readonly ttlSeconds?: number;
      readonly ownerLeadId?: string | null;
      readonly thumbnailAssetId?: string | null;
    },
  ): Promise<PgMediaAssetRecord> {
    const auth = requireActor(actor);
    let normalizedUrl: string | null = null;
    let bytes: Buffer | null = input.contentBytes ?? null;
    let declaredMime = input.mimeType?.trim().toLowerCase() ?? null;

    if (input.sourceUrl) {
      normalizedUrl = validateSsrfSafeMediaUrl(input.sourceUrl, { allowLoopbackForSynthetic: input.allowLoopbackForSynthetic });
      if (!bytes && input.storageMode !== 'reference_only' && input.fetcher) {
        const fetched = await fetchMediaWithRedirectGuard(normalizedUrl, input.fetcher, {
          maxBytes: this.maxBytes,
          allowLoopbackForSynthetic: input.allowLoopbackForSynthetic,
          dnsLookup: input.dnsLookup,
        });
        bytes = fetched.bytes;
        declaredMime = declaredMime ?? fetched.declaredMime;
      }
    }

    if (bytes && bytes.byteLength > this.maxBytes) {
      throw new PgMediaAssetError('MEDIA_SIZE_EXCEEDED', 413);
    }

    const detectedMime = bytes ? detectMimeTypeFromBytes(bytes) : null;
    if (detectedMime && !ALLOWED_MIME_TYPES.has(detectedMime)) {
      throw new PgMediaAssetError('MIME_MAGIC_BYTES_FORBIDDEN', 415, `Detected unsafe content type: ${detectedMime}`);
    }
    if (declaredMime && !ALLOWED_MIME_TYPES.has(declaredMime)) {
      throw new PgMediaAssetError('UNSUPPORTED_MIME_TYPE', 415, `Unsupported MIME: ${declaredMime}`);
    }
    if (declaredMime && detectedMime && declaredMime !== detectedMime) {
      throw new PgMediaAssetError('MIME_MAGIC_BYTES_MISMATCH', 415, `Declared ${declaredMime} != actual ${detectedMime}`);
    }

    const effectiveMime = detectedMime ?? declaredMime;
    const sha256 = bytes ? createHash('sha256').update(bytes).digest('hex') : null;
    const state: PgMediaState =
      input.storageMode === 'reference_only'
        ? normalizedUrl ? 'reference_only' : 'unavailable'
        : bytes ? 'available' : normalizedUrl ? 'reference_only' : 'unavailable';

    const ts = this.now();
    const retentionExpiresAt =
      input.storageMode === 'temporary_cache'
        ? new Date(ts.getTime() + Math.min(Math.max(60, input.ttlSeconds ?? 3600), 7 * 86_400) * 1000).toISOString()
        : null;
    const cachedB64 = bytes && input.storageMode !== 'reference_only' ? bytes.toString('base64') : null;

    const row = (await this.db.query<MediaRow>(
      `INSERT INTO media_asset_record (
         asset_id, workspace_id, domain, storage_mode, state, provider, source_object_ref,
         source_url, redacted_source_url, mime_type, detected_mime_type, size_bytes, sha256,
         thumbnail_asset_id, cached_content_b64, retention_expires_at, owner_lead_id, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18) RETURNING *`,
      [
        randomUUID(), auth.workspaceId, input.domain, input.storageMode, state, input.provider.trim(),
        input.sourceObjectRef.trim(), normalizedUrl, redactUrl(normalizedUrl), effectiveMime, detectedMime,
        bytes ? bytes.byteLength : null, sha256, input.thumbnailAssetId ?? null, cachedB64,
        retentionExpiresAt, input.ownerLeadId ?? null, ts.toISOString(),
      ],
    )).rows[0]!;
    return mapMedia(row);
  }

  async streamAuthorized(
    actor: AuthContext | null,
    assetId: string,
    options: { readonly authorizedLeadIds?: readonly string[]; readonly authorizedSourceRefs?: readonly string[] } = {},
  ): Promise<{ readonly record: PgMediaAssetRecord; readonly bytes: Buffer | null }> {
    const auth = requireActor(actor);
    const row = (await this.db.query<MediaRow>(
      `SELECT * FROM media_asset_record WHERE workspace_id=$1 AND asset_id=$2`,
      [auth.workspaceId, assetId],
    )).rows[0];
    if (!row) throw new PgMediaAssetError('MEDIA_NOT_FOUND', 404);
    const isPrivileged = auth.role === 'admin' || auth.role === 'manager';
    if (!isPrivileged) {
      const leadAllowed = row.owner_lead_id !== null && Boolean(options.authorizedLeadIds?.includes(row.owner_lead_id));
      const sourceAllowed = row.owner_lead_id === null && Boolean(options.authorizedSourceRefs?.includes(row.source_object_ref));
      if (!leadAllowed && !sourceAllowed) throw new PgMediaAssetError('FORBIDDEN', 403);
    }
    if (row.state === 'revoked') throw new PgMediaAssetError('MEDIA_REVOKED', 410);
    if (row.retention_expires_at && new Date(row.retention_expires_at).getTime() <= this.now().getTime()) {
      await this.db.query(
        `UPDATE media_asset_record SET state='expired', source_url=NULL, cached_content_b64=NULL, updated_at=$3 WHERE workspace_id=$1 AND asset_id=$2`,
        [auth.workspaceId, assetId, this.now().toISOString()],
      );
      throw new PgMediaAssetError('MEDIA_EXPIRED', 410);
    }
    return {
      record: mapMedia(row),
      bytes: row.cached_content_b64 ? Buffer.from(row.cached_content_b64, 'base64') : null,
    };
  }

  async refreshExpiredUrl(actor: AuthContext | null, assetId: string, freshUrl: string, allowLoopbackForSynthetic = false): Promise<PgMediaAssetRecord> {
    const auth = requireActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') throw new PgMediaAssetError('FORBIDDEN', 403);
    const safeUrl = validateSsrfSafeMediaUrl(freshUrl, { allowLoopbackForSynthetic });
    const nowIso = this.now().toISOString();
    const res = await this.db.query<MediaRow>(
      `UPDATE media_asset_record
          SET source_url=$3, redacted_source_url=$4, state=CASE WHEN cached_content_b64 IS NOT NULL THEN 'available' ELSE 'reference_only' END,
              updated_at=$5
        WHERE workspace_id=$1 AND asset_id=$2 AND state <> 'revoked' RETURNING *`,
      [auth.workspaceId, assetId, safeUrl, redactUrl(safeUrl), nowIso],
    );
    if (!res.rows[0]) throw new PgMediaAssetError('MEDIA_NOT_FOUND_OR_REVOKED', 404);
    return mapMedia(res.rows[0]);
  }

  async revoke(actor: AuthContext | null, assetId: string): Promise<PgMediaAssetRecord> {
    const auth = requireActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') throw new PgMediaAssetError('FORBIDDEN', 403);
    const nowIso = this.now().toISOString();
    const res = await this.db.query<MediaRow>(
      `UPDATE media_asset_record
          SET state='revoked', source_url=NULL, cached_content_b64=NULL, revoked_at=$3, updated_at=$3
        WHERE workspace_id=$1 AND asset_id=$2 RETURNING *`,
      [auth.workspaceId, assetId, nowIso],
    );
    if (!res.rows[0]) throw new PgMediaAssetError('MEDIA_NOT_FOUND', 404);
    return mapMedia(res.rows[0]);
  }

  /** AG-05 Scheduled / Proactive TTL Purge: scrubs expired temporary_cache bytes WITHOUT waiting for user access! */
  async purgeExpiredTemporaryCache(workspaceId?: string): Promise<number> {
    const nowIso = this.now().toISOString();
    const res = workspaceId
      ? await this.db.query(
          `UPDATE media_asset_record
              SET state='expired', source_url=NULL, cached_content_b64=NULL, updated_at=$2
            WHERE workspace_id=$1 AND storage_mode='temporary_cache' AND state <> 'revoked'
              AND retention_expires_at IS NOT NULL AND retention_expires_at <= $2`,
          [workspaceId, nowIso],
        )
      : await this.db.query(
          `UPDATE media_asset_record
              SET state='expired', source_url=NULL, cached_content_b64=NULL, updated_at=$1
            WHERE storage_mode='temporary_cache' AND state <> 'revoked'
              AND retention_expires_at IS NOT NULL AND retention_expires_at <= $1`,
          [nowIso],
        );
    return res.rowCount ?? 0;
  }
}
