import { randomUUID } from 'node:crypto';
import type {
  CopilotCorrectionRecord,
  CopilotCorrectionStore,
  ModelGenerationMode,
  RecordCopilotCorrectionInput,
} from '../../ports/model-provider';
import type { PostgresService } from '../postgres/postgres.service';

interface AuditCorrectionRow {
  readonly id: string;
  readonly entity_id: string;
  readonly workspace_id: string;
  readonly actor: string;
  readonly previous_value: {
    readonly originalDraft?: string;
    readonly generationMode?: ModelGenerationMode;
    readonly sourceDocumentIds?: readonly string[];
  } | null;
  readonly new_value: {
    readonly correctedDraft?: string;
    readonly generationMode?: ModelGenerationMode;
    readonly sourceDocumentIds?: readonly string[];
    readonly correlationId?: string | null;
  };
  readonly reason: string | null;
  readonly timestamp: string | Date;
}

function formatIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * Append-only PostgreSQL audit sink for human corrections of Copilot drafts (I-03 / I-05).
 * Writes strictly to `audit_record` with zero mutation to Lead/Customer/Handoff/Outcome/WorkItem.
 */
export class PgCopilotCorrectionStore implements CopilotCorrectionStore {
  constructor(private readonly db: PostgresService) {}

  async recordCorrection(input: RecordCopilotCorrectionInput): Promise<CopilotCorrectionRecord> {
    const correctionId = randomUUID();
    await this.db.query(
      `INSERT INTO audit_record (
         id, entity_type, entity_id, workspace_id, actor,
         previous_value, new_value, timestamp, reason, event_type
       )
       VALUES ($1, 'copilot-correction', $2, $3, $4, $5::jsonb, $6::jsonb, $7::timestamptz, $8, 'copilot_draft_human_corrected')`,
      [
        correctionId,
        input.leadId,
        input.workspaceId,
        input.actorUserId,
        JSON.stringify({
          originalDraft: input.originalDraft,
          generationMode: input.generationMode,
          sourceDocumentIds: input.sourceDocumentIds,
        }),
        JSON.stringify({
          correctedDraft: input.correctedDraft,
          generationMode: input.generationMode,
          sourceDocumentIds: input.sourceDocumentIds,
          correlationId: input.correlationId,
          autoSendForbidden: true,
          commercialStateMutated: false,
        }),
        input.recordedAtIso,
        input.reason ?? 'Human review correction recorded for Copilot draft',
      ],
    );

    return Object.freeze({
      correctionId,
      workspaceId: input.workspaceId,
      leadId: input.leadId,
      actorUserId: input.actorUserId,
      originalDraft: input.originalDraft,
      correctedDraft: input.correctedDraft,
      generationMode: input.generationMode,
      reason: input.reason,
      sourceDocumentIds: Object.freeze([...input.sourceDocumentIds]),
      correlationId: input.correlationId,
      recordedAt: input.recordedAtIso,
      review: 'HUMAN_CORRECTED_DRAFT_RECORDED' as const,
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
  }

  async listCorrectionsForLead(
    workspaceId: string,
    leadId: string,
  ): Promise<readonly CopilotCorrectionRecord[]> {
    const res = await this.db.query<AuditCorrectionRow>(
      `SELECT id, entity_id, workspace_id, actor, previous_value, new_value, reason, timestamp
         FROM audit_record
        WHERE workspace_id = $1
          AND entity_type = 'copilot-correction'
          AND entity_id = $2
          AND event_type = 'copilot_draft_human_corrected'
        ORDER BY timestamp ASC, id ASC`,
      [workspaceId, leadId],
    );

    return Object.freeze(
      res.rows.map((row) =>
        Object.freeze({
          correctionId: row.id,
          workspaceId: row.workspace_id,
          leadId: row.entity_id,
          actorUserId: row.actor,
          originalDraft: row.previous_value?.originalDraft ?? '',
          correctedDraft: row.new_value?.correctedDraft ?? '',
          generationMode: row.new_value?.generationMode ?? 'DETERMINISTIC_RULES',
          reason: row.reason,
          sourceDocumentIds: Object.freeze([...(row.new_value?.sourceDocumentIds ?? [])]),
          correlationId: row.new_value?.correlationId ?? null,
          recordedAt: formatIso(row.timestamp),
          review: 'HUMAN_CORRECTED_DRAFT_RECORDED' as const,
          autoSendForbidden: true as const,
          commercialStateMutated: false as const,
        }),
      ),
    );
  }
}

/**
 * Append-only in-memory audit sink for human corrections of Copilot drafts (local/test DB-less mode).
 */
export class InMemoryCopilotCorrectionStore implements CopilotCorrectionStore {
  private readonly records: CopilotCorrectionRecord[] = [];

  async recordCorrection(input: RecordCopilotCorrectionInput): Promise<CopilotCorrectionRecord> {
    const record: CopilotCorrectionRecord = Object.freeze({
      correctionId: randomUUID(),
      workspaceId: input.workspaceId,
      leadId: input.leadId,
      actorUserId: input.actorUserId,
      originalDraft: input.originalDraft,
      correctedDraft: input.correctedDraft,
      generationMode: input.generationMode,
      reason: input.reason,
      sourceDocumentIds: Object.freeze([...input.sourceDocumentIds]),
      correlationId: input.correlationId,
      recordedAt: input.recordedAtIso,
      review: 'HUMAN_CORRECTED_DRAFT_RECORDED' as const,
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
    this.records.push(record);
    return record;
  }

  async listCorrectionsForLead(
    workspaceId: string,
    leadId: string,
  ): Promise<readonly CopilotCorrectionRecord[]> {
    return Object.freeze(
      this.records.filter((entry) => entry.workspaceId === workspaceId && entry.leadId === leadId),
    );
  }
}
