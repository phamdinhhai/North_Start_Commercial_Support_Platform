import type { AuthContext, AuthRole } from '../../ports/auth';
import type { EnterpriseSqlDb } from '../../ports/enterprise-governance';
import {
  EnterpriseGovernanceError,
  EnterpriseOrgAndOnboardingService,
} from './enterprise-org-and-onboarding.service';
import { EnterprisePermissionsAndWorkhubService } from './enterprise-permissions-and-workhub.service';

export { EnterpriseGovernanceError };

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
  listEmployees(ctx: AuthContext | null) { return this.org.listEmployees(ctx); }
  upsertEmployeeProfile(ctx: AuthContext | null, body: unknown) { return this.org.upsertEmployeeProfile(ctx, body); }
  createAvailabilityWindow(ctx: AuthContext | null, body: unknown) { return this.org.createAvailabilityWindow(ctx, body); }
  executeOffboardingHandover(ctx: AuthContext | null, body: unknown) { return this.org.executeOffboardingHandover(ctx, body); }

  getEffectivePermissionsForUser(ws: string, uid: string, role: AuthRole) { return this.perms.getEffectivePermissionsForUser(ws, uid, role); }
  getEffectivePermissionsView(ctx: AuthContext | null, targetUserId?: string) { return this.perms.getEffectivePermissionsView(ctx, targetUserId); }
  assignPermissionBundle(ctx: AuthContext | null, body: unknown) { return this.perms.assignPermissionBundle(ctx, body); }
  revokePermissionBundle(ctx: AuthContext | null, id: string) { return this.perms.revokePermissionBundle(ctx, id); }
  createDelegation(ctx: AuthContext | null, body: unknown) { return this.perms.createDelegation(ctx, body); }
  upsertApprovalPolicy(ctx: AuthContext | null, body: unknown) { return this.perms.upsertApprovalPolicy(ctx, body); }
  listApprovalPolicies(ctx: AuthContext | null) { return this.perms.listApprovalPolicies(ctx); }
  getCommandCenterWorkHub(ctx: AuthContext | null, scope?: 'my' | 'workspace') { return this.perms.getCommandCenterWorkHub(ctx, scope); }
  getCommandCenterWorkload(ctx: AuthContext | null) { return this.perms.getCommandCenterWorkload(ctx); }
  listRaciTemplates(ctx: AuthContext | null) { return this.perms.listRaciTemplates(ctx); }
  upsertRaciTemplate(ctx: AuthContext | null, body: unknown) { return this.perms.upsertRaciTemplate(ctx, body); }
  listWorkspaceGovernanceAudit(ctx: AuthContext | null, limit?: number) { return this.perms.listWorkspaceGovernanceAudit(ctx, limit); }
}
