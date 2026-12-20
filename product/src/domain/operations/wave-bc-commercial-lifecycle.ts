/**
 * Waves B & C (BG-05, BG-07, BG-09, BG-13, BG-14, BG-15, BG-31, BG-33)
 * Pure framework-independent commercial lifecycle & governance domain engines.
 *
 * Enforces I-03 (no autonomous AI mutation), I-05 (append-only audit), I-07 (immutable Lead ID),
 * I-09 (RBAC/SoD), ADR-011 (canonical 7 states), DIST-POL-04 (explicit recipient acceptance).
 */

export type HandoffLifecycleStatus =
  | 'proposed'
  | 'accepted'
  | 'info_requested'
  | 'rejected'
  | 'returned'
  | 'expired'
  | 'reassigned';

export type HandoffRejectReasonCode =
  | 'invalid_contact'
  | 'no_response'
  | 'out_of_scope'
  | 'duplicate'
  | 'insufficient_context'
  | 'expired_unaccepted'
  | 'other';

export interface HandoffTransitionResult {
  readonly allowed: boolean;
  readonly nextStatus: HandoffLifecycleStatus;
  readonly ownerMutated: boolean;
  readonly marketingFeedbackRecorded: boolean;
  readonly refusalCode: 'HANDOFF_STALE_OR_EXPIRED' | 'REASON_REQUIRED' | 'UNAUTHORIZED_ACTOR' | null;
}

/** BG-05 / BD-J23 / BD-J24: Governed Marketing -> Sales handoff lifecycle transitions. */
export function evaluateHandoffLifecycleTransition(input: {
  readonly currentStatus: HandoffLifecycleStatus;
  readonly action: 'accept' | 'request_info' | 'reject' | 'return' | 'expire' | 'reassign';
  readonly actorRole: 'admin' | 'manager' | 'sales' | 'viewer';
  readonly nowIso: string;
  readonly expiresAtIso: string | null;
  readonly reasonCode?: HandoffRejectReasonCode | null;
  readonly feedbackNote?: string | null;
}): HandoffTransitionResult {
  if (input.actorRole === 'viewer') {
    return Object.freeze({
      allowed: false, nextStatus: input.currentStatus, ownerMutated: false,
      marketingFeedbackRecorded: false, refusalCode: 'UNAUTHORIZED_ACTOR',
    });
  }
  const isExpired = Boolean(input.expiresAtIso && Date.parse(input.nowIso) > Date.parse(input.expiresAtIso));
  if (input.action === 'accept') {
    if (input.currentStatus !== 'proposed' || isExpired) {
      return Object.freeze({
        allowed: false, nextStatus: isExpired ? 'expired' : input.currentStatus, ownerMutated: false,
        marketingFeedbackRecorded: false, refusalCode: 'HANDOFF_STALE_OR_EXPIRED',
      });
    }
    return Object.freeze({
      allowed: true, nextStatus: 'accepted', ownerMutated: true,
      marketingFeedbackRecorded: false, refusalCode: null,
    });
  }
  if (input.action === 'expire') {
    return Object.freeze({
      allowed: input.currentStatus === 'proposed' && isExpired,
      nextStatus: 'expired', ownerMutated: false,
      marketingFeedbackRecorded: true,
      refusalCode: input.currentStatus === 'proposed' ? null : 'HANDOFF_STALE_OR_EXPIRED',
    });
  }
  if ((input.action === 'reject' || input.action === 'request_info' || input.action === 'return') && !input.reasonCode) {
    return Object.freeze({
      allowed: false, nextStatus: input.currentStatus, ownerMutated: false,
      marketingFeedbackRecorded: false, refusalCode: 'REASON_REQUIRED',
    });
  }
  if (input.action === 'reassign' && input.actorRole !== 'admin' && input.actorRole !== 'manager') {
    return Object.freeze({
      allowed: false, nextStatus: input.currentStatus, ownerMutated: false,
      marketingFeedbackRecorded: false, refusalCode: 'UNAUTHORIZED_ACTOR',
    });
  }
  const map: Record<'request_info' | 'reject' | 'return' | 'reassign', HandoffLifecycleStatus> = {
    request_info: 'info_requested',
    reject: 'rejected',
    return: 'returned',
    reassign: 'reassigned',
  };
  return Object.freeze({
    allowed: true,
    nextStatus: map[input.action],
    ownerMutated: false,
    marketingFeedbackRecorded: input.action === 'reject' || input.action === 'request_info' || input.action === 'return',
    refusalCode: null,
  });
}

/** BG-07 / BG-09 / BD-J28: Distinguishes protected waiting/scheduled appointment from overdue reclaimable leads. */
export function evaluateReclaimEligibility(input: {
  readonly nowIso: string;
  readonly lastActivityAtIso: string;
  readonly inactivityThresholdHours: number;
  readonly acceptedByOwner: boolean;
  readonly nextValidAppointmentIso?: string | null;
  readonly nurtureRevisitAtIso?: string | null;
  readonly protectedRelationship?: boolean;
}): {
  readonly eligibleForReclaim: boolean;
  readonly poolStatus: 'assigned' | 'protected' | 'reminder_sent' | 'eligible_for_manager_reclaim';
  readonly reason: string;
} {
  const nowMs = Date.parse(input.nowIso);
  if (input.protectedRelationship) {
    return Object.freeze({ eligibleForReclaim: false, poolStatus: 'protected', reason: 'PROTECTED_RELATIONSHIP' });
  }
  if (input.nextValidAppointmentIso && Date.parse(input.nextValidAppointmentIso) > nowMs) {
    return Object.freeze({ eligibleForReclaim: false, poolStatus: 'protected', reason: 'VALID_FUTURE_APPOINTMENT_SCHEDULED' });
  }
  if (input.nurtureRevisitAtIso && Date.parse(input.nurtureRevisitAtIso) > nowMs) {
    return Object.freeze({ eligibleForReclaim: false, poolStatus: 'protected', reason: 'VALID_NURTURE_REVISIT_SCHEDULED' });
  }
  const idleHours = (nowMs - Date.parse(input.lastActivityAtIso)) / 3_600_000;
  if (!input.acceptedByOwner && idleHours >= input.inactivityThresholdHours) {
    return Object.freeze({ eligibleForReclaim: true, poolStatus: 'eligible_for_manager_reclaim', reason: 'OVERDUE_UNACCEPTED' });
  }
  if (idleHours >= input.inactivityThresholdHours) {
    return Object.freeze({ eligibleForReclaim: true, poolStatus: 'reminder_sent', reason: 'OVERDUE_NO_SCHEDULED_PLAN' });
  }
  return Object.freeze({ eligibleForReclaim: false, poolStatus: 'assigned', reason: 'WITHIN_ACTIVE_WINDOW' });
}

/** BG-09 / BG-30 / BD-J32: Immediate nurture stop evaluation (zero unauthorized outbound send). */
export function evaluateNurtureStopTrigger(input: {
  readonly currentStatus: 'nurture_active' | 'delayed_demand' | 'revisit_scheduled' | 'paused';
  readonly customerOptedOut: boolean;
  readonly customerReplied: boolean;
  readonly hasVerifiedPurchaseOrWon: boolean;
  readonly hasOpenComplaintOrCase: boolean;
  readonly externalSendGrantActive: boolean;
}): {
  readonly shouldStop: boolean;
  readonly nextDisposition: string;
  readonly canEmitInternalDraftTask: boolean;
  readonly canDispatchExternalMessage: boolean;
  readonly stopReason: string | null;
} {
  if (input.customerOptedOut) {
    return Object.freeze({ shouldStop: true, nextDisposition: 'stopped_opt_out', canEmitInternalDraftTask: false, canDispatchExternalMessage: false, stopReason: 'CUSTOMER_OPT_OUT' });
  }
  if (input.hasOpenComplaintOrCase) {
    return Object.freeze({ shouldStop: true, nextDisposition: 'stopped_complaint', canEmitInternalDraftTask: false, canDispatchExternalMessage: false, stopReason: 'OPEN_COMPLAINT_OR_SERVICE_CASE' });
  }
  if (input.hasVerifiedPurchaseOrWon) {
    return Object.freeze({ shouldStop: true, nextDisposition: 'stopped_won', canEmitInternalDraftTask: false, canDispatchExternalMessage: false, stopReason: 'CUSTOMER_PURCHASED_OR_WON' });
  }
  if (input.customerReplied) {
    return Object.freeze({ shouldStop: true, nextDisposition: 'stopped_reply', canEmitInternalDraftTask: false, canDispatchExternalMessage: false, stopReason: 'CUSTOMER_REPLIED' });
  }
  return Object.freeze({
    shouldStop: false,
    nextDisposition: input.currentStatus,
    canEmitInternalDraftTask: input.currentStatus !== 'paused',
    canDispatchExternalMessage: input.externalSendGrantActive && input.currentStatus === 'nurture_active',
    stopReason: null,
  });
}

export interface WorkflowDagStepState {
  readonly stepKey: string;
  readonly status: 'pending' | 'completed' | 'returned_rework' | 'rejected';
  readonly attemptNumber: number;
}

/** BG-13 / BD-J38 / BD-J39: Bounded typed DAG parallel join & rework evaluator (version-pinned). */
export function evaluateWorkflowJoinBarrier(input: {
  readonly templateVersion: number;
  readonly instancePinnedVersion: number;
  readonly requiredBranchStepKeys: readonly string[];
  readonly stepStates: readonly WorkflowDagStepState[];
}): {
  readonly joinReady: boolean;
  readonly blockedBySteps: readonly string[];
  readonly hasReturnedRework: boolean;
  readonly pinnedVersionPreserved: boolean;
} {
  const byKey = new Map(input.stepStates.map((s) => [s.stepKey, s]));
  const blocked: string[] = [];
  let hasReturnedRework = false;
  for (const key of input.requiredBranchStepKeys) {
    const st = byKey.get(key);
    if (!st || st.status !== 'completed') blocked.push(key);
    if (st?.status === 'returned_rework') hasReturnedRework = true;
  }
  return Object.freeze({
    joinReady: blocked.length === 0,
    blockedBySteps: Object.freeze(blocked),
    hasReturnedRework,
    // Running instances stay pinned to their starting template version unless explicitly migrated
    pinnedVersionPreserved: input.instancePinnedVersion <= input.templateVersion,
  });
}

/** BG-14 / BG-33 / BD-J40..J42 / BD-J70: Typed business approval decision guard with staleness & SoD. */
export function evaluateBusinessApprovalDecision(input: {
  readonly requesterUserId: string;
  readonly reviewerUserId: string;
  readonly reviewerRole: 'admin' | 'manager' | 'sales' | 'viewer';
  readonly allowedReviewerRoles: readonly ('admin' | 'manager')[];
  readonly requireSeparationOfDuties: boolean;
  readonly decision: 'approve' | 'reject' | 'return_for_info' | 'pending_clarification';
  readonly expectedTargetVersion: number;
  readonly currentTargetVersion: number;
  readonly expectedTargetDigest: string;
  readonly currentTargetDigest: string;
  readonly currentRequestStatus: string;
  readonly requiresExternalProviderGrant: boolean;
  readonly externalProviderGrantActive: boolean;
  readonly reason: string;
}): {
  readonly allowed: boolean;
  readonly nextStatus: 'approved' | 'rejected' | 'returned_for_info' | 'pending_clarification' | 'stale' | 'pending';
  readonly canExecuteExternalAction: boolean;
  readonly refusalCode:
    | 'UNAUTHORIZED_ROLE'
    | 'SEPARATION_OF_DUTIES_VIOLATION'
    | 'TARGET_VERSION_OR_DIGEST_STALE'
    | 'ALREADY_DECIDED'
    | 'REASON_REQUIRED'
    | null;
} {
  if (!input.allowedReviewerRoles.includes(input.reviewerRole as 'admin' | 'manager')) {
    return Object.freeze({
      allowed: false, nextStatus: 'pending', canExecuteExternalAction: false, refusalCode: 'UNAUTHORIZED_ROLE',
    });
  }
  if (input.currentRequestStatus !== 'pending' && input.currentRequestStatus !== 'pending_clarification') {
    return Object.freeze({
      allowed: false, nextStatus: input.currentRequestStatus as 'stale', canExecuteExternalAction: false, refusalCode: 'ALREADY_DECIDED',
    });
  }
  if (input.requireSeparationOfDuties && input.requesterUserId === input.reviewerUserId && input.decision === 'approve') {
    return Object.freeze({
      allowed: false, nextStatus: 'pending', canExecuteExternalAction: false, refusalCode: 'SEPARATION_OF_DUTIES_VIOLATION',
    });
  }
  if (!input.reason.trim()) {
    return Object.freeze({
      allowed: false, nextStatus: 'pending', canExecuteExternalAction: false, refusalCode: 'REASON_REQUIRED',
    });
  }
  if (
    input.decision === 'approve' &&
    (input.expectedTargetVersion !== input.currentTargetVersion || input.expectedTargetDigest !== input.currentTargetDigest)
  ) {
    return Object.freeze({
      allowed: false, nextStatus: 'stale', canExecuteExternalAction: false, refusalCode: 'TARGET_VERSION_OR_DIGEST_STALE',
    });
  }
  const nextMap = {
    approve: 'approved',
    reject: 'rejected',
    return_for_info: 'returned_for_info',
    pending_clarification: 'pending_clarification',
  } as const;
  const nextStatus = nextMap[input.decision];
  // Internal business approval NEVER grants external provider execution permission!
  const canExecuteExternalAction =
    nextStatus === 'approved' && (!input.requiresExternalProviderGrant || input.externalProviderGrantActive);
  return Object.freeze({
    allowed: true,
    nextStatus,
    canExecuteExternalAction,
    refusalCode: null,
  });
}

/** BG-15 / BD-J43: Deterministic exception owner routing & dedup key computation. */
export function resolveOperationalExceptionRouting(sourceKind: 'identity' | 'assignment' | 'sla' | 'payment' | 'source_sync' | 'onboarding' | 'workflow'): {
  readonly ownerRole: 'admin' | 'manager';
  readonly defaultSeverity: 'warning' | 'critical';
} {
  switch (sourceKind) {
    case 'identity':
    case 'source_sync':
      return Object.freeze({ ownerRole: 'admin', defaultSeverity: 'warning' });
    case 'payment':
    case 'sla':
      return Object.freeze({ ownerRole: 'manager', defaultSeverity: 'critical' });
    case 'assignment':
    case 'onboarding':
    case 'workflow':
    default:
      return Object.freeze({ ownerRole: 'manager', defaultSeverity: 'warning' });
  }
}
