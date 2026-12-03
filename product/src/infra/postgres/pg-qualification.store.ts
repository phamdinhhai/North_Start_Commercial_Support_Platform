import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PostgresService } from './postgres.service';
import type { QualificationInput, QualificationRecord, QualificationStore } from '../../ports/qualification';
import { PilotDomainError } from '../../ports/pilot-loop.types';

@Injectable()
export class PgQualificationStore implements QualificationStore {
  constructor(@Inject(PostgresService) private readonly db: PostgresService) {}

  async latest(workspaceId: string, leadId: string) {
    const result = await this.db.query<Record<string, unknown>>(
      `SELECT id,lead_id,workspace_id,actor,native_observation_id,provider_lead_id,source_evidence_ref,
              contact_kind,contact_value,contact_validity,requirements,decision,expected_lead_version,idempotency_key,recorded_at
         FROM pilot_lead_qualification WHERE workspace_id=$1 AND lead_id=$2 ORDER BY recorded_at DESC,id DESC LIMIT 1`,
      [workspaceId, leadId],
    );
    return result.rows[0] ? this.map(result.rows[0]) : undefined;
  }

  async record(workspaceId: string, leadId: string, actor: string, input: QualificationInput): Promise<QualificationRecord> {
    return this.db.withTransaction(async tx => {
      const lead = await tx.query<{ version: number; source_envelope_id: string | null }>(
        'SELECT version,source_envelope_id FROM lead WHERE id=$1 AND workspace_id=$2 FOR UPDATE', [leadId, workspaceId]);
      if (!lead.rows[0]) throw new PilotDomainError('LEAD_NOT_FOUND', 404, 'lead not found');
      if (lead.rows[0].version !== input.expectedLeadVersion) throw new PilotDomainError('STALE_VERSION', 409, 'lead version is stale');
      if (lead.rows[0].source_envelope_id !== input.sourceEvidenceRef) throw new PilotDomainError('EVIDENCE_NOT_RELATED', 422, 'qualification evidence is not the Lead source evidence');
      const existing = await tx.query<Record<string, unknown>>(
        `SELECT id,lead_id,workspace_id,actor,native_observation_id,provider_lead_id,source_evidence_ref,
                contact_kind,contact_value,contact_validity,requirements,decision,expected_lead_version,idempotency_key,recorded_at
           FROM pilot_lead_qualification WHERE workspace_id=$1 AND lead_id=$2 AND actor=$3 AND idempotency_key=$4`,
        [workspaceId, leadId, actor, input.idempotencyKey]);
      if (existing.rows[0]) return this.map(existing.rows[0]);
      const id = randomUUID();
      const result = await tx.query<Record<string, unknown>>(
        `INSERT INTO pilot_lead_qualification
          (id,lead_id,workspace_id,actor,native_observation_id,provider_lead_id,source_evidence_ref,contact_kind,contact_value,contact_validity,requirements,decision,expected_lead_version,idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING id,lead_id,workspace_id,actor,native_observation_id,provider_lead_id,source_evidence_ref,contact_kind,contact_value,contact_validity,requirements,decision,expected_lead_version,idempotency_key,recorded_at`,
        [id, leadId, workspaceId, actor, input.nativeObservationId, input.providerLeadId, input.sourceEvidenceRef, input.contactKind,
          input.contactValue ?? null, input.contactValidity, input.requirements ?? null, input.decision, input.expectedLeadVersion, input.idempotencyKey]);
      await tx.query(
        `INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value,reason)
         VALUES ('lead',$1,$2,$3,'qualification_recorded',$4::jsonb,'Marketing qualification decision')`,
        [leadId, workspaceId, actor, JSON.stringify({ decision: input.decision, nativeObservationId: input.nativeObservationId, providerLeadId: input.providerLeadId, contactValidity: input.contactValidity })]);
      return this.map(result.rows[0]);
    });
  }

  private map(row: Record<string, unknown>): QualificationRecord {
    return { id: String(row.id), leadId: String(row.lead_id), workspaceId: String(row.workspace_id), actor: String(row.actor),
      nativeObservationId: String(row.native_observation_id), providerLeadId: String(row.provider_lead_id), sourceEvidenceRef: String(row.source_evidence_ref),
      contactKind: row.contact_kind as QualificationRecord['contactKind'], contactValue: row.contact_value == null ? undefined : String(row.contact_value),
      contactValidity: row.contact_validity as QualificationRecord['contactValidity'], requirements: row.requirements == null ? undefined : String(row.requirements),
      decision: row.decision as QualificationRecord['decision'], expectedLeadVersion: Number(row.expected_lead_version), idempotencyKey: String(row.idempotency_key), recordedAt: new Date(String(row.recorded_at)).toISOString() };
  }
}
