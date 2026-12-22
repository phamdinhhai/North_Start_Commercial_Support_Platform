import type { AuthContext, AuthRole } from '../../ports/auth';
import type { EnterpriseSqlDb } from '../../ports/enterprise-governance';
import {
  EnterpriseGovernanceError,
  EnterpriseOrgAndOnboardingService,
} from './enterprise-org-and-onboarding.service';
import {
  EnterprisePermissionsAndWorkhubService,
  type WorkHubScope,
} from './enterprise-permissions-and-workhub.service';

export { EnterpriseGovernanceError };
export type { WorkHubScope };

/**
 * Facade combining P02/P03 Organization & Onboarding with P04/P05 Permissions & Command Center.
 * Keeps every underlying service file strictly under 500 lines per AGENTS.md.
 */
export class EnterpriseGovernanceService {
  private readonly org: EnterpriseOrgAndOnboardingService;
  private readonly perms: EnterprisePermissionsAndWorkhubService;

  constructor(db: EnterpriseSqlDb) {
    this.org = new EnterpriseOrgAndOnboardingService(db);
    this.perms = new EnterprisePermissionsAndWorkhubService(db);
  }

  bootstrapEnterpriseForIdentity(
    identity: { readonly issuer: string; readonly subject: string; readonly email?: string; readonly displayName?: string },
    body: unknown,
  ) { return this.org.bootstrapEnterpriseForIdentity(identity, body); }
  listActiveWorkspacesForUser(userId: string) { return this.org.listActiveWorkspacesForUser(userId); }
  getOnboardingChecklist(ctx: AuthContext | null) { return this.org.getOnboardingChecklist(ctx); }
  updateOnboardingChecklist(ctx: AuthContext | null, body: unknown) { return this.org.updateOnboardingChecklist(ctx, body); }
  listOrgUnits(ctx: AuthContext | null) { return this.org.listOrgUnits(ctx); }
  createOrgUnit(ctx: AuthContext | null, body: unknown) { return this.org.createOrgUnit(ctx, body); }
  updateOrgUnit(ctx: AuthContext | null, unitId: string, body: unknown) { return this.org.updateOrgUnit(ctx, unitId, body); }
  listJobPositions(ctx: AuthContext | null) { return this.org.listJobPositions(ctx); }
  upsertJobPosition(ctx: AuthContext | null, body: unknown) { return this.org.upsertJobPosition(ctx, body); }
  listEmployees(ctx: AuthContext | null) { return this.org.listEmployees(ctx); }
  upsertEmployeeProfile(ctx: AuthContext | null, body: unknown) { return this.org.upsertEmployeeProfile(ctx, body); }
  suspendEmployee(ctx: AuthContext | null, userId: string, body: unknown) { return this.org.suspendEmployee(ctx, userId, body); }
  reactivateEmployee(ctx: AuthContext | null, userId: string, body: unknown) { return this.org.reactivateEmployee(ctx, userId, body); }
  createAvailabilityWindow(ctx: AuthContext | null, body: unknown) { return this.org.createAvailabilityWindow(ctx, body); }
  executeOffboardingHandover(ctx: AuthContext | null, body: unknown) { return this.org.executeOffboardingHandover(ctx, body); }

  getEffectivePermissionsForUser(ws: string, uid: string, role: AuthRole) { return this.perms.getEffectivePermissionsForUser(ws, uid, role); }
  getEffectivePermissionsView(ctx: AuthContext | null, targetUserId?: string) { return this.perms.getEffectivePermissionsView(ctx, targetUserId); }
  assignPermissionBundle(ctx: AuthContext | null, body: unknown) { return this.perms.assignPermissionBundle(ctx, body); }
  revokePermissionBundle(ctx: AuthContext | null, id: string) { return this.perms.revokePermissionBundle(ctx, id); }
  upsertCapabilityOverride(ctx: AuthContext | null, body: unknown) { return this.perms.upsertCapabilityOverride(ctx, body); }
  revokeCapabilityOverride(ctx: AuthContext | null, id: string) { return this.perms.revokeCapabilityOverride(ctx, id); }
  listDelegations(ctx: AuthContext | null) { return this.perms.listDelegations(ctx); }
  createDelegation(ctx: AuthContext | null, body: unknown) { return this.perms.createDelegation(ctx, body); }
  revokeDelegation(ctx: AuthContext | null, id: string) { return this.perms.revokeDelegation(ctx, id); }
  upsertApprovalPolicy(ctx: AuthContext | null, body: unknown) { return this.perms.upsertApprovalPolicy(ctx, body); }
  listApprovalPolicies(ctx: AuthContext | null) { return this.perms.listApprovalPolicies(ctx); }
  getCommandCenterWorkHub(ctx: AuthContext | null, scope?: WorkHubScope, unitId?: string) { return this.perms.getCommandCenterWorkHub(ctx, scope, unitId); }
  getCommandCenterWorkload(ctx: AuthContext | null) { return this.perms.getCommandCenterWorkload(ctx); }
  listRaciTemplates(ctx: AuthContext | null) { return this.perms.listRaciTemplates(ctx); }
  upsertRaciTemplate(ctx: AuthContext | null, body: unknown) { return this.perms.upsertRaciTemplate(ctx, body); }
  recordSlaEscalation(ctx: AuthContext | null, body: unknown) { return this.perms.recordSlaEscalation(ctx, body); }
  listWorkspaceGovernanceAudit(ctx: AuthContext | null, limit?: number) { return this.perms.listWorkspaceGovernanceAudit(ctx, limit); }
}
