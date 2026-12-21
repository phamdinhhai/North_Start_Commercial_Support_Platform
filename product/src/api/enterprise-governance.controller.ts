import {
  Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Optional, Param, Patch, Post, Put, Query,
} from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  EnterpriseGovernanceError,
  EnterpriseGovernanceService,
} from '../application/governance/enterprise-governance.service';

@Controller()
export class EnterpriseGovernanceController {
  constructor(
    @Optional() @Inject(EnterpriseGovernanceService) private readonly svc: EnterpriseGovernanceService | null,
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
  ) {}

  private async run<T>(headers: Record<string, string | undefined>, fn: (ctx: AuthContext | null) => Promise<T>): Promise<T> {
    if (!this.svc) {
      throw new HttpException({ code: 'STORAGE_UNAVAILABLE', message: 'Enterprise governance requires PostgreSQL' }, 503);
    }
    try {
      return await fn(this.auth.resolve({ headers }));
    } catch (err) {
      if (err instanceof EnterpriseGovernanceError) {
        throw new HttpException({ code: err.code, message: err.message }, err.statusCode);
      }
      throw err;
    }
  }

  // --- P02 Onboarding & Bootstrap ---
  @Get('enterprise/onboarding')
  @Header('Cache-Control', 'no-store')
  getOnboarding(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.svc!.getOnboardingChecklist(ctx));
  }

  @Patch('enterprise/onboarding')
  @Header('Cache-Control', 'no-store')
  updateOnboarding(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.updateOnboardingChecklist(ctx, body));
  }

  // --- P03 Org Units, Employees, Availability & Offboarding ---
  @Get('enterprise/org-units')
  @Header('Cache-Control', 'no-store')
  listOrgUnits(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.svc!.listOrgUnits(ctx));
  }

  @Post('enterprise/org-units')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  createOrgUnit(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.createOrgUnit(ctx, body));
  }

  @Patch('enterprise/org-units/:id')
  @Header('Cache-Control', 'no-store')
  updateOrgUnit(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.updateOrgUnit(ctx, id, body));
  }

  @Get('enterprise/employees')
  @Header('Cache-Control', 'no-store')
  listEmployees(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.svc!.listEmployees(ctx));
  }

  @Post('enterprise/employees')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  upsertEmployee(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.upsertEmployeeProfile(ctx, body));
  }

  @Post('enterprise/availability')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  createAvailability(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.createAvailabilityWindow(ctx, body));
  }

  @Post('enterprise/offboarding/execute')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  executeOffboarding(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.executeOffboardingHandover(ctx, body));
  }

  // --- P04 Effective Permissions, Bundles, Delegations & Approval Policies ---
  @Get('enterprise/permissions/effective')
  @Header('Cache-Control', 'no-store')
  getEffectivePermissions(
    @Headers() headers: Record<string, string | undefined>,
    @Query('userId') userId?: string,
  ) {
    return this.run(headers, (ctx) => this.svc!.getEffectivePermissionsView(ctx, userId));
  }

  @Post('enterprise/permissions/bundles')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  assignBundle(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.assignPermissionBundle(ctx, body));
  }

  @Post('enterprise/permissions/bundles/:id/revoke')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  revokeBundle(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    return this.run(headers, (ctx) => this.svc!.revokePermissionBundle(ctx, id));
  }

  @Post('enterprise/delegations')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  createDelegation(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.createDelegation(ctx, body));
  }

  @Get('enterprise/approval-policies')
  @Header('Cache-Control', 'no-store')
  listApprovalPolicies(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.svc!.listApprovalPolicies(ctx));
  }

  @Put('enterprise/approval-policies')
  @Header('Cache-Control', 'no-store')
  upsertApprovalPolicy(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.upsertApprovalPolicy(ctx, body));
  }

  // --- P05 Unified Work Hub, Workload, RACI & Audit ---
  @Get('command-center/work-hub')
  @Header('Cache-Control', 'no-store')
  workHub(@Headers() headers: Record<string, string | undefined>, @Query('scope') scope?: string) {
    return this.run(headers, (ctx) => this.svc!.getCommandCenterWorkHub(ctx, scope === 'workspace' ? 'workspace' : 'my'));
  }

  @Get('command-center/workload')
  @Header('Cache-Control', 'no-store')
  workload(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.svc!.getCommandCenterWorkload(ctx));
  }

  @Get('command-center/raci')
  @Header('Cache-Control', 'no-store')
  listRaci(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.svc!.listRaciTemplates(ctx));
  }

  @Put('command-center/raci')
  @Header('Cache-Control', 'no-store')
  upsertRaci(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.svc!.upsertRaciTemplate(ctx, body));
  }

  @Get('enterprise/audit')
  @Header('Cache-Control', 'no-store')
  listAudit(@Headers() headers: Record<string, string | undefined>, @Query('limit') limit?: string) {
    return this.run(headers, (ctx) => this.svc!.listWorkspaceGovernanceAudit(ctx, limit ? Number(limit) : 50));
  }
}
