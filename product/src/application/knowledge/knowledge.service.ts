/**
 * KB-01 Application Service — Workspace-Scoped Knowledge Ingestion, Revision History,
 * Deterministic Local Lexical Retrieval, Cross-Workspace Isolation, and Retention/Tombstone Policy.
 *
 * Guardrails:
 * - ADR-006 (PM-1): 4 existing base roles only, deny-by-default; workspace comes exclusively from
 *   server-resolved `AuthContext` (never caller body/query). Demo contexts are denied.
 *   - Read / search: admin, manager, sales, viewer (within authenticated workspace only).
 *   - Ingest / append revision: admin, manager.
 *   - Tombstone / purge expired synthetic fixtures: admin only (matches `canDelete` in ADR-006).
 * - ADR-007 (LG-1): disabled by default (`KNOWLEDGE_ENABLED` opt-in); synthetic-only by default.
 * - ADR-009: keyed HMAC-SHA256 content digest per workspace via `ContentDigester`.
 * - I-05 / RFC-DATA-LIFECYCLE: immutable revisions are never overwritten or physically deleted;
 *   tombstone/TTL expiry removes documents from active lexical search while preserving immutable
 *   revision history and writing an atomic audit record.
 */

import type { AuthContext, AuthRole } from '../../ports/auth';
import type { ContentDigester } from '../../ports/content-digester';
import {
  KNOWLEDGE_APPROVAL_STATUSES,
  KNOWLEDGE_CATEGORIES,
  KNOWLEDGE_DOCUMENT_STATUSES,
  KNOWLEDGE_RETENTION_MODES,
  KNOWLEDGE_RETRIEVAL_MODE,
  KNOWLEDGE_SOURCE_KINDS,
  MAX_KNOWLEDGE_CONTENT_BYTES,
  MAX_KNOWLEDGE_EXTERNAL_KEY_LEN,
  MAX_KNOWLEDGE_QUERY_LEN,
  MAX_KNOWLEDGE_SYNTHETIC_TTL_SECONDS,
  MAX_KNOWLEDGE_TITLE_LEN,
  chunkKnowledgeText,
  rankLexicalChunks,
  tokenizeLexical,
  uniqueQueryTerms,
  type KnowledgeApprovalStatus,
  type KnowledgeCategory,
  type KnowledgeDocumentStatus,
  type KnowledgeRetentionMode,
  type KnowledgeRetentionPolicy,
  type KnowledgeSourceKind,
  type KnowledgeSourceProvenance,
} from '../../domain/knowledge/knowledge';
import {
  KnowledgeError,
  type KnowledgeApproveResult,
  type KnowledgeFeatureConfig,
  type KnowledgeIngestInput,
  type KnowledgeIngestResult,
  type KnowledgeListQuery,
  type KnowledgePurgeExpiredResult,
  type KnowledgeSearchQuery,
  type KnowledgeSearchResult,
  type KnowledgeStore,
  type KnowledgeTombstoneResult,
} from '../../ports/knowledge';
import { expandVietnameseCommercialQuery, rankHybridKnowledgeHits } from './hybrid-retrieval-ranker';

const READ_ROLES = new Set<AuthRole>(['admin', 'manager', 'sales', 'viewer']);
const WRITE_ROLES = new Set<AuthRole>(['admin', 'manager']);
const LIFECYCLE_ROLES = new Set<AuthRole>(['admin']);

const SOURCE_KIND_SET = new Set<string>(KNOWLEDGE_SOURCE_KINDS);
const CATEGORY_SET = new Set<string>(KNOWLEDGE_CATEGORIES);
const APPROVAL_STATUS_SET = new Set<string>(KNOWLEDGE_APPROVAL_STATUSES);
const STATUS_SET = new Set<string>(KNOWLEDGE_DOCUMENT_STATUSES);
const RETENTION_MODE_SET = new Set<string>(KNOWLEDGE_RETENTION_MODES);

const EXTERNAL_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const ALLOWED_INGEST_KEYS = new Set([
  'externalKey', 'title', 'content', 'isSynthetic', 'expectedRevision',
  'category', 'approvalStatus', 'effectiveFrom', 'effectiveUntil', 'provenance', 'retention',
  'allowedRoles', 'excludeFromAiRetrieval',
]);
const ALLOWED_PROVENANCE_KEYS = new Set(['sourceKind', 'sourceSystem', 'sourceRef', 'sourceUri', 'capturedAt', 'author']);
const ALLOWED_RETENTION_KEYS = new Set(['mode', 'ttlSeconds']);
const ALLOWED_APPROVE_KEYS = new Set(['expectedRevision', 'note']);
const ALLOWED_TOMBSTONE_KEYS = new Set(['reason', 'expectedRevision']);

function hasValidIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 && !CONTROL_CHAR_RE.test(value);
}

function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 10 || value.length > 64) return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

function isSafeString(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.trim().length >= min && value.length <= max && !CONTROL_CHAR_RE.test(value);
}

function assertObjectWithKeys(value: unknown, allowedKeys: ReadonlySet<string>): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new KnowledgeError('INPUT_INVALID', 400);
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) throw new KnowledgeError('INPUT_INVALID', 400);
  }
  return record;
}

export class KnowledgeService {
  constructor(
    private readonly store: KnowledgeStore,
    private readonly digester: ContentDigester,
    private readonly config: KnowledgeFeatureConfig,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private authorize(ctx: AuthContext | null | undefined, allowedRoles: ReadonlySet<AuthRole>): AuthContext {
    if (!this.config.enabled) throw new KnowledgeError('KNOWLEDGE_DISABLED', 404);
    if (!ctx) throw new KnowledgeError('UNAUTHORIZED', 401);
    if (!hasValidIdentity(ctx.workspaceId) || !hasValidIdentity(ctx.userId)) {
      throw new KnowledgeError('FORBIDDEN', 403);
    }
    if (ctx.isDemo || !allowedRoles.has(ctx.role)) {
      throw new KnowledgeError('FORBIDDEN', 403);
    }
    return ctx;
  }

  private validateUuid(value: unknown): string {
    if (typeof value !== 'string' || !UUID_RE.test(value)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    return value;
  }

  private parseProvenance(raw: unknown): KnowledgeSourceProvenance {
    const obj = assertObjectWithKeys(raw, ALLOWED_PROVENANCE_KEYS);
    if (typeof obj.sourceKind !== 'string' || !SOURCE_KIND_SET.has(obj.sourceKind)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (!isSafeString(obj.sourceSystem, 1, 128) || !isSafeString(obj.sourceRef, 1, 256)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (!isIsoTimestamp(obj.capturedAt)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (obj.sourceUri !== undefined) {
      if (!isSafeString(obj.sourceUri, 1, 512) || !/^(?:https?:\/\/|synthetic:\/\/|urn:)/i.test(obj.sourceUri)) {
        throw new KnowledgeError('INPUT_INVALID', 400);
      }
    }
    if (obj.author !== undefined && !isSafeString(obj.author, 1, 128)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    return {
      sourceKind: obj.sourceKind as KnowledgeSourceKind,
      sourceSystem: obj.sourceSystem.trim(),
      sourceRef: obj.sourceRef.trim(),
      capturedAt: new Date(obj.capturedAt).toISOString(),
      ...(obj.sourceUri !== undefined ? { sourceUri: obj.sourceUri.trim() } : {}),
      ...(obj.author !== undefined ? { author: obj.author.trim() } : {}),
    };
  }

  private parseRetention(raw: unknown, isSynthetic: boolean, now: Date): KnowledgeRetentionPolicy {
    if (raw === undefined) {
      return { mode: 'retain_indefinitely' };
    }
    const obj = assertObjectWithKeys(raw, ALLOWED_RETENTION_KEYS);
    if (typeof obj.mode !== 'string' || !RETENTION_MODE_SET.has(obj.mode)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const mode = obj.mode as KnowledgeRetentionMode;
    if (mode === 'retain_indefinitely') {
      if (obj.ttlSeconds !== undefined) throw new KnowledgeError('INPUT_INVALID', 400);
      return { mode };
    }
    // synthetic_ttl_tombstone: only permitted for synthetic fixtures with bounded <=7d TTL (ADR-009).
    if (!isSynthetic) {
      throw new KnowledgeError(
        'DELETION_POLICY_BLOCKED',
        422,
        'TTL retention expiry is only authorized for synthetic knowledge fixtures.',
      );
    }
    if (
      !Number.isInteger(obj.ttlSeconds) ||
      Number(obj.ttlSeconds) < 1 ||
      Number(obj.ttlSeconds) > MAX_KNOWLEDGE_SYNTHETIC_TTL_SECONDS
    ) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const ttlSeconds = Number(obj.ttlSeconds);
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
    return { mode, ttlSeconds, expiresAt };
  }

  private parseOptionalTimestamp(value: unknown): string | null {
    if (value === undefined || value === null) return null;
    if (!isIsoTimestamp(value)) throw new KnowledgeError('INPUT_INVALID', 400);
    return new Date(value).toISOString();
  }

  private parseIngest(
    body: unknown,
    now: Date,
  ): KnowledgeIngestInput & {
    readonly category: KnowledgeCategory;
    readonly approvalStatus: KnowledgeApprovalStatus;
    readonly effectiveFrom: string | null;
    readonly effectiveUntil: string | null;
    readonly retention: KnowledgeRetentionPolicy;
  } {
    const obj = assertObjectWithKeys(body, ALLOWED_INGEST_KEYS);
    if (
      typeof obj.externalKey !== 'string' ||
      obj.externalKey.length > MAX_KNOWLEDGE_EXTERNAL_KEY_LEN ||
      !EXTERNAL_KEY_RE.test(obj.externalKey)
    ) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (!isSafeString(obj.title, 1, MAX_KNOWLEDGE_TITLE_LEN)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (typeof obj.content !== 'string' || CONTROL_CHAR_RE.test(obj.content)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const normalizedContent = obj.content.replace(/\r\n?/g, '\n').trim();
    if (
      normalizedContent.length === 0 ||
      Buffer.byteLength(normalizedContent, 'utf8') > MAX_KNOWLEDGE_CONTENT_BYTES
    ) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (typeof obj.isSynthetic !== 'boolean') {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const realDocumentsAllowed = !this.config.syntheticOnly || this.config.allowRealDocuments === true;
    if (!realDocumentsAllowed && !obj.isSynthetic) {
      throw new KnowledgeError(
        'SYNTHETIC_ONLY_REQUIRED',
        422,
        'Only synthetic knowledge documents may be ingested while syntheticOnly mode is active.',
      );
    }
    if (obj.expectedRevision !== undefined) {
      if (!Number.isInteger(obj.expectedRevision) || Number(obj.expectedRevision) < 0 || Number(obj.expectedRevision) >= 2_147_483_647) {
        throw new KnowledgeError('INPUT_INVALID', 400);
      }
    }
    const category = obj.category === undefined ? 'general' : obj.category;
    if (typeof category !== 'string' || !CATEGORY_SET.has(category)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    // GR02-G-04 (KB-01): Ingestion defaults strictly to 'draft' pending explicit authorized approval.
    const approvalStatus = obj.approvalStatus === undefined ? 'draft' : obj.approvalStatus;
    if (typeof approvalStatus !== 'string' || !APPROVAL_STATUS_SET.has(approvalStatus)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const effectiveFrom = this.parseOptionalTimestamp(obj.effectiveFrom);
    const effectiveUntil = this.parseOptionalTimestamp(obj.effectiveUntil);
    if (effectiveFrom && effectiveUntil && Date.parse(effectiveUntil) <= Date.parse(effectiveFrom)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const provenance = this.parseProvenance(obj.provenance);
    if (!realDocumentsAllowed && provenance.sourceKind !== 'synthetic_fixture') {
      throw new KnowledgeError(
        'SYNTHETIC_ONLY_REQUIRED',
        422,
        'synthetic_fixture provenance is required while syntheticOnly mode is active.',
      );
    }
    if (!obj.isSynthetic && provenance.sourceKind === 'synthetic_fixture') {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const retention = this.parseRetention(obj.retention, obj.isSynthetic, now);
    const excludeFromAiRetrieval = obj.excludeFromAiRetrieval === undefined ? false : (typeof obj.excludeFromAiRetrieval === 'boolean' ? obj.excludeFromAiRetrieval : (() => { throw new KnowledgeError('INPUT_INVALID', 400); })());
    let allowedRoles: readonly AuthRole[] | null = null;
    if (obj.allowedRoles !== undefined && obj.allowedRoles !== null) {
      if (!Array.isArray(obj.allowedRoles) || obj.allowedRoles.length === 0 || obj.allowedRoles.some((r) => typeof r !== 'string' || !READ_ROLES.has(r as AuthRole))) throw new KnowledgeError('INPUT_INVALID', 400);
      allowedRoles = [...new Set(obj.allowedRoles as AuthRole[])];
    }
    return {
      externalKey: obj.externalKey,
      title: obj.title.trim(),
      content: normalizedContent,
      isSynthetic: obj.isSynthetic,
      ...(obj.expectedRevision !== undefined ? { expectedRevision: Number(obj.expectedRevision) } : {}),
      category: category as KnowledgeCategory,
      approvalStatus: approvalStatus as KnowledgeApprovalStatus,
      effectiveFrom,
      effectiveUntil,
      provenance,
      retention,
      allowedRoles,
      excludeFromAiRetrieval,
    };
  }

  async ingestDocument(ctx: AuthContext | null, body: unknown): Promise<KnowledgeIngestResult> {
    const actor = this.authorize(ctx, WRITE_ROLES);
    const now = this.clock();
    const input = this.parseIngest(body, now);
    const rawChunks = chunkKnowledgeText(input.content);
    if (rawChunks.length === 0) throw new KnowledgeError('INPUT_INVALID', 400);
    // Fold normalized title tokens into chunk 0 so SQL GIN pre-filter (`normalized_tokens && $terms`)
    // matches Vietnamese/ASCII title-only queries without full-table scans (GR02-G-04 / KB-01).
    const titleTokens = tokenizeLexical(input.title);
    const chunks = rawChunks.map((chunk, idx) => {
      if (idx !== 0 || titleTokens.length === 0) return chunk;
      const seen = new Set(chunk.normalizedTokens);
      const extra = titleTokens.filter((t) => !seen.has(t));
      if (extra.length === 0) return chunk;
      const merged = [...chunk.normalizedTokens, ...extra];
      return { ...chunk, normalizedTokens: merged, tokenCount: merged.length };
    });

    // ADR-009: keyed workspace HMAC-SHA256 digest over canonical revision payload.
    const digestPayload = JSON.stringify({
      externalKey: input.externalKey,
      title: input.title,
      content: input.content,
      provenance: input.provenance,
    });
    const contentDigest = this.digester.digest(actor.workspaceId, 'envelope', digestPayload);
    const approvedBy = input.approvalStatus === 'approved' ? actor.userId : null;
    const approvedAt = input.approvalStatus === 'approved' ? now.toISOString() : null;

    return this.store.ingestRevision({
      workspaceId: actor.workspaceId, actorId: actor.userId, externalKey: input.externalKey,
      title: input.title, content: input.content, contentDigest, isSynthetic: input.isSynthetic,
      expectedRevision: input.expectedRevision, category: input.category, approvalStatus: input.approvalStatus,
      approvedBy, approvedAt, effectiveFrom: input.effectiveFrom, effectiveUntil: input.effectiveUntil,
      provenance: input.provenance, retention: input.retention, chunks,
      allowedRoles: input.allowedRoles ?? null, excludeFromAiRetrieval: input.excludeFromAiRetrieval ?? false,
    });
  }

  async getDocument(ctx: AuthContext | null, documentId: string) {
    const actor = this.authorize(ctx, READ_ROLES);
    const id = this.validateUuid(documentId);
    const doc = await this.store.getDocument(actor.workspaceId, id);
    // Cross-workspace or unknown document -> 404 (no cross-tenant existence oracle).
    if (!doc) throw new KnowledgeError('NOT_FOUND', 404);
    return doc;
  }

  async listDocuments(ctx: AuthContext | null, query: KnowledgeListQuery = {}) {
    const actor = this.authorize(ctx, READ_ROLES);
    if (query.status !== undefined && !STATUS_SET.has(query.status)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (query.sourceKind !== undefined && !SOURCE_KIND_SET.has(query.sourceKind)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (query.category !== undefined && !CATEGORY_SET.has(query.category)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (query.approvalStatus !== undefined && !APPROVAL_STATUS_SET.has(query.approvalStatus)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const limit = query.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const items = await this.store.listDocuments(actor.workspaceId, {
      ...(query.status ? { status: query.status as KnowledgeDocumentStatus } : {}),
      ...(query.sourceKind ? { sourceKind: query.sourceKind as KnowledgeSourceKind } : {}),
      ...(query.category ? { category: query.category as KnowledgeCategory } : {}),
      ...(query.approvalStatus ? { approvalStatus: query.approvalStatus as KnowledgeApprovalStatus } : {}),
      ...(query.includeExpired !== undefined ? { includeExpired: Boolean(query.includeExpired) } : {}),
      limit,
    });
    return { items, limit, completeness: 'UNKNOWN' as const };
  }

  async listRevisions(ctx: AuthContext | null, documentId: string) {
    const actor = this.authorize(ctx, READ_ROLES);
    const id = this.validateUuid(documentId);
    const doc = await this.store.getDocument(actor.workspaceId, id);
    if (!doc) throw new KnowledgeError('NOT_FOUND', 404);
    const revisions = await this.store.listRevisions(actor.workspaceId, id);
    return { documentId: id, currentRevisionId: doc.currentRevisionId, currentRevisionNumber: doc.currentRevisionNumber, revisions };
  }

  async search(ctx: AuthContext | null, query: KnowledgeSearchQuery): Promise<KnowledgeSearchResult> {
    const actor = this.authorize(ctx, READ_ROLES);
    if (!isSafeString(query.query, 1, MAX_KNOWLEDGE_QUERY_LEN)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (query.sourceKind !== undefined && !SOURCE_KIND_SET.has(query.sourceKind)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (query.isSynthetic !== undefined && typeof query.isSynthetic !== 'boolean') {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const limit = query.limit ?? 10;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const trimmedQuery = query.query.trim();
    const expandedQuery = expandVietnameseCommercialQuery(trimmedQuery);
    const terms = uniqueQueryTerms(expandedQuery);
    const asOfIso = this.clock().toISOString();
    if (terms.length === 0) {
      return { query: trimmedQuery, retrievalMode: KNOWLEDGE_RETRIEVAL_MODE, asOf: asOfIso, totalCandidates: 0, hits: [], completeness: 'UNKNOWN' };
    }
    const loaded = await this.store.loadActiveLexicalCandidates(actor.workspaceId, {
      ...(query.sourceKind ? { sourceKind: query.sourceKind } : {}),
      ...(query.isSynthetic !== undefined ? { isSynthetic: query.isSynthetic } : {}),
      actorRole: actor.role,
      queryTerms: terms,
      asOfIso,
    });
    const lexicalHits = rankLexicalChunks(expandedQuery, loaded.candidates, Math.max(limit * 2, 10));
    const hybrid = rankHybridKnowledgeHits({
      query: trimmedQuery,
      candidates: lexicalHits,
      ...(query.isSynthetic !== undefined ? { expectedSynthetic: query.isSynthetic } : {}),
      nowMs: Date.parse(loaded.asOf),
      limit,
    });
    const hits = hybrid.hits.map((h) => ({ ...h.candidate, score: h.hybridScore > 0 ? h.hybridScore : h.candidate.score }));
    return {
      query: trimmedQuery,
      retrievalMode: KNOWLEDGE_RETRIEVAL_MODE,
      asOf: loaded.asOf,
      totalCandidates: loaded.candidates.length,
      hits,
      completeness: 'UNKNOWN',
    };
  }

  async approveDocument(
    ctx: AuthContext | null,
    documentId: string,
    body: unknown,
  ): Promise<KnowledgeApproveResult> {
    const actor = this.authorize(ctx, WRITE_ROLES);
    const id = this.validateUuid(documentId);
    const obj = assertObjectWithKeys(body, ALLOWED_APPROVE_KEYS);
    if (!Number.isInteger(obj.expectedRevision) || Number(obj.expectedRevision) < 1 || Number(obj.expectedRevision) >= 2_147_483_647) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    if (obj.note !== undefined && !isSafeString(obj.note, 1, 256)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    return this.store.approveDocument({
      workspaceId: actor.workspaceId,
      documentId: id,
      actorId: actor.userId,
      expectedRevision: Number(obj.expectedRevision),
      approvedAtIso: this.clock().toISOString(),
      ...(obj.note !== undefined ? { note: obj.note.trim() } : {}),
    });
  }

  async tombstoneDocument(ctx: AuthContext | null, documentId: string, body: unknown): Promise<KnowledgeTombstoneResult> {
    const actor = this.authorize(ctx, LIFECYCLE_ROLES);
    const id = this.validateUuid(documentId);
    const obj = assertObjectWithKeys(body, ALLOWED_TOMBSTONE_KEYS);
    if (!isSafeString(obj.reason, 3, 256)) throw new KnowledgeError('INPUT_INVALID', 400);
    if (obj.expectedRevision !== undefined && (!Number.isInteger(obj.expectedRevision) || Number(obj.expectedRevision) < 1 || Number(obj.expectedRevision) >= 2_147_483_647)) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    const existing = await this.store.getDocument(actor.workspaceId, id);
    if (!existing) throw new KnowledgeError('NOT_FOUND', 404);
    if (!existing.isSynthetic) {
      throw new KnowledgeError('DELETION_POLICY_BLOCKED', 422, 'Tombstone deletion is only authorized for synthetic knowledge fixtures until data-lifecycle policy is approved.');
    }
    return this.store.tombstoneDocument({
      workspaceId: actor.workspaceId, documentId: id, actorId: actor.userId, reason: obj.reason.trim(),
      ...(obj.expectedRevision !== undefined ? { expectedRevision: Number(obj.expectedRevision) } : {}),
    });
  }

  async purgeExpiredSynthetic(ctx: AuthContext | null): Promise<KnowledgePurgeExpiredResult> {
    const actor = this.authorize(ctx, LIFECYCLE_ROLES);
    return this.store.purgeExpiredSynthetic({
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      asOfIso: this.clock().toISOString(),
    });
  }
}
