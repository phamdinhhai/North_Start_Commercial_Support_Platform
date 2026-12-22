import type { ContentDigest } from '../../ports/content-digester';
import type {
  KNOWLEDGE_CHUNKER_VERSION,
  KnowledgeApprovalStatus,
  KnowledgeCategory,
  KnowledgeDocumentStatus,
  KnowledgeDocumentView,
  KnowledgeRetentionMode,
  KnowledgeRetentionPolicy,
  KnowledgeRevisionSummary,
  KnowledgeSourceKind,
  KnowledgeSourceProvenance,
  LexicalCandidateChunk,
} from '../../domain/knowledge/knowledge';

export interface KnowledgeDocumentJoinRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly external_key: string;
  readonly status: KnowledgeDocumentStatus;
  readonly is_synthetic: boolean;
  readonly category: KnowledgeCategory;
  readonly approval_status: KnowledgeApprovalStatus;
  readonly approved_by: string | null;
  readonly approved_at: Date | string | null;
  readonly effective_from: Date | string | null;
  readonly effective_until: Date | string | null;
  readonly allowed_roles?: readonly string[] | null;
  readonly exclude_from_ai_retrieval?: boolean;
  readonly current_revision_id: string;
  readonly current_revision_number: number;
  readonly retention_mode: KnowledgeRetentionMode;
  readonly retention_ttl_seconds: number | null;
  readonly expires_at: Date | string | null;
  readonly tombstoned_at: Date | string | null;
  readonly tombstoned_by: string | null;
  readonly tombstone_reason: string | null;
  readonly created_by: string;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly title: string;
  readonly source_kind: KnowledgeSourceKind;
  readonly source_system: string;
  readonly source_ref: string;
  readonly source_uri: string | null;
  readonly source_captured_at: Date | string;
  readonly source_author: string | null;
}

export interface KnowledgeRevisionRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly document_id: string;
  readonly revision_number: number;
  readonly supersedes_revision_id: string | null;
  readonly title: string;
  readonly content_digest: ContentDigest;
  readonly chunker_version: typeof KNOWLEDGE_CHUNKER_VERSION;
  readonly chunk_count: number;
  readonly is_synthetic: boolean;
  readonly category: KnowledgeCategory;
  readonly approval_status: KnowledgeApprovalStatus;
  readonly approved_by: string | null;
  readonly approved_at: Date | string | null;
  readonly effective_from: Date | string | null;
  readonly effective_until: Date | string | null;
  readonly source_kind: KnowledgeSourceKind;
  readonly source_system: string;
  readonly source_ref: string;
  readonly source_uri: string | null;
  readonly source_captured_at: Date | string;
  readonly source_author: string | null;
  readonly retention_mode: KnowledgeRetentionMode;
  readonly retention_ttl_seconds: number | null;
  readonly expires_at: Date | string | null;
  readonly created_by: string;
  readonly created_at: Date | string;
}

export interface KnowledgeCandidateRow {
  readonly document_id: string;
  readonly external_key: string;
  readonly title: string;
  readonly revision_id: string;
  readonly revision_number: number;
  readonly chunk_id: string;
  readonly chunk_index: number;
  readonly content: string;
  readonly normalized_tokens: readonly string[];
  readonly is_synthetic: boolean;
  readonly source_kind: KnowledgeSourceKind;
  readonly source_system: string;
  readonly source_ref: string;
  readonly source_uri: string | null;
  readonly source_captured_at: Date | string;
  readonly source_author: string | null;
}

export const KNOWLEDGE_DOC_SELECT = `
  SELECT d.id, d.workspace_id, d.external_key, d.status, d.is_synthetic,
         d.category, d.approval_status, d.approved_by, d.approved_at,
         d.effective_from, d.effective_until, d.allowed_roles, d.exclude_from_ai_retrieval,
         d.current_revision_id, d.current_revision_number,
         d.retention_mode, d.retention_ttl_seconds, d.expires_at,
         d.tombstoned_at, d.tombstoned_by, d.tombstone_reason,
         d.created_by, d.created_at, d.updated_at,
         r.title, r.source_kind, r.source_system, r.source_ref, r.source_uri,
         r.source_captured_at, r.source_author
    FROM knowledge_document d
    JOIN knowledge_revision r
      ON r.workspace_id = d.workspace_id
     AND r.document_id = d.id
     AND r.id = d.current_revision_id`;

export const KNOWLEDGE_INSERT_DOC_SQL = `
  INSERT INTO knowledge_document (
    id, workspace_id, external_key, status, is_synthetic,
    category, approval_status, approved_by, approved_at, effective_from, effective_until,
    current_revision_id, current_revision_number,
    retention_mode, retention_ttl_seconds, expires_at, created_by, allowed_roles, exclude_from_ai_retrieval
  ) VALUES (
    $1, $2, $3, 'active', $4,
    $5, $6, $7, $8::timestamptz, $9::timestamptz, $10::timestamptz,
    $11, $12,
    $13, $14, $15::timestamptz, $16, $17::text[], $18
  )`;

export const KNOWLEDGE_INSERT_REV_SQL = `
  INSERT INTO knowledge_revision (
    id, workspace_id, document_id, revision_number, supersedes_revision_id,
    title, content, content_digest, chunker_version, chunk_count,
    is_synthetic, category, approval_status, approved_by, approved_at, effective_from, effective_until,
    source_kind, source_system, source_ref, source_uri,
    source_captured_at, source_author,
    retention_mode, retention_ttl_seconds, expires_at, created_by
  ) VALUES (
    $1, $2, $3, $4, $5,
    $6, $7, $8::jsonb, $9, $10,
    $11, $12, $13, $14, $15::timestamptz, $16::timestamptz, $17::timestamptz,
    $18, $19, $20, $21,
    $22::timestamptz, $23,
    $24, $25, $26::timestamptz, $27
  ) RETURNING *`;

export const KNOWLEDGE_INSERT_CHUNK_SQL = `
  INSERT INTO knowledge_chunk (
    id, workspace_id, document_id, revision_id, revision_number,
    chunk_index, start_offset, end_offset, content, normalized_tokens, token_count
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11)`;

export const KNOWLEDGE_UPDATE_DOC_REVISION_SQL = `
  UPDATE knowledge_document
     SET current_revision_id = $3,
         current_revision_number = $4,
         category = $5,
         approval_status = $6,
         approved_by = $7,
         approved_at = $8::timestamptz,
         effective_from = $9::timestamptz,
         effective_until = $10::timestamptz,
         retention_mode = $11,
         retention_ttl_seconds = $12,
         expires_at = $13::timestamptz,
         allowed_roles = $14::text[],
         exclude_from_ai_retrieval = $15,
         updated_at = transaction_timestamp()
   WHERE workspace_id = $1 AND id = $2`;

export const KNOWLEDGE_LIST_REVISIONS_SQL = `
  SELECT id, workspace_id, document_id, revision_number, supersedes_revision_id,
         title, content_digest, chunker_version, chunk_count, is_synthetic,
         category, approval_status, approved_by, approved_at, effective_from, effective_until,
         source_kind, source_system, source_ref, source_uri,
         source_captured_at, source_author,
         retention_mode, retention_ttl_seconds, expires_at, created_by, created_at
    FROM knowledge_revision
   WHERE workspace_id = $1 AND document_id = $2
   ORDER BY revision_number DESC`;

export const KNOWLEDGE_CANDIDATE_SELECT = `
  SELECT d.id AS document_id, d.external_key, r.title, r.id AS revision_id, r.revision_number,
         c.id AS chunk_id, c.chunk_index, c.content, c.normalized_tokens,
         r.is_synthetic, r.source_kind, r.source_system, r.source_ref, r.source_uri,
         r.source_captured_at, r.source_author
    FROM knowledge_document d
    JOIN knowledge_revision r
      ON r.workspace_id = d.workspace_id AND r.document_id = d.id AND r.id = d.current_revision_id
    JOIN knowledge_chunk c
      ON c.workspace_id = r.workspace_id AND c.document_id = r.document_id AND c.revision_id = r.id`;

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapKnowledgeProvenance(row: {
  readonly source_kind: KnowledgeSourceKind;
  readonly source_system: string;
  readonly source_ref: string;
  readonly source_uri: string | null;
  readonly source_captured_at: Date | string;
  readonly source_author: string | null;
}): KnowledgeSourceProvenance {
  return {
    sourceKind: row.source_kind,
    sourceSystem: row.source_system,
    sourceRef: row.source_ref,
    capturedAt: toIso(row.source_captured_at),
    ...(row.source_uri ? { sourceUri: row.source_uri } : {}),
    ...(row.source_author ? { author: row.source_author } : {}),
  };
}

export function mapKnowledgeRetention(row: {
  readonly retention_mode: KnowledgeRetentionMode;
  readonly retention_ttl_seconds: number | null;
  readonly expires_at: Date | string | null;
}): KnowledgeRetentionPolicy {
  return {
    mode: row.retention_mode,
    ...(row.retention_ttl_seconds !== null ? { ttlSeconds: Number(row.retention_ttl_seconds) } : {}),
    ...(row.expires_at !== null ? { expiresAt: toIso(row.expires_at) } : {}),
  };
}

export function mapKnowledgeDocument(row: KnowledgeDocumentJoinRow): KnowledgeDocumentView {
  return {
    documentId: String(row.id),
    workspaceId: String(row.workspace_id),
    externalKey: String(row.external_key),
    status: row.status,
    currentRevisionId: String(row.current_revision_id),
    currentRevisionNumber: Number(row.current_revision_number),
    isSynthetic: Boolean(row.is_synthetic),
    category: row.category ?? 'general',
    approvalStatus: row.approval_status ?? 'approved',
    approvedBy: row.approved_by ?? null,
    approvedAt: row.approved_at ? toIso(row.approved_at) : null,
    effectiveFrom: row.effective_from ? toIso(row.effective_from) : null,
    effectiveUntil: row.effective_until ? toIso(row.effective_until) : null,
    allowedRoles: row.allowed_roles ?? null,
    excludeFromAiRetrieval: Boolean(row.exclude_from_ai_retrieval),
    title: String(row.title),
    provenance: mapKnowledgeProvenance(row),
    retention: mapKnowledgeRetention(row),
    tombstonedAt: row.tombstoned_at ? toIso(row.tombstoned_at) : null,
    tombstonedBy: row.tombstoned_by ?? null,
    tombstoneReason: row.tombstone_reason ?? null,
    createdBy: String(row.created_by),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function mapKnowledgeRevision(row: KnowledgeRevisionRow): KnowledgeRevisionSummary {
  return {
    revisionId: String(row.id),
    documentId: String(row.document_id),
    workspaceId: String(row.workspace_id),
    revisionNumber: Number(row.revision_number),
    supersedesRevisionId: row.supersedes_revision_id ? String(row.supersedes_revision_id) : null,
    title: String(row.title),
    contentDigest: row.content_digest,
    chunkerVersion: row.chunker_version,
    chunkCount: Number(row.chunk_count),
    isSynthetic: Boolean(row.is_synthetic),
    category: row.category ?? 'general',
    approvalStatus: row.approval_status ?? 'approved',
    approvedBy: row.approved_by ?? null,
    approvedAt: row.approved_at ? toIso(row.approved_at) : null,
    effectiveFrom: row.effective_from ? toIso(row.effective_from) : null,
    effectiveUntil: row.effective_until ? toIso(row.effective_until) : null,
    provenance: mapKnowledgeProvenance(row),
    retention: mapKnowledgeRetention(row),
    createdBy: String(row.created_by),
    createdAt: toIso(row.created_at),
  };
}

export function mapKnowledgeCandidate(row: KnowledgeCandidateRow): LexicalCandidateChunk {
  return {
    documentId: String(row.document_id),
    externalKey: String(row.external_key),
    title: String(row.title),
    revisionId: String(row.revision_id),
    revisionNumber: Number(row.revision_number),
    chunkId: String(row.chunk_id),
    chunkIndex: Number(row.chunk_index),
    content: String(row.content),
    normalizedTokens: Array.isArray(row.normalized_tokens) ? row.normalized_tokens.map(String) : [],
    isSynthetic: Boolean(row.is_synthetic),
    provenance: mapKnowledgeProvenance(row),
  };
}

export function buildKnowledgeListQuery(
  workspaceId: string,
  query: {
    readonly status?: KnowledgeDocumentStatus;
    readonly sourceKind?: KnowledgeSourceKind;
    readonly category?: KnowledgeCategory;
    readonly approvalStatus?: KnowledgeApprovalStatus;
    readonly includeExpired?: boolean;
    readonly limit?: number;
  },
): { readonly sql: string; readonly values: unknown[] } {
  const values: unknown[] = [workspaceId];
  const filters = ['d.workspace_id = $1'];
  if (query.status) {
    values.push(query.status);
    filters.push(`d.status = $${values.length}`);
  }
  if (query.sourceKind) {
    values.push(query.sourceKind);
    filters.push(`r.source_kind = $${values.length}`);
  }
  if (query.category) {
    values.push(query.category);
    filters.push(`d.category = $${values.length}`);
  }
  if (query.approvalStatus) {
    values.push(query.approvalStatus);
    filters.push(`d.approval_status = $${values.length}`);
  }
  if (!query.includeExpired) {
    filters.push('(d.expires_at IS NULL OR d.expires_at > clock_timestamp())');
  }
  values.push(query.limit ?? 50);
  return {
    sql: `${KNOWLEDGE_DOC_SELECT} WHERE ${filters.join(' AND ')} ORDER BY d.updated_at DESC, d.id ASC LIMIT $${values.length}`,
    values,
  };
}

export function buildKnowledgeCandidatesQuery(
  workspaceId: string,
  options: {
    readonly sourceKind?: KnowledgeSourceKind;
    readonly isSynthetic?: boolean;
    readonly actorRole?: string;
    readonly queryTerms?: readonly string[];
    readonly asOfIso: string;
  },
): { readonly sql: string; readonly values: unknown[] } {
  const values: unknown[] = [workspaceId, options.asOfIso];
  const filters = [
    'd.workspace_id = $1',
    `d.status = 'active'`,
    `d.approval_status = 'approved'`,
    'COALESCE(d.exclude_from_ai_retrieval, FALSE) = FALSE',
    '(d.expires_at IS NULL OR d.expires_at > $2::timestamptz)',
    '(d.effective_from IS NULL OR d.effective_from <= $2::timestamptz)',
    '(d.effective_until IS NULL OR d.effective_until > $2::timestamptz)',
  ];
  if (options.actorRole) {
    values.push(options.actorRole);
    filters.push(`(d.allowed_roles IS NULL OR array_length(d.allowed_roles, 1) IS NULL OR $${values.length}::text = ANY(d.allowed_roles))`);
  }
  if (options.isSynthetic !== undefined) {
    values.push(options.isSynthetic);
    filters.push(`d.is_synthetic = $${values.length}`);
  }
  if (options.sourceKind) {
    values.push(options.sourceKind);
    filters.push(`r.source_kind = $${values.length}`);
  }
  if (options.queryTerms && options.queryTerms.length > 0) {
    values.push([...options.queryTerms]);
    filters.push(`c.normalized_tokens && $${values.length}::text[]`);
  }
  return {
    sql: `${KNOWLEDGE_CANDIDATE_SELECT} WHERE ${filters.join(' AND ')} ORDER BY d.id ASC, c.chunk_index ASC`,
    values,
  };
}
