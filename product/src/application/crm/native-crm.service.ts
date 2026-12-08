import { randomUUID } from 'node:crypto';
import type {
  CrmCsvCommitResult,
  CrmCsvPreviewResult,
  CrmCustomer,
  CrmCustomerDetail,
  CrmCustomerLeadLinkRecord,
  CrmDeal,
  CrmDealStageHistoryEntry,
  CrmDealsListResult,
  CrmIntakeMode,
  CrmIntakeResult,
  CrmLeadContext,
  CrmProductCatalogItem,
  CrmSourceChannel,
  CrmWorkspaceProfile,
} from '../../domain/crm/crm.types';
import {
  createDefaultEducationProfile,
  findPipelineStage,
  resolvePipeline,
} from '../../domain/crm/education-profile';
import type { LeadId } from '../../domain/lead/lead';
import { UNKNOWN_SENTINEL } from '../../domain/unknown-states/unknown-states';
import type { AuthContext } from '../../ports/auth';
import { NativeCrmError, type NativeCrmStore } from '../../ports/native-crm';
import type { LeadAccessPolicy } from '../../ports/rbac';
import { canViewPilotLead, requirePilotLeadAccess } from '../pilot/lead-access';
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
  assertUuid,
  validateCatalogBody,
  validateIntakeBody,
  validateSaveProfileBody,
} from './native-crm.validation';

export type RuntimeDataClassifier = () => { readonly dataClassification: 'real' | 'synthetic' };

interface InternalIntakeInput {
  readonly intakeMode: CrmIntakeMode;
  readonly displayName: string;
  readonly utterance: string;
  readonly sourceChannel: CrmSourceChannel;
  readonly externalRecordId: string | null;
  readonly conversationId: string | null;
  readonly connectionId: string | null;
  readonly phoneNormalized: string | null;
  readonly phoneMasked: string | null;
  readonly emailNormalized: string | null;
  readonly emailMasked: string | null;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly createDeal: boolean;
  readonly productId: string | null;
  readonly expectedValueMinor: number | null;
  readonly currency: string | null;
}

/**
 * Native CRM Core & Education/Training Application Service.
 *
 * Enforces canonical invariants:
 * - I-01 & I-02: Customer != Lead != ContactPoint != Deal
 * - I-05: Append-only audited & reversible associations and deal stage history
 * - I-06 & ID-1: Duplicate detection is candidate observation only — NEVER auto-merge
 * - I-07 & I-12: Canonical Lead ingested exclusively through PilotLoopService
 * - I-09: Lead-scoped RBAC via PilotLoopService + LeadAccessPolicy (404 cross-workspace, 403 unauthorized)
 * - CE-1: Deal stage moves never mutate canonical Lead Commercial State
 */
export class NativeCrmService {
  constructor(
    private readonly store: NativeCrmStore,
    private readonly pilotLoop: PilotLoopService,
    private readonly rbac: LeadAccessPolicy,
    private readonly classifyRuntime: RuntimeDataClassifier = () => resolveRuntimeClassification(process.env),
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

  // 1. Workspace Business Profile (Education/Training default)
  async getProfile(ctx: AuthContext | null): Promise<CrmWorkspaceProfile> {
    const authed = this.requireAuth(ctx);
    const saved = await this.store.getWorkspaceProfile(authed.workspaceId);
    return saved ?? createDefaultEducationProfile(authed.workspaceId);
  }

  async saveProfile(ctx: AuthContext | null, body: unknown): Promise<CrmWorkspaceProfile> {
    const authed = this.requireRoles(ctx, ['admin']);
    const validated = validateSaveProfileBody(body);
    return this.store.saveWorkspaceProfile({
      workspaceId: authed.workspaceId,
      profileKey: validated.profileKey,
      displayName: validated.displayName,
      operatingMode: validated.operatingMode,
      customFields: validated.customFields,
      pipelines: validated.pipelines,
      actorId: authed.userId,
    });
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

  private async executeLeadIntake(authed: AuthContext, input: InternalIntakeInput): Promise<CrmIntakeResult> {
    let product: CrmProductCatalogItem | null = null;
    if (input.productId) {
      product = await this.store.getCatalogItem(authed.workspaceId, input.productId);
      if (!product) {
        throw new NativeCrmError('PRODUCT_NOT_FOUND', 404, 'Referenced productId not found in workspace catalog');
      }
    }

    const isSynthetic = this.resolveIsSynthetic(authed);
    const connection = input.connectionId ?? `crm-${input.sourceChannel}`;
    const externalRecordId = input.externalRecordId ?? randomUUID();

    // I-07 & I-12: Canonical Lead ingested strictly via PilotLoopService preserving immutable Lead ID & raw envelope.
    const state = await this.pilotLoop.ingestScenario(
      {
        workspaceId: authed.workspaceId,
        ownerUserId: authed.userId,
        displayName: input.displayName,
        utterance: input.utterance,
        speaker: 'customer',
        occurredAt: UNKNOWN_SENTINEL,
        connection,
        externalRecordId,
        conversationSource: input.conversationId
          ? `${input.sourceChannel}:${input.conversationId}`
          : input.sourceChannel,
        isSynthetic,
      },
      (existing) => requirePilotLeadAccess(authed, existing, this.rbac),
    );

    await this.store.upsertLeadExtension({
      workspaceId: authed.workspaceId,
      leadId: state.lead.id,
      intakeMode: input.intakeMode,
      sourceChannel: input.sourceChannel,
      conversationId: input.conversationId,
      connectionId: input.connectionId,
      phoneNormalized: input.phoneNormalized,
      phoneMasked: input.phoneMasked,
      emailNormalized: input.emailNormalized,
      emailMasked: input.emailMasked,
      customFieldValues: input.customFieldValues,
      isSynthetic,
      actorId: authed.userId,
    });

    // OPEN: ID-1 — see ADR-012 — NCB-SASHI-02 duplicate candidate observation ONLY; zero auto-merge!
    const duplicateCandidates = await this.store.findDuplicateCandidates(authed.workspaceId, {
      phoneNormalized: input.phoneNormalized,
      emailNormalized: input.emailNormalized,
      excludeLeadId: state.lead.id,
    });

    let dealId: string | null = null;
    if (input.createDeal) {
      const profile = await this.getProfile(authed);
      const pipeline = resolvePipeline(profile);
      const initialStage = pipeline?.stages[0];
      if (!pipeline || !initialStage) {
        throw new NativeCrmError('PIPELINE_NOT_FOUND', 422, 'Workspace profile has no configured pipeline stages');
      }
      const deal = await this.store.createDeal({
        workspaceId: authed.workspaceId,
        leadId: state.lead.id,
        customerId: null,
        productId: product?.id ?? null,
        pipelineId: pipeline.id,
        stageKey: initialStage.key,
        title: product ? `${input.displayName} — ${product.name}` : `${input.displayName} — Tư vấn khóa học`,
        expectedValueMinor: input.expectedValueMinor ?? product?.priceMinor ?? 0,
        currency: input.currency ?? product?.currency ?? 'VND',
        customFieldValues: input.customFieldValues,
        actorId: authed.userId,
        reason: 'initial deal created during governed lead intake',
      });
      dealId = deal.id;
    }

    return Object.freeze({ leadId: state.lead.id, status: state.lead.status, isSynthetic, dealId, duplicateCandidates });
  }

  async previewCsvImport(ctx: AuthContext | null, body: unknown): Promise<CrmCsvPreviewResult> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    return previewCsvImportBatch(this.store, authed.workspaceId, body);
  }

  async commitCsvImport(ctx: AuthContext | null, body: unknown): Promise<CrmCsvCommitResult> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    return commitCsvImportBatch(this.store, authed.workspaceId, body, (row) => this.executeLeadIntake(authed, row));
  }

  // 4. Customer 360 & Reversible Manual Association
  async listCustomers(
    ctx: AuthContext | null,
    options?: { readonly search?: string; readonly limit?: number },
  ): Promise<{ readonly items: readonly CrmCustomer[] }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    return { items: await this.store.listCustomers(authed.workspaceId, options) };
  }

  async createCustomer(ctx: AuthContext | null, body: unknown): Promise<CrmCustomerDetail> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    const validated = validateCreateCustomerBody(body);
    return this.store.createCustomer({ workspaceId: authed.workspaceId, ...validated, actorId: authed.userId });
  }

  async getCustomer(ctx: AuthContext | null, customerId: string): Promise<CrmCustomerDetail> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    assertUuid(customerId, 'customerId');
    const detail = await this.store.getCustomerDetail(authed.workspaceId, customerId);
    if (!detail) throw new NativeCrmError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');
    return detail;
  }

  // OPEN: ID-1 — see ADR-012 — Manual customer-lead link requires admin/manager + reason + evidenceRef.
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

  // OPEN: ID-1 — see ADR-012 — Append-audited reversible unlink (I-05).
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
    query: { readonly pipelineId?: string; readonly stageKey?: string; readonly leadId?: string } = {},
  ): Promise<CrmDealsListResult> {
    const authed = this.requireAuth(ctx);
    if (query.leadId) await this.requireAccessibleLead(authed, query.leadId);

    const [profile, rawDeals] = await Promise.all([
      this.getProfile(authed),
      this.store.listDeals(authed.workspaceId, query),
    ]);
    const stages = resolvePipeline(profile, query.pipelineId)?.stages ?? [];

    if (authed.role === 'admin' || authed.role === 'manager') {
      return Object.freeze({ items: rawDeals, stages });
    }

    const accessCache = new Map<string, boolean>();
    const visibleDeals: CrmDeal[] = [];
    for (const deal of rawDeals) {
      let allowed = accessCache.get(deal.leadId);
      if (allowed === undefined) {
        const state = await this.pilotLoop.get(deal.leadId as LeadId);
        allowed = Boolean(
          state && state.lead.workspaceId === authed.workspaceId && canViewPilotLead(authed, state, this.rbac),
        );
        accessCache.set(deal.leadId, allowed);
      }
      if (allowed) visibleDeals.push(deal);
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
    });
    return { deal };
  }

  // OPEN: CE-1 — see ADR-011 — Moving a Deal stage updates crm_deal + crm_deal_stage_history ONLY without mutating canonical Lead status.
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
    if (!findPipelineStage(profile, existing.pipelineId, validated.stageKey)) {
      throw new NativeCrmError(
        'STAGE_NOT_FOUND',
        400,
        `Stage '${validated.stageKey}' does not exist in pipeline '${existing.pipelineId}'`,
      );
    }

    const result = await this.store.moveDealStage({
      workspaceId: authed.workspaceId,
      dealId,
      stageKey: validated.stageKey,
      reason: validated.reason,
      actorId: authed.userId,
    });
    return Object.freeze({ deal: result.deal, historyEntry: result.historyEntry, canonicalStateMutated: false });
  }
}
