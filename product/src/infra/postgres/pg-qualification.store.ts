import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PostgresService } from './postgres.service';
import type { QualificationInput, QualificationRecord, QualificationStore } from '../../ports/qualification';
import { PilotDomainError } from '../../ports/pilot-loop.types';
import type { ContentDigester } from '../../ports/content-digester';

@Injectable()
export class PgQualificationStore implements QualificationStore {
  constructor(@Inject(PostgresService) private readonly db: PostgresService, private readonly digester: ContentDigester) {}

  async latest(workspaceId: string, leadId: string) {
    const result = await this.db.query<Record<string, unknown>>(
      `SELECT id,lead_id,workspace_id,actor,native_observation_id,provider_lead_id,source_evidence_ref,
              contact_kind,contact_available,contact_value_digest,contact_validity,requirements_digest,decision,expected_lead_version,idempotency_key,recorded_at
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
      const admitted = await tx.query<{ native_observation_id: string; provider_lead_id: string; commercial_envelope_id: string }>(
        `SELECT a.native_observation_id,a.provider_lead_id,a.commercial_envelope_id
           FROM pilot_meta_observation_admission a
           JOIN integration_receipt r ON r.id=a.receipt_id
           JOIN integration_enrollment e ON e.id=r.enrollment_id
          WHERE a.workspace_id=$1 AND a.lead_id=$2 AND a.commercial_envelope_id=$3
            AND a.native_observation_id=$5 AND e.scope->>'workspaceId'=$1
            AND (r.metadata #>> '{observation,facts,providerResourceId}'=$4
              OR r.metadata->'observation'->'facts'->'leads' ? $4)`,
        [workspaceId, leadId, input.sourceEvidenceRef, input.providerLeadId, input.nativeObservationId],
      );
      const admittedObservation = Boolean(admitted.rows[0]);
      if (admittedObservation && (admitted.rows[0].native_observation_id !== input.nativeObservationId || admitted.rows[0].provider_lead_id !== input.providerLeadId)) {
        throw new PilotDomainError('EVIDENCE_NOT_RELATED', 422, 'qualification evidence is not related to this observation');
      }
      if (!admittedObservation && lead.rows[0].source_envelope_id !== input.sourceEvidenceRef) {
        throw new PilotDomainError('EVIDENCE_NOT_RELATED', 422, 'qualification evidence is not related to this Lead');
      }
      const observed = admittedObservation ? { rows: [{ count: 1 }] } : await tx.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM audit_record a
           JOIN integration_receipt r ON r.id=(a.new_value->>'receiptId')::uuid
           JOIN integration_enrollment e ON e.id=r.enrollment_id
          WHERE a.workspace_id=$1 AND a.entity_type='meta-lead-native-observation' AND a.entity_id=$2
            AND a.event_type='integration.meta-lead.observed'
            AND e.scope->>'workspaceId'=$1
            AND (r.metadata #>> '{observation,facts,providerResourceId}'=$3
              OR r.metadata->'observation'->'facts'->'leads' ? $3)`,
        [workspaceId, input.nativeObservationId, input.providerLeadId]);
      if (observed.rows[0]?.count !== 1) throw new PilotDomainError('EVIDENCE_NOT_FOUND', 422, 'native Meta observation is not authoritative');
      const contactAvailable = input.contactKind !== 'unknown' && Boolean(input.contactValue?.trim());
      const contactValueDigest = contactAvailable && input.contactValue
        ? this.digester.digest(workspaceId, 'message', input.contactValue.trim())
        : null;
      const requirementsDigest = input.requirements?.trim()
        ? this.digester.digest(workspaceId, 'message', input.requirements.trim())
        : null;
      const encodedContactDigest = contactValueDigest ? `${contactValueDigest.kid}:${contactValueDigest.value}` : null;
      const encodedRequirementsDigest = requirementsDigest ? `${requirementsDigest.kid}:${requirementsDigest.value}` : null;
      const existing = await tx.query<Record<string, unknown>>(
        `SELECT id,lead_id,workspace_id,actor,native_observation_id,provider_lead_id,source_evidence_ref,
                contact_kind,contact_available,contact_value_digest,contact_validity,requirements_digest,decision,expected_lead_version,idempotency_key,recorded_at
           FROM pilot_lead_qualification WHERE workspace_id=$1 AND lead_id=$2 AND actor=$3 AND idempotency_key=$4`,
        [workspaceId, leadId, actor, input.idempotencyKey]);
      if (existing.rows[0]) {
        const prev = this.map(existing.rows[0]);
        if (prev.nativeObservationId !== input.nativeObservationId ||
            prev.providerLeadId !== input.providerLeadId ||
            prev.sourceEvidenceRef !== input.sourceEvidenceRef ||
            prev.contactKind !== input.contactKind ||
            prev.contactAvailable !== contactAvailable ||
            (prev.contactValueDigest ?? null) !== encodedContactDigest ||
            prev.contactValidity !== input.contactValidity ||
            (prev.requirementsDigest ?? null) !== encodedRequirementsDigest ||
            prev.decision !== input.decision ||
            prev.expectedLeadVersion !== input.expectedLeadVersion) {
          throw new PilotDomainError('IDEMPOTENCY_CONFLICT', 409, 'idempotency key was already used with a different qualification payload');
        }
        return prev;
      }
      const id = randomUUID();
      const result = await tx.query<Record<string, unknown>>(
        `INSERT INTO pilot_lead_qualification
          (id,lead_id,workspace_id,actor,native_observation_id,provider_lead_id,source_evidence_ref,contact_kind,contact_available,contact_value_digest,contact_validity,requirements_digest,decision,expected_lead_version,idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING id,lead_id,workspace_id,actor,native_observation_id,provider_lead_id,source_evidence_ref,contact_kind,contact_available,contact_value_digest,contact_validity,requirements_digest,decision,expected_lead_version,idempotency_key,recorded_at`,
        [id, leadId, workspaceId, actor, input.nativeObservationId, input.providerLeadId, input.sourceEvidenceRef, input.contactKind,
          contactAvailable, encodedContactDigest, input.contactValidity,
          encodedRequirementsDigest, input.decision, input.expectedLeadVersion, input.idempotencyKey]);
      await tx.query(
        `INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value,reason)
         VALUES ('lead',$1,$2,$3,'qualification_recorded',$4::jsonb,'Marketing qualification decision')`,
        [leadId, workspaceId, actor, JSON.stringify({ decision: input.decision, nativeObservationId: input.nativeObservationId, providerLeadId: input.providerLeadId, sourceEvidenceRef: input.sourceEvidenceRef, contactValidity: input.contactValidity })]);
      return this.map(result.rows[0]);
    });
  }

  private map(row: Record<string, unknown>): QualificationRecord {
    return { id: String(row.id), leadId: String(row.lead_id), workspaceId: String(row.workspace_id), actor: String(row.actor),
      nativeObservationId: String(row.native_observation_id), providerLeadId: String(row.provider_lead_id), sourceEvidenceRef: String(row.source_evidence_ref),
      contactKind: row.contact_kind as QualificationRecord['contactKind'], contactAvailable: Boolean(row.contact_available),
      contactValueDigest: row.contact_value_digest == null ? undefined : String(row.contact_value_digest),
      contactValidity: row.contact_validity as QualificationRecord['contactValidity'], requirementsDigest: row.requirements_digest == null ? undefined : String(row.requirements_digest),
      decision: row.decision as QualificationRecord['decision'], expectedLeadVersion: Number(row.expected_lead_version), idempotencyKey: String(row.idempotency_key), recordedAt: new Date(String(row.recorded_at)).toISOString() };
  }
}
