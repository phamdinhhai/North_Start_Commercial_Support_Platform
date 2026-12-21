/**
 * P04/P05 Enterprise Effective Permissions, Permission Bundles, Delegations,
 * Approval Policies, Unified Work Hub, Manager Unit Workload, RACI & Governance Audit.
 */
import type { AuthContext, AuthRole } from '../../ports/auth';
import type { EnterpriseSqlDb } from '../../ports/enterprise-governance';
import {
  getPermissionBundleSpec,
  PERMISSION_BUNDLE_CATALOG,
  resolveEffectivePermissions,
  type EffectivePermissionEvaluation,
} from '../../domain/governance/enterprise-permission-bundles';
import {
  cleanRequiredStr,
  EnterpriseGovernanceError,
  isPlainObj,
  requireEnterpriseAuth,
} from './enterprise-org-and-onboarding.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APPROVAL_KINDS = new Set([
  'discount_exception', 'identity_merge_split', 'outcome_correction',
  'lead_reclaim_transfer', 'workflow_step', 'agent_proposal',
]);

export class EnterprisePermissionsAndWorkhubService {
  constructor(private readonly db: EnterpriseSqlDb) {}

  async getEffectivePermissionsForUser(workspaceId: string, userId: string, baseRole: AuthRole): Promise<EffectivePermissionEvaluation> {
    if (!UUID_RE.test(userId)) return resolveEffectivePermissions({ baseRole, activeBundles: [], delegatedBundles: [] });
    const [directRes, delRes, histRes] = await Promise.all([
      this.db.query<{ bundle_key: string }>(`SELECT bundle_key FROM user_permission_bundle WHERE workspace_id=$1 AND user_id=$2 AND status='active'`, [workspaceId, userId]),
      this.db.query<{ bundle_keys: string[] }>(`SELECT bundle_keys FROM authority_delegation WHERE workspace_id=$1 AND delegate_user_id=$2 AND status='active' AND starts_at <= now() AND ends_at >= now()`, [workspaceId, userId]),
      this.db.query<{ hit: boolean }>(`SELECT EXISTS(SELECT 1 FROM user_permission_bundle WHERE workspace_id=$1 AND user_id=$2) AS hit`, [workspaceId, userId]),
    ]);
    return resolveEffectivePermissions({
      baseRole,
      activeBundles: directRes.rows.map((r) => r.bundle_key),
      delegatedBundles: delRes.rows.flatMap((r) => (Array.isArray(r.bundle_keys) ? r.bundle_keys : [])),
      hadHistoricalBundle: Boolean(histRes.rows[0]?.hit),
    });
  }

  async getEffectivePermissionsView(ctx: AuthContext | null, targetUserId?: string) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager', 'sales', 'viewer']);
    const effectiveTarget = targetUserId && targetUserId.trim() ? targetUserId.trim() : actor.userId;
    if (effectiveTarget !== actor.userId && actor.role !== 'admin' && actor.role !== 'manager') {
      throw new EnterpriseGovernanceError('FORBIDDEN', 403);
    }
    let targetRole: AuthRole = actor.role;
    if (effectiveTarget !== actor.userId && UUID_RE.test(effectiveTarget)) {
      const m = await this.db.query<{ base_role: AuthRole }>(`SELECT base_role FROM memberships WHERE workspace_id=$1 AND user_id=$2 AND status='active' LIMIT 1`, [actor.workspaceId, effectiveTarget]);
      if (m.rows.length === 0) throw new EnterpriseGovernanceError('MEMBER_NOT_FOUND', 404);
      targetRole = m.rows[0].base_role;
    }
    const evaluation = await this.getEffectivePermissionsForUser(actor.workspaceId, effectiveTarget, targetRole);
    return Object.freeze({ userId: effectiveTarget, evaluation, catalog: PERMISSION_BUNDLE_CATALOG });
  }

  async assignPermissionBundle(ctx: AuthContext | null, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin']);
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const userId = cleanRequiredStr(body.userId, 'userId', 1, 64);
    const bundleKey = cleanRequiredStr(body.bundleKey, 'bundleKey', 1, 64);
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
    if (!UUID_RE.test(userId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'userId');
    if (!getPermissionBundleSpec(bundleKey)) throw new EnterpriseGovernanceError('UNKNOWN_PERMISSION_BUNDLE', 400, `Unknown bundle: ${bundleKey}`);

    const mem = await this.db.query<{ base_role: AuthRole }>(`SELECT base_role FROM memberships WHERE workspace_id=$1 AND user_id=$2 AND status='active' LIMIT 1`, [actor.workspaceId, userId]);
    if (mem.rows.length === 0) throw new EnterpriseGovernanceError('MEMBER_NOT_FOUND', 404);
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO user_permission_bundle (workspace_id, user_id, bundle_key, granted_by, reason)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (workspace_id, user_id, bundle_key) WHERE status = 'active'
       DO UPDATE SET reason = EXCLUDED.reason RETURNING *`,
      [actor.workspaceId, userId, bundleKey, actor.userId, reason],
    );
    const evaluation = await this.getEffectivePermissionsForUser(actor.workspaceId, userId, mem.rows[0].base_role);
    return Object.freeze({ assignment: res.rows[0], evaluation });
  }

  async revokePermissionBundle(ctx: AuthContext | null, assignmentId: string) {
    const actor = requireEnterpriseAuth(ctx, ['admin']);
    if (!UUID_RE.test(assignmentId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const res = await this.db.query<{ id: string }>(
      `UPDATE user_permission_bundle SET status='revoked', revoked_by=$3, revoked_at=now() WHERE id=$1 AND workspace_id=$2 AND status='active' RETURNING id`,
      [assignmentId, actor.workspaceId, actor.userId],
    );
    if (res.rows.length === 0) throw new EnterpriseGovernanceError('NOT_FOUND', 404);
    return Object.freeze({ revoked: true, id: assignmentId });
  }

  async createDelegation(ctx: AuthContext | null, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager']);
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const delegatorUserId = typeof body.delegatorUserId === 'string' && UUID_RE.test(body.delegatorUserId.trim()) ? body.delegatorUserId.trim() : actor.userId;
    if (delegatorUserId !== actor.userId && actor.role !== 'admin') throw new EnterpriseGovernanceError('FORBIDDEN', 403, 'Only admin can delegate on behalf of another user');
    const delegateUserId = cleanRequiredStr(body.delegateUserId, 'delegateUserId', 1, 64);
    if (!UUID_RE.test(delegateUserId) || !UUID_RE.test(delegatorUserId) || delegateUserId === delegatorUserId) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'Distinct valid UUIDs required');
    const bundleKeys = Array.isArray(body.bundleKeys) ? body.bundleKeys.filter((k): k is string => typeof k === 'string' && Boolean(getPermissionBundleSpec(k))) : [];
    if (bundleKeys.length === 0) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'At least one valid bundleKey required');

    // P0-3: Verify delegate is an active workspace member AND delegator actually possesses every delegated capability.
    const [delegateMem, delegatorMem] = await Promise.all([
      this.db.query<{ base_role: AuthRole }>(`SELECT base_role FROM memberships WHERE workspace_id=$1 AND user_id=$2 AND status='active' LIMIT 1`, [actor.workspaceId, delegateUserId]),
      this.db.query<{ base_role: AuthRole }>(`SELECT base_role FROM memberships WHERE workspace_id=$1 AND user_id=$2 AND status='active' LIMIT 1`, [actor.workspaceId, delegatorUserId]),
    ]);
    if (delegateMem.rows.length === 0) throw new EnterpriseGovernanceError('MEMBER_NOT_FOUND', 404, 'Delegate must be an active member of this workspace');
    if (delegatorMem.rows.length === 0) throw new EnterpriseGovernanceError('MEMBER_NOT_FOUND', 404, 'Delegator must be an active member of this workspace');
    const delegatorRole: AuthRole = delegatorMem.rows[0]!.base_role;
    const delegatorEval = await this.getEffectivePermissionsForUser(actor.workspaceId, delegatorUserId, delegatorRole);
    const delegatorCaps = new Set(delegatorEval.effectiveCapabilities);
    for (const key of bundleKeys) {
      const spec = getPermissionBundleSpec(key)!;
      if (key === 'workspace_admin' && !delegatorCaps.has('workspace:admin')) {
        throw new EnterpriseGovernanceError('DELEGATION_EXCEEDS_AUTHORITY', 403, 'Delegator lacks workspace:admin authority');
      }
      for (const cap of spec.allowed) {
        if (!delegatorCaps.has(cap)) {
          throw new EnterpriseGovernanceError('DELEGATION_EXCEEDS_AUTHORITY', 403, `Delegator cannot delegate capability ${cap} not held in effective permissions`);
        }
      }
    }

    const startsAt = cleanRequiredStr(body.startsAt, 'startsAt', 10, 64);
    const endsAt = cleanRequiredStr(body.endsAt, 'endsAt', 10, 64);
    if (Number.isNaN(Date.parse(startsAt)) || Number.isNaN(Date.parse(endsAt)) || Date.parse(endsAt) <= Date.parse(startsAt)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'endsAt must be after startsAt');
    const reason = cleanRequiredStr(body.reason, 'reason', 3, 400);
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO authority_delegation (workspace_id, delegator_user_id, delegate_user_id, bundle_keys, starts_at, ends_at, reason, created_by)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8) RETURNING *`,
      [actor.workspaceId, delegatorUserId, delegateUserId, JSON.stringify([...new Set(bundleKeys)]), startsAt, endsAt, reason, actor.userId],
    );
    return Object.freeze({ delegation: res.rows[0] });
  }

  async upsertApprovalPolicy(ctx: AuthContext | null, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin']);
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const approvalKind = cleanRequiredStr(body.approvalKind, 'approvalKind', 1, 64);
    if (!APPROVAL_KINDS.has(approvalKind)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'approvalKind');
    const currency = typeof body.currency === 'string' && body.currency.trim() ? body.currency.trim().toUpperCase().slice(0, 8) : 'VND';
    const maxDiscountPct = typeof body.maxDiscountPct === 'number' && Number.isFinite(body.maxDiscountPct) ? body.maxDiscountPct : null;
    const maxAmountMinor = typeof body.maxAmountMinor === 'number' && Number.isFinite(body.maxAmountMinor) ? Math.trunc(body.maxAmountMinor) : null;
    const requiredBundleKeys = Array.isArray(body.requiredBundleKeys) ? body.requiredBundleKeys.filter((k): k is string => typeof k === 'string' && Boolean(getPermissionBundleSpec(k))) : [];
    const requireAdminCeiling = body.requireAdminCeiling === true;
    const slaMinutes = typeof body.slaMinutes === 'number' && Number.isInteger(body.slaMinutes) && body.slaMinutes >= 5 && body.slaMinutes <= 43200 ? body.slaMinutes : 240;

    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO approval_policy_rule (workspace_id, approval_kind, max_discount_pct, max_amount_minor, currency, required_bundle_keys, require_admin_ceiling, require_sod, sla_minutes, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,TRUE,$8,$9)
       ON CONFLICT (workspace_id, approval_kind, currency) DO UPDATE SET
         max_discount_pct=EXCLUDED.max_discount_pct, max_amount_minor=EXCLUDED.max_amount_minor,
         required_bundle_keys=EXCLUDED.required_bundle_keys, require_admin_ceiling=EXCLUDED.require_admin_ceiling,
         sla_minutes=EXCLUDED.sla_minutes, updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING *`,
      [actor.workspaceId, approvalKind, maxDiscountPct, maxAmountMinor, currency, JSON.stringify(requiredBundleKeys), requireAdminCeiling, slaMinutes, actor.userId],
    );
    return Object.freeze({ policy: res.rows[0] });
  }

  async listApprovalPolicies(ctx: AuthContext | null) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager', 'viewer']);
    const res = await this.db.query<Record<string, unknown>>(`SELECT * FROM approval_policy_rule WHERE workspace_id = $1 ORDER BY approval_kind, currency`, [actor.workspaceId]);
    return Object.freeze({ items: res.rows });
  }

  async getCommandCenterWorkHub(ctx: AuthContext | null, scope: 'my' | 'workspace' = 'my') {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager', 'sales', 'viewer']);
    const effectiveScope = (actor.role === 'admin' || actor.role === 'manager') && scope === 'workspace' ? 'workspace' : 'my';
    const userFilter = effectiveScope === 'my' ? actor.userId : null;
    const [workItems, slaBreaches, serviceCases, approvals, aiProposals] = await Promise.all([
      this.db.query<Record<string, unknown>>(`SELECT id, lead_id, action, status, due_at, actor AS assignee_user_id, origin FROM pilot_work_item WHERE workspace_id = $1 AND status IN ('proposed','accepted','open','awaiting-external') AND ($2::text IS NULL OR actor = $2) ORDER BY due_at ASC NULLS LAST LIMIT 50`, [actor.workspaceId, userFilter]),
      this.db.query<Record<string, unknown>>(
        `SELECT ao.id, ao.conversation_id, ao.obligation_kind, ao.lifecycle_state, ao.due_at
           FROM attention_obligation ao
          WHERE ao.workspace_id = $1
            AND ao.lifecycle_state IN ('OPEN_UNSCHEDULED','OPEN_SCHEDULED','BREACHING')
            AND ($2::text IS NULL OR EXISTS (
              SELECT 1 FROM lead l
              WHERE l.workspace_id = ao.workspace_id AND l.id = ao.effective_lead_id AND l.owner_user_id = $2
            ))
          ORDER BY ao.due_at ASC NULLS LAST LIMIT 30`,
        [actor.workspaceId, userFilter],
      ),
      this.db.query<Record<string, unknown>>(`SELECT id, title, severity, status, owner_user_id, resolution_sla_due_at FROM crm_service_case WHERE workspace_id = $1 AND status NOT IN ('resolved','closed') AND ($2::text IS NULL OR owner_user_id = $2) ORDER BY resolution_sla_due_at ASC NULLS LAST LIMIT 30`, [actor.workspaceId, userFilter]),
      this.db.query<Record<string, unknown>>(`SELECT id, approval_kind, target_entity_type, target_entity_id, requester_user_id, status, created_at, expires_at FROM business_approval_request WHERE workspace_id = $1 AND status = 'pending' AND ($2::text IS NULL OR requester_user_id = $2) ORDER BY created_at DESC LIMIT 30`, [actor.workspaceId, effectiveScope === 'my' && (actor.role === 'sales' || actor.role === 'viewer') ? actor.userId : null]),
      this.db.query<Record<string, unknown>>(
        `SELECT ap.id, ap.agent_id, ap.template_id, ap.status, ap.target_entity_type, ap.target_entity_id, ap.created_by, ap.created_at
           FROM agent_action_proposal ap
          WHERE ap.workspace_id = $1
            AND ap.status = 'pending_review'
            AND ($2::text IS NULL OR ap.created_by = $2 OR (
              ap.target_entity_type = 'lead' AND EXISTS (
                SELECT 1 FROM lead l WHERE l.workspace_id = ap.workspace_id AND l.id::text = ap.target_entity_id AND l.owner_user_id = $2
              )
            ))
          ORDER BY ap.created_at DESC LIMIT 20`,
        [actor.workspaceId, userFilter],
      ),
    ]);
    return Object.freeze({
      scope: effectiveScope,
      summary: { openWorkItems: workItems.rows.length, activeSlaObligations: slaBreaches.rows.length, openServiceCases: serviceCases.rows.length, pendingBusinessApprovals: approvals.rows.length, pendingAiProposals: aiProposals.rows.length },
      humanObligations: { workItems: workItems.rows, slaObligations: slaBreaches.rows, serviceCases: serviceCases.rows, businessApprovals: approvals.rows },
      aiDraftProposals: aiProposals.rows,
    });
  }

  async getCommandCenterWorkload(ctx: AuthContext | null) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager', 'viewer']);
    const [byUnit, byStaff] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT u.id AS unit_id, u.code, u.name, u.unit_kind,
                count(DISTINCT ep.user_id)::int AS staff_count,
                count(DISTINCT l.id) FILTER (WHERE l.status NOT IN ('Won','Lost'))::int AS open_leads,
                count(DISTINCT w.id) FILTER (WHERE w.status IN ('proposed','accepted','open','awaiting-external') AND w.due_at < now())::int AS overdue_work
           FROM org_unit u
           LEFT JOIN employee_profile ep ON ep.workspace_id = u.workspace_id AND ep.primary_unit_id = u.id AND ep.employment_status = 'active'
           LEFT JOIN lead l ON l.workspace_id = u.workspace_id AND l.owner_user_id = ep.user_id::text
           LEFT JOIN pilot_work_item w ON w.workspace_id = u.workspace_id AND w.actor = ep.user_id::text
          WHERE u.workspace_id = $1 AND u.status = 'active'
          GROUP BY u.id, u.code, u.name, u.unit_kind ORDER BY u.unit_kind, u.name`, [actor.workspaceId],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT m.user_id, m.base_role, COALESCE(ep.display_name, m.user_id::text) AS display_name,
                COALESCE(ep.employment_status, 'active') AS employment_status,
                (SELECT count(*)::int FROM lead l WHERE l.workspace_id=m.workspace_id AND l.owner_user_id=m.user_id::text AND l.status NOT IN ('Won','Lost')) AS open_leads,
                (SELECT count(*)::int FROM pilot_work_item w WHERE w.workspace_id=m.workspace_id AND w.actor=m.user_id::text AND w.status IN ('proposed','accepted','open','awaiting-external')) AS open_work,
                (SELECT count(*)::int FROM pilot_work_item w WHERE w.workspace_id=m.workspace_id AND w.actor=m.user_id::text AND w.status IN ('proposed','accepted','open','awaiting-external') AND w.due_at < now()) AS overdue_work,
                EXISTS (SELECT 1 FROM employee_availability_window av WHERE av.workspace_id=m.workspace_id AND av.user_id=m.user_id AND av.status='active' AND av.kind IN ('leave','ooo') AND av.starts_at <= now() AND av.ends_at >= now()) AS currently_unavailable
           FROM memberships m LEFT JOIN employee_profile ep ON ep.workspace_id=m.workspace_id AND ep.user_id=m.user_id
          WHERE m.workspace_id = $1 AND m.status = 'active' ORDER BY overdue_work DESC, open_leads DESC`, [actor.workspaceId],
      ),
    ]);
    return Object.freeze({ byUnit: byUnit.rows, byStaff: byStaff.rows });
  }

  async listRaciTemplates(ctx: AuthContext | null) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager', 'viewer']);
    const res = await this.db.query<Record<string, unknown>>(`SELECT * FROM responsibility_raci_template WHERE workspace_id = $1 ORDER BY process_key, stage_key`, [actor.workspaceId]);
    return Object.freeze({ items: res.rows });
  }

  async upsertRaciTemplate(ctx: AuthContext | null, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager']);
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const processKey = cleanRequiredStr(body.processKey, 'processKey', 1, 64);
    const stageKey = cleanRequiredStr(body.stageKey, 'stageKey', 1, 64);
    const responsibleBundle = cleanRequiredStr(body.responsibleBundle, 'responsibleBundle', 1, 64);
    const accountableBundle = cleanRequiredStr(body.accountableBundle, 'accountableBundle', 1, 64);
    const consultedBundles = Array.isArray(body.consultedBundles) ? body.consultedBundles.filter((x) => typeof x === 'string') : [];
    const informedBundles = Array.isArray(body.informedBundles) ? body.informedBundles.filter((x) => typeof x === 'string') : [];
    const aiAgentId = typeof body.aiAgentId === 'string' && body.aiAgentId.trim() ? body.aiAgentId.trim().slice(0, 64) : null;
    const slaMinutes = typeof body.slaMinutes === 'number' && Number.isInteger(body.slaMinutes) && body.slaMinutes >= 5 && body.slaMinutes <= 43200 ? body.slaMinutes : 120;
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO responsibility_raci_template (workspace_id, process_key, stage_key, responsible_bundle, accountable_bundle, consulted_bundles, informed_bundles, ai_agent_id, sla_minutes, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10)
       ON CONFLICT (workspace_id, process_key, stage_key) DO UPDATE SET
         responsible_bundle=EXCLUDED.responsible_bundle, accountable_bundle=EXCLUDED.accountable_bundle,
         consulted_bundles=EXCLUDED.consulted_bundles, informed_bundles=EXCLUDED.informed_bundles,
         ai_agent_id=EXCLUDED.ai_agent_id, sla_minutes=EXCLUDED.sla_minutes, updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING *`,
      [actor.workspaceId, processKey, stageKey, responsibleBundle, accountableBundle, JSON.stringify(consultedBundles), JSON.stringify(informedBundles), aiAgentId, slaMinutes, actor.userId],
    );
    return Object.freeze({ template: res.rows[0] });
  }

  async listWorkspaceGovernanceAudit(ctx: AuthContext | null, limit = 50) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager']);
    const safeLimit = Math.min(100, Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 50));
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT 'resource_scope' AS category, id::text, user_id AS subject_id, action,
              resource_kind || ':' || resource_id AS target_ref, actor_user_id, reason, created_at
         FROM workspace_resource_assignment_audit WHERE workspace_id = $1
       UNION ALL
       SELECT 'lead_assignment' AS category, id::text, new_owner AS subject_id, action_kind AS action,
              'lead:' || lead_id::text AS target_ref, actor_user_id, reason, recorded_at AS created_at
         FROM lead_assignment_history WHERE workspace_id = $1
       ORDER BY created_at DESC LIMIT $2`, [actor.workspaceId, safeLimit],
    );
    return Object.freeze({ items: res.rows });
  }
}
