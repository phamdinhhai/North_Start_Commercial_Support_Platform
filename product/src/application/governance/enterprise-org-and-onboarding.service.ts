/**
 * P02/P03 Enterprise Onboarding, Org Hierarchy, Employee Profile, Availability & Transactional Offboarding.
 * Strictly separated from external customer `crm_organization` (ADR-012) and preserves ADR-006 4 base roles.
 */
import type { AuthContext, AuthRole } from '../../ports/auth';
import type { EnterpriseSqlDb } from '../../ports/enterprise-governance';
import {
  assertNoReportingCycle,
  listJobPositions as listJobPositionsHelper,
  reactivateEmployee as reactivateEmployeeHelper,
  suspendEmployee as suspendEmployeeHelper,
  upsertJobPosition as upsertJobPositionHelper,
} from './enterprise-employee-lifecycle.helper';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNIT_KINDS = new Set(['branch', 'department', 'team']);
const EMPLOYMENT_STATUSES = new Set(['active', 'on_leave', 'suspended', 'offboarding', 'offboarded']);
const AVAILABILITY_KINDS = new Set(['leave', 'ooo', 'shift_override']);

export class EnterpriseGovernanceError extends Error {
  constructor(readonly code: string, readonly statusCode: number, message?: string) {
    super(message ?? code);
    this.name = 'EnterpriseGovernanceError';
  }
}

export function isPlainObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export function cleanRequiredStr(v: unknown, field: string, min = 1, max = 160): string {
  if (typeof v !== 'string') throw new EnterpriseGovernanceError('INPUT_INVALID', 400, `${field} must be string`);
  const s = v.trim();
  if (s.length < min || s.length > max) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, `${field} length out of bounds`);
  return s;
}

export function requireEnterpriseAuth(ctx: AuthContext | null, roles: readonly AuthRole[]): AuthContext {
  if (!ctx) throw new EnterpriseGovernanceError('UNAUTHENTICATED', 401);
  if (ctx.isDemo || !roles.includes(ctx.role)) throw new EnterpriseGovernanceError('FORBIDDEN', 403);
  return ctx;
}

export class EnterpriseOrgAndOnboardingService {
  constructor(private readonly db: EnterpriseSqlDb) {}

  /**
   * P02 One-Time Self-Service Enterprise Creation for an authenticated 0-membership OIDC user.
   * Atomically creates workspace + admin membership + onboarding checklist + Owner employee profile
   * with zero manual SQL and strict 409 anti-abuse lock if user already has any membership or prior bootstrap.
   */
  async bootstrapEnterpriseForIdentity(
    identity: { readonly issuer: string; readonly subject: string; readonly email?: string; readonly displayName?: string },
    body: unknown,
  ) {
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const workspaceName = cleanRequiredStr(body.workspaceName ?? body.name, 'workspaceName', 2, 120);
    const timezone = typeof body.timezone === 'string' && body.timezone.trim() ? cleanRequiredStr(body.timezone, 'timezone', 2, 64) : 'Asia/Ho_Chi_Minh';
    const defaultCurrency = typeof body.defaultCurrency === 'string' && body.defaultCurrency.trim()
      ? cleanRequiredStr(body.defaultCurrency, 'defaultCurrency', 3, 8).toUpperCase() : 'VND';
    const rawSlug = typeof body.workspaceSlug === 'string' && body.workspaceSlug.trim()
      ? body.workspaceSlug.trim().toLowerCase()
      : workspaceName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'enterprise';
    const workspaceId = /^[a-z0-9][a-z0-9-]{2,47}$/.test(rawSlug)
      ? rawSlug
      : `ent-${rawSlug.replace(/[^a-z0-9]/g, '').slice(0, 18) || 'org'}-${Date.now().toString(36).slice(-5)}`;
    if (/^(demo|bootstrap|north_start_op|commercial_stable)/i.test(workspaceId)) {
      throw new EnterpriseGovernanceError('WORKSPACE_ID_RESERVED', 400, 'Reserved workspace identifier');
    }

    return this.db.withTransaction(async (tx) => {
      // P1-2: Serialize concurrent enterprise bootstrap attempts per (issuer, subject) & lock user FOR UPDATE
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`enterprise-bootstrap:${identity.issuer}:${identity.subject}`]);
      let userId: string;
      let identityId: string;
      const existing = await tx.query<{ user_id: string; identity_id: string; status: string }>(
        `SELECT u.id AS user_id, i.id AS identity_id, u.status
           FROM external_identity i JOIN platform_user u ON u.id = i.user_id
          WHERE i.issuer = $1 AND i.subject = $2 FOR UPDATE OF u`,
        [identity.issuer, identity.subject],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].status !== 'active') throw new EnterpriseGovernanceError('USER_DISABLED', 403);
        userId = existing.rows[0].user_id;
        identityId = existing.rows[0].identity_id;
      } else {
        const u = await tx.query<{ id: string }>('INSERT INTO platform_user DEFAULT VALUES RETURNING id');
        const ext = await tx.query<{ id: string }>(
          'INSERT INTO external_identity (issuer, subject, user_id) VALUES ($1, $2, $3) RETURNING id',
          [identity.issuer, identity.subject, u.rows[0].id],
        );
        userId = u.rows[0].id;
        identityId = ext.rows[0].id;
      }

      // Strict one-time 0-membership guard (concurrent-safe via user row lock)
      const activeMem = await tx.query<{ id: string }>(
        `SELECT id FROM memberships WHERE user_id = $1 AND status = 'active' LIMIT 1`,
        [userId],
      );
      const priorBootstrap = await tx.query<{ workspace_id: string }>(
        `SELECT workspace_id FROM workspace_onboarding_checklist WHERE bootstrap_actor_user_id = $1 LIMIT 1`,
        [userId],
      );
      if (activeMem.rows.length > 0 || priorBootstrap.rows.length > 0) {
        throw new EnterpriseGovernanceError('WORKSPACE_BOOTSTRAP_ALREADY_USED', 409, 'User already belongs to a workspace or completed enterprise bootstrap');
      }

      const dupWs = await tx.query<{ id: string }>(`SELECT id FROM workspace WHERE id = $1`, [workspaceId]);
      if (dupWs.rows.length > 0) {
        throw new EnterpriseGovernanceError('WORKSPACE_EXISTS', 409, 'Workspace identifier already exists');
      }

      await tx.query("SELECT set_config('north.membership_actor', $1, true)", [userId]);
      await tx.query(`INSERT INTO workspace (id, name) VALUES ($1, $2)`, [workspaceId, workspaceName]);
      await tx.query(
        `INSERT INTO memberships (workspace_id, user_id, identity_id, base_role, status) VALUES ($1, $2, $3, 'admin', 'active')`,
        [workspaceId, userId, identityId],
      );
      await tx.query(
        `INSERT INTO workspace_onboarding_checklist (
           workspace_id, registration_policy, timezone, default_currency,
           profile_completed_at, bootstrap_completed_at, bootstrap_actor_user_id, updated_by
         ) VALUES ($1, 'invite_only', $2, $3, now(), now(), $4, $4)`,
        [workspaceId, timezone, defaultCurrency, userId],
      );
      const ownerDisplay = (identity.displayName?.trim() || identity.email?.split('@')[0] || 'Quản trị viên').slice(0, 160);
      await tx.query(
        `INSERT INTO employee_profile (workspace_id, user_id, display_name, work_email, employment_status, updated_by)
         VALUES ($1, $2::uuid, $3, $4, 'active', $5) ON CONFLICT DO NOTHING`,
        [workspaceId, userId, ownerDisplay, identity.email ?? null, userId],
      );
      return Object.freeze({ workspaceId, workspaceName, ownerUserId: userId, role: 'admin' as const, timezone, defaultCurrency });
    });
  }

  async listActiveWorkspacesForUser(userId: string) {
    if (!UUID_RE.test(userId)) return Object.freeze({ items: [] });
    const res = await this.db.query<{ workspace_id: string; workspace_name: string; base_role: AuthRole }>(
      `SELECT m.workspace_id, w.name AS workspace_name, m.base_role
         FROM memberships m JOIN workspace w ON w.id = m.workspace_id
        WHERE m.user_id = $1 AND m.status = 'active'
        ORDER BY w.name`,
      [userId],
    );
    return Object.freeze({
      items: res.rows.map((r) => ({ workspaceId: r.workspace_id, workspaceName: r.workspace_name, role: r.base_role })),
    });
  }

  async getOnboardingChecklist(ctx: AuthContext | null) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager', 'sales', 'viewer']);
    await this.db.query(`INSERT INTO workspace_onboarding_checklist (workspace_id) VALUES ($1) ON CONFLICT (workspace_id) DO NOTHING`, [actor.workspaceId]);
    const [rowRes, counts] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT w.id AS workspace_id, w.name AS workspace_name, c.*
           FROM workspace w JOIN workspace_onboarding_checklist c ON c.workspace_id = w.id
          WHERE w.id = $1`, [actor.workspaceId],
      ),
      this.db.query<{ org_units: string; members: string; catalog: string; connectors: string; models: string }>(
        `SELECT
           (SELECT count(*)::text FROM org_unit WHERE workspace_id=$1 AND status='active') AS org_units,
           (SELECT count(*)::text FROM memberships WHERE workspace_id=$1 AND status='active') AS members,
           (SELECT count(*)::text FROM crm_product_catalog WHERE workspace_id=$1) AS catalog,
           (SELECT count(*)::text FROM source_connection WHERE workspace_id=$1) AS connectors,
           (SELECT count(*)::text FROM ai_model_connection WHERE workspace_id=$1) AS models`, [actor.workspaceId],
      ),
    ]);
    const r = rowRes.rows[0] ?? {};
    const c = counts.rows[0];
    const steps = [
      { key: 'profile', labelVi: 'Hồ sơ doanh nghiệp & Múi giờ / Tiền tệ', completed: Boolean(r.profile_completed_at) },
      { key: 'org_setup', labelVi: 'Cơ cấu tổ chức (Chi nhánh / Phòng ban / Đội nhóm)', completed: Boolean(r.org_setup_completed_at) || Number(c?.org_units ?? 0) > 0 },
      { key: 'team_invited', labelVi: 'Mời nhân sự & Gán vai trò / Gói quyền', completed: Boolean(r.team_invited_at) || Number(c?.members ?? 0) > 1 },
      { key: 'catalog', labelVi: 'Danh mục sản phẩm & Quy trình bán hàng', completed: Boolean(r.catalog_configured_at) || Number(c?.catalog ?? 0) > 0 },
      { key: 'connector', labelVi: 'Kết nối kênh dữ liệu được phê duyệt', completed: Boolean(r.connector_configured_at) || Number(c?.connectors ?? 0) > 0 },
      { key: 'ai', labelVi: 'Cấu hình mô hình AI & Kho tri thức', completed: Boolean(r.ai_configured_at) || Number(c?.models ?? 0) > 0 },
    ];
    return Object.freeze({
      workspaceId: actor.workspaceId,
      workspaceName: String(r.workspace_name ?? actor.workspaceId),
      registrationPolicy: String(r.registration_policy ?? 'invite_only'),
      allowedEmailDomains: Array.isArray(r.allowed_email_domains) ? r.allowed_email_domains : [],
      timezone: String(r.timezone ?? 'Asia/Ho_Chi_Minh'),
      defaultCurrency: String(r.default_currency ?? 'VND'),
      bootstrapCompletedAt: r.bootstrap_completed_at ? new Date(String(r.bootstrap_completed_at)).toISOString() : null,
      completedSteps: steps.filter((s) => s.completed).length,
      totalSteps: steps.length,
      steps,
    });
  }

  async updateOnboardingChecklist(ctx: AuthContext | null, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin']);
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const updates: string[] = ['updated_at = now()'];
    const params: unknown[] = [actor.workspaceId];

    if (typeof body.workspaceName === 'string' && body.workspaceName.trim()) {
      const name = cleanRequiredStr(body.workspaceName, 'workspaceName', 2, 160);
      await this.db.query(`UPDATE workspace SET name = $2 WHERE id = $1`, [actor.workspaceId, name]);
      updates.push('profile_completed_at = COALESCE(profile_completed_at, now())');
    }
    if (body.registrationPolicy !== undefined) {
      const rp = cleanRequiredStr(body.registrationPolicy, 'registrationPolicy', 1, 32);
      if (rp !== 'invite_only' && rp !== 'domain_allowlist') throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'Invalid registrationPolicy');
      params.push(rp); updates.push(`registration_policy = $${params.length}`);
    }
    if (Array.isArray(body.allowedEmailDomains)) {
      const cleanDomains = body.allowedEmailDomains
        .filter((d): d is string => typeof d === 'string' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(d.trim()))
        .map((d) => d.trim().toLowerCase());
      params.push(JSON.stringify([...new Set(cleanDomains)])); updates.push(`allowed_email_domains = $${params.length}::jsonb`);
    }
    if (typeof body.timezone === 'string' && body.timezone.trim()) {
      params.push(cleanRequiredStr(body.timezone, 'timezone', 2, 64)); updates.push(`timezone = $${params.length}`);
    }
    if (typeof body.defaultCurrency === 'string' && body.defaultCurrency.trim()) {
      params.push(cleanRequiredStr(body.defaultCurrency, 'defaultCurrency', 3, 8).toUpperCase()); updates.push(`default_currency = $${params.length}`);
    }
    if (body.markBootstrapComplete === true) {
      const existing = await this.db.query<{ bootstrap_completed_at: Date | null }>(
        `SELECT bootstrap_completed_at FROM workspace_onboarding_checklist WHERE workspace_id = $1`, [actor.workspaceId],
      );
      if (existing.rows[0]?.bootstrap_completed_at) {
        throw new EnterpriseGovernanceError('BOOTSTRAP_ALREADY_COMPLETED', 409, 'Enterprise bootstrap is one-time only');
      }
      updates.push('bootstrap_completed_at = now()');
      if (UUID_RE.test(actor.userId)) { params.push(actor.userId); updates.push(`bootstrap_actor_user_id = $${params.length}`); }
    }
    if (UUID_RE.test(actor.userId)) { params.push(actor.userId); updates.push(`updated_by = $${params.length}`); }
    await this.db.query(`INSERT INTO workspace_onboarding_checklist (workspace_id) VALUES ($1) ON CONFLICT (workspace_id) DO NOTHING`, [actor.workspaceId]);
    await this.db.query(`UPDATE workspace_onboarding_checklist SET ${updates.join(', ')} WHERE workspace_id = $1`, params);
    return this.getOnboardingChecklist(actor);
  }

  async listOrgUnits(ctx: AuthContext | null) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager', 'sales', 'viewer']);
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT u.id, u.workspace_id, u.parent_unit_id, u.unit_kind, u.code, u.name,
              u.branch_id, u.manager_user_id, u.status, u.created_at, u.updated_at,
              (SELECT count(*)::int FROM employee_profile e
                WHERE e.workspace_id = u.workspace_id AND e.primary_unit_id = u.id AND e.employment_status = 'active') AS active_member_count
         FROM org_unit u WHERE u.workspace_id = $1 ORDER BY u.unit_kind, u.name`, [actor.workspaceId],
    );
    return Object.freeze({ items: res.rows });
  }

  async createOrgUnit(ctx: AuthContext | null, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager']);
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const unitKind = cleanRequiredStr(body.unitKind, 'unitKind', 1, 24);
    if (!UNIT_KINDS.has(unitKind)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'Invalid unitKind');
    const code = cleanRequiredStr(body.code, 'code', 1, 64);
    const name = cleanRequiredStr(body.name, 'name', 1, 160);
    const parentUnitId = typeof body.parentUnitId === 'string' && body.parentUnitId.trim() ? body.parentUnitId.trim() : null;
    const managerUserId = typeof body.managerUserId === 'string' && body.managerUserId.trim() ? body.managerUserId.trim() : null;
    if (parentUnitId) {
      if (!UUID_RE.test(parentUnitId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'parentUnitId');
      const p = await this.db.query<{ id: string }>(`SELECT id FROM org_unit WHERE id = $1 AND workspace_id = $2`, [parentUnitId, actor.workspaceId]);
      if (p.rows.length === 0) throw new EnterpriseGovernanceError('PARENT_UNIT_NOT_FOUND', 404);
    }
    if (managerUserId && !UUID_RE.test(managerUserId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'managerUserId');

    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO org_unit (workspace_id, parent_unit_id, unit_kind, code, name, manager_user_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [actor.workspaceId, parentUnitId, unitKind, code, name, managerUserId, actor.userId],
    );
    await this.db.query(
      `INSERT INTO workspace_onboarding_checklist (workspace_id, org_setup_completed_at) VALUES ($1, now())
       ON CONFLICT (workspace_id) DO UPDATE SET org_setup_completed_at = COALESCE(workspace_onboarding_checklist.org_setup_completed_at, now())`,
      [actor.workspaceId],
    );
    return Object.freeze({ unit: res.rows[0] });
  }

  async updateOrgUnit(ctx: AuthContext | null, unitId: string, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager']);
    if (!UUID_RE.test(unitId) || !isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const existing = await this.db.query<{ id: string }>(`SELECT id FROM org_unit WHERE id = $1 AND workspace_id = $2`, [unitId, actor.workspaceId]);
    if (existing.rows.length === 0) throw new EnterpriseGovernanceError('ORG_UNIT_NOT_FOUND', 404);

    if (typeof body.parentUnitId === 'string' && body.parentUnitId.trim()) {
      const candidateParent = body.parentUnitId.trim();
      if (!UUID_RE.test(candidateParent)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'parentUnitId');
      if (candidateParent === unitId) throw new EnterpriseGovernanceError('ORG_CYCLE_FORBIDDEN', 409, 'Self parent forbidden');
      const parentOwned = await this.db.query<{ id: string }>(`SELECT id FROM org_unit WHERE id = $1 AND workspace_id = $2`, [candidateParent, actor.workspaceId]);
      if (parentOwned.rows.length === 0) throw new EnterpriseGovernanceError('PARENT_UNIT_NOT_FOUND', 404);
      const cycle = await this.db.query<{ hit: number }>(
        `WITH RECURSIVE ancestors AS (
           SELECT id, parent_unit_id FROM org_unit WHERE id = $1 AND workspace_id = $2
           UNION ALL
           SELECT u.id, u.parent_unit_id FROM org_unit u JOIN ancestors a ON u.id = a.parent_unit_id WHERE u.workspace_id = $2
         ) SELECT 1 AS hit FROM ancestors WHERE id = $3 LIMIT 1`,
        [candidateParent, actor.workspaceId, unitId],
      );
      if (cycle.rows.length > 0) throw new EnterpriseGovernanceError('ORG_CYCLE_FORBIDDEN', 409, 'Parent assignment would create an org cycle');
    }

    const updates: string[] = ['updated_at = now()'];
    const params: unknown[] = [unitId, actor.workspaceId];
    if (typeof body.name === 'string' && body.name.trim()) { params.push(cleanRequiredStr(body.name, 'name', 1, 160)); updates.push(`name = $${params.length}`); }
    if (body.parentUnitId !== undefined) { params.push(body.parentUnitId ? String(body.parentUnitId).trim() : null); updates.push(`parent_unit_id = $${params.length}`); }
    if (body.managerUserId !== undefined) {
      const mgr = body.managerUserId ? String(body.managerUserId).trim() : null;
      if (mgr && !UUID_RE.test(mgr)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'managerUserId');
      params.push(mgr);
      updates.push(`manager_user_id = $${params.length}`);
    }
    if (body.status === 'active' || body.status === 'archived') { params.push(body.status); updates.push(`status = $${params.length}`); }
    const res = await this.db.query<Record<string, unknown>>(
      `UPDATE org_unit SET ${updates.join(', ')} WHERE id = $1 AND workspace_id = $2 RETURNING *`, params,
    );
    return Object.freeze({ unit: res.rows[0] });
  }

  async listEmployees(ctx: AuthContext | null) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager', 'sales', 'viewer']);
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT m.user_id, m.base_role, m.status AS membership_status,
              ep.employee_code,
              COALESCE(ep.display_name, inv.display_name, inv.invitee_email, 'Thành viên') AS display_name,
              COALESCE(ep.work_email, inv.invitee_email) AS work_email,
              ep.primary_unit_id,
              ep.position_id, ep.reports_to_user_id,
              COALESCE(ep.employment_status, CASE WHEN m.status = 'active' THEN 'active' ELSE 'offboarded' END) AS employment_status,
              ou.name AS primary_unit_name, ou.unit_kind AS primary_unit_kind, jp.name AS position_name,
              COALESCE((SELECT jsonb_agg(upb.bundle_key ORDER BY upb.bundle_key) FROM user_permission_bundle upb
                WHERE upb.workspace_id = m.workspace_id AND upb.user_id = m.user_id AND upb.status = 'active'), '[]'::jsonb) AS active_bundles
         FROM memberships m
         LEFT JOIN employee_profile ep ON ep.workspace_id = m.workspace_id AND ep.user_id = m.user_id
         LEFT JOIN LATERAL (
           SELECT wi.display_name, wi.invitee_email
             FROM workspace_invitation wi
            WHERE wi.workspace_id = m.workspace_id AND wi.accepted_user_id = m.user_id AND wi.status = 'accepted'
            ORDER BY wi.accepted_at DESC NULLS LAST LIMIT 1
         ) inv ON TRUE
         LEFT JOIN org_unit ou ON ou.id = ep.primary_unit_id
         LEFT JOIN job_position jp ON jp.id = ep.position_id
        WHERE m.workspace_id = $1 AND m.status = 'active'
        ORDER BY COALESCE(ep.display_name, inv.display_name, inv.invitee_email, m.user_id::text)`, [actor.workspaceId],
    );
    return Object.freeze({ items: res.rows });
  }

  async upsertEmployeeProfile(ctx: AuthContext | null, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager']);
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const userId = cleanRequiredStr(body.userId, 'userId', 1, 64);
    if (!UUID_RE.test(userId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'userId must be UUID');
    const displayName = cleanRequiredStr(body.displayName, 'displayName', 1, 160);
    const employeeCode = typeof body.employeeCode === 'string' && body.employeeCode.trim() ? body.employeeCode.trim().slice(0, 64) : null;
    const workEmail = typeof body.workEmail === 'string' && body.workEmail.trim() ? body.workEmail.trim().slice(0, 200) : null;
    const primaryUnitId = typeof body.primaryUnitId === 'string' && body.primaryUnitId.trim() ? body.primaryUnitId.trim() : null;
    const positionId = typeof body.positionId === 'string' && body.positionId.trim() ? body.positionId.trim() : null;
    const reportsToUserId = typeof body.reportsToUserId === 'string' && body.reportsToUserId.trim() ? body.reportsToUserId.trim() : null;
    const employmentStatus = typeof body.employmentStatus === 'string' && EMPLOYMENT_STATUSES.has(body.employmentStatus) ? body.employmentStatus : 'active';
    if (primaryUnitId) {
      const u = await this.db.query<{ id: string }>(`SELECT id FROM org_unit WHERE id=$1 AND workspace_id=$2`, [primaryUnitId, actor.workspaceId]);
      if (u.rows.length === 0) throw new EnterpriseGovernanceError('ORG_UNIT_NOT_FOUND', 404);
    }
    if (positionId) {
      if (!UUID_RE.test(positionId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'positionId');
      const pos = await this.db.query<{ id: string }>(`SELECT id FROM job_position WHERE id=$1 AND workspace_id=$2`, [positionId, actor.workspaceId]);
      if (pos.rows.length === 0) throw new EnterpriseGovernanceError('JOB_POSITION_NOT_FOUND', 404);
    }
    if (reportsToUserId) {
      if (!UUID_RE.test(reportsToUserId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'Invalid reportsToUserId');
      await assertNoReportingCycle(this.db, actor.workspaceId, userId, reportsToUserId);
    }
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO employee_profile (workspace_id, user_id, employee_code, display_name, work_email, primary_unit_id, position_id, reports_to_user_id, employment_status, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (workspace_id, user_id) DO UPDATE SET
         employee_code=EXCLUDED.employee_code, display_name=EXCLUDED.display_name, work_email=EXCLUDED.work_email,
         primary_unit_id=EXCLUDED.primary_unit_id, position_id=EXCLUDED.position_id, reports_to_user_id=EXCLUDED.reports_to_user_id,
         employment_status=EXCLUDED.employment_status, updated_by=EXCLUDED.updated_by, updated_at=now()
       RETURNING *`,
      [actor.workspaceId, userId, employeeCode, displayName, workEmail, primaryUnitId, positionId, reportsToUserId, employmentStatus, actor.userId],
    );
    return Object.freeze({ employee: res.rows[0] });
  }

  listJobPositions(ctx: AuthContext | null) { return listJobPositionsHelper(this.db, ctx); }
  upsertJobPosition(ctx: AuthContext | null, body: unknown) { return upsertJobPositionHelper(this.db, ctx, body); }
  suspendEmployee(ctx: AuthContext | null, userId: string, body: unknown) { return suspendEmployeeHelper(this.db, ctx, userId, body); }
  reactivateEmployee(ctx: AuthContext | null, userId: string, body: unknown) { return reactivateEmployeeHelper(this.db, ctx, userId, body); }

  async createAvailabilityWindow(ctx: AuthContext | null, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin', 'manager']);
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const userId = cleanRequiredStr(body.userId, 'userId', 1, 64);
    if (!UUID_RE.test(userId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'userId');
    const kind = cleanRequiredStr(body.kind, 'kind', 1, 32);
    if (!AVAILABILITY_KINDS.has(kind)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'kind');
    const startsAt = cleanRequiredStr(body.startsAt, 'startsAt', 10, 64);
    const endsAt = cleanRequiredStr(body.endsAt, 'endsAt', 10, 64);
    if (Number.isNaN(Date.parse(startsAt)) || Number.isNaN(Date.parse(endsAt)) || Date.parse(endsAt) <= Date.parse(startsAt)) {
      throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'endsAt must be after startsAt');
    }
    const fallbackDelegateUserId = typeof body.fallbackDelegateUserId === 'string' && UUID_RE.test(body.fallbackDelegateUserId.trim()) ? body.fallbackDelegateUserId.trim() : null;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO employee_availability_window (workspace_id, user_id, kind, starts_at, ends_at, fallback_delegate_user_id, reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [actor.workspaceId, userId, kind, startsAt, endsAt, fallbackDelegateUserId, reason, actor.userId],
    );
    return Object.freeze({ availability: res.rows[0] });
  }

  async executeOffboardingHandover(ctx: AuthContext | null, body: unknown) {
    const actor = requireEnterpriseAuth(ctx, ['admin']);
    if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
    const targetUserId = cleanRequiredStr(body.targetUserId, 'targetUserId', 1, 64);
    const handoverToUserId = cleanRequiredStr(body.handoverToUserId, 'handoverToUserId', 1, 64);
    const reason = cleanRequiredStr(body.reason, 'reason', 3, 400);
    if (!UUID_RE.test(targetUserId) || !UUID_RE.test(handoverToUserId) || targetUserId === handoverToUserId) {
      throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'Distinct valid UUIDs required');
    }
    if (targetUserId === actor.userId) throw new EnterpriseGovernanceError('SELF_OFFBOARDING_FORBIDDEN', 409, 'Admin cannot offboard themselves');

    return this.db.withTransaction(async (tx) => {
      if (UUID_RE.test(actor.userId)) await tx.query("SELECT set_config('north.membership_actor', $1, true)", [actor.userId]);
      await tx.query(`SELECT 1 FROM workspace WHERE id = $1 FOR NO KEY UPDATE`, [actor.workspaceId]);

      const recipient = await tx.query<{ user_id: string }>(`SELECT user_id FROM memberships WHERE workspace_id=$1 AND user_id=$2 AND status='active' LIMIT 1`, [actor.workspaceId, handoverToUserId]);
      if (recipient.rows.length === 0) throw new EnterpriseGovernanceError('HANDOVER_RECIPIENT_INVALID', 400, 'Handover target must be active member');

      const targetMem = await tx.query<{ id: string; base_role: string }>(`SELECT id, base_role FROM memberships WHERE workspace_id=$1 AND user_id=$2 AND status='active' LIMIT 1`, [actor.workspaceId, targetUserId]);
      if (targetMem.rows[0]?.base_role === 'admin') {
        const otherAdmins = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM memberships WHERE workspace_id=$1 AND status='active' AND base_role='admin' AND user_id <> $2`, [actor.workspaceId, targetUserId]);
        if ((otherAdmins.rows[0]?.n ?? 0) < 1) throw new EnterpriseGovernanceError('LAST_ADMIN', 409, 'Cannot offboard the last active workspace admin');
      }

      const openLeads = await tx.query<{ id: string }>(`UPDATE lead SET owner_user_id = $3 WHERE workspace_id = $1 AND owner_user_id = $2 AND status NOT IN ('Won', 'Lost') RETURNING id`, [actor.workspaceId, targetUserId, handoverToUserId]);
      for (const l of openLeads.rows) {
        await tx.query(`INSERT INTO lead_assignment_history (workspace_id, lead_id, previous_owner, new_owner, action_kind, reason, actor_user_id) VALUES ($1, $2, $3, $4, 'offboarding_transfer', $5, $6)`, [actor.workspaceId, l.id, targetUserId, handoverToUserId, reason, actor.userId]);
      }
      const workRes = await tx.query<{ id: string }>(`UPDATE pilot_work_item SET actor = $3 WHERE workspace_id = $1 AND actor = $2 AND status IN ('proposed','accepted','open','awaiting-external') RETURNING id`, [actor.workspaceId, targetUserId, handoverToUserId]);
      const caseRes = await tx.query<{ id: string }>(`UPDATE crm_service_case SET owner_user_id = $3, updated_at = now() WHERE workspace_id = $1 AND owner_user_id = $2 AND status NOT IN ('resolved', 'closed') RETURNING id`, [actor.workspaceId, targetUserId, handoverToUserId]);
      const onboardRes = await tx.query<{ id: string }>(`UPDATE crm_onboarding_plan SET owner_user_id = $3, updated_at = now() WHERE workspace_id = $1 AND owner_user_id = $2 AND handoff_status <> 'completed' RETURNING id`, [actor.workspaceId, targetUserId, handoverToUserId]);
      const reassignedLeadIds = openLeads.rows.map((l) => l.id);
      const dealRes = reassignedLeadIds.length > 0 ? await tx.query<{ id: string }>(`SELECT id FROM crm_deal WHERE workspace_id = $1 AND lead_id = ANY($2::uuid[])`, [actor.workspaceId, reassignedLeadIds]) : { rows: [] };

      const revokedResources = await tx.query<{ resource_kind: string; resource_id: string; scope_role: string }>(`UPDATE workspace_resource_assignment SET active = FALSE, revoked_at = now() WHERE workspace_id = $1 AND user_id = $2 AND active = TRUE RETURNING resource_kind, resource_id, scope_role`, [actor.workspaceId, targetUserId]);
      for (const rr of revokedResources.rows) {
        await tx.query(`INSERT INTO workspace_resource_assignment_audit (workspace_id, user_id, resource_kind, resource_id, scope_role, action, actor_user_id, reason) VALUES ($1,$2,$3,$4,$5,'revoke',$6,$7)`, [actor.workspaceId, targetUserId, rr.resource_kind, rr.resource_id, rr.scope_role, actor.userId, reason]);
      }
      await tx.query(`UPDATE user_permission_bundle SET status='revoked', revoked_by=$3, revoked_at=now() WHERE workspace_id=$1 AND user_id=$2 AND status='active'`, [actor.workspaceId, targetUserId, actor.userId]);
      await tx.query(`UPDATE authority_delegation SET status='revoked', revoked_by=$3, revoked_at=now() WHERE workspace_id=$1 AND (delegator_user_id=$2 OR delegate_user_id=$2) AND status='active'`, [actor.workspaceId, targetUserId, actor.userId]);
      await tx.query(`INSERT INTO employee_profile (workspace_id, user_id, display_name, employment_status, updated_by) VALUES ($1, $2::uuid, $3::text, 'offboarded', $4) ON CONFLICT (workspace_id, user_id) DO UPDATE SET employment_status='offboarded', updated_by=$4, updated_at=now()`, [actor.workspaceId, targetUserId, targetUserId, actor.userId]);
      let membershipRevoked = false;
      if (targetMem.rows[0]) {
        await tx.query(`UPDATE memberships SET status='revoked', revoked_at=now() WHERE id=$1 AND workspace_id=$2 AND status='active'`, [targetMem.rows[0].id, actor.workspaceId]);
        membershipRevoked = true;
      }
      return Object.freeze({
        targetUserId, handoverToUserId,
        reassignedLeadsCount: openLeads.rows.length, reassignedWorkItemsCount: workRes.rows.length,
        reassignedServiceCasesCount: caseRes.rows.length, reassignedOnboardingPlansCount: onboardRes.rows.length,
        reassignedDealsCount: dealRes.rows.length, revokedResourceAssignmentsCount: revokedResources.rows.length,
        membershipRevoked, historicAuditPreserved: true,
      });
    });
  }
}
