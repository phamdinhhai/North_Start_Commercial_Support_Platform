import { evaluateDealRotting } from '../../domain/crm/crm-governance.policy';
import type {
  CrmCsvCommitResult,
  CrmCsvPreviewResult,
  CrmCustomer,
  CrmCustomerDetail,
  CrmCustomerLeadLinkRecord,
  CrmDeal,
  CrmDealRottingStatus,
  CrmDealStageHistoryEntry,
  CrmDealsListResult,
  CrmIntakeResult,
  CrmLeadContext,
  CrmProductCatalogItem,
  CrmSubStatusCategory,
  CrmWorkspaceProfile,
} from '../../domain/crm/crm.types';
import {
  findPipelineStage,
  resolvePipeline,
} from '../../domain/crm/education-profile';
import { createDefaultWorkspaceProfile } from '../../domain/crm/starter-kits';
import type { LeadId } from '../../domain/lead/lead';
import type { AuthContext } from '../../ports/auth';
import type { CrmOperationsStore } from '../../ports/crm-operations';
import type { IdentityGraphStore } from '../../ports/identity-graph';
import { NativeCrmError, type NativeCrmStore } from '../../ports/native-crm';
import type { LeadAccessPolicy } from '../../ports/rbac';
import { canViewPilotLead } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import { commitCsvImportBatch, previewCsvImportBatch } from './native-crm-csv';
import {
  validateCreateCustomerBody,
  validateCreateDealBody,
  validateLinkLeadBody,
  validateMoveDealStageBody,
  validateUnlinkLeadBody,
} from './native-crm-entities.validation';
import {
  type IdentityCandidatePersistenceDiagnostic,
  type InternalIntakeInput,
  executeLeadIntakeFlow,
  executeSaveWorkspaceProfile,
  validateMoveDealMandatoryContext,
} from './native-crm-profile-and-intake';
import {
  assertUuid,
  validateCatalogBody,
  validateIntakeBody,
} from './native-crm.validation';

export type RuntimeDataClassifier = () => { readonly dataClassification: 'real' | 'synthetic' };
export type CrmDealWithRotting = CrmDeal & { readonly rotting: CrmDealRottingStatus };
export interface CrmDealsListWithRottingResult extends CrmDealsListResult {
  readonly items: readonly CrmDealWithRotting[];
}

/**
 * Native CRM Core & Education/Training Application Service.
 *
 * Enforces canonical invariants: I-01/I-02 (separate entities), I-05 (append-audited),
 * I-06/ID-1 (duplicate observation only), I-07/I-12 (PilotLoop ingest), I-08 (UNKNOWN exit exceptions),
 * I-09 (lead-scoped RBAC), and CE-1 (deal stages never mutate canonical Lead state).
 */
export class NativeCrmService {
  private readonly candidateFailureDiagnostics: IdentityCandidatePersistenceDiagnostic[] = [];

  constructor(
    private readonly store: NativeCrmStore,
    private readonly pilotLoop: PilotLoopService,
    private readonly rbac: LeadAccessPolicy,
    private readonly classifyRuntime: RuntimeDataClassifier = () => resolveRuntimeClassification(process.env),
    private readonly opsStore?: CrmOperationsStore,
    private readonly now: () => Date = () => new Date(),
    private readonly identityGraphStore?: IdentityGraphStore | null,
  ) {}

  private requireAuth(ctx: AuthContext | null): AuthContext {
    if (!ctx) throw new NativeCrmError('UNAUTHENTICATED', 401, 'Authentication required');
    return ctx;
  }

  private requireRoles(ctx: AuthContext | null, roles: readonly AuthContext['role'][], allowDemo = false): AuthContext {
    const authed = this.requireAuth(ctx);
    if ((!allowDemo && authed.isDemo) || !roles.includes(authed.role)) {
      throw new NativeCrmError('FORBIDDEN', 403, 'Insufficient permissions for this CRM action');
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

  private async requireAccessibleLead(ctx: AuthContext, leadId: string) {
    assertUuid(leadId, 'leadId');
    const state = await this.pilotLoop.get(leadId as LeadId);
    if (!state || state.lead.workspaceId !== ctx.workspaceId) {
      throw new NativeCrmError('LEAD_NOT_FOUND', 404, 'Lead not found');
    }
    if (!canViewPilotLead(ctx, state, this.rbac)) {
      throw new NativeCrmError('LEAD_ACCESS_DENIED', 403, 'Access to this lead is denied');
    }
    return state;
  }

  // 1. Workspace Business Profile (industry-neutral general_sales_default fallback per CAP-W7-03 & ADR-010)
  async getProfile(ctx: AuthContext | null): Promise<CrmWorkspaceProfile> {
    const authed = this.requireAuth(ctx);
    const saved = await this.store.getWorkspaceProfile(authed.workspaceId);
    return saved ?? createDefaultWorkspaceProfile(authed.workspaceId);
  }

  async saveProfile(ctx: AuthContext | null, body: unknown): Promise<CrmWorkspaceProfile> {
    const authed = this.requireRoles(ctx, ['admin']);
    return executeSaveWorkspaceProfile(
      { store: this.store, opsStore: this.opsStore, getProfile: (c) => this.getProfile(c) },
      authed,
      body,
    );
  }

  // 2. Product / Course Catalog
  async listCatalog(ctx: AuthContext | null): Promise<{ readonly items: readonly CrmProductCatalogItem[] }> {
    const authed = this.requireAuth(ctx);
    return { items: await this.store.listCatalog(authed.workspaceId) };
  }

  async upsertCatalogItem(ctx: AuthContext | null, body: unknown): Promise<{ readonly item: CrmProductCatalogItem }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    const validated = validateCatalogBody(body);
    const item = await this.store.upsertCatalogItem({
      workspaceId: authed.workspaceId,
      ...validated,
      actorId: authed.userId,
    });
    return { item };
  }

  async listCatalogPriceHistory(ctx: AuthContext | null, productId: string) {
    const authed = this.requireAuth(ctx);
    assertUuid(productId, 'productId');
    const item = await this.store.getCatalogItem(authed.workspaceId, productId);
    if (!item) throw new NativeCrmError('PRODUCT_NOT_FOUND', 404, 'Product not found in workspace catalog');
    if (!this.store.listCatalogPriceHistory) return { items: [] };
    return { items: await this.store.listCatalogPriceHistory(authed.workspaceId, productId) };
  }

  async seedEducationCatalog(
    ctx: AuthContext | null,
  ): Promise<{ readonly items: readonly CrmProductCatalogItem[] }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    return { items: await this.store.seedEducationCatalog(authed.workspaceId, authed.userId) };
  }

  // 3. Governed Real Lead Intake & CSV Batch Import
  async intakeLead(ctx: AuthContext | null, body: unknown): Promise<CrmIntakeResult> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    const validated = validateIntakeBody(body);
    return this.executeLeadIntake(authed, validated);
  }

  getCandidatePersistenceDiagnostics(): readonly IdentityCandidatePersistenceDiagnostic[] {
    return Object.freeze([...this.candidateFailureDiagnostics]);
  }

  private recordCandidateFailure(diagnostic: IdentityCandidatePersistenceDiagnostic): void {
    if (this.candidateFailureDiagnostics.length >= 200) this.candidateFailureDiagnostics.shift();
    this.candidateFailureDiagnostics.push(diagnostic);
  }

  private executeLeadIntake(authed: AuthContext, input: InternalIntakeInput): Promise<CrmIntakeResult> {
    return executeLeadIntakeFlow({
      store: this.store, pilotLoop: this.pilotLoop, rbac: this.rbac,
      getProfile: (c) => this.getProfile(c), resolveIsSynthetic: (c) => this.resolveIsSynthetic(c),
      identityGraphStore: this.identityGraphStore,
      onCandidatePersistenceFailure: (diag) => this.recordCandidateFailure(diag),
    }, authed, input);
  }

  async previewCsvImport(ctx: AuthContext | null, body: unknown): Promise<CrmCsvPreviewResult> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    return previewCsvImportBatch(this.store, authed.workspaceId, body);
  }

  async commitCsvImport(ctx: AuthContext | null, body: unknown): Promise<CrmCsvCommitResult> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    const batchStore =
      this.store.findCommittedCsvBatch && this.store.saveCommittedCsvBatch
        ? {
            findCommittedBatch: async (ws: string, key: string) =>
              (await this.store.findCommittedCsvBatch!(ws, key)) as CrmCsvCommitResult | null,
            saveCommittedBatch: async (rec: {
              readonly workspaceId: string;
              readonly idempotencyKey: string;
              readonly fileSha256: string;
              readonly intakeKind: string;
              readonly sourceChannel: string;
              readonly actorUserId: string;
              readonly result: CrmCsvCommitResult;
            }) =>
              this.store.saveCommittedCsvBatch!({
                ...rec,
                result: rec.result as unknown as Record<string, unknown>,
              }),
          }
        : null;
    return commitCsvImportBatch(this.store, authed.workspaceId, body, (row) => this.executeLeadIntake(authed, row), {
      actorUserId: authed.userId,
      batchStore,
      ingestContactOnly: async (row) => {
        const contactPoints = [
          ...(row.phoneNormalized && row.phoneMasked ? [{ kind: 'phone' as const, normalizedValue: row.phoneNormalized, maskedValue: row.phoneMasked, isPrimary: true }] : []),
          ...(row.emailNormalized && row.emailMasked ? [{ kind: 'email' as const, normalizedValue: row.emailNormalized, maskedValue: row.emailMasked, isPrimary: true }] : []),
        ];
        const created = await this.store.createCustomer({
          workspaceId: authed.workspaceId,
          actorId: authed.userId,
          displayName: row.displayName,
          notes: row.utterance || null,
          customFields: { sourceChannel: row.sourceChannel, intakeKind: 'contact_only', ...row.customFieldValues },
          contactPoints,
        });
        return { customerId: created.customer.id };
      },
    });
  }

  private async canAccessLeadId(
    authed: AuthContext,
    leadId: string,
    cache?: Map<string, boolean>,
  ): Promise<boolean> {
    const cached = cache?.get(leadId);
    if (cached !== undefined) return cached;
    const state = await this.pilotLoop.get(leadId as LeadId);
    const allowed = Boolean(state && state.lead.workspaceId === authed.workspaceId && canViewPilotLead(authed, state, this.rbac));
    cache?.set(leadId, allowed);
    return allowed;
  }

  private async canSalesAccessCustomer(authed: AuthContext, detail: CrmCustomerDetail, cache: Map<string, boolean>): Promise<boolean> {
    if (detail.customer.createdBy === authed.userId) return true;
    const candidateLeadIds = new Set<string>([...detail.linkedLeadIds, ...detail.deals.map((d) => d.leadId)]);
    for (const leadId of candidateLeadIds) {
      if (await this.canAccessLeadId(authed, leadId, cache)) return true;
    }
    return false;
  }

  // 4. Customer 360 & Reversible Manual Association (ADR-006 + I-09 Lead-scoped RBAC)
  async listCustomers(
    ctx: AuthContext | null,
    options?: { readonly search?: string; readonly limit?: number },
  ): Promise<{ readonly items: readonly CrmCustomer[] }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    if (authed.role === 'admin' || authed.role === 'manager') {
      return { items: await this.store.listCustomers(authed.workspaceId, options) };
    }
    if (this.store.supportsScopedCustomerList) {
      return {
        items: await this.store.listCustomers(authed.workspaceId, {
          ...options,
          authorizedSalesUserId: authed.userId,
        }),
      };
    }
    const requestedLimit = Math.max(1, Math.min(200, options?.limit ?? 50));
    const candidates = await this.store.listCustomers(authed.workspaceId, {
      ...(options?.search !== undefined ? { search: options.search } : {}),
      limit: 5_000,
    });
    const leadCache = new Map<string, boolean>();
    const visible: CrmCustomer[] = [];
    for (const customer of candidates) {
      if (visible.length >= requestedLimit) break;
      const detail = await this.store.getCustomerDetail(authed.workspaceId, customer.id);
      if (detail && (await this.canSalesAccessCustomer(authed, detail, leadCache))) {
        const visibleLeadIds: string[] = [];
        for (const leadId of detail.linkedLeadIds) {
          if (await this.canAccessLeadId(authed, leadId, leadCache)) visibleLeadIds.push(leadId);
        }
        visible.push(Object.freeze({ ...customer, linkedLeadIds: Object.freeze(visibleLeadIds) }));
      }
    }
    return { items: visible };
  }

  async createCustomer(ctx: AuthContext | null, body: unknown): Promise<CrmCustomerDetail> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    const validated = validateCreateCustomerBody(body);
    return this.store.createCustomer({ workspaceId: authed.workspaceId, ...validated, actorId: authed.userId });
  }

  async getCustomer(ctx: AuthContext | null, customerId: string): Promise<CrmCustomerDetail> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    assertUuid(customerId, 'customerId');
    const detail = await this.store.getCustomerDetail(authed.workspaceId, customerId);
    if (!detail) throw new NativeCrmError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');
    if (authed.role === 'admin' || authed.role === 'manager') {
      return detail;
    }
    const leadCache = new Map<string, boolean>();
    if (!(await this.canSalesAccessCustomer(authed, detail, leadCache))) {
      throw new NativeCrmError('LEAD_ACCESS_DENIED', 403, 'Access to this customer is denied');
    }
    const visibleLeadIds: string[] = [];
    for (const leadId of detail.linkedLeadIds) {
      if (await this.canAccessLeadId(authed, leadId, leadCache)) visibleLeadIds.push(leadId);
    }
    const visibleDeals: CrmDeal[] = [];
    for (const deal of detail.deals) {
      if (await this.canAccessLeadId(authed, deal.leadId, leadCache)) visibleDeals.push(deal);
    }
    return Object.freeze({
      ...detail,
      linkedLeadIds: visibleLeadIds,
      deals: visibleDeals,
    });
  }

  // ADR-012 (ID-1) — Manual customer-lead link requires admin/manager + reason + evidenceRef.
  async linkCustomerLead(
    ctx: AuthContext | null,
    customerId: string,
    body: unknown,
  ): Promise<{ readonly link: CrmCustomerLeadLinkRecord }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    assertUuid(customerId, 'customerId');
    const validated = validateLinkLeadBody(body);
    await this.requireAccessibleLead(authed, validated.leadId);
    const link = await this.store.linkCustomerLead({
      workspaceId: authed.workspaceId,
      customerId,
      leadId: validated.leadId,
      reason: validated.reason,
      evidenceRef: validated.evidenceRef,
      actorId: authed.userId,
    });
    return { link };
  }

  // ADR-012 (ID-1) — Append-audited reversible unlink (I-05).
  async unlinkCustomerLead(
    ctx: AuthContext | null,
    customerId: string,
    body: unknown,
  ): Promise<{ readonly link: CrmCustomerLeadLinkRecord }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    assertUuid(customerId, 'customerId');
    const validated = validateUnlinkLeadBody(body);
    await this.requireAccessibleLead(authed, validated.leadId);
    const link = await this.store.unlinkCustomerLead({
      workspaceId: authed.workspaceId,
      customerId,
      leadId: validated.leadId,
      reason: validated.reason,
      actorId: authed.userId,
    });
    return { link };
  }

  async getLeadContext(ctx: AuthContext | null, leadId: string): Promise<CrmLeadContext> {
    const authed = this.requireAuth(ctx);
    await this.requireAccessibleLead(authed, leadId);

    const [extRecord, linkedCustomer, deals] = await Promise.all([
      this.store.getLeadExtensionRecord(authed.workspaceId, leadId),
      this.store.getActiveLinkedCustomerForLead(authed.workspaceId, leadId),
      this.store.listDeals(authed.workspaceId, { leadId }),
    ]);

    const duplicateCandidates = extRecord
      ? await this.store.findDuplicateCandidates(authed.workspaceId, {
          phoneNormalized: extRecord.phoneNormalized,
          emailNormalized: extRecord.emailNormalized,
          excludeLeadId: leadId,
        })
      : [];

    return Object.freeze({ leadId, extension: extRecord?.extension ?? null, linkedCustomer, deals, duplicateCandidates });
  }

  // 5. Deals & Commercial Pipeline (I-09 Lead-scoped RBAC + CE-1 separation)
  async listDeals(
    ctx: AuthContext | null,
    query: {
      readonly pipelineId?: string;
      readonly stageKey?: string;
      readonly leadId?: string;
      readonly branchId?: string;
      readonly subStatusCategory?: CrmSubStatusCategory;
    } = {},
  ): Promise<CrmDealsListWithRottingResult> {
    const authed = this.requireAuth(ctx);
    if (query.leadId) await this.requireAccessibleLead(authed, query.leadId);
    if (query.branchId) assertUuid(query.branchId, 'branchId');

    const useScopedDealSql = authed.role === 'sales' && this.store.supportsScopedDealList === true;
    const [profile, rawDeals] = await Promise.all([
      this.getProfile(authed),
      this.store.listDeals(
        authed.workspaceId,
        useScopedDealSql ? { ...query, authorizedSalesUserId: authed.userId } : query,
      ),
    ]);
    const stages = resolvePipeline(profile, query.pipelineId)?.stages ?? [];
    const nowIso = this.now().toISOString();
    const warningRatio = profile.slaRottingDefaults?.warningRatio ?? 0.75;
    const enrich = (deal: CrmDeal): CrmDealWithRotting => {
      const stage = findPipelineStage(profile, deal.pipelineId, deal.stageKey);
      return Object.freeze({ ...deal, rotting: evaluateDealRotting(deal, stage, nowIso, warningRatio) });
    };

    if (authed.role === 'admin' || authed.role === 'manager' || useScopedDealSql) {
      return Object.freeze({ items: rawDeals.map(enrich), stages });
    }

    const accessCache = new Map<string, boolean>();
    const visibleDeals: CrmDealWithRotting[] = [];
    for (const deal of rawDeals) {
      let allowed = accessCache.get(deal.leadId);
      if (allowed === undefined) {
        const state = await this.pilotLoop.get(deal.leadId as LeadId);
        allowed = Boolean(
          state && state.lead.workspaceId === authed.workspaceId && canViewPilotLead(authed, state, this.rbac),
        );
        accessCache.set(deal.leadId, allowed);
      }
      if (allowed) visibleDeals.push(enrich(deal));
    }
    return Object.freeze({ items: visibleDeals, stages });
  }

  async createDeal(ctx: AuthContext | null, body: unknown): Promise<{ readonly deal: CrmDeal }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    const validated = validateCreateDealBody(body);
    const leadState = await this.requireAccessibleLead(authed, validated.leadId);

    const profile = await this.getProfile(authed);
    const pipeline = resolvePipeline(profile, validated.pipelineId ?? undefined);
    if (!pipeline) throw new NativeCrmError('PIPELINE_NOT_FOUND', 404, 'Pipeline not found in workspace profile');

    const stageKey = validated.stageKey ?? pipeline.stages[0]?.key;
    if (!stageKey || !findPipelineStage(profile, pipeline.id, stageKey)) {
      throw new NativeCrmError('STAGE_NOT_FOUND', 400, 'Invalid stageKey for the selected pipeline');
    }

    let product: CrmProductCatalogItem | null = null;
    if (validated.productId) {
      product = await this.store.getCatalogItem(authed.workspaceId, validated.productId);
      if (!product) throw new NativeCrmError('PRODUCT_NOT_FOUND', 404, 'Product not found in workspace catalog');
    }
    if (validated.customerId && !(await this.store.getCustomerDetail(authed.workspaceId, validated.customerId))) {
      throw new NativeCrmError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');
    }
    if (validated.parentDealId && !(await this.store.getDeal(authed.workspaceId, validated.parentDealId))) {
      throw new NativeCrmError('DEAL_NOT_FOUND', 404, 'Referenced parentDealId not found in workspace');
    }
    if (validated.branchId && this.opsStore && !(await this.opsStore.getBranch(authed.workspaceId, validated.branchId))) {
      throw new NativeCrmError('BRANCH_NOT_FOUND', 404, 'Referenced branchId not found in workspace');
    }

    const deal = await this.store.createDeal({
      workspaceId: authed.workspaceId,
      leadId: validated.leadId,
      customerId: validated.customerId,
      productId: product?.id ?? null,
      pipelineId: pipeline.id,
      stageKey,
      title:
        validated.title ??
        (product ? `${leadState.lead.displayName} — ${product.name}` : `${leadState.lead.displayName} — Deal`),
      expectedValueMinor: validated.expectedValueMinor ?? product?.priceMinor ?? 0,
      currency: validated.currency ?? product?.currency ?? 'VND',
      customFieldValues: validated.customFieldValues,
      actorId: authed.userId,
      subStatusCategory: validated.subStatusCategory,
      subStatusReason: validated.subStatusReason,
      branchId: validated.branchId,
      episodeKind: validated.episodeKind,
      parentDealId: validated.parentDealId,
      configVersion: profile.configVersion ?? 1,
    });
    return { deal };
  }

  // ADR-011 (CE-1) — Moving a Deal stage updates crm_deal + crm_deal_stage_history ONLY without mutating canonical Lead status.
  async moveDealStage(
    ctx: AuthContext | null,
    dealId: string,
    body: unknown,
  ): Promise<{
    readonly deal: CrmDeal;
    readonly historyEntry: CrmDealStageHistoryEntry;
    readonly canonicalStateMutated: false;
  }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    assertUuid(dealId, 'dealId');
    const validated = validateMoveDealStageBody(body);

    const existing = await this.store.getDeal(authed.workspaceId, dealId);
    if (!existing) throw new NativeCrmError('DEAL_NOT_FOUND', 404, 'Deal not found');
    await this.requireAccessibleLead(authed, existing.leadId);

    const profile = await this.getProfile(authed);
    const targetStage = findPipelineStage(profile, existing.pipelineId, validated.stageKey);
    if (!targetStage) {
      throw new NativeCrmError('STAGE_NOT_FOUND', 400, `Stage '${validated.stageKey}' does not exist in pipeline '${existing.pipelineId}'`);
    }
    const leadExt = await this.store.getLeadExtensionRecord(authed.workspaceId, existing.leadId);
    const mergedFields = {
      ...(leadExt?.extension.customFieldValues ?? {}), ...existing.customFieldValues, ...(validated.customFieldUpdates ?? {}),
    };
    const usedUnknownExceptions = validateMoveDealMandatoryContext({
      profile, existingDeal: existing,
      currentStage: findPipelineStage(profile, existing.pipelineId, existing.stageKey),
      targetStage, mergedFields, nextSubStatusCategory: validated.subStatusCategory,
      unknownExceptions: validated.unknownExceptions,
    });

    const result = await this.store.moveDealStage({
      workspaceId: authed.workspaceId,
      dealId,
      stageKey: validated.stageKey,
      reason: validated.reason,
      actorId: authed.userId,
      subStatusCategory: validated.subStatusCategory,
      subStatusReason: validated.subStatusReason,
      customFieldUpdates: validated.customFieldUpdates,
      configVersion: profile.configVersion ?? 1,
      unknownExceptions: usedUnknownExceptions,
    });
    return Object.freeze({ deal: result.deal, historyEntry: result.historyEntry, canonicalStateMutated: false });
  }

  async listDealStageHistory(
    ctx: AuthContext | null,
    dealId: string,
  ): Promise<{ readonly dealId: string; readonly items: readonly CrmDealStageHistoryEntry[] }> {
    const authed = this.requireAuth(ctx);
    assertUuid(dealId, 'dealId');
    const deal = await this.store.getDeal(authed.workspaceId, dealId);
    if (!deal) throw new NativeCrmError('DEAL_NOT_FOUND', 404, 'Deal not found');
    await this.requireAccessibleLead(authed, deal.leadId);
    const items = await this.store.listDealStageHistory(authed.workspaceId, dealId);
    return Object.freeze({ dealId, items });
  }
}
