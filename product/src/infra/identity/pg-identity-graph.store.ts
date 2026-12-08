import { randomUUID } from 'node:crypto';
import type {
  IdentityDismissReasonCode,
  IdentityEvidenceTier,
  IdentityLinkType,
  OrganizationKind,
  OrganizationRelationshipRole,
} from '../../domain/identity/identity-association-adr012';
import type {
  AppendCustomerOrgLinkInput,
  CreateIdentityLinkStoreInput,
  CreateOrganizationStoreInput,
  CrmOrganization,
  CustomerOrganizationLinkRecord,
  IdentityCandidateRecord,
  IdentityGraphStore,
  IdentityLinkRecordView,
  IdentityUnlinkRecordView,
  RecordIdentityCandidateInput,
} from '../../ports/identity-graph';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function extractTypedUuidRefs(refs: readonly string[]): {
  readonly customerIds: readonly string[];
  readonly leadIds: readonly string[];
  readonly organizationIds: readonly string[];
  readonly contactPointIds: readonly string[];
} {
  const customerIds: string[] = [];
  const leadIds: string[] = [];
  const organizationIds: string[] = [];
  const contactPointIds: string[] = [];
  for (const raw of refs) {
    const trimmed = raw.trim();
    const idx = trimmed.indexOf(':');
    if (idx <= 0) continue;
    const prefix = trimmed.slice(0, idx).toLowerCase();
    const id = trimmed.slice(idx + 1).trim();
    if (!UUID_RE.test(id)) continue;
    if (prefix === 'customer') customerIds.push(id);
    else if (prefix === 'lead') leadIds.push(id);
    else if (prefix === 'organization') organizationIds.push(id);
    else if (prefix === 'contact_point') contactPointIds.push(id);
  }
  return { customerIds, leadIds, organizationIds, contactPointIds };
}

export async function detectDownstreamReferences(
  exec: SqlExecutor,
  workspaceId: string,
  refs: readonly string[],
): Promise<boolean> {
  const { customerIds, leadIds, organizationIds, contactPointIds } = extractTypedUuidRefs(refs);
  if (
    customerIds.length === 0 &&
    leadIds.length === 0 &&
    organizationIds.length === 0 &&
    contactPointIds.length === 0
  ) {
    return false;
  }
  const res = await exec.query<{ exists_ref: boolean }>(
    `SELECT (
       EXISTS (
         SELECT 1 FROM crm_deal
          WHERE workspace_id = $1
            AND ((cardinality($2::uuid[]) > 0 AND customer_id = ANY($2::uuid[]))
              OR (cardinality($3::uuid[]) > 0 AND lead_id = ANY($3::uuid[])))
       )
       OR EXISTS (
         SELECT 1 FROM crm_order
          WHERE workspace_id = $1
            AND ((cardinality($2::uuid[]) > 0 AND customer_id = ANY($2::uuid[]))
              OR (cardinality($3::uuid[]) > 0 AND lead_id = ANY($3::uuid[])))
       )
       OR EXISTS (
         SELECT 1 FROM handoff
          WHERE workspace_id = $1
            AND cardinality($3::uuid[]) > 0 AND lead_id = ANY($3::uuid[])
       )
       OR EXISTS (
         SELECT 1 FROM crm_customer_lead_link
          WHERE workspace_id = $1
            AND ((cardinality($2::uuid[]) > 0 AND customer_id = ANY($2::uuid[]))
              OR (cardinality($3::uuid[]) > 0 AND lead_id = ANY($3::uuid[])))
       )
       OR EXISTS (
         SELECT 1 FROM crm_customer_organization_link
          WHERE workspace_id = $1
            AND cardinality($4::uuid[]) > 0 AND organization_id = ANY($4::uuid[])
       )
       OR EXISTS (
         SELECT 1 FROM crm_contact_point cp
          WHERE cp.workspace_id = $1
            AND cardinality($5::uuid[]) > 0 AND cp.id = ANY($5::uuid[])
            AND (
              EXISTS (SELECT 1 FROM crm_deal d WHERE d.workspace_id = $1 AND d.customer_id = cp.customer_id)
              OR EXISTS (SELECT 1 FROM crm_order o WHERE o.workspace_id = $1 AND o.customer_id = cp.customer_id)
            )
       )
     ) AS exists_ref`,
    [workspaceId, customerIds, leadIds, organizationIds, contactPointIds],
  );
  return Boolean(res.rows[0]?.exists_ref);
}

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapOrg(row: Record<string, unknown>): CrmOrganization {
  return Object.freeze({
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    displayName: String(row.display_name),
    organizationKind: row.organization_kind as OrganizationKind,
    notes: row.notes === null ? null : String(row.notes),
    customFields: (row.custom_fields ?? {}) as Readonly<Record<string, unknown>>,
    createdBy: String(row.created_by),
    createdAt: iso(row.created_at as Date | string),
    updatedAt: iso(row.updated_at as Date | string),
  });
}

function mapOrgLink(row: Record<string, unknown>): CustomerOrganizationLinkRecord {
  return Object.freeze({
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    customerId: String(row.customer_id),
    organizationId: String(row.organization_id),
    relationshipRole: row.relationship_role as OrganizationRelationshipRole,
    action: row.action as 'link' | 'unlink',
    reason: String(row.reason),
    evidenceRef: row.evidence_ref === null ? null : String(row.evidence_ref),
    supersedesLinkId: row.supersedes_link_id === null ? null : String(row.supersedes_link_id),
    actorId: String(row.actor_id),
    recordedAt: iso(row.recorded_at as Date | string),
  });
}

function mapCandidate(row: Record<string, unknown>): IdentityCandidateRecord {
  return Object.freeze({
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    sourceEntityType: row.source_entity_type as IdentityCandidateRecord['sourceEntityType'],
    sourceEntityId: String(row.source_entity_id),
    matchedEntityType: row.matched_entity_type as IdentityCandidateRecord['matchedEntityType'],
    matchedEntityId: String(row.matched_entity_id),
    matchSignal: String(row.match_signal),
    evidenceTier: row.evidence_tier as IdentityEvidenceTier,
    windowDays: Number(row.window_days),
    confidence: Number(row.confidence),
    rationale: String(row.rationale),
    evidenceRefs: Array.isArray(row.evidence_refs) ? (row.evidence_refs as string[]) : [],
    status: row.status as IdentityCandidateRecord['status'],
    dismissReasonCode: row.dismiss_reason_code === null ? null : (row.dismiss_reason_code as IdentityDismissReasonCode),
    dismissNote: row.dismiss_note === null ? null : String(row.dismiss_note),
    reviewedBy: row.reviewed_by === null ? null : String(row.reviewed_by),
    reviewedAt: row.reviewed_at === null ? null : iso(row.reviewed_at as Date | string),
    createdAt: iso(row.created_at as Date | string),
    autoMerged: false,
  });
}

function mapLink(row: Record<string, unknown>): IdentityLinkRecordView {
  return Object.freeze({
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    linkType: row.link_type as IdentityLinkType,
    sourceEntityRef: String(row.source_entity_ref),
    targetEntityRef: String(row.target_entity_ref),
    evidenceTier: row.evidence_tier as IdentityEvidenceTier,
    evidenceRefs: Array.isArray(row.evidence_refs) ? (row.evidence_refs as string[]) : [],
    reason: String(row.reason),
    actorUserId: String(row.actor_user_id),
    hasDownstreamReference: Boolean(row.has_downstream_reference),
    status: row.status as 'active' | 'unlinked',
    createdAt: iso(row.created_at as Date | string),
    autoMerged: false,
  });
}

function mapUnlink(row: Record<string, unknown>): IdentityUnlinkRecordView {
  return Object.freeze({
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    targetLinkId: String(row.target_link_id),
    actorUserId: String(row.actor_user_id),
    reason: String(row.reason),
    evidenceRef: row.evidence_ref === null ? null : String(row.evidence_ref),
    emittedAlertCode:
      row.emitted_alert_code === null ? null : (row.emitted_alert_code as 'IDENTITY_LINK_REVERSED_REVIEW'),
    unlinkedAt: iso(row.unlinked_at as Date | string),
    physicalDeletionPerformed: false,
  });
}

/**
 * PostgreSQL store for ADR-012 (migration 051).
 * All queries strictly filter by `workspace_id`; append-only history tables are
 * additionally guarded by PostgreSQL triggers (`enforce_adr012_identity_append_only`).
 */
export class PgIdentityGraphStore implements IdentityGraphStore {
  constructor(private readonly db: PostgresService) {}

  async createOrganization(input: CreateOrganizationStoreInput): Promise<CrmOrganization> {
    const id = randomUUID();
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO crm_organization (id, workspace_id, display_name, organization_kind, notes, custom_fields, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       RETURNING *`,
      [
        id,
        input.workspaceId,
        input.displayName,
        input.organizationKind,
        input.notes,
        JSON.stringify(input.customFields),
        input.actorId,
      ],
    );
    return mapOrg(res.rows[0]);
  }

  async listOrganizations(workspaceId: string, limit = 100): Promise<readonly CrmOrganization[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM crm_organization WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [workspaceId, Math.min(Math.max(limit, 1), 200)],
    );
    return Object.freeze(res.rows.map(mapOrg));
  }

  async getOrganization(workspaceId: string, organizationId: string): Promise<CrmOrganization | null> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM crm_organization WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, organizationId],
    );
    return res.rows[0] ? mapOrg(res.rows[0]) : null;
  }

  async appendCustomerOrgLink(input: AppendCustomerOrgLinkInput): Promise<CustomerOrganizationLinkRecord> {
    return this.db.withTransaction(async (tx) => {
      const prior = await tx.query<{ id: string }>(
        `SELECT id FROM crm_customer_organization_link
          WHERE workspace_id = $1 AND organization_id = $2 AND customer_id = $3
          ORDER BY recorded_at DESC, id DESC LIMIT 1`,
        [input.workspaceId, input.organizationId, input.customerId],
      );
      const id = randomUUID();
      const res = await tx.query<Record<string, unknown>>(
        `INSERT INTO crm_customer_organization_link (
           id, workspace_id, customer_id, organization_id, relationship_role,
           action, reason, evidence_ref, supersedes_link_id, actor_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [
          id,
          input.workspaceId,
          input.customerId,
          input.organizationId,
          input.relationshipRole,
          input.action,
          input.reason,
          input.evidenceRef,
          prior.rows[0]?.id ?? null,
          input.actorId,
        ],
      );
      return mapOrgLink(res.rows[0]);
    });
  }

  async listOrganizationLinks(
    workspaceId: string,
    organizationId: string,
  ): Promise<readonly CustomerOrganizationLinkRecord[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM crm_customer_organization_link
        WHERE workspace_id = $1 AND organization_id = $2
        ORDER BY recorded_at DESC, id DESC LIMIT 200`,
      [workspaceId, organizationId],
    );
    return Object.freeze(res.rows.map(mapOrgLink));
  }

  async recordCandidate(input: RecordIdentityCandidateInput): Promise<IdentityCandidateRecord> {
    const id = randomUUID();
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO crm_identity_candidate (
         id, workspace_id, source_entity_type, source_entity_id,
         matched_entity_type, matched_entity_id, match_signal,
         evidence_tier, window_days, confidence, rationale, evidence_refs
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'inferred', $8, $9, $10, $11::jsonb)
       RETURNING *`,
      [
        id,
        input.workspaceId,
        input.sourceEntityType,
        input.sourceEntityId,
        input.matchedEntityType,
        input.matchedEntityId,
        input.matchSignal,
        input.windowDays,
        input.confidence,
        input.rationale,
        JSON.stringify(input.evidenceRefs),
      ],
    );
    return mapCandidate(res.rows[0]);
  }

  async listCandidates(
    workspaceId: string,
    status?: 'pending_review' | 'linked' | 'dismissed',
  ): Promise<readonly IdentityCandidateRecord[]> {
    const res = status
      ? await this.db.query<Record<string, unknown>>(
          `SELECT * FROM crm_identity_candidate WHERE workspace_id = $1 AND status = $2 ORDER BY created_at DESC LIMIT 200`,
          [workspaceId, status],
        )
      : await this.db.query<Record<string, unknown>>(
          `SELECT * FROM crm_identity_candidate WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 200`,
          [workspaceId],
        );
    return Object.freeze(res.rows.map(mapCandidate));
  }

  async dismissCandidate(input: {
    readonly workspaceId: string;
    readonly candidateId: string;
    readonly dismissReasonCode: IdentityDismissReasonCode;
    readonly dismissNote: string | null;
    readonly actorId: string;
  }): Promise<IdentityCandidateRecord | null> {
    const res = await this.db.query<Record<string, unknown>>(
      `UPDATE crm_identity_candidate
          SET status = 'dismissed',
              dismiss_reason_code = $3,
              dismiss_note = $4,
              reviewed_by = $5,
              reviewed_at = now()
        WHERE workspace_id = $1 AND id = $2
        RETURNING *`,
      [input.workspaceId, input.candidateId, input.dismissReasonCode, input.dismissNote, input.actorId],
    );
    return res.rows[0] ? mapCandidate(res.rows[0]) : null;
  }

  async hasActiveDownstreamReferences(workspaceId: string, refs: readonly string[]): Promise<boolean> {
    return detectDownstreamReferences(this.db, workspaceId, refs);
  }

  async createIdentityLink(input: CreateIdentityLinkStoreInput): Promise<IdentityLinkRecordView> {
    return this.db.withTransaction(async (tx) => {
      const id = randomUUID();
      const hasDownstreamReference = await detectDownstreamReferences(tx, input.workspaceId, [
        input.sourceEntityRef,
        input.targetEntityRef,
      ]);
      const res = await tx.query<Record<string, unknown>>(
        `INSERT INTO crm_identity_link_record (
           id, workspace_id, link_type, source_entity_ref, target_entity_ref,
           evidence_tier, evidence_refs, reason, actor_user_id, has_downstream_reference
         )
         VALUES ($1, $2, $3, $4, $5, 'known', $6::jsonb, $7, $8, $9)
         RETURNING *`,
        [
          id,
          input.workspaceId,
          input.linkType,
          input.sourceEntityRef,
          input.targetEntityRef,
          JSON.stringify(input.evidenceRefs),
          input.reason,
          input.actorUserId,
          hasDownstreamReference,
        ],
      );
      await tx.query(
        `INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, new_value, event_type, reason)
         VALUES ('identity-link', $1, $2, $3, $4::jsonb, 'IDENTITY_LINK_CREATED', $5)`,
        [
          id,
          input.workspaceId,
          input.actorUserId,
          JSON.stringify({
            linkType: input.linkType,
            evidenceRefs: input.evidenceRefs,
            hasDownstreamReference,
          }),
          input.reason,
        ],
      );
      return mapLink(res.rows[0]);
    });
  }

  async listIdentityLinks(
    workspaceId: string,
    status?: 'active' | 'unlinked',
  ): Promise<readonly IdentityLinkRecordView[]> {
    const res = status
      ? await this.db.query<Record<string, unknown>>(
          `SELECT * FROM crm_identity_link_record WHERE workspace_id = $1 AND status = $2 ORDER BY created_at DESC LIMIT 200`,
          [workspaceId, status],
        )
      : await this.db.query<Record<string, unknown>>(
          `SELECT * FROM crm_identity_link_record WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 200`,
          [workspaceId],
        );
    return Object.freeze(res.rows.map(mapLink));
  }

  async getIdentityLink(workspaceId: string, linkId: string): Promise<IdentityLinkRecordView | null> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM crm_identity_link_record WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, linkId],
    );
    return res.rows[0] ? mapLink(res.rows[0]) : null;
  }

  async unlinkIdentityLink(input: {
    readonly workspaceId: string;
    readonly targetLinkId: string;
    readonly actorUserId: string;
    readonly reason: string;
    readonly evidenceRef: string | null;
    readonly emittedAlertCode: 'IDENTITY_LINK_REVERSED_REVIEW' | null;
  }): Promise<{ readonly link: IdentityLinkRecordView; readonly unlinkRecord: IdentityUnlinkRecordView } | null> {
    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<Record<string, unknown>>(
        `UPDATE crm_identity_link_record
            SET status = 'unlinked'
          WHERE workspace_id = $1 AND id = $2 AND status = 'active'
          RETURNING *`,
        [input.workspaceId, input.targetLinkId],
      );
      if (!updated.rows[0]) return null;

      const row = updated.rows[0];
      const txDownstream = await detectDownstreamReferences(tx, input.workspaceId, [
        String(row.source_entity_ref),
        String(row.target_entity_ref),
      ]);
      const effectiveAlertCode =
        input.emittedAlertCode ??
        (Boolean(row.has_downstream_reference) || txDownstream ? 'IDENTITY_LINK_REVERSED_REVIEW' : null);

      const unlinkId = randomUUID();
      const unlinkRes = await tx.query<Record<string, unknown>>(
        `INSERT INTO crm_identity_unlink_record (
           id, workspace_id, target_link_id, actor_user_id, reason, evidence_ref, emitted_alert_code
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          unlinkId,
          input.workspaceId,
          input.targetLinkId,
          input.actorUserId,
          input.reason,
          input.evidenceRef,
          effectiveAlertCode,
        ],
      );
      await tx.query(
        `INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, new_value, event_type, reason)
         VALUES ('identity-link', $1, $2, $3, $4::jsonb, 'IDENTITY_LINK_UNLINKED', $5)`,
        [
          input.targetLinkId,
          input.workspaceId,
          input.actorUserId,
          JSON.stringify({
            unlinkId,
            emittedAlertCode: effectiveAlertCode,
            physicalDeletionPerformed: false,
          }),
          input.reason,
        ],
      );
      return { link: mapLink(row), unlinkRecord: mapUnlink(unlinkRes.rows[0]) };
    });
  }
}
