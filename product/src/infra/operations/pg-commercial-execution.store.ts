import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  AssignmentActionKind,
  CandidateIntentClass,
  CandidateSourceKind,
  CandidateStatus,
  CommercialExecutionStore,
  LeadAssignmentHistoryRecord,
  LeadNurtureEnrollmentRecord,
  LeadPoolStatus,
  LeadReclaimStateRecord,
  NurtureDisposition,
  QualificationCandidateRecord,
  WorkflowInstanceRecord,
  WorkflowStepExecutionRecord,
  WorkflowTemplateVersionRecord,
} from '../../ports/commercial-execution';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

type Row = Record<string, unknown>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(String(v)).toISOString());
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

const mapCand = (r: Row): QualificationCandidateRecord => Object.freeze({
  id: String(r.id), workspaceId: String(r.workspace_id),
  sourceKind: r.source_kind as CandidateSourceKind, sourceRef: String(r.source_ref),
  customerId: r.customer_id === null ? null : String(r.customer_id),
  intentClass: r.intent_class as CandidateIntentClass,
  productCode: r.product_code === null ? null : String(r.product_code),
  missingRequiredFields: Object.freeze(strArr(r.missing_required_fields)),
  evidenceRefs: Object.freeze(strArr(r.evidence_refs)),
  status: r.status as CandidateStatus,
  dispositionReason: r.disposition_reason === null ? null : String(r.disposition_reason),
  revisitAt: iso(r.revisit_at),
  promotedLeadId: r.promoted_lead_id === null ? null : String(r.promoted_lead_id),
  assignedTo: r.assigned_to === null ? null : String(r.assigned_to),
  confidence: r.confidence === null || r.confidence === undefined ? null : Number(r.confidence),
  proposalId: r.proposal_id === null || r.proposal_id === undefined ? null : String(r.proposal_id),
  sourceConnectionId: r.source_connection_id === null || r.source_connection_id === undefined ? null : String(r.source_connection_id),
  sourcePageId: r.source_page_id === null || r.source_page_id === undefined ? null : String(r.source_page_id),
  sourceObservedAt: iso(r.source_observed_at),
  extractedFields: (r.extracted_fields && typeof r.extracted_fields === 'object' ? r.extracted_fields : {}) as Record<string, unknown>,
  decidedBy: r.decided_by === null ? null : String(r.decided_by),
  decidedAt: iso(r.decided_at), createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
});

const mapPool = (r: Row): LeadReclaimStateRecord => Object.freeze({
  workspaceId: String(r.workspace_id), leadId: String(r.lead_id),
  poolStatus: r.pool_status as LeadPoolStatus, protectedUntil: iso(r.protected_until),
  protectionReason: r.protection_reason === null ? null : String(r.protection_reason),
  reclaimDueAt: iso(r.reclaim_due_at), updatedAt: iso(r.updated_at)!,
});

const mapAssign = (r: Row): LeadAssignmentHistoryRecord => Object.freeze({
  id: String(r.id), workspaceId: String(r.workspace_id), leadId: String(r.lead_id),
  previousOwner: r.previous_owner === null ? null : String(r.previous_owner),
  newOwner: r.new_owner === null ? null : String(r.new_owner),
  actionKind: r.action_kind as AssignmentActionKind, reason: String(r.reason),
  actorUserId: String(r.actor_user_id), recordedAt: iso(r.recorded_at)!,
});

const mapNurture = (r: Row): LeadNurtureEnrollmentRecord => Object.freeze({
  id: String(r.id), workspaceId: String(r.workspace_id), leadId: String(r.lead_id),
  customerId: r.customer_id === null ? null : String(r.customer_id),
  disposition: r.disposition as NurtureDisposition, revisitAt: iso(r.revisit_at),
  frequencyCapPerWeek: Number(r.frequency_cap_per_week ?? 2),
  reclaimProtectedUntil: iso(r.reclaim_protected_until),
  stopReason: r.stop_reason === null ? null : String(r.stop_reason),
  updatedBy: String(r.updated_by), updatedAt: iso(r.updated_at)!,
});

const mapTpl = (r: Row): WorkflowTemplateVersionRecord => {
  const def = (r.definition_json ?? {}) as Record<string, unknown>;
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id), templateKey: String(r.template_key),
    version: Number(r.version), displayName: String(r.display_name),
    requiredBranchStepKeys: Object.freeze(strArr(def.requiredBranchStepKeys)),
    active: Boolean(r.active), createdBy: String(r.created_by), createdAt: iso(r.created_at)!,
  });
};

const mapStep = (r: Row): WorkflowStepExecutionRecord => Object.freeze({
  id: String(r.id), workspaceId: String(r.workspace_id), instanceId: String(r.instance_id),
  stepKey: String(r.step_key), attemptNumber: Number(r.attempt_number),
  status: r.status as WorkflowStepExecutionRecord['status'],
  actorUserId: r.actor_user_id === null ? null : String(r.actor_user_id),
  outputJson: (r.output_json ?? {}) as Record<string, unknown>,
  recordedAt: iso(r.recorded_at)!,
});

async function audit(tx: SqlExecutor, ctx: AuthContext, entityType: string, entityId: string, eventType: string, payload: Record<string, unknown>) {
  await tx.query(
    `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [entityType, entityId, ctx.workspaceId, ctx.userId, eventType, JSON.stringify(payload)],
  );
}

export class PgCommercialExecutionStore implements CommercialExecutionStore {
  constructor(private readonly db: PostgresService) {}

  async createCandidate(ctx: AuthContext, i: Parameters<CommercialExecutionStore['createCandidate']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `INSERT INTO commercial_qualification_candidate (
           id, workspace_id, source_kind, source_ref, customer_id, intent_class, product_code,
           missing_required_fields, evidence_refs, status, assigned_to
         ) VALUES ($1,$2,$3,$4,$5::uuid,$6,$7,$8::jsonb,$9::jsonb,'pending_review',$10) RETURNING *`,
        [randomUUID(), ctx.workspaceId, i.sourceKind, i.sourceRef, i.customerId, i.intentClass, i.productCode,
          JSON.stringify(i.missingRequiredFields), JSON.stringify(i.evidenceRefs), i.assignedTo],
      );
      const rec = mapCand(r.rows[0]!);
      await audit(tx, ctx, 'qualification-candidate', rec.id, 'candidate.created', { sourceKind: rec.sourceKind, intentClass: rec.intentClass });
      return rec;
    });
  }

  async getCandidate(workspaceId: string, id: string) {
    const r = await this.db.query<Row>('SELECT * FROM commercial_qualification_candidate WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, id]);
    return r.rows[0] ? mapCand(r.rows[0]) : null;
  }

  async listCandidates(workspaceId: string, f: { status?: CandidateStatus; assignedTo?: string; sourceRef?: string; limit: number }) {
    const r = await this.db.query<Row>(
      `SELECT * FROM commercial_qualification_candidate
        WHERE workspace_id=$1
          AND ($2::text IS NULL OR status=$2)
          AND ($3::text IS NULL OR assigned_to=$3)
          AND ($4::text IS NULL OR source_ref=$4)
        ORDER BY created_at DESC, id DESC LIMIT $5`,
      [workspaceId, f.status ?? null, f.assignedTo ?? null, f.sourceRef ?? null, f.limit],
    );
    return r.rows.map(mapCand);
  }

  async updateCandidateDecision(ctx: AuthContext, i: Parameters<CommercialExecutionStore['updateCandidateDecision']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `UPDATE commercial_qualification_candidate
            SET status=$3, disposition_reason=$4, revisit_at=$5, promoted_lead_id=COALESCE($6::uuid, promoted_lead_id),
                intent_class=COALESCE($8, intent_class), product_code=COALESCE($9, product_code),
                decided_by=$7, decided_at=now(), updated_at=now()
          WHERE workspace_id=$1 AND id=$2::uuid
            AND (
              status IN ('pending_review','returned_for_info','deferred_revisit')
              OR ($3 = 'confirmed_new_lead' AND status = 'confirmed_new_lead' AND promoted_lead_id IS NULL)
            )
          RETURNING *`,
        [ctx.workspaceId, i.candidateId, i.status, i.dispositionReason, i.revisitAt, i.promotedLeadId, ctx.userId, i.intentClass ?? null, i.productCode ?? null],
      );
      if (!r.rows[0]) return null;
      const rec = mapCand(r.rows[0]);
      await audit(tx, ctx, 'qualification-candidate', rec.id, `candidate.${rec.status}`, { promotedLeadId: rec.promotedLeadId });
      return rec;
    });
  }

  async attachCandidatePromotedLead(ctx: AuthContext, i: { readonly candidateId: string; readonly promotedLeadId: string }) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `UPDATE commercial_qualification_candidate
            SET promoted_lead_id=$3::uuid, updated_at=now()
          WHERE workspace_id=$1 AND id=$2::uuid RETURNING *`,
        [ctx.workspaceId, i.candidateId, i.promotedLeadId],
      );
      if (!r.rows[0]) return null;
      const rec = mapCand(r.rows[0]);
      await audit(tx, ctx, 'qualification-candidate', rec.id, 'candidate.promoted_lead_attached', { promotedLeadId: rec.promotedLeadId });
      return rec;
    });
  }

  async getReclaimState(workspaceId: string, leadId: string) {
    const r = await this.db.query<Row>('SELECT * FROM lead_reclaim_state WHERE workspace_id=$1 AND lead_id=$2::uuid', [workspaceId, leadId]);
    return r.rows[0] ? mapPool(r.rows[0]) : null;
  }

  async listPoolStates(workspaceId: string, f: { poolStatus?: LeadPoolStatus; limit: number }) {
    const r = await this.db.query<Row>(
      `SELECT * FROM lead_reclaim_state WHERE workspace_id=$1 AND ($2::text IS NULL OR pool_status=$2)
       ORDER BY updated_at DESC LIMIT $3`, [workspaceId, f.poolStatus ?? null, f.limit],
    );
    return r.rows.map(mapPool);
  }

  async upsertReclaimState(ctx: AuthContext, i: Parameters<CommercialExecutionStore['upsertReclaimState']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `INSERT INTO lead_reclaim_state (workspace_id, lead_id, pool_status, protected_until, protection_reason, reclaim_due_at, updated_at)
         VALUES ($1,$2::uuid,$3,$4,$5,$6,now())
         ON CONFLICT (workspace_id, lead_id) DO UPDATE SET
           pool_status=EXCLUDED.pool_status, protected_until=EXCLUDED.protected_until,
           protection_reason=EXCLUDED.protection_reason, reclaim_due_at=EXCLUDED.reclaim_due_at, updated_at=now()
         RETURNING *`,
        [ctx.workspaceId, i.leadId, i.poolStatus, i.protectedUntil, i.protectionReason, i.reclaimDueAt],
      );
      await tx.query(
        `INSERT INTO lead_assignment_history (id, workspace_id, lead_id, previous_owner, new_owner, action_kind, reason, actor_user_id)
         VALUES ($1,$2,$3::uuid,$4,$5,$6,$7,$8)`,
        [randomUUID(), ctx.workspaceId, i.leadId, i.previousOwner, i.newOwner, i.actionKind, i.reason, ctx.userId],
      );
      if (i.poolStatus === 'in_pool') {
        await tx.query('UPDATE lead SET owner_user_id=NULL, updated_at=now() WHERE workspace_id=$1 AND id=$2::uuid', [ctx.workspaceId, i.leadId]);
      }
      await audit(tx, ctx, 'lead', i.leadId, `lead_pool.${i.actionKind}`, { poolStatus: i.poolStatus, previousOwner: i.previousOwner, newOwner: i.newOwner });
      return mapPool(r.rows[0]!);
    });
  }

  async claimLeadFromPool(ctx: AuthContext, i: { readonly leadId: string; readonly reason: string }) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `UPDATE lead_reclaim_state SET pool_status='assigned', reclaim_due_at=NULL, updated_at=now()
          WHERE workspace_id=$1 AND lead_id=$2::uuid AND pool_status='in_pool' RETURNING *`,
        [ctx.workspaceId, i.leadId],
      );
      if (!r.rows[0]) return null;
      await tx.query('UPDATE lead SET owner_user_id=$3, updated_at=now() WHERE workspace_id=$1 AND id=$2::uuid', [ctx.workspaceId, i.leadId, ctx.userId]);
      const hist = await tx.query<Row>(
        `INSERT INTO lead_assignment_history (id, workspace_id, lead_id, previous_owner, new_owner, action_kind, reason, actor_user_id)
         VALUES ($1,$2,$3::uuid,NULL,$4,'accepted',$5,$4) RETURNING *`,
        [randomUUID(), ctx.workspaceId, i.leadId, ctx.userId, i.reason],
      );
      await audit(tx, ctx, 'lead', i.leadId, 'lead_pool.claimed', { newOwner: ctx.userId });
      return { state: mapPool(r.rows[0]), assignment: mapAssign(hist.rows[0]!) };
    });
  }

  async listAssignmentHistory(workspaceId: string, leadId: string) {
    const r = await this.db.query<Row>(
      'SELECT * FROM lead_assignment_history WHERE workspace_id=$1 AND lead_id=$2::uuid ORDER BY recorded_at DESC LIMIT 100',
      [workspaceId, leadId],
    );
    return r.rows.map(mapAssign);
  }

  async enrollNurture(ctx: AuthContext, i: Parameters<CommercialExecutionStore['enrollNurture']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `INSERT INTO lead_nurture_enrollment (
           id, workspace_id, lead_id, customer_id, disposition, revisit_at, frequency_cap_per_week, reclaim_protected_until, updated_by
         ) VALUES ($1,$2,$3::uuid,$4::uuid,$5,$6,$7,$8,$9) RETURNING *`,
        [randomUUID(), ctx.workspaceId, i.leadId, i.customerId, i.disposition, i.revisitAt, i.frequencyCapPerWeek, i.reclaimProtectedUntil, ctx.userId],
      );
      const rec = mapNurture(r.rows[0]!);
      await audit(tx, ctx, 'lead', i.leadId, 'nurture.enrolled', { enrollmentId: rec.id, disposition: rec.disposition });
      return rec;
    });
  }

  async getNurtureEnrollment(workspaceId: string, id: string) {
    const r = await this.db.query<Row>('SELECT * FROM lead_nurture_enrollment WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, id]);
    return r.rows[0] ? mapNurture(r.rows[0]) : null;
  }

  async listNurtureEnrollments(workspaceId: string, f: { leadId?: string; limit: number }) {
    const r = await this.db.query<Row>(
      `SELECT * FROM lead_nurture_enrollment WHERE workspace_id=$1 AND ($2::uuid IS NULL OR lead_id=$2::uuid)
       ORDER BY updated_at DESC LIMIT $3`, [workspaceId, f.leadId ?? null, f.limit],
    );
    return r.rows.map(mapNurture);
  }

  async updateNurtureDisposition(ctx: AuthContext, i: { readonly enrollmentId: string; readonly disposition: NurtureDisposition; readonly stopReason: string | null }) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `UPDATE lead_nurture_enrollment SET disposition=$3, stop_reason=$4, updated_by=$5, updated_at=now()
          WHERE workspace_id=$1 AND id=$2::uuid RETURNING *`,
        [ctx.workspaceId, i.enrollmentId, i.disposition, i.stopReason, ctx.userId],
      );
      if (!r.rows[0]) return null;
      const rec = mapNurture(r.rows[0]);
      await audit(tx, ctx, 'lead', rec.leadId, 'nurture.updated', { enrollmentId: rec.id, disposition: rec.disposition, stopReason: rec.stopReason });
      return rec;
    });
  }

  async publishWorkflowTemplate(ctx: AuthContext, i: { readonly templateKey: string; readonly displayName: string; readonly requiredBranchStepKeys: readonly string[] }) {
    return this.db.withTransaction(async (tx) => {
      const prev = await tx.query<{ mv: number | null }>(
        'SELECT max(version) AS mv FROM workflow_template_version WHERE workspace_id=$1 AND template_key=$2',
        [ctx.workspaceId, i.templateKey],
      );
      const nextVer = Number(prev.rows[0]?.mv ?? 0) + 1;
      const r = await tx.query<Row>(
        `INSERT INTO workflow_template_version (id, workspace_id, template_key, version, display_name, definition_json, active, created_by)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,TRUE,$7) RETURNING *`,
        [randomUUID(), ctx.workspaceId, i.templateKey, nextVer, i.displayName, JSON.stringify({ requiredBranchStepKeys: i.requiredBranchStepKeys }), ctx.userId],
      );
      const rec = mapTpl(r.rows[0]!);
      await audit(tx, ctx, 'workflow-template', rec.id, 'workflow_template.published', { templateKey: rec.templateKey, version: rec.version });
      return rec;
    });
  }

  async listWorkflowTemplates(workspaceId: string) {
    const r = await this.db.query<Row>('SELECT * FROM workflow_template_version WHERE workspace_id=$1 ORDER BY template_key, version DESC', [workspaceId]);
    return r.rows.map(mapTpl);
  }

  async getLatestWorkflowTemplate(workspaceId: string, templateKey: string) {
    const r = await this.db.query<Row>(
      'SELECT * FROM workflow_template_version WHERE workspace_id=$1 AND template_key=$2 AND active=TRUE ORDER BY version DESC LIMIT 1',
      [workspaceId, templateKey],
    );
    return r.rows[0] ? mapTpl(r.rows[0]) : null;
  }

  private async hydrateInstance(tx: SqlExecutor, workspaceId: string, instRow: Row): Promise<WorkflowInstanceRecord> {
    const [tplRes, stepRes] = await Promise.all([
      tx.query<Row>('SELECT * FROM workflow_template_version WHERE id=$1::uuid', [instRow.template_version_id]),
      tx.query<Row>('SELECT * FROM workflow_step_execution WHERE workspace_id=$1 AND instance_id=$2::uuid ORDER BY recorded_at ASC, id ASC', [workspaceId, instRow.id]),
    ]);
    const tpl = mapTpl(tplRes.rows[0]!);
    return Object.freeze({
      id: String(instRow.id), workspaceId, templateVersionId: tpl.id, templateKey: tpl.templateKey,
      pinnedVersion: tpl.version, requiredBranchStepKeys: tpl.requiredBranchStepKeys,
      targetEntityType: String(instRow.target_entity_type), targetEntityId: String(instRow.target_entity_id),
      status: instRow.status as WorkflowInstanceRecord['status'],
      startedBy: String(instRow.started_by), startedAt: iso(instRow.started_at)!, updatedAt: iso(instRow.updated_at)!,
      steps: Object.freeze(stepRes.rows.map(mapStep)),
    });
  }

  async startWorkflowInstance(ctx: AuthContext, i: Parameters<CommercialExecutionStore['startWorkflowInstance']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const id = randomUUID();
      const r = await tx.query<Row>(
        `INSERT INTO workflow_instance (id, workspace_id, template_version_id, target_entity_type, target_entity_id, status, started_by)
         VALUES ($1,$2,$3::uuid,$4,$5,'running',$6) RETURNING *`,
        [id, ctx.workspaceId, i.templateVersionId, i.targetEntityType, i.targetEntityId, ctx.userId],
      );
      for (const stepKey of i.initialSteps) {
        await tx.query(
          `INSERT INTO workflow_step_execution (id, workspace_id, instance_id, step_key, attempt_number, status, actor_user_id)
           VALUES ($1,$2,$3::uuid,$4,1,'pending',NULL)`,
          [randomUUID(), ctx.workspaceId, id, stepKey],
        );
      }
      await audit(tx, ctx, 'workflow-instance', id, 'workflow_instance.started', { templateVersionId: i.templateVersionId, targetEntityId: i.targetEntityId });
      return this.hydrateInstance(tx, ctx.workspaceId, r.rows[0]!);
    });
  }

  async getWorkflowInstance(workspaceId: string, instanceId: string) {
    const r = await this.db.query<Row>('SELECT * FROM workflow_instance WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, instanceId]);
    if (!r.rows[0]) return null;
    return this.hydrateInstance(this.db, workspaceId, r.rows[0]);
  }

  async listWorkflowInstances(workspaceId: string, limit: number) {
    const r = await this.db.query<Row>('SELECT * FROM workflow_instance WHERE workspace_id=$1 ORDER BY updated_at DESC LIMIT $2', [workspaceId, limit]);
    const out: WorkflowInstanceRecord[] = [];
    for (const row of r.rows) out.push(await this.hydrateInstance(this.db, workspaceId, row));
    return Object.freeze(out);
  }

  async appendWorkflowStepAndRefresh(ctx: AuthContext, i: Parameters<CommercialExecutionStore['appendWorkflowStepAndRefresh']>[1]) {
    return this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO workflow_step_execution (id, workspace_id, instance_id, step_key, attempt_number, status, actor_user_id, output_json)
         VALUES ($1,$2,$3::uuid,$4,$5,$6,$7,$8::jsonb)`,
        [randomUUID(), ctx.workspaceId, i.instanceId, i.stepKey, i.attemptNumber, i.status, ctx.userId, JSON.stringify(i.outputJson)],
      );
      const r = await tx.query<Row>(
        'UPDATE workflow_instance SET status=$3, updated_at=now() WHERE workspace_id=$1 AND id=$2::uuid RETURNING *',
        [ctx.workspaceId, i.instanceId, i.nextInstanceStatus],
      );
      if (!r.rows[0]) return null;
      await audit(tx, ctx, 'workflow-instance', i.instanceId, `workflow_step.${i.status}`, { stepKey: i.stepKey, attemptNumber: i.attemptNumber, nextInstanceStatus: i.nextInstanceStatus });
      return this.hydrateInstance(tx, ctx.workspaceId, r.rows[0]);
    });
  }
}
