import type { ContentDigest } from '../../ports/content-digester';
import type {
  KNOWLEDGE_CHUNKER_VERSION,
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
