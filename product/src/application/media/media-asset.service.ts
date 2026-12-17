import { createHash, randomUUID } from 'node:crypto';
import type { AuthContext, AuthRole } from '../../ports/auth';

export type MediaAssetDomain = 'avatar' | 'conversation_attachment' | 'ad_creative' | 'knowledge_asset';
export type MediaStorageMode = 'reference_only' | 'temporary_cache' | 'durable_storage';
export type MediaAssetState = 'available' | 'reference_only' | 'expired' | 'unavailable' | 'unsupported' | 'revoked';

export interface MediaAssetRecord {
  readonly assetId: string;
  readonly workspaceId: string;
  readonly domain: MediaAssetDomain;
  readonly storageMode: MediaStorageMode;
  readonly state: MediaAssetState;
  readonly provider: string;
  readonly sourceObjectRef: string;
  readonly sourceUrl: string | null;
  readonly redactedSourceUrl: string | null;
  readonly mimeType: string | null;
  readonly sizeBytes: number | null;
  readonly sha256: string | null;
  readonly retentionExpiresAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revokedAt: string | null;
  readonly ownerLeadId: string | null;
}

export interface RegisterMediaAssetInput {
  readonly domain: MediaAssetDomain;
  readonly storageMode: MediaStorageMode;
  readonly provider: string;
  readonly sourceObjectRef: string;
  readonly sourceUrl?: string | null;
  readonly mimeType?: string | null;
  readonly sizeBytes?: number | null;
  readonly contentBytes?: Buffer | Uint8Array | null;
  readonly ttlSeconds?: number;
  readonly ownerLeadId?: string | null;
  readonly upstreamExpired?: boolean;
}

export interface MultimodalAssetInput {
  readonly assetId: string;
  readonly workspaceId: string;
  readonly domain: MediaAssetDomain;
  readonly state: MediaAssetState;
  readonly mimeType: string | null;
  readonly sha256: string | null;
  readonly redactedSourceUrl: string | null;
  readonly provenance: Readonly<{
    readonly provider: string;
    readonly sourceObjectRef: string;
    readonly storageMode: MediaStorageMode;
    readonly authorizedForActor: string;
  }>;
}

export class MediaAssetError extends Error {
  constructor(readonly code: string, readonly status: number, message?: string) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'MediaAssetError';
  }
}

const ALLOWED_ROLES: ReadonlySet<AuthRole> = new Set(['admin', 'manager', 'sales', 'viewer']);
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024; // 25 MB
const DEFAULT_TEMP_TTL_SECONDS = 3600;
const MAX_TEMP_TTL_SECONDS = 7 * 86_400;

const ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'video/mp4', 'video/quicktime', 'video/webm',
  'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/mp4',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain', 'text/csv',
]);

const ALLOWED_MEDIA_HOST_SUFFIXES: readonly string[] = [
  '.pages.fm', 'pages.fm', '.pancake.vn',
  '.fbcdn.net', '.fbsbx.com', '.cdninstagram.com',
  '.tiktokcdn.com', '.tiktokcdn-us.com', '.tiktokv.com', '.byteoversea.com',
  '.googleusercontent.com',
];

const PRIVATE_OR_METADATA_HOST_RE =
  /^(?:localhost|.*\.localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[::1\]|::1|\[fe80:.*\]|metadata\.google\.internal|metadata\.aws\.internal)$/i;

/**
 * Strips query parameters and fragments from media URLs so signed CDN tokens
 * (`?oh=`, `?oe=`, `?X-Amz-Signature=`, `?access_token=`) never leak into logs or audit trails.
 */
export function redactMediaUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}${parsed.search ? '?[REDACTED]' : ''}`;
  } catch {
    return '[INVALID_URL]';
  }
}

/**
 * Validates external media URLs against SSRF, private/metadata IPs, credential injection,
 * non-HTTPS protocols, and untrusted origins.
 */
export function validateExternalMediaUrl(
  rawUrl: string,
  extraAllowedHosts: readonly string[] = [],
): { readonly ok: true; readonly normalizedUrl: string } | { readonly ok: false; readonly reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return { ok: false, reason: 'URL_LENGTH_INVALID' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'URL_MALFORMED' };
  }
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'PROTOCOL_NOT_HTTPS' };
  if (parsed.username || parsed.password) return { ok: false, reason: 'URL_CREDENTIALS_FORBIDDEN' };
  if (parsed.port && parsed.port !== '443') return { ok: false, reason: 'NON_STANDARD_PORT_FORBIDDEN' };
  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_OR_METADATA_HOST_RE.test(host) || /^fc[0-9a-f]{2}:|^fd[0-9a-f]{2}:/i.test(host)) {
    return { ok: false, reason: 'SSRF_PRIVATE_OR_METADATA_HOST_BLOCKED' };
  }
  const allowlisted =
    ALLOWED_MEDIA_HOST_SUFFIXES.some((suffix) =>
      suffix.startsWith('.') ? host.endsWith(suffix) : host === suffix,
    ) || extraAllowedHosts.some((allowed) => host === allowed.toLowerCase());
  if (!allowlisted) return { ok: false, reason: 'UNTRUSTED_MEDIA_HOST' };
  return { ok: true, normalizedUrl: parsed.toString() };
}

/**
 * §6 / §16 Shared Media Asset Service (avatars, message attachments, ad creatives, knowledge assets).
 * Enforces workspace isolation, RBAC per access, SSRF defense, MIME/size validation, redacted logging,
 * bounded retention, revocation, and gated multimodal provenance.
 */
export class MediaAssetService {
  private readonly records = new Map<string, MediaAssetRecord>();
  private readonly auditLog: { readonly at: string; readonly workspaceId: string; readonly actorId: string; readonly event: string; readonly assetId: string; readonly redactedUrl: string | null }[] = [];

  constructor(
    private readonly now: () => Date = () => new Date(),
    private readonly extraAllowedHosts: readonly string[] = [],
    private readonly maxBytes = DEFAULT_MAX_BYTES,
  ) {}

  private requireActor(actor: AuthContext | null): AuthContext {
    if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new MediaAssetError('UNAUTHORIZED', 401, 'Authenticated context required');
    }
    if (actor.isDemo || !ALLOWED_ROLES.has(actor.role)) {
      throw new MediaAssetError('FORBIDDEN', 403, 'Actor is not permitted to access media assets');
    }
    return actor;
  }

  register(actor: AuthContext | null, input: RegisterMediaAssetInput): MediaAssetRecord {
    const auth = this.requireActor(actor);
    const mimeType = input.mimeType ? input.mimeType.trim().toLowerCase() : null;
    if (mimeType && !ALLOWED_MIME_TYPES.has(mimeType)) {
      throw new MediaAssetError('UNSUPPORTED_MIME_TYPE', 415, `Unsupported media MIME type: ${mimeType}`);
    }
    const sizeBytes = input.contentBytes ? input.contentBytes.byteLength : (input.sizeBytes ?? null);
    if (sizeBytes !== null && (!Number.isFinite(sizeBytes) || sizeBytes < 0 || sizeBytes > this.maxBytes)) {
      throw new MediaAssetError('MEDIA_SIZE_EXCEEDED', 413, `Media size exceeds limit (${this.maxBytes} bytes)`);
    }

    let normalizedUrl: string | null = null;
    let state: MediaAssetState;
    if (input.sourceUrl) {
      const checked = validateExternalMediaUrl(input.sourceUrl, this.extraAllowedHosts);
      if (!checked.ok) {
        throw new MediaAssetError(checked.reason, 400, `Blocked unsafe media URL: ${checked.reason}`);
      }
      normalizedUrl = checked.normalizedUrl;
    }

    const sha256 = input.contentBytes
      ? createHash('sha256').update(input.contentBytes).digest('hex')
      : null;

    if (input.upstreamExpired) {
      state = 'expired';
    } else if (input.storageMode === 'reference_only') {
      state = normalizedUrl ? 'reference_only' : 'unavailable';
    } else {
      state = sha256 ? 'available' : normalizedUrl ? 'reference_only' : 'unavailable';
    }

    const createdAt = this.now().toISOString();
    let retentionExpiresAt: string | null = null;
    if (input.storageMode === 'temporary_cache') {
      const ttl = Math.min(Math.max(60, Math.trunc(input.ttlSeconds ?? DEFAULT_TEMP_TTL_SECONDS)), MAX_TEMP_TTL_SECONDS);
      retentionExpiresAt = new Date(this.now().getTime() + ttl * 1000).toISOString();
    }

    const record: MediaAssetRecord = Object.freeze({
      assetId: randomUUID(),
      workspaceId: auth.workspaceId,
      domain: input.domain,
      storageMode: input.storageMode,
      state,
      provider: input.provider.trim(),
      sourceObjectRef: input.sourceObjectRef.trim(),
      sourceUrl: normalizedUrl,
      redactedSourceUrl: redactMediaUrl(normalizedUrl),
      mimeType,
      sizeBytes,
      sha256,
      retentionExpiresAt,
      createdAt,
      updatedAt: createdAt,
      revokedAt: null,
      ownerLeadId: input.ownerLeadId ?? null,
    });
    this.records.set(record.assetId, record);
    this.auditLog.push({
      at: createdAt, workspaceId: auth.workspaceId, actorId: auth.userId,
      event: 'media.asset.registered', assetId: record.assetId, redactedUrl: record.redactedSourceUrl,
    });
    return record;
  }

  getAuthorized(
    actor: AuthContext | null,
    assetId: string,
    options: { readonly authorizedLeadIds?: readonly string[] } = {},
  ): MediaAssetRecord {
    const auth = this.requireActor(actor);
    const existing = this.records.get(assetId);
    if (!existing || existing.workspaceId !== auth.workspaceId) {
      throw new MediaAssetError('MEDIA_NOT_FOUND', 404, 'Media asset not found in workspace');
    }
    if (
      existing.ownerLeadId &&
      auth.role !== 'admin' &&
      auth.role !== 'manager' &&
      (!options.authorizedLeadIds || !options.authorizedLeadIds.includes(existing.ownerLeadId))
    ) {
      throw new MediaAssetError('FORBIDDEN', 403, 'Actor is not authorized for this Lead media asset');
    }
    const effective = this.evaluateFreshState(existing);
    this.auditLog.push({
      at: this.now().toISOString(), workspaceId: auth.workspaceId, actorId: auth.userId,
      event: 'media.asset.accessed', assetId: effective.assetId, redactedUrl: effective.redactedSourceUrl,
    });
    return effective;
  }

  revoke(actor: AuthContext | null, assetId: string): MediaAssetRecord {
    const auth = this.requireActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') {
      throw new MediaAssetError('FORBIDDEN', 403, 'Only admin or manager may revoke media assets');
    }
    const existing = this.records.get(assetId);
    if (!existing || existing.workspaceId !== auth.workspaceId) {
      throw new MediaAssetError('MEDIA_NOT_FOUND', 404, 'Media asset not found in workspace');
    }
    const nowIso = this.now().toISOString();
    const revoked: MediaAssetRecord = Object.freeze({
      ...existing,
      state: 'revoked',
      sourceUrl: null,
      updatedAt: nowIso,
      revokedAt: nowIso,
    });
    this.records.set(assetId, revoked);
    this.auditLog.push({
      at: nowIso, workspaceId: auth.workspaceId, actorId: auth.userId,
      event: 'media.asset.revoked', assetId, redactedUrl: revoked.redactedSourceUrl,
    });
    return revoked;
  }

  purgeExpiredTemporaryCache(): number {
    const nowIso = this.now().toISOString();
    let purged = 0;
    for (const [id, rec] of this.records.entries()) {
      if (rec.storageMode === 'temporary_cache' && rec.retentionExpiresAt && rec.retentionExpiresAt <= nowIso && rec.state !== 'expired' && rec.state !== 'revoked') {
        this.records.set(id, Object.freeze({ ...rec, state: 'expired', sourceUrl: null, updatedAt: nowIso }));
        purged += 1;
      }
    }
    return purged;
  }

  prepareMultimodalEvidenceInput(
    actor: AuthContext | null,
    assetId: string,
    options: { readonly authorizedLeadIds?: readonly string[] } = {},
  ): { readonly ok: true; readonly input: MultimodalAssetInput } | { readonly ok: false; readonly state: MediaAssetState; readonly reason: string } {
    const asset = this.getAuthorized(actor, assetId, options);
    if (asset.state !== 'available' && asset.state !== 'reference_only') {
      return { ok: false, state: asset.state, reason: `MEDIA_ASSET_${asset.state.toUpperCase()}` };
    }
    return {
      ok: true,
      input: Object.freeze({
        assetId: asset.assetId,
        workspaceId: asset.workspaceId,
        domain: asset.domain,
        state: asset.state,
        mimeType: asset.mimeType,
        sha256: asset.sha256,
        redactedSourceUrl: asset.redactedSourceUrl,
        provenance: Object.freeze({
          provider: asset.provider,
          sourceObjectRef: asset.sourceObjectRef,
          storageMode: asset.storageMode,
          authorizedForActor: actor!.userId,
        }),
      }),
    };
  }

  getAuditLog(): readonly { readonly at: string; readonly workspaceId: string; readonly actorId: string; readonly event: string; readonly assetId: string; readonly redactedUrl: string | null }[] {
    return Object.freeze([...this.auditLog]);
  }

  private evaluateFreshState(record: MediaAssetRecord): MediaAssetRecord {
    if (record.state === 'revoked') return record;
    if (record.retentionExpiresAt && record.retentionExpiresAt <= this.now().toISOString() && record.state !== 'expired') {
      const expired = Object.freeze({ ...record, state: 'expired' as const, sourceUrl: null, updatedAt: this.now().toISOString() });
      this.records.set(record.assetId, expired);
      return expired;
    }
    return record;
  }
}
