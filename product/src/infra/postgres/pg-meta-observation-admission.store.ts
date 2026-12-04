import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PostgresService } from './postgres.service';
import type { ContentDigester } from '../../ports/content-digester';
import { versionedDigest } from '../../domain/content-digest/versioned-content-digest';
import type { MetaObservationAdmissionInput, MetaObservationAdmissionRecord, MetaObservationAdmissionStore } from '../../ports/meta-observation-admission';
import { PilotDomainError } from '../../ports/pilot-loop.types';

@Injectable()
export class PgMetaObservationAdmissionStore implements MetaObservationAdmissionStore {
  constructor(@Inject(PostgresService) private readonly db: PostgresService, private readonly digester: ContentDigester) {}
  async find(workspaceId: string, leadId: string, nativeObservationId: string) {
    const result = await this.db.query<Record<string, unknown>>(`SELECT id,lead_id,workspace_id,commercial_envelope_id,native_observation_id,provider_lead_id,receipt_id,actor,recorded_at FROM pilot_meta_observation_admission WHERE workspace_id=$1 AND lead_id=$2 AND native_observation_id=$3`, [workspaceId, leadId, nativeObservationId]);
    return result.rows[0] ? this.map(result.rows[0]) : undefined;
  }
  async hasLeadAdmission(workspaceId: string, leadId: string) {
    const result = await this.db.query('SELECT 1 FROM pilot_meta_observation_admission WHERE workspace_id=$1 AND lead_id=$2 LIMIT 1', [workspaceId, leadId]);
    return result.rows.length > 0;
  }
  async admit(actor: string, input: MetaObservationAdmissionInput) {
    return this.db.withTransaction(async tx => {
      const lead = await tx.query<{ version: number; owner_user_id: string | null }>('SELECT version,owner_user_id FROM lead WHERE id=$1 AND workspace_id=$2 FOR UPDATE', [input.leadId, input.workspaceId]);
      if (!lead.rows[0]) throw new PilotDomainError('LEAD_NOT_FOUND', 404, 'lead not found');
      if (lead.rows[0].version !== input.expectedLeadVersion) throw new PilotDomainError('STALE_VERSION', 409, 'lead version is stale');
      if (lead.rows[0].owner_user_id !== actor) throw new PilotDomainError('NOT_OWNER', 403, 'only the current Lead owner may admit evidence');
      const existing = await tx.query<Record<string, unknown>>('SELECT id,lead_id,workspace_id,commercial_envelope_id,native_observation_id,provider_lead_id,receipt_id,actor,recorded_at FROM pilot_meta_observation_admission WHERE workspace_id=$1 AND lead_id=$2 AND actor=$3 AND idempotency_key=$4', [input.workspaceId, input.leadId, actor, input.idempotencyKey]);
      if (existing.rows[0]) return this.map(existing.rows[0]);
      const conflicting = await tx.query('SELECT 1 FROM pilot_meta_observation_admission WHERE workspace_id=$1 AND lead_id=$2 AND native_observation_id=$3 AND (actor<>$4 OR idempotency_key<>$5)', [input.workspaceId, input.leadId, input.nativeObservationId, actor, input.idempotencyKey]);
      if (conflicting.rows[0]) throw new PilotDomainError('IDEMPOTENCY_CONFLICT', 409, 'observation is already admitted with another intent');
      const envelopeId = randomUUID();
      const rawPayload = { pageId: input.pageId, formId: input.formId, providerLeadId: input.providerLeadId, receiptId: input.receiptId };
      const digest = versionedDigest(this.digester, input.workspaceId, 'envelope', JSON.stringify(rawPayload));
      await tx.query(`INSERT INTO commercial_envelope(id,schema_version,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,raw_payload_digest,mapping_status,is_synthetic,acquisition_mode,acquisition_source) VALUES($1,1,$2,'meta-lead-ads',$3,'lead_observation',$4,$5::jsonb,$6,$7::jsonb,'mapped',true,'automatic_observation','system')`, [envelopeId, input.workspaceId, input.nativeObservationId, input.sourceCapturedAt, JSON.stringify(rawPayload), digest.value, JSON.stringify(digest)]);
      const admissionId = randomUUID();
      const result = await tx.query<Record<string, unknown>>(`INSERT INTO pilot_meta_observation_admission(id,lead_id,workspace_id,commercial_envelope_id,native_observation_id,provider_lead_id,receipt_id,actor,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,lead_id,workspace_id,commercial_envelope_id,native_observation_id,provider_lead_id,receipt_id,actor,recorded_at`, [admissionId, input.leadId, input.workspaceId, envelopeId, input.nativeObservationId, input.providerLeadId, input.receiptId, actor, input.idempotencyKey]);
      await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value,reason) VALUES('lead',$1,$2,$3,'meta_observation_admitted',$4::jsonb,'Explicit Meta observation evidence admission')`, [input.leadId, input.workspaceId, actor, JSON.stringify({ nativeObservationId: input.nativeObservationId, providerLeadId: input.providerLeadId, receiptId: input.receiptId, commercialEnvelopeId: envelopeId })]);
      return this.map(result.rows[0]);
    });
  }
  private map(row: Record<string, unknown>): MetaObservationAdmissionRecord { return { admissionId: String(row.id), leadId: String(row.lead_id), workspaceId: String(row.workspace_id), commercialEnvelopeId: String(row.commercial_envelope_id), nativeObservationId: String(row.native_observation_id), providerLeadId: String(row.provider_lead_id), receiptId: String(row.receipt_id), actor: String(row.actor), recordedAt: new Date(String(row.recorded_at)).toISOString() }; }
}
