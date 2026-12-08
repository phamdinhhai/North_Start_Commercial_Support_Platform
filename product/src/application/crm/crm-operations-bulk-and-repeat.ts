import { randomUUID } from 'node:crypto';
import type {
  CrmBulkOperationResult,
  CrmDeal,
  CrmProductCatalogItem,
  CrmRepeatPurchaseResult,
} from '../../domain/crm/crm.types';
import { resolvePipeline } from '../../domain/crm/education-profile';
import type { LeadId } from '../../domain/lead/lead';
import { UNKNOWN_SENTINEL } from '../../domain/unknown-states/unknown-states';
import type { AuthContext } from '../../ports/auth';
import type { CrmOperationsStore } from '../../ports/crm-operations';
import { NativeCrmError, type NativeCrmStore } from '../../ports/native-crm';
import type { LeadAccessPolicy } from '../../ports/rbac';
import { canViewPilotLead, requirePilotLeadAccess } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import {
  validateBulkDistributionProposalBody,
  validateBulkStageMoveBody,
  validateRepeatEpisodeBody,
} from './crm-operations.validation';
import type { NativeCrmService } from './native-crm.service';
import { assertUuid } from './native-crm.validation';

import type { DistributionOutcome } from '../../domain/distribution/distribution.types';
import type { DistributionProposalCommandService } from '../distribution/distribution-proposal.command';

export interface BulkDistributionProposalItemResult {
  readonly targetId: string;
  readonly ok: boolean;
  readonly proposalId?: string;
  readonly proposedUserId?: string;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface BulkDistributionProposalResult extends CrmBulkOperationResult {
  readonly results: readonly BulkDistributionProposalItemResult[];
  readonly responsibilityChanged: false;
  readonly governanceNotice: string;
}

export interface CrmBulkAndRepeatDeps {
  readonly crmStore: NativeCrmStore;
  readonly opsStore: CrmOperationsStore;
  readonly nativeCrm: NativeCrmService;
  readonly pilotLoop: PilotLoopService;
  readonly rbac: LeadAccessPolicy;
  readonly resolveIsSynthetic: (ctx: AuthContext) => boolean;
  readonly distributionCommands?: Pick<DistributionProposalCommandService, 'generateForLead'> | null;
}

/**
 * Governed bulk Deal stage transition (max 50, per-item audit & exit gates).
 * ADR-011 (CE-1): Never mutates canonical Lead CommercialState.
 */
export async function executeBulkMoveDealStage(
  deps: CrmBulkAndRepeatDeps,
  authed: AuthContext,
  body: unknown,
): Promise<CrmBulkOperationResult> {
  const validated = validateBulkStageMoveBody(body);
  const results: {
    readonly targetId: string;
    readonly ok: boolean;
    readonly errorCode?: string;
    readonly errorMessage?: string;
  }[] = [];
  let succeededCount = 0;
  let failedCount = 0;

  for (const dealId of validated.dealIds) {
    try {
      await deps.nativeCrm.moveDealStage(authed, dealId, {
        stageKey: validated.stageKey,
        reason: validated.reason,
        ...(validated.subStatusCategory !== undefined ? { subStatusCategory: validated.subStatusCategory } : {}),
        ...(validated.subStatusReason !== undefined ? { subStatusReason: validated.subStatusReason } : {}),
        ...(validated.customFieldUpdates !== undefined ? { customFieldUpdates: validated.customFieldUpdates } : {}),
        ...(validated.unknownExceptions !== undefined ? { unknownExceptions: validated.unknownExceptions } : {}),
      });
      succeededCount += 1;
      results.push(Object.freeze({ targetId: dealId, ok: true }));
    } catch (err) {
      failedCount += 1;
      if (err instanceof NativeCrmError) {
        results.push(Object.freeze({ targetId: dealId, ok: false, errorCode: err.code, errorMessage: err.message }));
      } else {
        results.push(Object.freeze({ targetId: dealId, ok: false, errorCode: 'INTERNAL', errorMessage: 'Stage move failed' }));
      }
    }
  }

  return Object.freeze({
    operation: 'bulk_stage_move',
    totalRequested: validated.dealIds.length,
    succeededCount,
    failedCount,
    results,
  });
}

/**
 * Governed bulk Lead distribution proposal (max 50).
 * GR03-F01: Delegates each eligible Lead to `DistributionProposalCommandService.generateForLead`
 * so real `distribution_proposal` rows are created with policy/capacity/idempotency/audit guards.
 * Fails closed with `DISTRIBUTION_DISABLED` when the Distribution engine is not composed or disabled.
 * Proposal generation NEVER mutates Lead ownership or accepted responsibility (I-03 / DIST-POL-04).
 */
export async function executeBulkProposeDistribution(
  deps: CrmBulkAndRepeatDeps,
  authed: AuthContext,
  body: unknown,
): Promise<BulkDistributionProposalResult> {
  const validated = validateBulkDistributionProposalBody(body);
  if (!deps.distributionCommands) {
    throw new NativeCrmError(
      'DISTRIBUTION_DISABLED',
      503,
      'Distribution engine is unavailable or disabled (DISTRIBUTION_ENABLED=false); no proposals were created.',
    );
  }

  const batchPrefix = validated.idempotencyPrefix ?? `bulk-dist:${randomUUID()}`;
  const results: BulkDistributionProposalItemResult[] = [];
  let succeededCount = 0;
  let failedCount = 0;

  for (const leadId of validated.leadIds) {
    const state = await deps.pilotLoop.get(leadId as LeadId);
    if (!state || state.lead.workspaceId !== authed.workspaceId) {
      failedCount += 1;
      results.push(Object.freeze({ targetId: leadId, ok: false, errorCode: 'LEAD_NOT_FOUND', errorMessage: 'Lead not found' }));
      continue;
    }
    if (!canViewPilotLead(authed, state, deps.rbac)) {
      failedCount += 1;
      results.push(Object.freeze({ targetId: leadId, ok: false, errorCode: 'LEAD_ACCESS_DENIED', errorMessage: 'Access to this lead is denied' }));
      continue;
    }

    const outcome: DistributionOutcome = await deps.distributionCommands.generateForLead({
      auth: authed,
      idempotencyKey: `${batchPrefix}:${leadId}`,
      leadId: leadId as LeadId,
      workflow: validated.workflow,
      ...(validated.productId !== undefined ? { productId: validated.productId } : {}),
      ...(validated.branchId !== undefined ? { branchId: validated.branchId } : {}),
    });

    if (outcome.kind === 'proposed') {
      await deps.opsStore.recordDistributionProposalIntent({
        workspaceId: authed.workspaceId,
        leadId,
        targetOwnerUserId: outcome.proposal.proposedRecipientUserId,
        note: validated.note,
        actorId: authed.userId,
      });
      succeededCount += 1;
      results.push(
        Object.freeze({
          targetId: leadId,
          ok: true,
          proposalId: outcome.proposal.proposalId,
          proposedUserId: outcome.proposal.proposedRecipientUserId,
        }),
      );
      continue;
    }

    if (outcome.kind === 'replayed_inactive') {
      failedCount += 1;
      results.push(
        Object.freeze({
          targetId: leadId,
          ok: false,
          proposalId: outcome.proposal.proposalId,
          errorCode: 'PROPOSAL_REPLAYED_INACTIVE',
          errorMessage: `Existing proposal replayed in inactive status '${outcome.inactiveStatus}'.`,
        }),
      );
      continue;
    }

    if (outcome.code === 'DISTRIBUTION_DISABLED') {
      throw new NativeCrmError('DISTRIBUTION_DISABLED', 503, outcome.reason);
    }

    failedCount += 1;
    results.push(Object.freeze({ targetId: leadId, ok: false, errorCode: outcome.code, errorMessage: outcome.reason }));
  }

  return Object.freeze({
    operation: 'bulk_distribution_proposal',
    totalRequested: validated.leadIds.length,
    succeededCount,
    failedCount,
    results,
    responsibilityChanged: false,
    governanceNotice:
      'Distribution proposals persisted via DistributionProposalCommandService. A proposal is NEVER accepted responsibility and never mutates Lead ownership.',
  });
}

/**
 * Repeat-Purchase / Renewal Episode (I-01/I-05/I-06/I-07/I-12).
 * Creates a brand-new immutable canonical Lead + new Deal linked with evidence while preserving prior Deal.
 */
export async function executeCreateRepeatPurchaseEpisode(
  deps: CrmBulkAndRepeatDeps,
  authed: AuthContext,
  customerId: string,
  body: unknown,
): Promise<CrmRepeatPurchaseResult> {
  assertUuid(customerId, 'customerId');
  const validated = validateRepeatEpisodeBody(body);

  const customerDetail = await deps.crmStore.getCustomerDetail(authed.workspaceId, customerId);
  if (!customerDetail) {
    throw new NativeCrmError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');
  }

  let parentDeal: CrmDeal | null = null;
  if (validated.parentDealId) {
    parentDeal = await deps.crmStore.getDeal(authed.workspaceId, validated.parentDealId);
    if (!parentDeal) {
      throw new NativeCrmError('DEAL_NOT_FOUND', 404, 'Referenced parentDealId not found in workspace');
    }
  } else {
    parentDeal = customerDetail.deals[0] ?? null;
  }

  // Enforce I-09 lead-scoped access on the referenced parent deal's lead when a parent deal exists
  if (parentDeal) {
    const parentLeadState = await deps.pilotLoop.get(parentDeal.leadId as LeadId);
    if (parentLeadState && parentLeadState.lead.workspaceId === authed.workspaceId) {
      if (!canViewPilotLead(authed, parentLeadState, deps.rbac)) {
        throw new NativeCrmError('LEAD_ACCESS_DENIED', 403, 'Access to parent deal lead is denied');
      }
    }
  }

  let product: CrmProductCatalogItem | null = null;
  if (validated.productId) {
    product = await deps.crmStore.getCatalogItem(authed.workspaceId, validated.productId);
    if (!product) throw new NativeCrmError('PRODUCT_NOT_FOUND', 404, 'Product not found in workspace catalog');
  }
  const effectiveBranchId = validated.branchId ?? parentDeal?.branchId ?? null;
  if (effectiveBranchId && !(await deps.opsStore.getBranch(authed.workspaceId, effectiveBranchId))) {
    throw new NativeCrmError('BRANCH_NOT_FOUND', 404, 'Referenced branchId not found in workspace');
  }

  const profile = await deps.nativeCrm.getProfile(authed);
  const pipeline = resolvePipeline(profile, validated.pipelineId ?? parentDeal?.pipelineId);
  const initialStage = pipeline?.stages[0];
  if (!pipeline || !initialStage) {
    throw new NativeCrmError('PIPELINE_NOT_FOUND', 404, 'Pipeline or initial stage not found in workspace profile');
  }

  const isSynthetic = deps.resolveIsSynthetic(authed);
  const leadDisplayName = product
    ? `${customerDetail.customer.displayName} — ${product.name}`
    : `${customerDetail.customer.displayName} (${validated.episodeKind})`;
  const utterance =
    validated.utterance ??
    (parentDeal
      ? `Repeat episode (${validated.episodeKind}) from deal ${parentDeal.id} for customer ${customerDetail.customer.displayName}`
      : `Repeat episode (${validated.episodeKind}) for customer ${customerDetail.customer.displayName}`);

  // I-07 & I-12: Brand-new immutable canonical Lead ingested through PilotLoopService
  const newLeadState = await deps.pilotLoop.ingestScenario(
    {
      workspaceId: authed.workspaceId,
      ownerUserId: authed.userId,
      displayName: leadDisplayName,
      utterance,
      speaker: 'customer',
      occurredAt: UNKNOWN_SENTINEL,
      connection: `crm-${validated.sourceChannel}`,
      externalRecordId: `repeat-${randomUUID()}`,
      conversationSource: validated.sourceChannel,
      isSynthetic,
    },
    (existing) => requirePilotLeadAccess(authed, existing, deps.rbac),
  );

  await deps.crmStore.upsertLeadExtension({
    workspaceId: authed.workspaceId,
    leadId: newLeadState.lead.id,
    intakeMode: 'manual_capture',
    sourceChannel: validated.sourceChannel,
    conversationId: null,
    connectionId: null,
    phoneNormalized: null,
    phoneMasked: null,
    emailNormalized: null,
    emailMasked: null,
    customFieldValues: validated.customFieldValues,
    isSynthetic,
    actorId: authed.userId,
    branchId: effectiveBranchId,
  });

  // I-01/I-05/I-06: Explicit evidence-backed append-only customer-lead link (never auto-merge)
  const defaultReason = parentDeal
    ? `Repeat-purchase episode (${validated.episodeKind}) from prior deal ${parentDeal.id}`
    : `Repeat-purchase episode (${validated.episodeKind}) for customer ${customerId}`;
  const evidenceRef = parentDeal ? `repeat-episode:${parentDeal.id}` : `repeat-episode:customer:${customerId}`;
  await deps.crmStore.linkCustomerLead({
    workspaceId: authed.workspaceId,
    customerId,
    leadId: newLeadState.lead.id,
    reason: validated.reason ?? defaultReason,
    evidenceRef,
    actorId: authed.userId,
  });

  const newDeal = await deps.crmStore.createDeal({
    workspaceId: authed.workspaceId,
    leadId: newLeadState.lead.id,
    customerId,
    productId: product?.id ?? null,
    pipelineId: pipeline.id,
    stageKey: initialStage.key,
    title: validated.title ?? leadDisplayName,
    expectedValueMinor: validated.expectedValueMinor ?? product?.priceMinor ?? 0,
    currency: validated.currency ?? product?.currency ?? parentDeal?.currency ?? 'VND',
    customFieldValues: validated.customFieldValues,
    actorId: authed.userId,
    reason: parentDeal
      ? `repeat-purchase episode (${validated.episodeKind}) from deal ${parentDeal.id}`
      : `repeat-purchase episode (${validated.episodeKind}) for customer ${customerId}`,
    branchId: effectiveBranchId,
    episodeKind: validated.episodeKind,
    parentDealId: parentDeal?.id ?? null,
    configVersion: profile.configVersion ?? 1,
  });

  return Object.freeze({
    customerId,
    parentDealId: parentDeal?.id ?? null,
    newLeadId: newLeadState.lead.id,
    newDeal,
    episodeKind: validated.episodeKind,
    priorDealPreserved: true,
    autoMerged: false,
  });
}
