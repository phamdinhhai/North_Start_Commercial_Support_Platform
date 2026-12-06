import { randomUUID } from 'node:crypto';
import {
  KNOWLEDGE_CHUNKER_VERSION,
  type KnowledgeDocumentStatus,
  type KnowledgeDocumentView,
  type KnowledgeRevisionSummary,
  type KnowledgeSourceKind,
  type LexicalCandidateChunk,
} from '../../domain/knowledge/knowledge';
import {
  KnowledgeError,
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
  mapKnowledgeCandidate,
  mapKnowledgeDocument,
  mapKnowledgeRevision,
  type KnowledgeCandidateRow,
  type KnowledgeDocumentJoinRow,
  type KnowledgeRevisionRow,
} from './pg-knowledge.mappers';

/**
 * PostgreSQL store for KB-01 workspace-scoped knowledge.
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
        await tx.query(
          `INSERT INTO knowledge_document (
             id, workspace_id, external_key, status, is_synthetic,
             current_revision_id, current_revision_number,
             retention_mode, retention_ttl_seconds, expires_at, created_by
           ) VALUES ($1, $2, $3, 'active', $4, $5, $6, $7, $8, $9::timestamptz, $10)`,
          [
            documentId,
            input.workspaceId,
            input.externalKey,
            input.isSynthetic,
            revisionId,
            nextRevisionNumber,
            input.retention.mode,
            retentionTtl,
            expiresAt,
            input.actorId,
          ],
        );
      }

      const revRes = await tx.query<KnowledgeRevisionRow>(
        `INSERT INTO knowledge_revision (
           id, workspace_id, document_id, revision_number, supersedes_revision_id,
           title, content, content_digest, chunker_version, chunk_count,
           is_synthetic, source_kind, source_system, source_ref, source_uri,
           source_captured_at, source_author,
           retention_mode, retention_ttl_seconds, expires_at, created_by
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8::jsonb, $9, $10,
           $11, $12, $13, $14, $15,
           $16::timestamptz, $17,
           $18, $19, $20::timestamptz, $21
         ) RETURNING *`,
        [
          revisionId,
          input.workspaceId,
          documentId,
          nextRevisionNumber,
          supersedesRevisionId,
          input.title,
          input.content,
          JSON.stringify(input.contentDigest),
          KNOWLEDGE_CHUNKER_VERSION,
          input.chunks.length,
          input.isSynthetic,
          input.provenance.sourceKind,
          input.provenance.sourceSystem,
          input.provenance.sourceRef,
          input.provenance.sourceUri ?? null,
          input.provenance.capturedAt,
          input.provenance.author ?? null,
          input.retention.mode,
          retentionTtl,
          expiresAt,
          input.actorId,
        ],
      );

      for (const chunk of input.chunks) {
        await tx.query(
          `INSERT INTO knowledge_chunk (
             id, workspace_id, document_id, revision_id, revision_number,
             chunk_index, start_offset, end_offset, content, normalized_tokens, token_count
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11)`,
          [
            randomUUID(),
            input.workspaceId,
            documentId,
            revisionId,
            nextRevisionNumber,
            chunk.chunkIndex,
            chunk.startOffset,
            chunk.endOffset,
            chunk.content,
            chunk.normalizedTokens,
            chunk.tokenCount,
          ],
        );
      }

      if (existing) {
        await tx.query(
          `UPDATE knowledge_document
              SET current_revision_id = $3,
                  current_revision_number = $4,
                  retention_mode = $5,
                  retention_ttl_seconds = $6,
                  expires_at = $7::timestamptz,
                  updated_at = transaction_timestamp()
            WHERE workspace_id = $1 AND id = $2`,
          [
            input.workspaceId,
            documentId,
            revisionId,
            nextRevisionNumber,
            input.retention.mode,
            retentionTtl,
            expiresAt,
          ],
        );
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
    if (!query.includeExpired) {
      filters.push('(d.expires_at IS NULL OR d.expires_at > clock_timestamp())');
    }
    values.push(query.limit ?? 50);

    const res = await this.db.query<KnowledgeDocumentJoinRow>(
      `${KNOWLEDGE_DOC_SELECT}
        WHERE ${filters.join(' AND ')}
        ORDER BY d.updated_at DESC, d.id ASC
        LIMIT $${values.length}`,
      values,
    );
    return res.rows.map(mapKnowledgeDocument);
  }

  async listRevisions(workspaceId: string, documentId: string): Promise<readonly KnowledgeRevisionSummary[]> {
    const res = await this.db.query<KnowledgeRevisionRow>(
      `SELECT id, workspace_id, document_id, revision_number, supersedes_revision_id,
              title, content_digest, chunker_version, chunk_count, is_synthetic,
              source_kind, source_system, source_ref, source_uri,
              source_captured_at, source_author,
              retention_mode, retention_ttl_seconds, expires_at, created_by, created_at
         FROM knowledge_revision
        WHERE workspace_id = $1 AND document_id = $2
        ORDER BY revision_number DESC`,
      [workspaceId, documentId],
    );
    return res.rows.map(mapKnowledgeRevision);
  }

  async loadActiveLexicalCandidates(
    workspaceId: string,
    options: { readonly sourceKind?: KnowledgeSourceKind; readonly asOfIso: string },
  ): Promise<{ readonly asOf: string; readonly candidates: readonly LexicalCandidateChunk[] }> {
    const values: unknown[] = [workspaceId, options.asOfIso];
    const filters = [
      'd.workspace_id = $1',
      `d.status = 'active'`,
      '(d.expires_at IS NULL OR d.expires_at > $2::timestamptz)',
    ];
    if (options.sourceKind) {
      values.push(options.sourceKind);
      filters.push(`r.source_kind = $${values.length}`);
    }

    const res = await this.db.query<KnowledgeCandidateRow>(
      `SELECT d.id AS document_id, d.external_key, r.title, r.id AS revision_id, r.revision_number,
              c.id AS chunk_id, c.chunk_index, c.content, c.normalized_tokens,
              r.is_synthetic, r.source_kind, r.source_system, r.source_ref, r.source_uri,
              r.source_captured_at, r.source_author
         FROM knowledge_document d
         JOIN knowledge_revision r
           ON r.workspace_id = d.workspace_id AND r.document_id = d.id AND r.id = d.current_revision_id
         JOIN knowledge_chunk c
           ON c.workspace_id = r.workspace_id AND c.document_id = r.document_id AND c.revision_id = r.id
        WHERE ${filters.join(' AND ')}
        ORDER BY d.id ASC, c.chunk_index ASC`,
      values,
    );

    return { asOf: options.asOfIso, candidates: res.rows.map(mapKnowledgeCandidate) };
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
