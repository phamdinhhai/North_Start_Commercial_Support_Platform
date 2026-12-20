import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  BusinessGovernanceError,
  type AppendHandoffEventInput,
  type ApprovalStatus,
  type BusinessApprovalRecord,
  type BusinessGovernanceStore,
  type BusinessTargetResolver,
  type CreateApprovalInput,
  type DecideApprovalStoreInput,
  type ExceptionStatus,
  type HandoffEventRecord,
  type OperationalExceptionRecord,
  type RaiseExceptionInput,
} from '../../ports/business-governance';
import { approvalTargetDigest } from '../../domain/operations/approval-target-digest';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

type Row = Record<string, unknown>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(String(v)).toISOString());
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function mapApproval(r: Row): BusinessApprovalRecord {
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id),
    requestSource: r.request_source as BusinessApprovalRecord['requestSource'],
    approvalKind: r.approval_kind as BusinessApprovalRecord['approvalKind'],
    targetEntityType: String(r.target_entity_type), targetEntityId: String(r.target_entity_id),
    targetEntityVersion: Number(r.target_entity_version), targetEntityDigest: String(r.target_entity_digest),
    impactPreview: (r.impact_preview_json ?? {}) as Record<string, unknown>,
    evidenceRefs: arr(r.evidence_refs), requireSeparationOfDuties: Boolean(r.require_separation_of_duties),
    requesterUserId: String(r.requester_user_id), status: r.status as ApprovalStatus,
    reviewerUserId: r.reviewer_user_id === null ? null : String(r.reviewer_user_id),
    decisionReason: r.decision_reason === null ? null : String(r.decision_reason),
    externalGrantVerified: Boolean(r.external_grant_verified), version: Number(r.version),
    createdAt: iso(r.created_at)!, decidedAt: iso(r.decided_at),
  });
}

function mapException(r: Row): OperationalExceptionRecord {
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id),
    sourceKind: r.source_kind as OperationalExceptionRecord['sourceKind'],
    sourceEntityId: String(r.source_entity_id), dedupKey: String(r.dedup_key),
    severity: r.severity as OperationalExceptionRecord['severity'],
    assignedOwnerRole: r.assigned_owner_role as 'admin' | 'manager',
    assignedUserId: r.assigned_user_id === null ? null : String(r.assigned_user_id),
    dueAt: iso(r.due_at), status: r.status as ExceptionStatus, summary: String(r.summary),
    evidenceRefs: arr(r.evidence_refs),
    resolutionEventRef: r.resolution_event_ref === null ? null : String(r.resolution_event_ref),
    cooldownUntil: iso(r.cooldown_until), createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
  });
}

function mapHandoff(r: Row): HandoffEventRecord {
  return Object.freeze({
    id: String(r.id), workspaceId: String(r.workspace_id), leadId: String(r.lead_id), handoffId: String(r.handoff_id),
    status: r.status as HandoffEventRecord['status'],
    reasonCode: (r.reason_code ?? null) as HandoffEventRecord['reasonCode'],
    feedbackNote: r.feedback_note === null ? null : String(r.feedback_note),
    expiresAt: iso(r.expires_at), actorUserId: String(r.actor_user_id), recordedAt: iso(r.recorded_at)!,
  });
}

/** I-05: every governance mutation writes an append-only audit row in the same transaction. */
async function audit(
  tx: SqlExecutor, ctx: AuthContext, entityType: string, entityId: string, eventType: string,
  next: Record<string, unknown>, previous: Record<string, unknown> | null = null,
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, previous_value, new_value)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
    [entityType, entityId, ctx.workspaceId, ctx.userId, eventType, previous ? JSON.stringify(previous) : null, JSON.stringify(next)],
  );
}

export class PgBusinessGovernanceStore implements BusinessGovernanceStore {
  constructor(private readonly db: PostgresService) {}

  async createApproval(ctx: AuthContext, input: CreateApprovalInput) {
    return this.db.withTransaction(async (tx) => {
      if (input.idempotencyKey) {
        const prior = await tx.query<Row>(
          'SELECT * FROM business_approval_request WHERE workspace_id=$1 AND idempotency_key=$2', [ctx.workspaceId, input.idempotencyKey]);
        if (prior.rows[0]) return { record: mapApproval(prior.rows[0]), created: false };
      }
      const res = await tx.query<Row>(
        `INSERT INTO business_approval_request(
           id, workspace_id, request_source, approval_kind, target_entity_type, target_entity_id, target_entity_version,
           target_entity_digest, impact_preview_json, evidence_refs, require_separation_of_duties, requester_user_id, idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13) RETURNING *`,
        [randomUUID(), ctx.workspaceId, input.requestSource, input.approvalKind, input.targetEntityType, input.targetEntityId,
          input.targetEntityVersion, input.targetEntityDigest, JSON.stringify(input.impactPreview),
          JSON.stringify(input.evidenceRefs), input.requireSeparationOfDuties, ctx.userId, input.idempotencyKey]);
      const record = mapApproval(res.rows[0]!);
      await audit(tx, ctx, 'business-approval', record.id, 'business_approval.requested',
        { kind: record.approvalKind, targetType: record.targetEntityType, targetId: record.targetEntityId, source: record.requestSource });
      return { record, created: true };
    });
  }

  async getApproval(workspaceId: string, id: string) {
    const r = await this.db.query<Row>('SELECT * FROM business_approval_request WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, id]);
    return r.rows[0] ? mapApproval(r.rows[0]) : null;
  }

  async listApprovals(workspaceId: string, f: { status?: ApprovalStatus; requesterUserId?: string; limit: number }) {
    const r = await this.db.query<Row>(
      `SELECT * FROM business_approval_request WHERE workspace_id=$1
         AND ($2::text IS NULL OR status=$2) AND ($3::text IS NULL OR requester_user_id=$3)
       ORDER BY created_at DESC, id DESC LIMIT $4`,
      [workspaceId, f.status ?? null, f.requesterUserId ?? null, f.limit]);
    return r.rows.map(mapApproval);
  }

  async decideApproval(ctx: AuthContext, input: DecideApprovalStoreInput) {
    return this.db.withTransaction(async (tx) => {
      const res = await tx.query<Row>(
        `UPDATE business_approval_request
            SET status=$4, reviewer_user_id=$5, decision_reason=$6, decided_at=now(), version=version+1
          WHERE workspace_id=$1 AND id=$2::uuid AND version=$3 AND status IN ('pending','pending_clarification')
          RETURNING *`,
        [ctx.workspaceId, input.approvalId, input.expectedVersion, input.nextStatus, input.reviewerUserId, input.reason || null]);
      if (!res.rows[0]) return null;
      const record = mapApproval(res.rows[0]);
      await audit(tx, ctx, 'business-approval', record.id, `business_approval.${input.nextStatus}`,
        { status: record.status, reviewer: input.reviewerUserId }, { version: input.expectedVersion });
      return record;
    });
  }

  async raiseException(ctx: AuthContext, input: RaiseExceptionInput) {
    return this.db.withTransaction(async (tx) => {
      const dedupKey = `${input.sourceKind}:${input.sourceEntityId}`;
      const res = await tx.query<Row & { inserted: boolean }>(
        `INSERT INTO operational_exception(id, workspace_id, source_kind, source_entity_id, dedup_key, severity,
           assigned_owner_role, due_at, summary, evidence_refs)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
         ON CONFLICT (workspace_id, dedup_key) WHERE status <> 'resolved' DO UPDATE SET updated_at = operational_exception.updated_at
         RETURNING *, (xmax = 0) AS inserted`,
        [randomUUID(), ctx.workspaceId, input.sourceKind, input.sourceEntityId, dedupKey, input.severity,
          input.assignedOwnerRole, input.dueAt, input.summary, JSON.stringify(input.evidenceRefs)]);
      const row = res.rows[0]!;
      const record = mapException(row);
      if (row.inserted) {
        await audit(tx, ctx, 'operational-exception', record.id, 'operational_exception.raised',
          { sourceKind: record.sourceKind, severity: record.severity, ownerRole: record.assignedOwnerRole });
      }
      return { record, deduplicated: !row.inserted };
    });
  }

  async getException(workspaceId: string, id: string) {
    const r = await this.db.query<Row>('SELECT * FROM operational_exception WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, id]);
    return r.rows[0] ? mapException(r.rows[0]) : null;
  }

  async listExceptions(workspaceId: string, f: { status?: ExceptionStatus; ownerRole?: 'admin' | 'manager'; limit: number }) {
    const r = await this.db.query<Row>(
      `SELECT * FROM operational_exception WHERE workspace_id=$1
         AND ($2::text IS NULL OR status=$2) AND ($3::text IS NULL OR assigned_owner_role=$3)
       ORDER BY (severity='critical') DESC, due_at NULLS LAST, created_at DESC, id DESC LIMIT $4`,
      [workspaceId, f.status ?? null, f.ownerRole ?? null, f.limit]);
    return r.rows.map(mapException);
  }

  async transitionException(
    ctx: AuthContext, id: string,
    next: { status: ExceptionStatus; resolutionEventRef: string | null; cooldownUntil: string | null },
  ) {
    return this.db.withTransaction(async (tx) => {
      const res = await tx.query<Row>(
        `UPDATE operational_exception
            SET status=$3, resolution_event_ref=COALESCE($4, resolution_event_ref), cooldown_until=$5, updated_at=now()
          WHERE workspace_id=$1 AND id=$2::uuid AND status <> 'resolved' RETURNING *`,
        [ctx.workspaceId, id, next.status, next.resolutionEventRef, next.cooldownUntil]);
      if (!res.rows[0]) return null;
      const record = mapException(res.rows[0]);
      await audit(tx, ctx, 'operational-exception', id, `operational_exception.${next.status}`, { status: next.status });
      return record;
    });
  }

  async latestHandoffEvent(workspaceId: string, leadId: string, handoffId: string) {
    const r = await this.db.query<Row>(
      `SELECT * FROM handoff_lifecycle_event WHERE workspace_id=$1 AND lead_id=$2::uuid AND handoff_id=$3
       ORDER BY recorded_at DESC, id DESC LIMIT 1`, [workspaceId, leadId, handoffId]);
    return r.rows[0] ? mapHandoff(r.rows[0]) : null;
  }

  async appendHandoffEvent(ctx: AuthContext, input: AppendHandoffEventInput) {
    return this.db.withTransaction(async (tx) => {
      const res = await tx.query<Row>(
        `INSERT INTO handoff_lifecycle_event(id, workspace_id, lead_id, handoff_id, status, reason_code, feedback_note, expires_at, actor_user_id)
         VALUES ($1,$2,$3::uuid,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [randomUUID(), ctx.workspaceId, input.leadId, input.handoffId, input.status, input.reasonCode, input.feedbackNote, input.expiresAt, ctx.userId]);
      const record = mapHandoff(res.rows[0]!);
      await audit(tx, ctx, 'lead', input.leadId, `handoff.${input.status}`, { handoffId: input.handoffId, reasonCode: input.reasonCode });
      return record;
    });
  }

  async listHandoffEvents(workspaceId: string, leadId: string) {
    const r = await this.db.query<Row>(
      `SELECT * FROM handoff_lifecycle_event WHERE workspace_id=$1 AND lead_id=$2::uuid
       ORDER BY recorded_at DESC, id DESC LIMIT 200`, [workspaceId, leadId]);
    return r.rows.map(mapHandoff);
  }
}

/** Resolves the live version/digest of approval targets directly from the system of record. */
export class PgBusinessTargetResolver implements BusinessTargetResolver {
  constructor(private readonly db: PostgresService) {}

  async resolve(workspaceId: string, entityType: string, entityId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(entityId)) return null;
    if (entityType === 'lead') {
      const r = await this.db.query<Row>(
        'SELECT id, status, owner_user_id, version FROM lead WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, entityId]);
      const l = r.rows[0];
      return l ? { version: Number(l.version), digest: approvalTargetDigest([String(l.id), String(l.status), String(l.owner_user_id ?? ''), Number(l.version)]) } : null;
    }
    if (entityType === 'crm_deal') {
      const r = await this.db.query<Row>(
        'SELECT id, stage_key, expected_value_minor, currency, sub_status_category FROM crm_deal WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, entityId]);
      const d = r.rows[0];
      return d ? { version: 1, digest: approvalTargetDigest([String(d.id), String(d.stage_key), String(d.expected_value_minor), String(d.currency), String(d.sub_status_category ?? '')]) } : null;
    }
    if (entityType === 'crm_quote') {
      const r = await this.db.query<Row>(
        'SELECT id, status, version_no, subtotal_minor, discount_minor, total_minor, currency FROM crm_quote WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, entityId]);
      const q = r.rows[0];
      return q ? { version: Number(q.version_no ?? 1), digest: approvalTargetDigest([String(q.id), String(q.status), Number(q.version_no ?? 1), String(q.subtotal_minor), String(q.discount_minor), String(q.total_minor), String(q.currency)]) } : null;
    }
    if (entityType === 'crm_order') {
      const r = await this.db.query<Row>(
        'SELECT id, order_status, gross_amount_minor, currency FROM crm_order WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, entityId]);
      const o = r.rows[0];
      return o ? { version: 1, digest: approvalTargetDigest([String(o.id), String(o.order_status), String(o.gross_amount_minor), String(o.currency)]) } : null;
    }
    if (entityType === 'crm_identity_candidate') {
      const r = await this.db.query<Row>(
        'SELECT id, status, evidence_tier, confidence FROM crm_identity_candidate WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, entityId]);
      const c = r.rows[0];
      return c ? { version: 1, digest: approvalTargetDigest([String(c.id), String(c.status), String(c.evidence_tier ?? ''), String(c.confidence ?? '')]) } : null;
    }
    return null;
  }
}

export { BusinessGovernanceError };
