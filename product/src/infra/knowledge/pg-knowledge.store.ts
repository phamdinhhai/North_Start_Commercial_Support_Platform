import { randomUUID } from 'node:crypto';
import {
  KNOWLEDGE_CHUNKER_VERSION,
  type KnowledgeApprovalStatus,
  type KnowledgeDocumentStatus,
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
import type { TransactionRunner } from '../postgres/migrator';
import type { SqlExecutor } from '../postgres/postgres.service';
import {
  KNOWLEDGE_DOC_SELECT,
  KNOWLEDGE_INSERT_CHUNK_SQL,
  KNOWLEDGE_INSERT_DOC_SQL,
  KNOWLEDGE_INSERT_REV_SQL,
  KNOWLEDGE_LIST_REVISIONS_SQL,
  KNOWLEDGE_UPDATE_DOC_REVISION_SQL,
  buildKnowledgeCandidatesQuery,
  buildKnowledgeListQuery,
  mapKnowledgeCandidate,
  mapKnowledgeDocument,
  mapKnowledgeRevision,
  type KnowledgeCandidateRow,
  type KnowledgeDocumentJoinRow,
  type KnowledgeRevisionRow,
} from './pg-knowledge.mappers';

/**
 * PostgreSQL store for KB-01 / KB-02 workspace-scoped knowledge.
 * Every mutation writes an atomic `audit_record` row inside the same transaction (I-05, QA-35).
 */
export class PgKnowledgeStore implements KnowledgeStore {
  constructor(private readonly db: TransactionRunner & SqlExecutor) {}

  private async audit(
    tx: SqlExecutor,
    params: {
      readonly workspaceId: string;
      readonly entityId: string;
      readonly actorId: string;
      readonly eventType: string;
      readonly previousValue?: unknown;
      readonly newValue: unknown;
      readonly reason?: string;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, previous_value, new_value, event_type, reason)
       VALUES ('knowledge-document', $1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)`,
      [
        params.entityId,
        params.workspaceId,
        params.actorId,
        params.previousValue === undefined ? null : JSON.stringify(params.previousValue),
        JSON.stringify(params.newValue),
        params.eventType,
        params.reason ?? null,
      ],
    );
  }

  async ingestRevision(input: KnowledgePersistRevisionInput): Promise<KnowledgeIngestResult> {
    return this.db.withTransaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
        `kb-doc:${input.workspaceId}`,
        input.externalKey,
      ]);

      const existingRes = await tx.query<{
        id: string;
        status: KnowledgeDocumentStatus;
        is_synthetic: boolean;
        current_revision_id: string;
        current_revision_number: number;
      }>(
        `SELECT id, status, is_synthetic, current_revision_id, current_revision_number
           FROM knowledge_document
          WHERE workspace_id = $1 AND external_key = $2
          FOR UPDATE`,
        [input.workspaceId, input.externalKey],
      );

      const existing = existingRes.rows[0] ?? null;
      const currentRevisionNumber = existing ? Number(existing.current_revision_number) : 0;

      if (input.expectedRevision !== undefined && input.expectedRevision !== currentRevisionNumber) {
        throw new KnowledgeError('REVISION_CONFLICT', 409);
      }
      if (existing && existing.status === 'tombstoned') {
        throw new KnowledgeError('REVISION_CONFLICT', 409, 'Cannot append a revision to a tombstoned document.');
      }
      if (existing && Boolean(existing.is_synthetic) !== input.isSynthetic) {
        throw new KnowledgeError('REVISION_CONFLICT', 409, 'Document synthetic classification cannot change.');
      }

      const documentId = existing ? String(existing.id) : randomUUID();
      const revisionId = randomUUID();
      const nextRevisionNumber = currentRevisionNumber + 1;
      const supersedesRevisionId = existing ? String(existing.current_revision_id) : null;
      const retentionTtl = input.retention.ttlSeconds ?? null;
      const expiresAt = input.retention.expiresAt ?? null;

      if (!existing) {
        await tx.query(KNOWLEDGE_INSERT_DOC_SQL, [
          documentId, input.workspaceId, input.externalKey, input.isSynthetic,
          input.category, input.approvalStatus, input.approvedBy, input.approvedAt, input.effectiveFrom, input.effectiveUntil,
          revisionId, nextRevisionNumber, input.retention.mode, retentionTtl, expiresAt, input.actorId,
          input.allowedRoles ?? null, Boolean(input.excludeFromAiRetrieval),
        ]);
      }

      const revRes = await tx.query<KnowledgeRevisionRow>(KNOWLEDGE_INSERT_REV_SQL, [
        revisionId, input.workspaceId, documentId, nextRevisionNumber, supersedesRevisionId,
        input.title, input.content, JSON.stringify(input.contentDigest), KNOWLEDGE_CHUNKER_VERSION, input.chunks.length,
        input.isSynthetic, input.category, input.approvalStatus, input.approvedBy, input.approvedAt, input.effectiveFrom, input.effectiveUntil,
        input.provenance.sourceKind, input.provenance.sourceSystem, input.provenance.sourceRef, input.provenance.sourceUri ?? null,
        input.provenance.capturedAt, input.provenance.author ?? null, input.retention.mode, retentionTtl, expiresAt, input.actorId,
      ]);

      for (const chunk of input.chunks) {
        await tx.query(KNOWLEDGE_INSERT_CHUNK_SQL, [
          randomUUID(), input.workspaceId, documentId, revisionId, nextRevisionNumber,
          chunk.chunkIndex, chunk.startOffset, chunk.endOffset, chunk.content, chunk.normalizedTokens, chunk.tokenCount,
        ]);
      }

      if (existing) {
        await tx.query(KNOWLEDGE_UPDATE_DOC_REVISION_SQL, [
          input.workspaceId, documentId, revisionId, nextRevisionNumber,
          input.category, input.approvalStatus, input.approvedBy, input.approvedAt, input.effectiveFrom, input.effectiveUntil,
          input.retention.mode, retentionTtl, expiresAt,
          input.allowedRoles ?? null, Boolean(input.excludeFromAiRetrieval),
        ]);
      }

      const docRes = await tx.query<KnowledgeDocumentJoinRow>(
        `${KNOWLEDGE_DOC_SELECT} WHERE d.workspace_id = $1 AND d.id = $2`,
        [input.workspaceId, documentId],
      );
      const document = mapKnowledgeDocument(docRes.rows[0]);
      const revision = mapKnowledgeRevision(revRes.rows[0]);

      await this.audit(tx, {
        workspaceId: input.workspaceId,
        entityId: documentId,
        actorId: input.actorId,
        eventType: existing ? 'KNOWLEDGE_REVISION_APPENDED' : 'KNOWLEDGE_DOCUMENT_INGESTED',
        previousValue: existing
          ? { currentRevisionId: existing.current_revision_id, currentRevisionNumber }
          : undefined,
        newValue: {
          documentId,
          externalKey: input.externalKey,
          revisionId,
          revisionNumber: nextRevisionNumber,
          supersedesRevisionId,
          contentDigest: input.contentDigest,
          chunkCount: input.chunks.length,
          isSynthetic: input.isSynthetic,
          category: input.category,
          approvalStatus: input.approvalStatus,
          effectiveFrom: input.effectiveFrom,
          effectiveUntil: input.effectiveUntil,
          sourceKind: input.provenance.sourceKind,
          sourceSystem: input.provenance.sourceSystem,
          sourceRef: input.provenance.sourceRef,
          retention: input.retention,
        },
      });

      return { document, revision, created: !existing };
    });
  }

  async getDocument(workspaceId: string, documentId: string): Promise<KnowledgeDocumentView | null> {
    const res = await this.db.query<KnowledgeDocumentJoinRow>(
      `${KNOWLEDGE_DOC_SELECT} WHERE d.workspace_id = $1 AND d.id = $2`,
      [workspaceId, documentId],
    );
    return res.rows[0] ? mapKnowledgeDocument(res.rows[0]) : null;
  }

  async listDocuments(workspaceId: string, query: KnowledgeListQuery = {}): Promise<readonly KnowledgeDocumentView[]> {
    const built = buildKnowledgeListQuery(workspaceId, query);
    const res = await this.db.query<KnowledgeDocumentJoinRow>(built.sql, built.values);
    return res.rows.map(mapKnowledgeDocument);
  }

  async listRevisions(workspaceId: string, documentId: string): Promise<readonly KnowledgeRevisionSummary[]> {
    const res = await this.db.query<KnowledgeRevisionRow>(KNOWLEDGE_LIST_REVISIONS_SQL, [workspaceId, documentId]);
    return res.rows.map(mapKnowledgeRevision);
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
    const built = buildKnowledgeCandidatesQuery(workspaceId, options);
    const res = await this.db.query<KnowledgeCandidateRow>(built.sql, built.values);
    return { asOf: options.asOfIso, candidates: res.rows.map(mapKnowledgeCandidate) };
  }

  async approveDocument(input: {
    readonly workspaceId: string;
    readonly documentId: string;
    readonly actorId: string;
    readonly expectedRevision: number;
    readonly approvedAtIso: string;
    readonly note?: string;
  }): Promise<KnowledgeApproveResult> {
    return this.db.withTransaction(async (tx) => {
      const existingRes = await tx.query<{
        id: string;
        status: KnowledgeDocumentStatus;
        approval_status: KnowledgeApprovalStatus;
        current_revision_id: string;
        current_revision_number: number;
      }>(
        `SELECT id, status, approval_status, current_revision_id, current_revision_number
           FROM knowledge_document
          WHERE workspace_id = $1 AND id = $2
          FOR UPDATE`,
        [input.workspaceId, input.documentId],
      );
      const existing = existingRes.rows[0];
      if (!existing) throw new KnowledgeError('NOT_FOUND', 404);
      if (existing.status === 'tombstoned') {
        throw new KnowledgeError('REVISION_CONFLICT', 409, 'Cannot approve a tombstoned document.');
      }
      if (Number(existing.current_revision_number) !== input.expectedRevision) {
        throw new KnowledgeError('REVISION_CONFLICT', 409);
      }

      const transitioned = existing.approval_status === 'draft';
      if (transitioned) {
        await tx.query(
          `UPDATE knowledge_document
              SET approval_status = 'approved',
                  approved_by = $3,
                  approved_at = $4::timestamptz,
                  updated_at = $4::timestamptz
            WHERE workspace_id = $1 AND id = $2`,
          [input.workspaceId, input.documentId, input.actorId, input.approvedAtIso],
        );
        await this.audit(tx, {
          workspaceId: input.workspaceId,
          entityId: input.documentId,
          actorId: input.actorId,
          eventType: 'KNOWLEDGE_DOCUMENT_APPROVED',
          previousValue: {
            approvalStatus: existing.approval_status,
            currentRevisionId: existing.current_revision_id,
            currentRevisionNumber: Number(existing.current_revision_number),
          },
          newValue: {
            approvalStatus: 'approved',
            currentRevisionId: existing.current_revision_id,
            currentRevisionNumber: Number(existing.current_revision_number),
            approvedBy: input.actorId,
            approvedAt: input.approvedAtIso,
          },
          reason: input.note,
        });
      }

      const docRes = await tx.query<KnowledgeDocumentJoinRow>(
        `${KNOWLEDGE_DOC_SELECT} WHERE d.workspace_id = $1 AND d.id = $2`,
        [input.workspaceId, input.documentId],
      );
      const document = mapKnowledgeDocument(docRes.rows[0]);
      return {
        document,
        approvedRevisionId: document.currentRevisionId,
        approvedRevisionNumber: document.currentRevisionNumber,
        transitioned,
      };
    });
  }

  async tombstoneDocument(input: {
    readonly workspaceId: string;
    readonly documentId: string;
    readonly actorId: string;
    readonly reason: string;
    readonly expectedRevision?: number;
  }): Promise<KnowledgeTombstoneResult> {
    return this.db.withTransaction(async (tx) => {
      const existingRes = await tx.query<{
        id: string;
        status: KnowledgeDocumentStatus;
        is_synthetic: boolean;
        current_revision_number: number;
      }>(
        `SELECT id, status, is_synthetic, current_revision_number
           FROM knowledge_document
          WHERE workspace_id = $1 AND id = $2
          FOR UPDATE`,
        [input.workspaceId, input.documentId],
      );
      const existing = existingRes.rows[0];
      if (!existing) throw new KnowledgeError('NOT_FOUND', 404);
      if (!existing.is_synthetic) throw new KnowledgeError('DELETION_POLICY_BLOCKED', 422);
      if (input.expectedRevision !== undefined && Number(existing.current_revision_number) !== input.expectedRevision) {
        throw new KnowledgeError('REVISION_CONFLICT', 409);
      }

      if (existing.status !== 'tombstoned') {
        await tx.query(
          `UPDATE knowledge_document
              SET status = 'tombstoned',
                  tombstoned_at = transaction_timestamp(),
                  tombstoned_by = $3,
                  tombstone_reason = $4,
                  updated_at = transaction_timestamp()
            WHERE workspace_id = $1 AND id = $2`,
          [input.workspaceId, input.documentId, input.actorId, input.reason],
        );
        await this.audit(tx, {
          workspaceId: input.workspaceId,
          entityId: input.documentId,
          actorId: input.actorId,
          eventType: 'KNOWLEDGE_DOCUMENT_TOMBSTONED',
          previousValue: { status: existing.status, currentRevisionNumber: Number(existing.current_revision_number) },
          newValue: {
            status: 'tombstoned',
            disposition: 'TOMBSTONED_HISTORY_RETAINED',
            physicalDeletionPerformed: false,
          },
          reason: input.reason,
        });
      }

      const docRes = await tx.query<KnowledgeDocumentJoinRow>(
        `${KNOWLEDGE_DOC_SELECT} WHERE d.workspace_id = $1 AND d.id = $2`,
        [input.workspaceId, input.documentId],
      );
      return {
        document: mapKnowledgeDocument(docRes.rows[0]),
        disposition: 'TOMBSTONED_HISTORY_RETAINED',
        physicalDeletionPerformed: false,
      };
    });
  }

  async purgeExpiredSynthetic(input: {
    readonly workspaceId: string;
    readonly actorId: string;
    readonly asOfIso?: string;
  }): Promise<KnowledgePurgeExpiredResult> {
    return this.db.withTransaction(async (tx) => {
      const asOfRes = await tx.query<{ as_of: Date }>(
        input.asOfIso ? 'SELECT $1::timestamptz AS as_of' : 'SELECT transaction_timestamp() AS as_of',
        input.asOfIso ? [input.asOfIso] : [],
      );
      const asOf = asOfRes.rows[0].as_of.toISOString();

      const dueRes = await tx.query<{ id: string; current_revision_number: number }>(
        `SELECT id, current_revision_number
           FROM knowledge_document
          WHERE workspace_id = $1
            AND status = 'active'
            AND is_synthetic = true
            AND retention_mode = 'synthetic_ttl_tombstone'
            AND expires_at IS NOT NULL
            AND expires_at <= $2::timestamptz
          ORDER BY id ASC
          FOR UPDATE`,
        [input.workspaceId, asOf],
      );

      const ids: string[] = [];
      for (const row of dueRes.rows) {
        const docId = String(row.id);
        await tx.query(
          `UPDATE knowledge_document
              SET status = 'tombstoned',
                  tombstoned_at = $3::timestamptz,
                  tombstoned_by = $4,
                  tombstone_reason = 'synthetic_ttl_expired',
                  updated_at = $3::timestamptz
            WHERE workspace_id = $1 AND id = $2`,
          [input.workspaceId, docId, asOf, input.actorId],
        );
        await this.audit(tx, {
          workspaceId: input.workspaceId,
          entityId: docId,
          actorId: input.actorId,
          eventType: 'KNOWLEDGE_SYNTHETIC_TTL_TOMBSTONED',
          previousValue: { status: 'active', currentRevisionNumber: Number(row.current_revision_number) },
          newValue: {
            status: 'tombstoned',
            asOf,
            disposition: 'SYNTHETIC_TTL_TOMBSTONED_HISTORY_RETAINED',
            physicalDeletionPerformed: false,
          },
          reason: 'synthetic_ttl_expired',
        });
        ids.push(docId);
      }

      return {
        asOf,
        tombstonedDocumentIds: ids,
        tombstonedCount: ids.length,
        disposition: 'SYNTHETIC_TTL_TOMBSTONED_HISTORY_RETAINED',
        physicalDeletionPerformed: false,
      };
    });
  }
}
