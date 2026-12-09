import {
  computeCommercialFunnelReports,
  previewWorkspaceConfigImpact,
} from '../../domain/crm/crm-governance.policy';
import type {
  CrmBranch,
  CrmBulkOperationResult,
  CrmCommercialFunnelReports,
  CrmConfigImpactPreview,
  CrmRepeatPurchaseResult,
  CrmSmartView,
  CrmSmartViewEntityKind,
  CrmStarterKitDefinition,
  CrmWorkspaceConfigVersionRecord,
  CrmWorkspaceProfile,
} from '../../domain/crm/crm.types';
import { resolvePipeline } from '../../domain/crm/education-profile';
import {
  getStarterKit,
  listStarterKits as listDomainStarterKits,
  materializeStarterKitProfile,
} from '../../domain/crm/starter-kits';
import type { AuthContext } from '../../ports/auth';
import type { CrmOperationsStore } from '../../ports/crm-operations';
import { NativeCrmError, type NativeCrmStore } from '../../ports/native-crm';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { DistributionProposalCommandService } from '../distribution/distribution-proposal.command';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import {
  type BulkDistributionProposalResult,
  type CrmBulkAndRepeatDeps,
  executeBulkMoveDealStage,
  executeBulkProposeDistribution,
  executeCreateRepeatPurchaseEpisode,
} from './crm-operations-bulk-and-repeat';
import {
  formatCommercialFunnelCsv,
  validateApplyStarterKitBody,
  validateCreateSmartViewBody,
  validateFunnelReportQuery,
  validateUpsertBranchBody,
} from './crm-operations.validation';
import type { NativeCrmService, RuntimeDataClassifier } from './native-crm.service';
import { assertExpectedConfigVersion } from './native-crm-profile-and-intake';
import { assertUuid, validateSaveProfileBody } from './native-crm.validation';

export type { BulkDistributionProposalResult };

export interface ApplyStarterKitResult {
  readonly profile: CrmWorkspaceProfile;
  readonly versionRecord: CrmWorkspaceConfigVersionRecord;
  readonly impact: CrmConfigImpactPreview;
  readonly seededCatalogCount: number;
  readonly seededSmartViewCount: number;
}

export interface SaveGovernedProfileResult {
  readonly profile: CrmWorkspaceProfile;
  readonly versionRecord: CrmWorkspaceConfigVersionRecord;
  readonly impact: CrmConfigImpactPreview;
}

/**
 * Wave 7 CRM Operations & Governance Application Service.
 *
 * Enforces:
 * - Versioned non-destructive workspace config governance (I-05, 409 on active deals in removed stages)
 * - Optional Branch / Campus scoping
 * - Layer 5 personal Smart Views (any authed role, no admin approval) vs workspace-shared views (admin/manager)
 * - Governed bulk operations (max 50, per-item audit & exit gates, zero canonical state mutation)
 * - 4-perspective Commercial Funnel Reports (ADR-008 forecast truth notice + sanitized CSV)
 * - Repeat-purchase episodes (I-01/I-05/I-06/I-07/I-12: new Lead + Deal linked with evidence, prior Deal preserved)
 */
export class CrmOperationsService {
  constructor(
    private readonly crmStore: NativeCrmStore,
    private readonly opsStore: CrmOperationsStore,
    private readonly nativeCrm: NativeCrmService,
    private readonly pilotLoop: PilotLoopService,
    private readonly rbac: LeadAccessPolicy,
    private readonly classifyRuntime: RuntimeDataClassifier = () => resolveRuntimeClassification(process.env),
    private readonly now: () => Date = () => new Date(),
    private readonly distributionCommands: Pick<DistributionProposalCommandService, 'generateForLead'> | null = null,
  ) {}

  private requireAuth(ctx: AuthContext | null): AuthContext {
    if (!ctx) throw new NativeCrmError('UNAUTHENTICATED', 401, 'Authentication required');
    return ctx;
  }

  private requireRoles(
    ctx: AuthContext | null,
    roles: readonly AuthContext['role'][],
    allowDemo = false,
  ): AuthContext {
    const authed = this.requireAuth(ctx);
    if ((!allowDemo && authed.isDemo) || !roles.includes(authed.role)) {
      throw new NativeCrmError('FORBIDDEN', 403, 'Insufficient permissions for this CRM operations action');
    }
    return authed;
  }

  private resolveIsSynthetic(ctx: AuthContext): boolean {
    if (ctx.isDemo) return true;
    try {
      return this.classifyRuntime().dataClassification === 'synthetic';
    } catch {
      return true;
    }
  }

  private bulkAndRepeatDeps(): CrmBulkAndRepeatDeps {
    return {
      crmStore: this.crmStore,
      opsStore: this.opsStore,
      nativeCrm: this.nativeCrm,
      pilotLoop: this.pilotLoop,
      rbac: this.rbac,
      resolveIsSynthetic: (ctx) => this.resolveIsSynthetic(ctx),
      distributionCommands: this.distributionCommands,
    };
  }

  // ---------------------------------------------------------------------------
  // 1. Starter Kits & Governed Workspace Profile Versioning
  // ---------------------------------------------------------------------------

  async listStarterKits(
    ctx: AuthContext | null,
  ): Promise<{ readonly items: readonly CrmStarterKitDefinition[] }> {
    this.requireAuth(ctx);
    return Object.freeze({ items: listDomainStarterKits() });
  }

  async applyStarterKit(ctx: AuthContext | null, body: unknown): Promise<ApplyStarterKitResult> {
    const authed = this.requireRoles(ctx, ['admin']);
    const validated = validateApplyStarterKitBody(body);
    const kit = getStarterKit(validated.starterKitKey);
    if (!kit) {
      throw new NativeCrmError('STARTER_KIT_NOT_FOUND', 404, `Starter kit '${validated.starterKitKey}' not found`);
    }

    const [currentProfile, allDeals] = await Promise.all([
      this.nativeCrm.getProfile(authed),
      this.crmStore.listDeals(authed.workspaceId),
    ]);
    const operatingMode = validated.operatingMode ?? currentProfile.operatingMode;
    const proposed = materializeStarterKitProfile(authed.workspaceId, kit.key, {
      operatingMode,
      updatedBy: authed.userId,
    })!;
    const activeDeals = allDeals.filter((d) => d.subStatusCategory !== 'cancel');
    const impact = previewWorkspaceConfigImpact(currentProfile, proposed, activeDeals);
    if (!impact.safeToPublish) {
      throw new NativeCrmError(
        'CONFIG_IMPACT_BLOCKED',
        409,
        impact.warnings[0] ?? 'Cannot apply starter kit while active deals remain in removed stages',
        { impact },
      );
    }

    const changeSummary = validated.changeSummary ?? `Applied starter kit: ${kit.displayName} (${kit.key})`;
    const profile = await this.crmStore.saveWorkspaceProfile({
      workspaceId: authed.workspaceId,
      profileKey: proposed.profileKey,
      displayName: proposed.displayName,
      operatingMode: proposed.operatingMode,
      customFields: proposed.customFields,
      pipelines: proposed.pipelines,
      starterKitKey: kit.key,
      configVersion: impact.nextConfigVersion,
      layoutPreset: kit.layoutPreset,
      branchesEnabled: kit.branchesEnabled,
      slaRottingDefaults: kit.slaRottingDefaults,
      changeSummary,
      impactPreview: impact,
      actorId: authed.userId,
    });

    const versionRecord = await this.opsStore.appendConfigVersionSnapshot({
      workspaceId: authed.workspaceId,
      version: profile.configVersion ?? impact.nextConfigVersion,
      starterKitKey: kit.key,
      displayName: profile.displayName,
      operatingMode: profile.operatingMode,
      customFields: profile.customFields,
      pipelines: profile.pipelines,
      layoutPreset: kit.layoutPreset,
      branchesEnabled: kit.branchesEnabled,
      slaRottingDefaults: kit.slaRottingDefaults,
      changeSummary,
      impactPreview: impact,
      publishedBy: authed.userId,
    });

    let seededCatalogCount = 0;
    if (validated.seedCatalog && kit.starterCatalogItems.length > 0) {
      const existingCatalog = await this.crmStore.listCatalog(authed.workspaceId);
      const existingCodes = new Set(existingCatalog.map((item) => item.code));
      for (const seed of kit.starterCatalogItems) {
        if (existingCodes.has(seed.code)) continue;
        await this.crmStore.upsertCatalogItem({
          workspaceId: authed.workspaceId,
          code: seed.code,
          name: seed.name,
          category: seed.category,
          priceMinor: seed.priceMinor,
          currency: seed.currency,
          durationLabel: seed.durationLabel,
          active: seed.active,
          actorId: authed.userId,
        });
        seededCatalogCount += 1;
      }
    }

    let seededSmartViewCount = 0;
    if (validated.seedSmartViews && kit.recommendedSmartViews.length > 0) {
      const existingViews = await this.opsStore.listSmartViews(authed.workspaceId, authed.userId);
      const existingKeys = new Set(
        existingViews.filter((v) => v.scope === 'workspace').map((v) => `${v.entityKind}::${v.name}`),
      );
      for (const viewSeed of kit.recommendedSmartViews) {
        if (existingKeys.has(`${viewSeed.entityKind}::${viewSeed.name}`)) continue;
        await this.opsStore.createSmartView({
          workspaceId: authed.workspaceId,
          ownerUserId: null,
          scope: 'workspace',
          entityKind: viewSeed.entityKind,
          name: viewSeed.name,
          filters: viewSeed.filters,
          displayPrefs: viewSeed.displayPrefs,
          isPinned: viewSeed.isPinned,
          actorId: authed.userId,
        });
        seededSmartViewCount += 1;
      }
    }

    return Object.freeze({ profile, versionRecord, impact, seededCatalogCount, seededSmartViewCount });
  }

  async previewProfileImpact(ctx: AuthContext | null, body: unknown): Promise<CrmConfigImpactPreview> {
    const authed = this.requireRoles(ctx, ['admin']);
    const validated = validateSaveProfileBody(body);
    const [currentProfile, allDeals] = await Promise.all([
      this.nativeCrm.getProfile(authed),
      this.crmStore.listDeals(authed.workspaceId),
    ]);
    const activeDeals = allDeals.filter((d) => d.subStatusCategory !== 'cancel');
    return previewWorkspaceConfigImpact(currentProfile, validated, activeDeals);
  }

  async saveGovernedProfile(ctx: AuthContext | null, body: unknown): Promise<SaveGovernedProfileResult> {
    const authed = this.requireRoles(ctx, ['admin']);
    const validated = validateSaveProfileBody(body);
    const [currentProfile, allDeals] = await Promise.all([
      this.nativeCrm.getProfile(authed),
      this.crmStore.listDeals(authed.workspaceId),
    ]);
    assertExpectedConfigVersion(currentProfile, validated.expectedConfigVersion);
    const activeDeals = allDeals.filter((d) => d.subStatusCategory !== 'cancel');
    const impact = previewWorkspaceConfigImpact(currentProfile, validated, activeDeals);
    if (!impact.safeToPublish) {
      throw new NativeCrmError(
        'CONFIG_IMPACT_BLOCKED',
        409,
        impact.warnings[0] ?? 'Profile change blocked because active deals occupy removed stages',
        { impact },
      );
    }

    const starterKitKey = validated.starterKitKey ?? currentProfile.starterKitKey ?? validated.profileKey;
    const layoutPreset = validated.layoutPreset ?? currentProfile.layoutPreset ?? 'standard_cockpit';
    const branchesEnabled = validated.branchesEnabled ?? currentProfile.branchesEnabled ?? false;
    const slaRottingDefaults = validated.slaRottingDefaults ?? currentProfile.slaRottingDefaults ?? {};
    const profile = await this.crmStore.saveWorkspaceProfile({
      workspaceId: authed.workspaceId,
      profileKey: validated.profileKey,
      displayName: validated.displayName,
      operatingMode: validated.operatingMode,
      customFields: validated.customFields,
      pipelines: validated.pipelines,
      starterKitKey,
      configVersion: impact.nextConfigVersion,
      layoutPreset,
      branchesEnabled,
      slaRottingDefaults,
      changeSummary: validated.changeSummary ?? null,
      impactPreview: impact,
      actorId: authed.userId,
    });
    const versionRecord = await this.opsStore.appendConfigVersionSnapshot({
      workspaceId: authed.workspaceId,
      version: profile.configVersion ?? impact.nextConfigVersion,
      starterKitKey,
      displayName: profile.displayName,
      operatingMode: profile.operatingMode,
      customFields: profile.customFields,
      pipelines: profile.pipelines,
      layoutPreset,
      branchesEnabled,
      slaRottingDefaults,
      changeSummary: validated.changeSummary ?? null,
      impactPreview: impact,
      publishedBy: authed.userId,
    });
    return Object.freeze({ profile, versionRecord, impact });
  }

  async listProfileVersions(
    ctx: AuthContext | null,
  ): Promise<{ readonly items: readonly CrmWorkspaceConfigVersionRecord[] }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    return Object.freeze({ items: await this.opsStore.listConfigVersions(authed.workspaceId) });
  }

  // ---------------------------------------------------------------------------
  // 2. Optional Branches / Campuses
  // ---------------------------------------------------------------------------

  async listBranches(ctx: AuthContext | null): Promise<{ readonly items: readonly CrmBranch[] }> {
    const authed = this.requireAuth(ctx);
    return Object.freeze({ items: await this.opsStore.listBranches(authed.workspaceId) });
  }

  async upsertBranch(ctx: AuthContext | null, body: unknown): Promise<{ readonly branch: CrmBranch }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    const validated = validateUpsertBranchBody(body);
    const branch = await this.opsStore.upsertBranch({
      workspaceId: authed.workspaceId,
      ...validated,
      actorId: authed.userId,
    });
    return Object.freeze({ branch });
  }

  // ---------------------------------------------------------------------------
  // 3. Layer 5 Personal & Workspace Smart Views
  // ---------------------------------------------------------------------------

  async listSmartViews(
    ctx: AuthContext | null,
    query: { readonly entityKind?: CrmSmartViewEntityKind } = {},
  ): Promise<{ readonly items: readonly CrmSmartView[] }> {
    const authed = this.requireAuth(ctx);
    const items = await this.opsStore.listSmartViews(authed.workspaceId, authed.userId, query.entityKind);
    return Object.freeze({ items });
  }

  async createSmartView(ctx: AuthContext | null, body: unknown): Promise<{ readonly view: CrmSmartView }> {
    const authed = this.requireAuth(ctx);
    if (authed.isDemo) {
      throw new NativeCrmError('FORBIDDEN', 403, 'Demo sessions cannot create smart views');
    }
    const validated = validateCreateSmartViewBody(body);
    if (validated.scope === 'workspace' && authed.role !== 'admin' && authed.role !== 'manager') {
      throw new NativeCrmError('FORBIDDEN', 403, 'Only admins or managers can create workspace-shared smart views');
    }
    const view = await this.opsStore.createSmartView({
      workspaceId: authed.workspaceId,
      ownerUserId: validated.scope === 'workspace' ? null : authed.userId,
      scope: validated.scope,
      entityKind: validated.entityKind,
      name: validated.name,
      filters: validated.filters,
      displayPrefs: validated.displayPrefs,
      isPinned: validated.isPinned,
      actorId: authed.userId,
    });
    return Object.freeze({ view });
  }

  async deleteSmartView(
    ctx: AuthContext | null,
    viewId: string,
  ): Promise<{ readonly deleted: true; readonly viewId: string }> {
    const authed = this.requireAuth(ctx);
    if (authed.isDemo) {
      throw new NativeCrmError('FORBIDDEN', 403, 'Demo sessions cannot delete smart views');
    }
    assertUuid(viewId, 'viewId');
    const canManageShared = authed.role === 'admin' || authed.role === 'manager';
    return this.opsStore.deleteSmartView(authed.workspaceId, viewId, authed.userId, canManageShared);
  }

  // ---------------------------------------------------------------------------
  // 4. Governed Bulk Operations & Repeat-Purchase Episodes
  // ---------------------------------------------------------------------------

  async bulkMoveDealStage(ctx: AuthContext | null, body: unknown): Promise<CrmBulkOperationResult> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    return executeBulkMoveDealStage(this.bulkAndRepeatDeps(), authed, body);
  }

  async bulkProposeDistribution(
    ctx: AuthContext | null,
    body: unknown,
  ): Promise<BulkDistributionProposalResult> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    return executeBulkProposeDistribution(this.bulkAndRepeatDeps(), authed, body);
  }

  async createRepeatPurchaseEpisode(
    ctx: AuthContext | null,
    customerId: string,
    body: unknown,
  ): Promise<CrmRepeatPurchaseResult> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    return executeCreateRepeatPurchaseEpisode(this.bulkAndRepeatDeps(), authed, customerId, body);
  }

  // ---------------------------------------------------------------------------
  // 5. Four-Perspective Commercial Funnel Reports (JSON + Sanitized CSV)
  // ---------------------------------------------------------------------------

  async getCommercialFunnelReports(
    ctx: AuthContext | null,
    query: Record<string, string | undefined> = {},
  ): Promise<{
    readonly format: 'json' | 'csv';
    readonly report: CrmCommercialFunnelReports;
    readonly csv: string | null;
  }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    const nowDate = this.now();
    const validated = validateFunnelReportQuery(query, nowDate);
    const profile = await this.nativeCrm.getProfile(authed);
    const pipeline = resolvePipeline(profile, validated.pipelineId);
    if (!pipeline) {
      throw new NativeCrmError('PIPELINE_NOT_FOUND', 404, 'Pipeline not found in workspace profile');
    }

    const [deals, history] = await Promise.all([
      this.crmStore.listDeals(authed.workspaceId, { pipelineId: pipeline.id }),
      this.opsStore.listPipelineHistory(authed.workspaceId, pipeline.id),
    ]);

    const report = computeCommercialFunnelReports({
      pipeline,
      deals,
      history,
      windowStartIso: validated.windowStartIso,
      windowEndIso: validated.windowEndIso,
      branchId: validated.branchId,
      nowIso: nowDate.toISOString(),
      warningRatio: profile.slaRottingDefaults?.warningRatio,
    });

    return Object.freeze({
      format: validated.format,
      report,
      csv: validated.format === 'csv' ? formatCommercialFunnelCsv(report) : null,
    });
  }
}
