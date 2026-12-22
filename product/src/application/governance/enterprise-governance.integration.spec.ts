import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PostgresService } from '../../infra/postgres/postgres.service';
import { loadMigrations, Migrator } from '../../infra/postgres/migrator';
import { PgMembershipStore } from '../../infra/membership/pg-membership.store';
import { PgWorkspaceInvitationStore } from '../../infra/membership/pg-workspace-invitation.store';
import { EnterpriseGovernanceService, EnterpriseGovernanceError } from './enterprise-governance.service';
import type { AuthContext } from '../../ports/auth';

const DB_URL = process.env.TEST_DATABASE_URL;
const describePg = DB_URL ? describe : describe.skip;

describePg('Wave G (P02/P03/P04/P05) Enterprise Governance PG16 Integration', () => {
  let db: PostgresService;
  let svc: EnterpriseGovernanceService;
  const wsA = `ws-waveg-a-${randomUUID().slice(0, 8)}`;
  const wsB = `ws-waveg-b-${randomUUID().slice(0, 8)}`;
  let adminUserId: string;
  let managerUserId: string;
  let salesAUserId: string;
  let salesBUserId: string;
  let viewerUserId: string;

  const ctxOf = (workspaceId: string, userId: string, role: AuthContext['role']): AuthContext => ({
    workspaceId,
    userId,
    role,
    isDemo: false,
  });

  beforeAll(async () => {
    db = new PostgresService({ connectionString: DB_URL, max: 5 });
    await new Migrator(db, loadMigrations()).up();
    svc = new EnterpriseGovernanceService(db);

    await db.query(`INSERT INTO workspace (id, name) VALUES ($1, $2), ($3, $4) ON CONFLICT DO NOTHING`, [
      wsA, 'Enterprise A', wsB, 'Enterprise B',
    ]);

    const mkUser = async (ws: string, sub: string, role: AuthContext['role']): Promise<string> => {
      const u = await db.query<{ id: string }>(`INSERT INTO platform_user DEFAULT VALUES RETURNING id`);
      const id = u.rows[0].id;
      const ext = await db.query<{ id: string }>(
        `INSERT INTO external_identity (issuer, subject, user_id) VALUES ($1, $2, $3) RETURNING id`,
        ['https://idp.waveg.test', `${ws}:${sub}`, id],
      );
      await db.query("SELECT set_config('north.membership_actor', $1, false)", [id]);
      await db.query(
        `INSERT INTO memberships (workspace_id, user_id, identity_id, base_role, status) VALUES ($1, $2, $3, $4, 'active')`,
        [ws, id, ext.rows[0].id, role],
      );
      return id;
    };

    adminUserId = await mkUser(wsA, 'admin', 'admin');
    managerUserId = await mkUser(wsA, 'manager', 'manager');
    salesAUserId = await mkUser(wsA, 'sales-a', 'sales');
    salesBUserId = await mkUser(wsA, 'sales-b', 'sales');
    viewerUserId = await mkUser(wsA, 'viewer', 'viewer');
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('P02: manages onboarding checklist, registration policy, and enforces one-time Owner bootstrap', async () => {
    const admin = ctxOf(wsA, adminUserId, 'admin');
    const viewer = ctxOf(wsA, viewerUserId, 'viewer');

    const initial = await svc.getOnboardingChecklist(admin);
    expect(initial.registrationPolicy).toBe('invite_only');
    expect(initial.bootstrapCompletedAt).toBeNull();

    // Viewer cannot mutate onboarding
    await expect(svc.updateOnboardingChecklist(viewer, { workspaceName: 'Hacked' })).rejects.toThrow(EnterpriseGovernanceError);

    const updated = await svc.updateOnboardingChecklist(admin, {
      workspaceName: 'LosaCRM Enterprise VN',
      registrationPolicy: 'domain_allowlist',
      allowedEmailDomains: ['enterprise.vn'],
      timezone: 'Asia/Ho_Chi_Minh',
      defaultCurrency: 'VND',
      markBootstrapComplete: true,
    });
    expect(updated.workspaceName).toBe('LosaCRM Enterprise VN');
    expect(updated.registrationPolicy).toBe('domain_allowlist');
    expect(updated.bootstrapCompletedAt).not.toBeNull();

    // Second bootstrap attempt fails 409
    await expect(
      svc.updateOnboardingChecklist(admin, { markBootstrapComplete: true }),
    ).rejects.toMatchObject({ code: 'BOOTSTRAP_ALREADY_COMPLETED', statusCode: 409 });
  });

  it('P03: builds org hierarchy (branch -> department -> team), prevents cycles, and tracks employee availability', async () => {
    const admin = ctxOf(wsA, adminUserId, 'admin');
    const { unit: branch } = await svc.createOrgUnit(admin, { unitKind: 'branch', code: 'BR-HN', name: 'Chi nhánh Hà Nội' });
    const { unit: dept } = await svc.createOrgUnit(admin, {
      unitKind: 'department', code: 'DEPT-SALES', name: 'Phòng Kinh doanh',
      parentUnitId: String(branch.id), managerUserId,
    });
    const { unit: team } = await svc.createOrgUnit(admin, {
      unitKind: 'team', code: 'TEAM-EDU', name: 'Đội Tư vấn IELTS',
      parentUnitId: String(dept.id), managerUserId,
    });

    // Cycle detection: cannot make branch a child of team
    await expect(
      svc.updateOrgUnit(admin, String(branch.id), { parentUnitId: String(team.id) }),
    ).rejects.toMatchObject({ code: 'ORG_CYCLE_FORBIDDEN', statusCode: 409 });

    await svc.upsertEmployeeProfile(admin, {
      userId: salesAUserId,
      displayName: 'Trần Minh Đức',
      employeeCode: 'NV001',
      primaryUnitId: String(team.id),
      reportsToUserId: managerUserId,
    });
    await svc.upsertEmployeeProfile(admin, {
      userId: salesBUserId,
      displayName: 'Phạm Gia Huy',
      employeeCode: 'NV002',
      primaryUnitId: String(team.id),
      reportsToUserId: managerUserId,
    });

    const now = Date.now();
    const { availability } = await svc.createAvailabilityWindow(admin, {
      userId: salesAUserId,
      kind: 'leave',
      startsAt: new Date(now - 3600_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
      fallbackDelegateUserId: salesBUserId,
      reason: 'Nghỉ phép năm',
    });
    expect(availability.kind).toBe('leave');

    const workload = await svc.getCommandCenterWorkload(admin);
    expect(workload.byUnit.length).toBeGreaterThanOrEqual(3);
    const salesARow = workload.byStaff.find((s) => s.user_id === salesAUserId);
    expect(salesARow?.currently_unavailable).toBe(true);
  });

  it('P04: assigns permission bundles, enforces ADR-006 ceiling on delegation, and persists approval policies', async () => {
    const admin = ctxOf(wsA, adminUserId, 'admin');
    const manager = ctxOf(wsA, managerUserId, 'manager');
    const viewer = ctxOf(wsA, viewerUserId, 'viewer');

    const { evaluation } = await svc.assignPermissionBundle(admin, {
      userId: managerUserId,
      bundleKey: 'marketing_manager',
      reason: 'Marketing team lead scope',
    });
    expect(evaluation.effectiveCapabilities).toContain('ads:optimization_manage');
    expect(evaluation.effectiveCapabilities).not.toContain('sales:discount_approve');
    expect(evaluation.effectiveCapabilities).not.toContain('revenue:payment_corroborate');

    // Time-bounded delegation to viewer NEVER escalates above viewer ceiling
    const now = Date.now();
    await svc.createDelegation(admin, {
      delegatorUserId: adminUserId,
      delegateUserId: viewerUserId,
      bundleKeys: ['workspace_admin'],
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 3600_000).toISOString(),
      reason: 'Temporary coverage test',
    });
    const viewerPerms = await svc.getEffectivePermissionsView(viewer);
    expect(viewerPerms.evaluation.ceilingRestricted).toBe(true);
    expect(viewerPerms.evaluation.effectiveCapabilities).not.toContain('workspace:admin');
    expect(viewerPerms.evaluation.effectiveCapabilities).toContain('revenue:read');
    expect(viewerPerms.roleCeilingCapabilities).toContain('revenue:read');
    expect(viewerPerms.roleCeilingCapabilities).not.toContain('workspace:admin');

    // Approval policy configuration is admin-only
    await expect(
      svc.upsertApprovalPolicy(manager, { approvalKind: 'discount_exception', maxDiscountPct: 10 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });

    const { policy } = await svc.upsertApprovalPolicy(admin, {
      approvalKind: 'discount_exception',
      currency: 'VND',
      maxDiscountPct: 15,
      requiredBundleKeys: ['sales_manager'],
      slaMinutes: 120,
    });
    expect(Number(policy.max_discount_pct)).toBe(15);
  });

  it('P03/P05: executes transactional offboarding handover, preserves Won leads & audit, and blocks last-admin offboarding', async () => {
    const admin = ctxOf(wsA, adminUserId, 'admin');

    // Seed 1 open lead + 1 Won lead + 1 resource assignment for salesAUserId
    const custId = randomUUID();
    const openLeadId = randomUUID();
    const wonLeadId = randomUUID();
    await db.query(`INSERT INTO customer (id, workspace_id, display_name) VALUES ($1, $2, 'Khách Hàng A')`, [custId, wsA]);
    await db.query(
      `INSERT INTO lead (id, workspace_id, customer_id, display_name, status, owner_user_id)
       VALUES ($1, $2, $3, 'Lead Đang Mở', 'Contacting', $4), ($5, $2, $3, 'Lead Đã Chốt', 'Won', $4)`,
      [openLeadId, wsA, custId, salesAUserId, wonLeadId],
    );
    await db.query(
      `INSERT INTO workspace_resource_assignment (workspace_id, user_id, resource_kind, resource_id, scope_role, active, granted_by)
       VALUES ($1, $2, 'page', 'page-hn-01', 'operator', true, $3)`,
      [wsA, salesAUserId, adminUserId],
    );

    // Block self/last-admin offboarding
    await expect(
      svc.executeOffboardingHandover(admin, { targetUserId: adminUserId, handoverToUserId: managerUserId, reason: 'self test' }),
    ).rejects.toMatchObject({ code: 'SELF_OFFBOARDING_FORBIDDEN', statusCode: 409 });

    // Execute offboarding of salesAUserId -> handover to salesBUserId
    const res = await svc.executeOffboardingHandover(admin, {
      targetUserId: salesAUserId,
      handoverToUserId: salesBUserId,
      reason: 'Nhân sự nghỉ việc tháng 12',
    });
    expect(res.reassignedLeadsCount).toBe(1);
    expect(res.revokedResourceAssignmentsCount).toBe(1);
    expect(res.membershipRevoked).toBe(true);

    // Verify open lead moved to salesBUserId while Won lead preserved historic salesAUserId
    const leadRows = await db.query<{ id: string; owner_user_id: string }>(`SELECT id, owner_user_id FROM lead WHERE id IN ($1, $2)`, [openLeadId, wonLeadId]);
    expect(leadRows.rows.find((r) => r.id === openLeadId)?.owner_user_id).toBe(salesBUserId);
    expect(leadRows.rows.find((r) => r.id === wonLeadId)?.owner_user_id).toBe(salesAUserId);

    // Verify append-only audit trail recorded both offboarding_transfer and resource revoke
    const audit = await svc.listWorkspaceGovernanceAudit(admin, 20);
    expect(audit.items.some((a) => a.category === 'lead_assignment' && a.action === 'offboarding_transfer')).toBe(true);
    expect(audit.items.some((a) => a.category === 'resource_scope' && a.action === 'revoke')).toBe(true);

    // Verify RACI template + Command Center Work Hub
    await svc.upsertRaciTemplate(admin, {
      processKey: 'lead_to_order',
      stageKey: 'qualification',
      responsibleBundle: 'sales_rep',
      accountableBundle: 'sales_manager',
      aiAgentId: 'AG-06_SALES_FOLLOWUP_AGENT',
      slaMinutes: 60,
    });
    const raci = await svc.listRaciTemplates(admin);
    expect(raci.items.length).toBeGreaterThanOrEqual(1);

    const hub = await svc.getCommandCenterWorkHub(admin, 'workspace');
    expect(hub.scope).toBe('workspace');
    expect(hub.summary).toBeDefined();
    expect(hub.raciGovernance.configuredTemplatesCount).toBeGreaterThanOrEqual(1);
    expect(hub.raciGovernance.byObligationKind.workItems).toMatchObject({
      responsible_bundle: 'sales_rep',
      accountable_bundle: 'sales_manager',
      ai_agent_id: 'AG-06_SALES_FOLLOWUP_AGENT',
      sla_minutes: 60,
    });
  });

  it('Wave J (Migration 104): enforces job positions, reporting cycle guard, per-user capability overrides, employee suspension, domain allowlist & team/dept WorkHub', async () => {
    const admin = ctxOf(wsA, adminUserId, 'admin');
    const manager = ctxOf(wsA, managerUserId, 'manager');
    const membershipStore = new PgMembershipStore(db);
    const invStore = new PgWorkspaceInvitationStore(db);

    // 1. Job position CRUD & employee assignment
    const { position } = await svc.upsertJobPosition(admin, {
      code: 'TP-KD', name: 'Trưởng phòng Kinh doanh', defaultBundleKey: 'sales_manager',
    });
    expect(position.code).toBe('TP-KD');
    const posList = await svc.listJobPositions(admin);
    expect(posList.items.some((p) => p.code === 'TP-KD')).toBe(true);

    // 2. Reporting-line cycle guard (salesB reports to manager; making manager report to salesB must fail 409)
    await expect(
      svc.upsertEmployeeProfile(admin, {
        userId: managerUserId, displayName: 'Quản lý Kinh doanh', positionId: String(position.id), reportsToUserId: salesBUserId,
      }),
    ).rejects.toMatchObject({ code: 'REPORTING_CYCLE_FORBIDDEN', statusCode: 409 });

    // 3. Per-user capability overrides (grant within ceiling + explicit deny wins)
    const { override: ovDeny } = await svc.upsertCapabilityOverride(admin, {
      userId: managerUserId, capability: 'ads:optimization_manage', effect: 'deny', reason: 'Temporarily freeze Ads edit',
    });
    const afterDeny = await svc.getEffectivePermissionsView(admin, managerUserId);
    expect(afterDeny.evaluation.effectiveCapabilities).not.toContain('ads:optimization_manage');
    expect(afterDeny.activeOverrides.length).toBeGreaterThanOrEqual(1);
    await svc.revokeCapabilityOverride(admin, String(ovDeny.id));

    // 4. Domain allowlist policy enforced in PgWorkspaceInvitationStore (wsA allows only enterprise.vn)
    await expect(
      invStore.create({
        workspaceId: wsA, inviteeEmail: 'intruder@gmail.com', displayName: 'External', targetRole: 'sales',
        tokenHash: 'a'.repeat(64), invitedBy: adminUserId, expiresAt: new Date(Date.now() + 3600_000), now: new Date(),
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // 5. Employee suspension immediately hides membership from PgMembershipStore.listActive & revokes browser_session
    const sessDigest = 'b'.repeat(64);
    await db.query(
      `INSERT INTO browser_session (id_digest, workspace_id, csrf_digest, encrypted_access_token, expires_at, user_id)
       VALUES ($1, $2, $3, $4, now() + interval '1 hour', $5::uuid)`,
      [sessDigest, wsA, 'c'.repeat(64), Buffer.alloc(48, 7), salesBUserId],
    );
    expect((await membershipStore.listActive(salesBUserId)).length).toBe(1);
    const sus = await svc.suspendEmployee(admin, salesBUserId, { reason: 'Tạm đình chỉ kiểm tra' });
    expect(sus.employmentStatus).toBe('suspended');
    expect(sus.revokedSessionsCount).toBe(1);
    expect((await membershipStore.listActive(salesBUserId)).length).toBe(0);

    // Reactivate restores active membership immediately
    const react = await svc.reactivateEmployee(admin, salesBUserId, { reason: 'Hoàn tất kiểm tra' });
    expect(react.employmentStatus).toBe('active');
    expect((await membershipStore.listActive(salesBUserId)).length).toBe(1);

    // 6. WorkHub team & department scopes + SLA escalation recording
    const teamHub = await svc.getCommandCenterWorkHub(manager, 'team');
    expect(teamHub.scope).toBe('team');
    const deptHub = await svc.getCommandCenterWorkHub(admin, 'department');
    expect(deptHub.scope).toBe('department');
    const esc = await svc.recordSlaEscalation(manager, {
      entityType: 'attention_obligation', entityId: randomUUID(), escalationLevel: 1, escalatedToUserId: adminUserId, reason: 'SLA quá hạn 30 phút',
    });
    expect(esc.escalation.escalation_level).toBe(1);
  });
});
