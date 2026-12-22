/**
 * KB-01 Workspace-Scoped Knowledge Ports & Error Taxonomy.
 *
 * Architecture checker rule: ports may import only `domain/*` and sibling `ports/*`.
 * Reuses `AuthContext` (ADR-006) and `ContentDigest` / `ContentDigester` (ADR-009).
 */

import type { ContentDigest } from './content-digester';
import type {
  KnowledgeApprovalStatus,
  KnowledgeCategory,
  KnowledgeChunkDraft,
  KnowledgeDocumentStatus,
  KnowledgeDocumentView,
  KnowledgeRetentionPolicy,
  KnowledgeRevisionSummary,
  KnowledgeSearchHit,
  KnowledgeSourceKind,
  KnowledgeSourceProvenance,
  LexicalCandidateChunk,
} from '../domain/knowledge/knowledge';

export type KnowledgeErrorCode =
  | 'KNOWLEDGE_DISABLED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'NOT_FOUND'
  | 'REVISION_CONFLICT'
  | 'SYNTHETIC_ONLY_REQUIRED'
  | 'DELETION_POLICY_BLOCKED'
  | 'DURABLE_STORAGE_REQUIRED';

export class KnowledgeError extends Error {
  constructor(
    readonly code: KnowledgeErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'KnowledgeError';
  }
}

export interface KnowledgeFeatureConfig {
  /** ADR-007: disabled by default until explicitly enabled. */
  readonly enabled: boolean;
  /** Default true in KB-01: restricts ingestion to synthetic fixtures only. */
  readonly syntheticOnly: boolean;
  /** KB-02 opt-in: enables governed real business knowledge documents when true (defaults to false). */
  readonly allowRealDocuments?: boolean;
}

export interface KnowledgeIngestInput {
  readonly externalKey: string;
  readonly title: string;
  readonly content: string;
  readonly isSynthetic: boolean;
  /** Optimistic concurrency guard: 0 for a new document, or currentRevisionNumber when appending a revision. */
  readonly expectedRevision?: number;
  readonly category?: KnowledgeCategory;
  readonly approvalStatus?: KnowledgeApprovalStatus;
  readonly effectiveFrom?: string | null;
  readonly effectiveUntil?: string | null;
  readonly provenance: KnowledgeSourceProvenance;
  readonly retention?: KnowledgeRetentionPolicy;
  readonly allowedRoles?: readonly string[] | null;
  readonly excludeFromAiRetrieval?: boolean;
}

export interface KnowledgePersistRevisionInput {
  readonly workspaceId: string;
  readonly actorId: string;
  readonly externalKey: string;
  readonly title: string;
  readonly content: string;
  readonly contentDigest: ContentDigest;
  readonly isSynthetic: boolean;
  readonly expectedRevision?: number;
  readonly category: KnowledgeCategory;
  readonly approvalStatus: KnowledgeApprovalStatus;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly effectiveFrom: string | null;
  readonly effectiveUntil: string | null;
  readonly provenance: KnowledgeSourceProvenance;
  readonly retention: KnowledgeRetentionPolicy;
  readonly chunks: readonly KnowledgeChunkDraft[];
  readonly allowedRoles?: readonly string[] | null;
  readonly excludeFromAiRetrieval?: boolean;
}

export interface KnowledgeApproveInput {
  readonly expectedRevision: number;
  readonly note?: string;
}

export interface KnowledgeApproveResult {
  readonly document: KnowledgeDocumentView;
  readonly approvedRevisionId: string;
  readonly approvedRevisionNumber: number;
  readonly transitioned: boolean;
}

export interface KnowledgeIngestResult {
  readonly document: KnowledgeDocumentView;
  readonly revision: KnowledgeRevisionSummary;
  readonly created: boolean;
}

export interface KnowledgeListQuery {
  readonly status?: KnowledgeDocumentStatus;
  readonly sourceKind?: KnowledgeSourceKind;
  readonly category?: KnowledgeCategory;
  readonly approvalStatus?: KnowledgeApprovalStatus;
  readonly includeExpired?: boolean;
  readonly limit?: number;
}

export interface KnowledgeSearchQuery {
  readonly query: string;
  readonly sourceKind?: KnowledgeSourceKind;
  readonly isSynthetic?: boolean;
  readonly limit?: number;
}

export interface KnowledgeSearchResult {
  readonly query: string;
  readonly retrievalMode: 'deterministic-lexical-v1';
  readonly asOf: string;
  readonly totalCandidates: number;
  readonly hits: readonly KnowledgeSearchHit[];
  readonly completeness: 'UNKNOWN';
}

export interface KnowledgeTombstoneInput {
  readonly reason: string;
  readonly expectedRevision?: number;
}

export interface KnowledgeTombstoneResult {
  readonly document: KnowledgeDocumentView;
  readonly disposition: 'TOMBSTONED_HISTORY_RETAINED';
  readonly physicalDeletionPerformed: false;
}

export interface KnowledgePurgeExpiredResult {
  readonly asOf: string;
  readonly tombstonedDocumentIds: readonly string[];
  readonly tombstonedCount: number;
  readonly disposition: 'SYNTHETIC_TTL_TOMBSTONED_HISTORY_RETAINED';
  readonly physicalDeletionPerformed: false;
}

export interface KnowledgeStore {
  ingestRevision(input: KnowledgePersistRevisionInput): Promise<KnowledgeIngestResult>;
  getDocument(workspaceId: string, documentId: string): Promise<KnowledgeDocumentView | null>;
  listDocuments(workspaceId: string, query?: KnowledgeListQuery): Promise<readonly KnowledgeDocumentView[]>;
  listRevisions(workspaceId: string, documentId: string): Promise<readonly KnowledgeRevisionSummary[]>;
  loadActiveLexicalCandidates(
    workspaceId: string,
    options: {
      readonly sourceKind?: KnowledgeSourceKind;
      readonly isSynthetic?: boolean;
      readonly actorRole?: string;
      readonly queryTerms?: readonly string[];
      readonly asOfIso: string;
    },
  ): Promise<{ readonly asOf: string; readonly candidates: readonly LexicalCandidateChunk[] }>;
  approveDocument(input: {
    readonly workspaceId: string;
    readonly documentId: string;
    readonly actorId: string;
    readonly expectedRevision: number;
    readonly approvedAtIso: string;
    readonly note?: string;
  }): Promise<KnowledgeApproveResult>;
  tombstoneDocument(input: {
    readonly workspaceId: string;
    readonly documentId: string;
    readonly actorId: string;
    readonly reason: string;
    readonly expectedRevision?: number;
  }): Promise<KnowledgeTombstoneResult>;
  purgeExpiredSynthetic(input: {
    readonly workspaceId: string;
    readonly actorId: string;
    readonly asOfIso?: string;
  }): Promise<KnowledgePurgeExpiredResult>;
}

export const KNOWLEDGE_STORE = Symbol('KNOWLEDGE_STORE');
export const KNOWLEDGE_FEATURE_CONFIG = Symbol('KNOWLEDGE_FEATURE_CONFIG');
