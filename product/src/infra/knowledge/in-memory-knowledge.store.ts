import { randomUUID } from 'node:crypto';
import {
  KNOWLEDGE_CHUNKER_VERSION,
  type KnowledgeChunkRecord,
  type KnowledgeDocumentView,
  type KnowledgeRevisionSummary,
  type KnowledgeSourceKind,
  type LexicalCandidateChunk,
} from '../../domain/knowledge/knowledge';
import {
  KnowledgeError,
  type KnowledgeApproveResult,
  type KnowledgeIngestResult,
  type KnowledgeListQuery,
  type KnowledgePersistRevisionInput,
  type KnowledgePurgeExpiredResult,
  type KnowledgeStore,
  type KnowledgeTombstoneResult,
} from '../../ports/knowledge';

export interface KnowledgeAuditEvent {
  readonly id: string;
  readonly entityType: 'knowledge-document';
  readonly entityId: string;
  readonly workspaceId: string;
  readonly actor: string;
  readonly eventType: string;
  readonly previousValue?: unknown;
  readonly newValue: unknown;
  readonly reason?: string;
  readonly timestamp: string;
}

interface StoredDocument {
  document: KnowledgeDocumentView;
  readonly revisions: KnowledgeRevisionSummary[];
  readonly chunksByRevision: Map<string, readonly KnowledgeChunkRecord[]>;
}

/**
 * In-memory knowledge store for local/test DB-less mode (explicitly never selected in production/pilot).
 * Preserves append-only revision immutability, cross-workspace isolation, and append-only audit log.
 */
export class InMemoryKnowledgeStore implements KnowledgeStore {
  private readonly docsById = new Map<string, StoredDocument>();
  private readonly docIdByWorkspaceKey = new Map<string, string>();
  private readonly audits: KnowledgeAuditEvent[] = [];

  constructor(private readonly clock: () => Date = () => new Date()) {}

  private workspaceKey(workspaceId: string, externalKey: string): string {
    return `${workspaceId}\u0000${externalKey}`;
  }

  private recordAudit(event: Omit<KnowledgeAuditEvent, 'id' | 'entityType' | 'timestamp'>): void {
    this.audits.push({
      id: randomUUID(),
      entityType: 'knowledge-document',
      timestamp: this.clock().toISOString(),
      ...event,
    });
  }

  listAuditForWorkspace(workspaceId: string): readonly KnowledgeAuditEvent[] {
    return this.audits.filter((entry) => entry.workspaceId === workspaceId);
  }

  async ingestRevision(input: KnowledgePersistRevisionInput): Promise<KnowledgeIngestResult> {
    const key = this.workspaceKey(input.workspaceId, input.externalKey);
    const existingId = this.docIdByWorkspaceKey.get(key);
    const existing = existingId ? this.docsById.get(existingId) ?? null : null;
    const currentRevisionNumber = existing ? existing.document.currentRevisionNumber : 0;

    if (input.expectedRevision !== undefined && input.expectedRevision !== currentRevisionNumber) {
      throw new KnowledgeError('REVISION_CONFLICT', 409);
    }
    if (existing && existing.document.status === 'tombstoned') {
      throw new KnowledgeError('REVISION_CONFLICT', 409, 'Cannot append a revision to a tombstoned document.');
    }
    if (existing && existing.document.isSynthetic !== input.isSynthetic) {
      throw new KnowledgeError('REVISION_CONFLICT', 409, 'Document synthetic classification cannot change.');
    }

    const nowIso = this.clock().toISOString();
    const documentId = existing ? existing.document.documentId : randomUUID();
    const revisionId = randomUUID();
    const revisionNumber = currentRevisionNumber + 1;
    const supersedesRevisionId = existing ? existing.document.currentRevisionId : null;

    const revision: KnowledgeRevisionSummary = Object.freeze({
      revisionId,
      documentId,
      workspaceId: input.workspaceId,
      revisionNumber,
      supersedesRevisionId,
      title: input.title,
      contentDigest: input.contentDigest,
      chunkerVersion: KNOWLEDGE_CHUNKER_VERSION,
      chunkCount: input.chunks.length,
      isSynthetic: input.isSynthetic,
      category: input.category,
      approvalStatus: input.approvalStatus,
      approvedBy: input.approvedBy,
      approvedAt: input.approvedAt,
      effectiveFrom: input.effectiveFrom,
      effectiveUntil: input.effectiveUntil,
      allowedRoles: input.allowedRoles ?? null,
      excludeFromAiRetrieval: Boolean(input.excludeFromAiRetrieval),
      provenance: { ...input.provenance },
      retention: { ...input.retention },
      createdBy: input.actorId,
      createdAt: nowIso,
    });

    const chunkRecords: readonly KnowledgeChunkRecord[] = Object.freeze(
      input.chunks.map((chunk) =>
        Object.freeze({
          ...chunk,
          normalizedTokens: [...chunk.normalizedTokens],
          chunkId: randomUUID(),
          documentId,
          revisionId,
          revisionNumber,
          workspaceId: input.workspaceId,
        }),
      ),
    );

    const document: KnowledgeDocumentView = Object.freeze({
      documentId,
      workspaceId: input.workspaceId,
      externalKey: input.externalKey,
      status: 'active',
      currentRevisionId: revisionId,
      currentRevisionNumber: revisionNumber,
      isSynthetic: input.isSynthetic,
      category: input.category,
      approvalStatus: input.approvalStatus,
      approvedBy: input.approvedBy,
      approvedAt: input.approvedAt,
      effectiveFrom: input.effectiveFrom,
      effectiveUntil: input.effectiveUntil,
      allowedRoles: input.allowedRoles ?? null,
      excludeFromAiRetrieval: Boolean(input.excludeFromAiRetrieval),
      title: input.title,
      provenance: { ...input.provenance },
      retention: { ...input.retention },
      tombstonedAt: null,
      tombstonedBy: null,
      tombstoneReason: null,
      createdBy: existing ? existing.document.createdBy : input.actorId,
      createdAt: existing ? existing.document.createdAt : nowIso,
      updatedAt: nowIso,
    });

    if (existing) {
      existing.document = document;
      existing.revisions.push(revision);
      existing.chunksByRevision.set(revisionId, chunkRecords);
    } else {
      this.docIdByWorkspaceKey.set(key, documentId);
      this.docsById.set(documentId, {
        document,
        revisions: [revision],
        chunksByRevision: new Map([[revisionId, chunkRecords]]),
      });
    }

    this.recordAudit({
      entityId: documentId,
      workspaceId: input.workspaceId,
      actor: input.actorId,
      eventType: existing ? 'KNOWLEDGE_REVISION_APPENDED' : 'KNOWLEDGE_DOCUMENT_INGESTED',
      previousValue: existing
        ? { currentRevisionId: existing.revisions[existing.revisions.length - 2]?.revisionId, currentRevisionNumber }
        : undefined,
      newValue: {
        documentId,
        externalKey: input.externalKey,
        revisionId,
        revisionNumber,
        supersedesRevisionId,
        contentDigest: input.contentDigest,
        chunkCount: input.chunks.length,
        isSynthetic: input.isSynthetic,
        category: input.category,
        approvalStatus: input.approvalStatus,
        effectiveFrom: input.effectiveFrom,
        effectiveUntil: input.effectiveUntil,
        provenance: input.provenance,
        retention: input.retention,
      },
    });

    return { document, revision, created: !existing };
  }

  async getDocument(workspaceId: string, documentId: string): Promise<KnowledgeDocumentView | null> {
    const stored = this.docsById.get(documentId);
    if (!stored || stored.document.workspaceId !== workspaceId) return null;
    return stored.document;
  }

  async listDocuments(workspaceId: string, query: KnowledgeListQuery = {}): Promise<readonly KnowledgeDocumentView[]> {
    const nowMs = this.clock().getTime();
    const limit = query.limit ?? 50;
    return [...this.docsById.values()]
      .map((entry) => entry.document)
      .filter((doc) => {
        if (doc.workspaceId !== workspaceId) return false;
        if (query.status && doc.status !== query.status) return false;
        if (query.sourceKind && doc.provenance.sourceKind !== query.sourceKind) return false;
        if (query.category && doc.category !== query.category) return false;
        if (query.approvalStatus && doc.approvalStatus !== query.approvalStatus) return false;
        if (!query.includeExpired && doc.retention.expiresAt && Date.parse(doc.retention.expiresAt) <= nowMs) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.documentId.localeCompare(b.documentId))
      .slice(0, limit);
  }

  async listRevisions(workspaceId: string, documentId: string): Promise<readonly KnowledgeRevisionSummary[]> {
    const stored = this.docsById.get(documentId);
    if (!stored || stored.document.workspaceId !== workspaceId) return [];
    return [...stored.revisions].sort((a, b) => b.revisionNumber - a.revisionNumber);
  }

  async loadActiveLexicalCandidates(
    workspaceId: string,
    options: {
      readonly sourceKind?: KnowledgeSourceKind;
      readonly isSynthetic?: boolean;
      readonly actorRole?: string;
      readonly queryTerms?: readonly string[];
      readonly asOfIso: string;
    },
  ): Promise<{ readonly asOf: string; readonly candidates: readonly LexicalCandidateChunk[] }> {
    const asOfMs = Date.parse(options.asOfIso);
    const termSet = options.queryTerms && options.queryTerms.length > 0 ? new Set(options.queryTerms) : null;
    const candidates: LexicalCandidateChunk[] = [];
    const entries = [...this.docsById.values()].sort((a, b) => a.document.documentId.localeCompare(b.document.documentId));

    for (const stored of entries) {
      const doc = stored.document;
      if (doc.workspaceId !== workspaceId) continue;
      if (doc.status !== 'active') continue;
      if (doc.approvalStatus !== 'approved') continue;
      if (doc.excludeFromAiRetrieval) continue;
      if (options.actorRole && doc.allowedRoles && doc.allowedRoles.length > 0 && !doc.allowedRoles.includes(options.actorRole)) continue;
      if (options.isSynthetic !== undefined && doc.isSynthetic !== options.isSynthetic) continue;
      if (doc.retention.expiresAt && !(Date.parse(doc.retention.expiresAt) > asOfMs)) continue;
      if (doc.effectiveFrom && !(Date.parse(doc.effectiveFrom) <= asOfMs)) continue;
      if (doc.effectiveUntil && !(Date.parse(doc.effectiveUntil) > asOfMs)) continue;
      if (options.sourceKind && doc.provenance.sourceKind !== options.sourceKind) continue;

      const chunks = stored.chunksByRevision.get(doc.currentRevisionId) ?? [];
      for (const chunk of chunks) {
        if (termSet && !chunk.normalizedTokens.some((tok) => termSet.has(tok))) continue;
        candidates.push({
          documentId: doc.documentId,
          externalKey: doc.externalKey,
          title: doc.title,
          revisionId: doc.currentRevisionId,
          revisionNumber: doc.currentRevisionNumber,
          chunkId: chunk.chunkId,
          chunkIndex: chunk.chunkIndex,
          content: chunk.content,
          normalizedTokens: chunk.normalizedTokens,
          isSynthetic: doc.isSynthetic,
          provenance: doc.provenance,
        });
      }
    }

    return { asOf: options.asOfIso, candidates };
  }

  async approveDocument(input: {
    readonly workspaceId: string;
    readonly documentId: string;
    readonly actorId: string;
    readonly expectedRevision: number;
    readonly approvedAtIso: string;
    readonly note?: string;
  }): Promise<KnowledgeApproveResult> {
    const stored = this.docsById.get(input.documentId);
    if (!stored || stored.document.workspaceId !== input.workspaceId) {
      throw new KnowledgeError('NOT_FOUND', 404);
    }
    if (stored.document.status === 'tombstoned') {
      throw new KnowledgeError('REVISION_CONFLICT', 409, 'Cannot approve a tombstoned document.');
    }
    if (stored.document.currentRevisionNumber !== input.expectedRevision) {
      throw new KnowledgeError('REVISION_CONFLICT', 409);
    }

    const transitioned = stored.document.approvalStatus === 'draft';
    if (transitioned) {
      const previousApproval = stored.document.approvalStatus;
      stored.document = Object.freeze({
        ...stored.document,
        approvalStatus: 'approved',
        approvedBy: input.actorId,
        approvedAt: input.approvedAtIso,
        updatedAt: input.approvedAtIso,
      });
      this.recordAudit({
        entityId: input.documentId,
        workspaceId: input.workspaceId,
        actor: input.actorId,
        eventType: 'KNOWLEDGE_DOCUMENT_APPROVED',
        previousValue: {
          approvalStatus: previousApproval,
          currentRevisionId: stored.document.currentRevisionId,
          currentRevisionNumber: stored.document.currentRevisionNumber,
        },
        newValue: {
          approvalStatus: 'approved',
          currentRevisionId: stored.document.currentRevisionId,
          currentRevisionNumber: stored.document.currentRevisionNumber,
          approvedBy: input.actorId,
          approvedAt: input.approvedAtIso,
        },
        reason: input.note,
      });
    }

    return {
      document: stored.document,
      approvedRevisionId: stored.document.currentRevisionId,
      approvedRevisionNumber: stored.document.currentRevisionNumber,
      transitioned,
    };
  }

  async tombstoneDocument(input: {
    readonly workspaceId: string;
    readonly documentId: string;
    readonly actorId: string;
    readonly reason: string;
    readonly expectedRevision?: number;
  }): Promise<KnowledgeTombstoneResult> {
    const stored = this.docsById.get(input.documentId);
    if (!stored || stored.document.workspaceId !== input.workspaceId) {
      throw new KnowledgeError('NOT_FOUND', 404);
    }
    if (!stored.document.isSynthetic) {
      throw new KnowledgeError('DELETION_POLICY_BLOCKED', 422);
    }
    if (input.expectedRevision !== undefined && stored.document.currentRevisionNumber !== input.expectedRevision) {
      throw new KnowledgeError('REVISION_CONFLICT', 409);
    }

    if (stored.document.status !== 'tombstoned') {
      const nowIso = this.clock().toISOString();
      const previousStatus = stored.document.status;
      stored.document = Object.freeze({
        ...stored.document,
        status: 'tombstoned',
        tombstonedAt: nowIso,
        tombstonedBy: input.actorId,
        tombstoneReason: input.reason,
        updatedAt: nowIso,
      });
      this.recordAudit({
        entityId: input.documentId,
        workspaceId: input.workspaceId,
        actor: input.actorId,
        eventType: 'KNOWLEDGE_DOCUMENT_TOMBSTONED',
        previousValue: { status: previousStatus, currentRevisionNumber: stored.document.currentRevisionNumber },
        newValue: {
          status: 'tombstoned',
          disposition: 'TOMBSTONED_HISTORY_RETAINED',
          physicalDeletionPerformed: false,
        },
        reason: input.reason,
      });
    }

    return {
      document: stored.document,
      disposition: 'TOMBSTONED_HISTORY_RETAINED',
      physicalDeletionPerformed: false,
    };
  }

  async purgeExpiredSynthetic(input: {
    readonly workspaceId: string;
    readonly actorId: string;
    readonly asOfIso?: string;
  }): Promise<KnowledgePurgeExpiredResult> {
    const asOf = input.asOfIso ? new Date(input.asOfIso).toISOString() : this.clock().toISOString();
    const asOfMs = Date.parse(asOf);
    const ids: string[] = [];

    const entries = [...this.docsById.values()].sort((a, b) => a.document.documentId.localeCompare(b.document.documentId));
    for (const stored of entries) {
      const doc = stored.document;
      if (doc.workspaceId !== input.workspaceId) continue;
      if (doc.status !== 'active' || !doc.isSynthetic) continue;
      if (doc.retention.mode !== 'synthetic_ttl_tombstone' || !doc.retention.expiresAt) continue;
      if (Date.parse(doc.retention.expiresAt) > asOfMs) continue;

      stored.document = Object.freeze({
        ...doc,
        status: 'tombstoned',
        tombstonedAt: asOf,
        tombstonedBy: input.actorId,
        tombstoneReason: 'synthetic_ttl_expired',
        updatedAt: asOf,
      });
      this.recordAudit({
        entityId: doc.documentId,
        workspaceId: input.workspaceId,
        actor: input.actorId,
        eventType: 'KNOWLEDGE_SYNTHETIC_TTL_TOMBSTONED',
        previousValue: { status: 'active', currentRevisionNumber: doc.currentRevisionNumber },
        newValue: {
          status: 'tombstoned',
          asOf,
          disposition: 'SYNTHETIC_TTL_TOMBSTONED_HISTORY_RETAINED',
          physicalDeletionPerformed: false,
        },
        reason: 'synthetic_ttl_expired',
      });
      ids.push(doc.documentId);
    }

    return {
      asOf,
      tombstonedDocumentIds: ids,
      tombstonedCount: ids.length,
      disposition: 'SYNTHETIC_TTL_TOMBSTONED_HISTORY_RETAINED',
      physicalDeletionPerformed: false,
    };
  }
}
