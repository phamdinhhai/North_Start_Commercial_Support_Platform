import type { AuthContext } from '../../ports/auth';

export interface GovernanceSqlExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: readonly T[] }>;
}

export type ConsentChannel = 'all' | 'phone' | 'email' | 'facebook' | 'tiktok' | 'zalo' | 'sms' | 'ai';
export type ConsentPurpose = 'marketing' | 'sales_outreach' | 'service_support' | 'ai_training' | 'ai_processing';
export type ConsentStatus = 'granted' | 'opted_out' | 'unknown';
export type ResourceScopeKind = 'page' | 'branch' | 'team' | 'ad_account';

export interface CustomerConsentRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly channel: ConsentChannel;
  readonly purpose: ConsentPurpose;
  readonly status: ConsentStatus;
  readonly reason: string;
  readonly evidenceRef: string | null;
  readonly recordedBy: string;
  readonly recordedAt: string;
}

export interface EffectiveCommunicationPolicy {
  readonly customerId: string;
  readonly channel: ConsentChannel;
  readonly purpose: ConsentPurpose;
  readonly allowed: boolean;
  readonly status: ConsentStatus;
  readonly blockedReason: string | null;
}

export interface WorkspaceResourceAssignmentRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly resourceKind: ResourceScopeKind;
  readonly resourceId: string;
  readonly scopeRole: 'operator' | 'lead_owner' | 'supervisor';
  readonly active: boolean;
  readonly grantedBy: string;
  readonly grantedAt: string;
  readonly revokedAt: string | null;
}

export interface OffboardingImpactSummary {
  readonly workspaceId: string;
  readonly targetUserId: string;
  readonly openOwnedLeadsCount: number;
  readonly openWorkItemsCount: number;
  readonly activeConversationAssignmentsCount: number;
  readonly activeResourceAssignmentsCount: number;
  readonly historicWonLeadsCount: number;
  readonly historicAuditPreserved: true;
}

/**
 * Wave A (BG-29 & BG-30) Shared Privacy Consent Ledger & Workspace Resource Scope Authority.
 * - Append-only customer consent/opt-out ledger (I-05, BD-J32, BD-J62, BD-J63).
 * - Enforces `allowUseDataForTrainingAi !== false` and explicit channel opt-outs.
 * - Manages Page/branch/team resource assignments & governed offboarding impact previews.
 */
export class CustomerConsentAndScopeService {
  constructor(private readonly db: GovernanceSqlExecutor) {}

  async recordConsentPreference(
    actor: AuthContext,
    input: {
      readonly customerId: string;
      readonly channel: ConsentChannel;
      readonly purpose: ConsentPurpose;
      readonly status: ConsentStatus;
      readonly reason: string;
      readonly evidenceRef?: string | null;
    },
  ): Promise<CustomerConsentRecord> {
    const res = await this.db.query<{
      id: string; workspace_id: string; customer_id: string; channel: ConsentChannel;
      purpose: ConsentPurpose; status: ConsentStatus; reason: string; evidence_ref: string | null;
      recorded_by: string; recorded_at: Date | string;
    }>(
      `INSERT INTO crm_customer_consent_preference (
         workspace_id, customer_id, channel, purpose, status, reason, evidence_ref, recorded_by
       ) VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        actor.workspaceId, input.customerId, input.channel, input.purpose,
        input.status, input.reason.trim().slice(0, 500), input.evidenceRef ?? null, actor.userId,
      ],
    );
    const r = res.rows[0];
    return Object.freeze({
      id: r.id, workspaceId: r.workspace_id, customerId: r.customer_id,
      channel: r.channel, purpose: r.purpose, status: r.status,
      reason: r.reason, evidenceRef: r.evidence_ref, recordedBy: r.recorded_by,
      recordedAt: new Date(r.recorded_at).toISOString(),
    });
  }

  async evaluateCommunicationPolicy(
    workspaceId: string,
    customerId: string,
    channel: ConsentChannel,
    purpose: ConsentPurpose,
  ): Promise<EffectiveCommunicationPolicy> {
    if (purpose === 'ai_training' || purpose === 'ai_processing') {
      const custRes = await this.db.query<{ allow_ai: string | null }>(
        `SELECT custom_fields->>'allowUseDataForTrainingAi' AS allow_ai
           FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1`,
        [workspaceId, customerId],
      );
      if (custRes.rows[0]?.allow_ai === 'false' && purpose === 'ai_training') {
        return Object.freeze({
          customerId, channel, purpose, allowed: false, status: 'opted_out',
          blockedReason: 'CUSTOMER_AI_TRAINING_OPT_OUT_FLAG',
        });
      }
    }

    const res = await this.db.query<{ status: ConsentStatus; channel: ConsentChannel; reason: string }>(
      `SELECT status, channel, reason
         FROM crm_customer_consent_preference
        WHERE workspace_id = $1 AND customer_id = $2::uuid
          AND purpose = $3
          AND channel IN ($4, 'all')
        ORDER BY recorded_at DESC, id DESC
        LIMIT 1`,
      [workspaceId, customerId, purpose, channel],
    );
    const latest = res.rows[0];
    if (!latest) {
      return Object.freeze({
        customerId, channel, purpose,
        allowed: purpose !== 'ai_training',
        status: 'unknown',
        blockedReason: purpose === 'ai_training' ? 'AI_TRAINING_REQUIRES_EXPLICIT_GRANT' : null,
      });
    }
    if (latest.status === 'opted_out') {
      return Object.freeze({
        customerId, channel, purpose, allowed: false, status: 'opted_out',
        blockedReason: `OPTED_OUT:${latest.channel}:${latest.reason}`,
      });
    }
    return Object.freeze({
      customerId, channel, purpose,
      allowed: latest.status === 'granted' || purpose !== 'ai_training',
      status: latest.status,
      blockedReason: null,
    });
  }

  async assignWorkspaceResource(
    actor: AuthContext,
    input: {
      readonly userId: string;
      readonly resourceKind: ResourceScopeKind;
      readonly resourceId: string;
      readonly scopeRole?: 'operator' | 'lead_owner' | 'supervisor';
    },
  ): Promise<WorkspaceResourceAssignmentRecord> {
    const res = await this.db.query<{
      id: string; workspace_id: string; user_id: string; resource_kind: ResourceScopeKind;
      resource_id: string; scope_role: 'operator' | 'lead_owner' | 'supervisor';
      active: boolean; granted_by: string; granted_at: Date | string; revoked_at: Date | string | null;
    }>(
      `INSERT INTO workspace_resource_assignment (
         workspace_id, user_id, resource_kind, resource_id, scope_role, active, granted_by, revoked_at
       ) VALUES ($1, $2, $3, $4, $5, TRUE, $6, NULL)
       ON CONFLICT (workspace_id, user_id, resource_kind, resource_id) DO UPDATE SET
         scope_role = EXCLUDED.scope_role, active = TRUE, granted_by = EXCLUDED.granted_by,
         granted_at = now(), revoked_at = NULL
       RETURNING *`,
      [actor.workspaceId, input.userId, input.resourceKind, input.resourceId, input.scopeRole ?? 'operator', actor.userId],
    );
    const r = res.rows[0];
    return Object.freeze({
      id: r.id, workspaceId: r.workspace_id, userId: r.user_id,
      resourceKind: r.resource_kind, resourceId: r.resource_id, scopeRole: r.scope_role,
      active: r.active, grantedBy: r.granted_by,
      grantedAt: new Date(r.granted_at).toISOString(),
      revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
    });
  }

  async revokeWorkspaceResource(
    workspaceId: string,
    userId: string,
    resourceKind: ResourceScopeKind,
    resourceId: string,
  ): Promise<boolean> {
    const res = await this.db.query<{ id: string }>(
      `UPDATE workspace_resource_assignment
          SET active = FALSE, revoked_at = now()
        WHERE workspace_id = $1 AND user_id = $2 AND resource_kind = $3 AND resource_id = $4 AND active = TRUE
       RETURNING id`,
      [workspaceId, userId, resourceKind, resourceId],
    );
    return res.rows.length > 0;
  }

  async previewOffboardingImpact(workspaceId: string, targetUserId: string): Promise<OffboardingImpactSummary> {
    const [leads, work, convs, resAssign, won] = await Promise.all([
      this.db.query<{ c: string }>(`SELECT count(*)::text AS c FROM lead WHERE workspace_id=$1 AND owner_user_id=$2 AND status NOT IN ('Won','Lost')`, [workspaceId, targetUserId]),
      this.db.query<{ c: string }>(`SELECT count(*)::text AS c FROM pilot_work_item WHERE workspace_id=$1 AND actor=$2 AND status IN ('proposed','accepted','open','awaiting-external')`, [workspaceId, targetUserId]),
      this.db.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM (
           SELECT DISTINCT ON (native_system, page_id, conversation_id) assignee_user_id, status
             FROM conversation_assignment
            WHERE workspace_id = $1
            ORDER BY native_system, page_id, conversation_id, recorded_at DESC, id DESC
         ) latest WHERE latest.assignee_user_id = $2 AND latest.status = 'active'`,
        [workspaceId, targetUserId],
      ),
      this.db.query<{ c: string }>(`SELECT count(*)::text AS c FROM workspace_resource_assignment WHERE workspace_id=$1 AND user_id=$2 AND active=TRUE`, [workspaceId, targetUserId]),
      this.db.query<{ c: string }>(`SELECT count(*)::text AS c FROM lead WHERE workspace_id=$1 AND owner_user_id=$2 AND status='Won'`, [workspaceId, targetUserId]),
    ]);
    return Object.freeze({
      workspaceId,
      targetUserId,
      openOwnedLeadsCount: Number(leads.rows[0]?.c ?? 0),
      openWorkItemsCount: Number(work.rows[0]?.c ?? 0),
      activeConversationAssignmentsCount: Number(convs.rows[0]?.c ?? 0),
      activeResourceAssignmentsCount: Number(resAssign.rows[0]?.c ?? 0),
      historicWonLeadsCount: Number(won.rows[0]?.c ?? 0),
      historicAuditPreserved: true,
    });
  }

  /** QA P1-2 (I-09): Verifies a customer exists in workspace and whether a sales actor is authorized to access it. */
  async checkCustomerConsentAccess(
    actor: AuthContext,
    customerId: string,
  ): Promise<'ok' | 'not_found' | 'forbidden'> {
    const cust = await this.db.query<{ created_by: string }>(
      `SELECT created_by FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1`,
      [actor.workspaceId, customerId],
    );
    if (!cust.rows[0]) return 'not_found';
    if (actor.role === 'admin' || actor.role === 'manager') return 'ok';
    if (actor.role !== 'sales') return 'forbidden';
    if (cust.rows[0].created_by === actor.userId) return 'ok';
    const linked = await this.db.query<{ ok: number }>(
      `SELECT 1 AS ok
         FROM crm_customer_lead_link cll
         JOIN lead l ON l.workspace_id = cll.workspace_id AND l.id = cll.lead_id
        WHERE cll.workspace_id = $1 AND cll.customer_id = $2::uuid AND cll.action = 'link'
          AND NOT EXISTS (
            SELECT 1 FROM crm_customer_lead_link u
             WHERE u.workspace_id = cll.workspace_id AND u.lead_id = cll.lead_id
               AND u.action = 'unlink' AND u.recorded_at > cll.recorded_at
          )
          AND (
            l.owner_user_id = $3
            OR EXISTS (
              SELECT 1 FROM pilot_work_item w
               WHERE w.workspace_id = l.workspace_id AND w.lead_id = l.id
                 AND w.actor = $3 AND w.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
            )
          )
        LIMIT 1`,
      [actor.workspaceId, customerId, actor.userId],
    );
    return linked.rows.length > 0 ? 'ok' : 'forbidden';
  }
}
