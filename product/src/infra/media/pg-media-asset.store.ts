import { createHash, randomUUID } from 'node:crypto';
import type { AuthContext, AuthRole } from '../../ports/auth';
import type { PostgresService } from '../postgres/postgres.service';
import {
  createPinnedIpMediaFetcher,
  fetchMediaWithRedirectGuard,
  isPrivateOrReservedIp,
  MediaTransportError,
  validateSsrfSafeMediaUrl,
  type MediaDnsLookup,
  type SafeMediaFetcher,
} from './pinned-ip-media-fetcher';

export {
  createPinnedIpMediaFetcher,
  fetchMediaWithRedirectGuard,
  isPrivateOrReservedIp,
  validateSsrfSafeMediaUrl,
  type MediaDnsLookup,
  type SafeMediaFetcher,
};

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

function rethrowTransport(err: unknown): never {
  if (err instanceof PgMediaAssetError) throw err;
  if (err instanceof MediaTransportError) throw new PgMediaAssetError(err.code, err.status, err.message);
  throw err;
}

/**
 * Persistent PostgreSQL Media Asset Store (B.4).
 * Enforces pinned-IP DNS-rebind-safe upstream retrieval, magic-byte MIME verification,
 * server-side canonical Lead/WorkItem/Leadless-Conversation RBAC, upstream URL refresh,
 * permanent revocation, and proactive TTL cleanup.
 */
export class PgMediaAssetStore {
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
    private readonly maxBytes = 10 * 1024 * 1024,
  ) {}

  private validateBytesAndMime(bytes: Buffer | null, declaredMime: string | null): { effectiveMime: string | null; detectedMime: string | null } {
    if (bytes && bytes.byteLength > this.maxBytes) throw new PgMediaAssetError('MEDIA_SIZE_EXCEEDED', 413);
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
    return { effectiveMime: detectedMime ?? declaredMime, detectedMime };
  }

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
      readonly jobBudget?: { remainingBytes: number; remainingRequests?: number };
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
      try {
        normalizedUrl = validateSsrfSafeMediaUrl(input.sourceUrl, { allowLoopbackForSynthetic: input.allowLoopbackForSynthetic });
        if (!bytes && input.storageMode !== 'reference_only') {
          const activeFetcher = input.fetcher ?? createPinnedIpMediaFetcher();
          const fetched = await fetchMediaWithRedirectGuard(normalizedUrl, activeFetcher, {
            maxBytes: this.maxBytes,
            allowLoopbackForSynthetic: input.allowLoopbackForSynthetic,
            dnsLookup: input.dnsLookup,
            jobBudget: input.jobBudget,
          });
          bytes = fetched.bytes;
          declaredMime = declaredMime ?? fetched.declaredMime;
        }
      } catch (err) {
        rethrowTransport(err);
      }
    }

    const { effectiveMime, detectedMime } = this.validateBytesAndMime(bytes, declaredMime);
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

  /**
   * Server-side canonical entity access resolution for non-admin/manager roles (B.4).
   * - Lead-owned media: requires lead.owner_user_id = actor OR active pilot_work_item.actor = actor.
   * - Workspace-shared assets (avatar / ad_creative / knowledge_asset) without owner_lead_id: allowed within workspace.
   * - Leadless conversation_attachment: checks source_receipt in workspace; honors explicit assigneeUserId if set,
   *   or permits workspace sales staff on unassigned leadless support conversations (viewer denied unless explicitly authorized).
   */
  private async hasCanonicalServerSideAccess(auth: AuthContext, row: MediaRow): Promise<boolean> {
    if (row.owner_lead_id !== null) {
      const leadCheck = await this.db.query<{ allowed: number }>(
        `SELECT 1 AS allowed FROM lead l
         WHERE l.workspace_id = $1 AND l.id::text = $2
           AND (
             l.owner_user_id = $3
             OR EXISTS (
               SELECT 1 FROM pilot_work_item w
               WHERE w.workspace_id = $1 AND w.lead_id = l.id
                 AND w.actor = $3 AND w.status NOT IN ('cancelled')
             )
           )
         LIMIT 1`,
        [auth.workspaceId, row.owner_lead_id, auth.userId],
      );
      return leadCheck.rows.length > 0;
    }

    if (row.domain === 'avatar' || row.domain === 'ad_creative' || row.domain === 'knowledge_asset') {
      return auth.role === 'sales' || auth.role === 'viewer';
    }

    const receiptRes = await this.db.query<{
      lead_id: string | null;
      assignee_user_id: string | null;
      page_id: string | null;
      conversation_id: string | null;
    }>(
      `SELECT r.lead_id,
              r.page_id,
              r.conversation_id,
              COALESCE(
                r.observation #>> '{assigneeUserId}',
                e.raw_payload #>> '{original,assigneeUserId}'
              ) AS assignee_user_id
       FROM source_receipt r
       LEFT JOIN commercial_envelope e ON e.id = r.envelope_id AND e.workspace_id = r.workspace_id
       WHERE r.workspace_id = $1
         AND (
           r.conversation_id = $2
           OR r.message_id = $2
           OR r.message_id = regexp_replace($2, ':att:[0-9]+$', '')
           OR r.receipt_id = $2
         )
       ORDER BY r.created_at DESC LIMIT 1`,
      [auth.workspaceId, row.source_object_ref],
    );
    const matched = receiptRes.rows[0];
    if (!matched) return false;
    if (matched.lead_id) {
      const linked = await this.db.query<{ allowed: number }>(
        `SELECT 1 AS allowed FROM lead WHERE workspace_id=$1 AND id=$2::uuid AND owner_user_id=$3 LIMIT 1`,
        [auth.workspaceId, matched.lead_id, auth.userId],
      );
      if (linked.rows.length > 0) return true;
    }
    if (matched.assignee_user_id && auth.role === 'sales' && matched.assignee_user_id === auth.userId) {
      return true;
    }
    if (auth.role === 'sales' && matched.page_id) {
      const assigned = await this.db.query<{ allowed: number }>(
        `SELECT 1 AS allowed FROM workspace_resource_assignment
          WHERE workspace_id = $1 AND user_id = $2 AND resource_kind = 'page'
            AND resource_id = $3 AND active = TRUE
          LIMIT 1`,
        [auth.workspaceId, auth.userId, matched.page_id],
      );
      if (assigned.rows.length > 0) return true;
    }
    // P03 ID02: Unassigned leadless conversations fail closed for non-admin/manager staff!
    return false;
  }

  async streamAuthorized(
    actor: AuthContext | null,
    assetId: string,
    options: {
      readonly authorizedLeadIds?: readonly string[];
      readonly authorizedSourceRefs?: readonly string[];
      readonly lazyFetchReference?: boolean;
      readonly allowLoopbackForSynthetic?: boolean;
    } = {},
  ): Promise<{ readonly record: PgMediaAssetRecord; readonly bytes: Buffer | null }> {
    const auth = requireActor(actor);
    const row = (await this.db.query<MediaRow>(
      `SELECT * FROM media_asset_record WHERE workspace_id=$1 AND asset_id=$2`,
      [auth.workspaceId, assetId],
    )).rows[0];
    if (!row) throw new PgMediaAssetError('MEDIA_NOT_FOUND', 404);
    const isPrivileged = auth.role === 'admin' || auth.role === 'manager';
    if (!isPrivileged) {
      const explicitLead = row.owner_lead_id !== null && Boolean(options.authorizedLeadIds?.includes(row.owner_lead_id));
      const explicitSource = row.owner_lead_id === null && Boolean(options.authorizedSourceRefs?.includes(row.source_object_ref));
      const canonicalAllowed = explicitLead || explicitSource || (await this.hasCanonicalServerSideAccess(auth, row));
      if (!canonicalAllowed) throw new PgMediaAssetError('FORBIDDEN', 403);
    }
    if (row.state === 'revoked') throw new PgMediaAssetError('MEDIA_REVOKED', 410);
    if (row.retention_expires_at && new Date(row.retention_expires_at).getTime() <= this.now().getTime()) {
      await this.db.query(
        `UPDATE media_asset_record SET state='expired', source_url=NULL, cached_content_b64=NULL, updated_at=$3 WHERE workspace_id=$1 AND asset_id=$2`,
        [auth.workspaceId, assetId, this.now().toISOString()],
      );
      throw new PgMediaAssetError('MEDIA_EXPIRED', 410);
    }
    if (row.cached_content_b64) {
      return {
        record: mapMedia(row),
        bytes: Buffer.from(row.cached_content_b64, 'base64'),
      };
    }

    // On-demand SSRF-guarded lazy cache for reference_only assets (e.g. Pancake avatars & attachments)
    if (options.lazyFetchReference && row.source_url) {
      const candidateUrls: string[] = [row.source_url];
      if (row.provider === 'pancake' && row.domain === 'avatar') {
        const fallbackUrl = await this.resolvePancakePermanentAvatarUrl(auth.workspaceId, row);
        if (fallbackUrl && !candidateUrls.includes(fallbackUrl)) {
          // Prefer Pancake's permanent CDN redirect when stored URL is an expiring TikTok signed URL
          if (row.source_url.includes('tiktokcdn.com') || row.source_url.includes('ibytedtos.com')) {
            candidateUrls.unshift(fallbackUrl);
          } else {
            candidateUrls.push(fallbackUrl);
          }
        }
      }
      const fetcher = createPinnedIpMediaFetcher({ timeoutMs: 10_000 });
      for (const candidateUrl of candidateUrls) {
        try {
          const safeUrl = validateSsrfSafeMediaUrl(candidateUrl, { allowLoopbackForSynthetic: options.allowLoopbackForSynthetic });
          const fetched = await fetchMediaWithRedirectGuard(safeUrl, fetcher, {
            maxBytes: this.maxBytes,
            allowLoopbackForSynthetic: options.allowLoopbackForSynthetic,
          });
          const { effectiveMime, detectedMime } = this.validateBytesAndMime(fetched.bytes, fetched.declaredMime ?? row.mime_type);
          const sha256 = createHash('sha256').update(fetched.bytes).digest('hex');
          const ts = this.now();
          const retentionExpiresAt = new Date(ts.getTime() + 7 * 86_400 * 1000).toISOString();
          const updated = (await this.db.query<MediaRow>(
            `UPDATE media_asset_record
                SET source_url=$3, redacted_source_url=$4, mime_type=$5, detected_mime_type=$6,
                    size_bytes=$7, sha256=$8, cached_content_b64=$9, storage_mode='temporary_cache',
                    retention_expires_at=$10, state='available', updated_at=$11
              WHERE workspace_id=$1 AND asset_id=$2 AND state <> 'revoked' RETURNING *`,
            [
              auth.workspaceId, assetId, fetched.finalUrl, redactUrl(fetched.finalUrl),
              effectiveMime, detectedMime, fetched.bytes.byteLength, sha256,
              fetched.bytes.toString('base64'), retentionExpiresAt, ts.toISOString(),
            ],
          )).rows[0];
          return {
            record: mapMedia(updated ?? row),
            bytes: fetched.bytes,
          };
        } catch {
          /* try next candidate URL or return uncached */
        }
      }
    }

    return {
      record: mapMedia(row),
      bytes: null,
    };
  }

  /** Resolves Pancake's official public permanent avatar redirect `https://pages.fm/api/v1/pages/{page_id}/avatar/{psid}`. */
  private async resolvePancakePermanentAvatarUrl(workspaceId: string, row: MediaRow): Promise<string | null> {
    const match = /^pancake:avatar:([^:]+):(.+)$/.exec(row.source_object_ref);
    if (!match) return null;
    const [, pageId, custRef] = match;
    if (!pageId || !custRef) return null;
    const cust = (await this.db.query<{ psid: string | null }>(
      `SELECT custom_fields->>'pancakePsid' AS psid
         FROM crm_customer
        WHERE workspace_id=$1
          AND custom_fields->>'pancakePageId'=$2
          AND (custom_fields->>'pancakePageCustomerId'=$3 OR custom_fields->>'pancakePsid'=$3 OR custom_fields->>'pancakeGlobalCustomerId'=$3)
        LIMIT 1`,
      [workspaceId, pageId, custRef],
    )).rows[0];
    const psid = cust?.psid?.trim() || (!custRef.includes('-') ? custRef : null);
    if (!psid) return null;
    return `https://pages.fm/api/v1/pages/${encodeURIComponent(pageId)}/avatar/${encodeURIComponent(psid)}`;
  }

  /** Upstream-authorized URL refresh + pinned-IP re-fetch + magic-byte verification (B.4). */
  async refreshFromUpstream(
    actor: AuthContext | null,
    assetId: string,
    upstreamResolver: (existing: PgMediaAssetRecord) => Promise<string>,
    options: {
      readonly fetcher?: SafeMediaFetcher;
      readonly dnsLookup?: MediaDnsLookup;
      readonly allowLoopbackForSynthetic?: boolean;
      readonly ttlSeconds?: number;
      readonly jobBudget?: { remainingBytes: number; remainingRequests?: number };
    } = {},
  ): Promise<PgMediaAssetRecord> {
    const auth = requireActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') throw new PgMediaAssetError('FORBIDDEN', 403);
    const existingRow = (await this.db.query<MediaRow>(
      `SELECT * FROM media_asset_record WHERE workspace_id=$1 AND asset_id=$2`,
      [auth.workspaceId, assetId],
    )).rows[0];
    if (!existingRow || existingRow.state === 'revoked') throw new PgMediaAssetError('MEDIA_NOT_FOUND_OR_REVOKED', 404);
    const existing = mapMedia(existingRow);

    const freshUrl = await upstreamResolver(existing);
    let safeUrl: string;
    let bytes: Buffer | null = null;
    let declaredMime: string | null = existing.mimeType;
    try {
      safeUrl = validateSsrfSafeMediaUrl(freshUrl, { allowLoopbackForSynthetic: options.allowLoopbackForSynthetic });
      if (existing.storageMode !== 'reference_only') {
        const fetched = await fetchMediaWithRedirectGuard(safeUrl, options.fetcher ?? createPinnedIpMediaFetcher(), {
          maxBytes: this.maxBytes,
          allowLoopbackForSynthetic: options.allowLoopbackForSynthetic,
          dnsLookup: options.dnsLookup,
          jobBudget: options.jobBudget,
        });
        bytes = fetched.bytes;
        declaredMime = fetched.declaredMime ?? declaredMime;
        safeUrl = fetched.finalUrl;
      }
    } catch (err) {
      rethrowTransport(err);
    }

    const { effectiveMime, detectedMime } = this.validateBytesAndMime(bytes, declaredMime);
    const sha256 = bytes ? createHash('sha256').update(bytes).digest('hex') : existing.sha256;
    const ts = this.now();
    const retentionExpiresAt =
      existing.storageMode === 'temporary_cache'
        ? new Date(ts.getTime() + Math.min(Math.max(60, options.ttlSeconds ?? 3600), 7 * 86_400) * 1000).toISOString()
        : existing.retentionExpiresAt;
    const nextState: PgMediaState = bytes ? 'available' : 'reference_only';
    const res = await this.db.query<MediaRow>(
      `UPDATE media_asset_record
          SET source_url=$3, redacted_source_url=$4, mime_type=$5, detected_mime_type=$6,
              size_bytes=$7, sha256=$8, cached_content_b64=$9, retention_expires_at=$10,
              state=$11, updated_at=$12
        WHERE workspace_id=$1 AND asset_id=$2 AND state <> 'revoked' RETURNING *`,
      [
        auth.workspaceId, assetId, safeUrl, redactUrl(safeUrl), effectiveMime, detectedMime,
        bytes ? bytes.byteLength : existing.sizeBytes, sha256,
        bytes ? bytes.toString('base64') : existingRow.cached_content_b64,
        retentionExpiresAt, nextState, ts.toISOString(),
      ],
    );
    if (!res.rows[0]) throw new PgMediaAssetError('MEDIA_NOT_FOUND_OR_REVOKED', 404);
    return mapMedia(res.rows[0]);
  }

  async refreshExpiredUrl(actor: AuthContext | null, assetId: string, freshUrl: string, allowLoopbackForSynthetic = false): Promise<PgMediaAssetRecord> {
    const auth = requireActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') throw new PgMediaAssetError('FORBIDDEN', 403);
    let safeUrl: string;
    try {
      safeUrl = validateSsrfSafeMediaUrl(freshUrl, { allowLoopbackForSynthetic });
    } catch (err) {
      rethrowTransport(err);
    }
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

  /** Proactive TTL Purge: scrubs expired temporary_cache bytes WITHOUT waiting for user access. */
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
