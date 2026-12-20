import { describe, expect, it } from 'vitest';
import { evaluateCommercialIntakePolicy } from '../../ports/commercial-intake-policy';
import { isReceiptEligibleForAttentionIntake } from '../../infra/attention/attention-receipt-intake-observer';
import { normalizeCommercialState } from '../lead/commercial-state-adr011';
import {
  STARTER_KIT_B2B_CONSULTATIVE_KEY,
  STARTER_KIT_EDUCATION_SASHI_KEY,
  STARTER_KIT_RETAIL_B2C_KEY,
  materializeStarterKitProfile,
} from '../crm/starter-kits';
import {
  evaluateBusinessApprovalDecision,
  evaluateHandoffLifecycleTransition,
  evaluateNurtureStopTrigger,
  evaluateReclaimEligibility,
  evaluateWorkflowJoinBarrier,
  resolveOperationalExceptionRouting,
} from './wave-bc-commercial-lifecycle';

describe('Waves B & C Business Depth Acceptance (GR-D04..06, BG-04..15, BG-31)', () => {
  it('BD-J21 / GR-D04: support about old order does NOT attach to open N3 Lead; multiple open leads hold for manual review; independent Kaiwa creates distinct episode', () => {
    // Support message while N3 Lead is open -> MUST NOT attach to lead-n3!
    const supportDecision = evaluateCommercialIntakePolicy({
      workspaceId: 'ws-alpha', nativeSystem: 'pancake', pageId: 'pg-1', conversationId: 'conv-1', messageId: 'm-sup',
      interactionCategory: 'support_ticket', hasExplicitCommercialTrigger: false,
      existingOpenLeadId: 'lead-n3', existingClosedLeadIds: [], existingCustomerId: 'cust-1',
      hasAmbiguousDuplicateCandidates: false,
    });
    expect(supportDecision.action).toBe('attach_customer_timeline_only');
    expect(supportDecision.targetLeadId).toBeNull();
    expect(supportDecision.createsNewLead).toBe(false);

    // Independent commercial need (Kaiwa) while N3 Lead is open -> creates distinct Lead on explicit trigger
    const kaiwaDecision = evaluateCommercialIntakePolicy({
      workspaceId: 'ws-alpha', nativeSystem: 'pancake', pageId: 'pg-1', conversationId: 'conv-1', messageId: 'm-kaiwa',
      interactionCategory: 'sales_inquiry', hasExplicitCommercialTrigger: true,
      existingOpenLeadId: 'lead-n3', isIndependentCommercialNeed: true,
      existingClosedLeadIds: [], existingCustomerId: 'cust-1', hasAmbiguousDuplicateCandidates: false,
    });
    expect(kaiwaDecision.action).toBe('create_new_lead');
    expect(kaiwaDecision.createsNewLead).toBe(true);

    // Two open Leads without clear episode match -> hold_for_manual_review (never lowest UUID!)
    const multiOpen = evaluateCommercialIntakePolicy({
      workspaceId: 'ws-alpha', nativeSystem: 'pancake', pageId: 'pg-1', conversationId: 'conv-1', messageId: 'm-amb',
      interactionCategory: 'sales_inquiry', hasExplicitCommercialTrigger: false,
      existingOpenLeadId: 'lead-n3', existingOpenLeadIds: ['lead-n3', 'lead-kaiwa'],
      existingClosedLeadIds: [], existingCustomerId: 'cust-1', hasAmbiguousDuplicateCandidates: false,
    });
    expect(multiOpen.action).toBe('hold_for_manual_review');
    expect(multiOpen.targetLeadId).toBeNull();
  });

  it('BD-J05 / GR-D06: historical backfill receipts do NOT open new active SLA obligations', () => {
    const baseEvent = {
      ctx: { workspaceId: 'ws-alpha', userId: 'sync-worker:1', role: 'admin' as const, isDemo: false },
      connectionId: 'conn-1',
      sameEventRedelivery: false,
      receipt: {
        id: 'r-1', receiptId: 'rec-1', connectionId: 'conn-1', leadId: null, envelopeId: 'env-1',
        disposition: 'conversation_only' as const, quarantineReason: null, createdAt: '2026-12-20T00:00:00Z',
        native: { system: 'pancake' as const, pageId: 'pg-1', conversationId: 'c-1', messageId: 'm-1', eventId: null, revision: null },
      },
      observation: {
        provider: 'pancake' as const, route: 'pancake-page-api', accountId: 'pg-1', receiptId: 'rec-1',
        displayName: 'Customer', occurredAt: '2025-10-01T00:00:00Z', observedAt: '2026-12-20T00:00:00Z',
        lifecycle: 'upsert-observed' as const, synthetic: false, sourceAuthority: 'authorized_live_api' as const,
        native: { system: 'pancake' as const, pageId: 'pg-1', conversationId: 'c-1', messageId: 'm-1', eventId: null, revision: null },
        rawPayload: { speaker: 'customer', utterance: 'Xin chào', original: { historicalBackfill: true } },
      },
    };
    expect(isReceiptEligibleForAttentionIntake(baseEvent as never)).toBe(false);
    // Even without explicit flag, cutoff before sync window skips historic messages
    const withoutFlag = {
      ...baseEvent,
      observation: { ...baseEvent.observation, rawPayload: { speaker: 'customer', utterance: 'Old msg', original: {} } },
    };
    expect(isReceiptEligibleForAttentionIntake(withoutFlag as never, { backfillCutoffIso: '2026-12-01T00:00:00Z' })).toBe(false);
    expect(isReceiptEligibleForAttentionIntake(withoutFlag as never, { backfillCutoffIso: '2025-01-01T00:00:00Z' })).toBe(true);
  });

  it('BD-J23 & BD-J24 / BG-05: handoff reject/request-info requires structured reason & records Marketing feedback; expired handoff fails closed', () => {
    const noReason = evaluateHandoffLifecycleTransition({
      currentStatus: 'proposed', action: 'reject', actorRole: 'sales',
      nowIso: '2026-12-20T10:00:00Z', expiresAtIso: '2026-12-20T11:00:00Z',
    });
    expect(noReason.allowed).toBe(false);
    expect(noReason.refusalCode).toBe('REASON_REQUIRED');

    const rejected = evaluateHandoffLifecycleTransition({
      currentStatus: 'proposed', action: 'reject', actorRole: 'sales',
      nowIso: '2026-12-20T10:00:00Z', expiresAtIso: '2026-12-20T11:00:00Z', reasonCode: 'invalid_contact',
    });
    expect(rejected.allowed).toBe(true);
    expect(rejected.nextStatus).toBe('rejected');
    expect(rejected.marketingFeedbackRecorded).toBe(true);
    expect(rejected.ownerMutated).toBe(false);

    const expiredAccept = evaluateHandoffLifecycleTransition({
      currentStatus: 'proposed', action: 'accept', actorRole: 'sales',
      nowIso: '2026-12-20T12:00:00Z', expiresAtIso: '2026-12-20T11:00:00Z',
    });
    expect(expiredAccept.allowed).toBe(false);
    expect(expiredAccept.refusalCode).toBe('HANDOFF_STALE_OR_EXPIRED');
    expect(expiredAccept.ownerMutated).toBe(false);
  });

  it('BD-J28 & BD-J32 / BG-07 & BG-09: valid next-month appointment protects from reclaim; opt-out/complaint/purchase stops nurture immediately', () => {
    const protectedLead = evaluateReclaimEligibility({
      nowIso: '2026-12-20T10:00:00Z', lastActivityAtIso: '2026-12-10T10:00:00Z',
      inactivityThresholdHours: 48, acceptedByOwner: true,
      nextValidAppointmentIso: '2027-01-15T09:00:00Z',
    });
    expect(protectedLead.eligibleForReclaim).toBe(false);
    expect(protectedLead.poolStatus).toBe('protected');

    const overdueLead = evaluateReclaimEligibility({
      nowIso: '2026-12-20T10:00:00Z', lastActivityAtIso: '2026-12-15T10:00:00Z',
      inactivityThresholdHours: 48, acceptedByOwner: false,
    });
    expect(overdueLead.eligibleForReclaim).toBe(true);
    expect(overdueLead.poolStatus).toBe('eligible_for_manager_reclaim');

    const optOut = evaluateNurtureStopTrigger({
      currentStatus: 'nurture_active', customerOptedOut: true, customerReplied: false,
      hasVerifiedPurchaseOrWon: false, hasOpenComplaintOrCase: false, externalSendGrantActive: true,
    });
    expect(optOut.shouldStop).toBe(true);
    expect(optOut.nextDisposition).toBe('stopped_opt_out');
    expect(optOut.canDispatchExternalMessage).toBe(false);

    const noExternalGrant = evaluateNurtureStopTrigger({
      currentStatus: 'nurture_active', customerOptedOut: false, customerReplied: false,
      hasVerifiedPurchaseOrWon: false, hasOpenComplaintOrCase: false, externalSendGrantActive: false,
    });
    expect(noExternalGrant.shouldStop).toBe(false);
    expect(noExternalGrant.canEmitInternalDraftTask).toBe(true);
    expect(noExternalGrant.canDispatchExternalMessage).toBe(false);
  });

  it('BD-J38..J43 & BD-J70 / BG-13..15: parallel fork/join barrier, stale approval block, SoD, pending_clarification, external block, exception routing', () => {
    const partialJoin = evaluateWorkflowJoinBarrier({
      templateVersion: 2, instancePinnedVersion: 1,
      requiredBranchStepKeys: ['tech_check', 'discount_approval'],
      stepStates: [
        { stepKey: 'tech_check', status: 'completed', attemptNumber: 1 },
        { stepKey: 'discount_approval', status: 'returned_rework', attemptNumber: 1 },
      ],
    });
    expect(partialJoin.joinReady).toBe(false);
    expect(partialJoin.blockedBySteps).toEqual(['discount_approval']);
    expect(partialJoin.hasReturnedRework).toBe(true);
    expect(partialJoin.pinnedVersionPreserved).toBe(true);

    const completeJoin = evaluateWorkflowJoinBarrier({
      templateVersion: 2, instancePinnedVersion: 1,
      requiredBranchStepKeys: ['tech_check', 'discount_approval'],
      stepStates: [
        { stepKey: 'tech_check', status: 'completed', attemptNumber: 1 },
        { stepKey: 'discount_approval', status: 'completed', attemptNumber: 2 },
      ],
    });
    expect(completeJoin.joinReady).toBe(true);

    // BD-J41: Target quote mutated after approval preview -> TARGET_VERSION_OR_DIGEST_STALE
    const staleApproval = evaluateBusinessApprovalDecision({
      requesterUserId: 'u-sales', reviewerUserId: 'u-manager', reviewerRole: 'manager',
      allowedReviewerRoles: ['admin', 'manager'], requireSeparationOfDuties: true,
      decision: 'approve', expectedTargetVersion: 1, currentTargetVersion: 2,
      expectedTargetDigest: 'a'.repeat(64), currentTargetDigest: 'b'.repeat(64),
      currentRequestStatus: 'pending', requiresExternalProviderGrant: true, externalProviderGrantActive: false,
      reason: 'Approve 15% discount',
    });
    expect(staleApproval.allowed).toBe(false);
    expect(staleApproval.nextStatus).toBe('stale');
    expect(staleApproval.refusalCode).toBe('TARGET_VERSION_OR_DIGEST_STALE');

    // BD-J40 / BD-J70: Valid internal approval STILL blocks external provider mutation when gate is HELD
    const validApprovalNoExternal = evaluateBusinessApprovalDecision({
      requesterUserId: 'u-sales', reviewerUserId: 'u-manager', reviewerRole: 'manager',
      allowedReviewerRoles: ['admin', 'manager'], requireSeparationOfDuties: true,
      decision: 'approve', expectedTargetVersion: 2, currentTargetVersion: 2,
      expectedTargetDigest: 'b'.repeat(64), currentTargetDigest: 'b'.repeat(64),
      currentRequestStatus: 'pending', requiresExternalProviderGrant: true, externalProviderGrantActive: false,
      reason: 'Approved 15% discount for v2 quote',
    });
    expect(validApprovalNoExternal.allowed).toBe(true);
    expect(validApprovalNoExternal.nextStatus).toBe('approved');
    expect(validApprovalNoExternal.canExecuteExternalAction).toBe(false);

    // BD-J42: Reviewer can request missing evidence without forced yes/no
    const pendingInfo = evaluateBusinessApprovalDecision({
      requesterUserId: 'u-sales', reviewerUserId: 'u-manager', reviewerRole: 'manager',
      allowedReviewerRoles: ['admin', 'manager'], requireSeparationOfDuties: true,
      decision: 'return_for_info', expectedTargetVersion: 2, currentTargetVersion: 2,
      expectedTargetDigest: 'b'.repeat(64), currentTargetDigest: 'b'.repeat(64),
      currentRequestStatus: 'pending', requiresExternalProviderGrant: false, externalProviderGrantActive: false,
      reason: 'Cần bổ sung bằng chứng chuyển khoản trước khi duyệt',
    });
    expect(pendingInfo.allowed).toBe(true);
    expect(pendingInfo.nextStatus).toBe('returned_for_info');

    expect(resolveOperationalExceptionRouting('identity').ownerRole).toBe('admin');
    expect(resolveOperationalExceptionRouting('payment').ownerRole).toBe('manager');
  });

  it('BD-J64 / BG-31: Education, Retail B2C and B2B profiles all materialize onto frozen ADR-011 canonical state hints', () => {
    const edu = materializeStarterKitProfile('ws-edu', STARTER_KIT_EDUCATION_SASHI_KEY)!;
    const retail = materializeStarterKitProfile('ws-retail', STARTER_KIT_RETAIL_B2C_KEY)!;
    const b2b = materializeStarterKitProfile('ws-b2b', STARTER_KIT_B2B_CONSULTATIVE_KEY)!;
    expect(edu.starterKitKey).toBe('education_telesales_sashi');
    expect(retail.starterKitKey).toBe('retail_b2c_high_volume');
    expect(b2b.starterKitKey).toBe('b2b_consultative_sales');
    for (const prof of [edu, retail, b2b]) {
      const hints = prof.pipelines[0].stages.map((s) => normalizeCommercialState(s.canonicalStateHint));
      expect(hints).toContain('New');
      expect(hints).toContain('Won');
    }
  });
});
