/**
 * Shared TypeScript contracts for Waves A–E Business Governance, Commercial Depth,
 * Persistent Commercial Execution, and Post-Sale & Marketing Lifecycle APIs.
 * Every endpoint uses same-origin `/v1/...` with CSRF + session generation guard via `northStart.request`.
 */

export type BusinessApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'returned_for_info'
  | 'pending_clarification'
  | 'stale'
  | 'cancelled';

export interface BusinessApprovalItem {
  readonly id: string;
  readonly approvalKind: string;
  readonly targetEntityType: string;
  readonly targetEntityId: string;
  readonly targetEntityVersion: number;
  readonly requesterUserId: string;
  readonly status: BusinessApprovalStatus;
  readonly impactPreview: Readonly<Record<string, unknown>>;
  readonly reviewerUserId: string | null;
  readonly decidedAt: string | null;
  readonly decisionReason: string | null;
  readonly createdAt: string;
}

export type OperationalExceptionStatus = 'open' | 'info_requested' | 'deferred' | 'resolved';

export interface OperationalExceptionItem {
  readonly id: string;
  readonly sourceKind: string;
  readonly severity: 'info' | 'warning' | 'critical';
  readonly sourceEntityId: string;
  readonly summary: string;
  readonly status: OperationalExceptionStatus;
  readonly assignedOwnerRole: string;
  readonly cooldownUntil: string | null;
  readonly resolutionEventRef: string | null;
  readonly createdAt: string;
}

export interface HandoffLifecycleItem {
  readonly id: string;
  readonly leadId: string;
  readonly handoffId: string;
  readonly status: 'proposed' | 'accepted' | 'info_requested' | 'rejected' | 'returned' | 'expired' | 'reassigned';
  readonly reasonCode: string | null;
  readonly feedbackNote: string | null;
  readonly expiresAt: string | null;
  readonly actorUserId: string;
  readonly recordedAt: string;
}

export interface QualificationCandidateItem {
  readonly id: string;
  readonly sourceKind: 'conversation' | 'lead_form' | 'csv_import' | 'manual';
  readonly sourceRef: string;
  readonly customerId: string | null;
  readonly intentClass: 'sales_inquiry' | 'support' | 'order_follow_up' | 'repeat_inquiry' | 'spam' | 'unknown';
  readonly productCode: string | null;
  readonly missingRequiredFields?: readonly string[];
  readonly evidenceRefs: readonly string[];
  readonly confidence?: number | null;
  readonly proposalId?: string | null;
  readonly revisitAt?: string | null;
  readonly extractedFields?: Readonly<Record<string, unknown>>;
  readonly status:
    | 'pending_review'
    | 'confirmed_new_lead'
    | 'linked_existing_lead'
    | 'routed_support_case'
    | 'returned_for_info'
    | 'deferred_revisit'
    | 'rejected_unqualified';
  readonly dispositionReason: string | null;
  readonly promotedLeadId: string | null;
  readonly assignedTo: string | null;
  readonly createdAt: string;
}

export interface LeadPoolStateItem {
  readonly leadId: string;
  readonly poolStatus: 'assigned' | 'reminder_sent' | 'grace_period' | 'protected' | 'in_pool';
  readonly protectedUntil: string | null;
  readonly protectionReason: string | null;
  readonly reclaimDueAt: string | null;
  readonly updatedAt: string;
}

export interface LeadAssignmentHistoryItem {
  readonly id: string;
  readonly leadId: string;
  readonly previousOwner: string | null;
  readonly newOwner: string | null;
  readonly actionKind: 'assigned' | 'accepted' | 'reassigned' | 'returned_to_pool' | 'offboarding_transfer';
  readonly reason: string;
  readonly actorUserId: string;
  readonly recordedAt: string;
}

export interface LeadNurtureItem {
  readonly id: string;
  readonly leadId: string;
  readonly disposition:
    | 'delayed_demand'
    | 'revisit_scheduled'
    | 'nurture_active'
    | 'paused'
    | 'stopped_reply'
    | 'stopped_won'
    | 'stopped_complaint'
    | 'stopped_opt_out';
  readonly revisitAt: string | null;
  readonly frequencyCapPerWeek: number;
  readonly stopReason: string | null;
  readonly updatedAt: string;
}

export interface WorkflowTemplateItem {
  readonly id: string;
  readonly templateKey: string;
  readonly version: number;
  readonly displayName: string;
  readonly requiredBranchStepKeys: readonly string[];
  readonly active: boolean;
}

export interface WorkflowInstanceItem {
  readonly id: string;
  readonly templateKey: string;
  readonly pinnedVersion: number;
  readonly targetEntityType: string;
  readonly targetEntityId: string;
  readonly status: 'running' | 'paused' | 'waiting' | 'completed' | 'cancelled' | 'compensated';
  readonly requiredBranchStepKeys: readonly string[];
  readonly steps: readonly {
    readonly id: string;
    readonly stepKey: string;
    readonly attemptNumber: number;
    readonly status: 'pending' | 'completed' | 'returned_rework' | 'rejected' | 'cancelled';
  }[];
  readonly startedAt: string;
}

export interface ServiceCaseItem {
  readonly id: string;
  readonly customerId: string;
  readonly orderId: string | null;
  readonly title: string;
  readonly category: string;
  readonly severity: 'low' | 'normal' | 'high' | 'critical';
  readonly status: string;
  readonly ownerUserId: string | null;
  readonly responseSlaDueAt: string | null;
  readonly responseSlaSatisfiedAt: string | null;
  readonly resolutionSlaDueAt: string | null;
  readonly resolvedAt: string | null;
  readonly resolutionNote: string | null;
  readonly reopenCount: number;
  readonly createdAt: string;
}

export interface OnboardingPlanItem {
  readonly id: string;
  readonly customerId: string;
  readonly ownerUserId: string | null;
  readonly handoffStatus: 'pending_ack' | 'rejected' | 'accepted' | 'in_progress' | 'completed' | 'blocked';
  readonly rejectionReason: string | null;
  readonly dueAt: string | null;
  readonly steps: readonly {
    readonly id: string;
    readonly stepOrder: number;
    readonly title: string;
    readonly status: 'pending' | 'in_progress' | 'completed' | 'blocked';
    readonly evidenceRef: string | null;
  }[];
}

export interface RetentionScheduleItem {
  readonly id: string;
  readonly customerId: string;
  readonly renewalDueAt: string;
  readonly healthStatus: 'healthy' | 'watch' | 'at_risk' | 'unknown';
  readonly suppressedReason: string | null;
}

export interface CustomerConsentItem {
  readonly id: string;
  readonly customerId: string;
  readonly channel: string;
  readonly purpose: string;
  readonly status: 'granted' | 'opted_out' | 'unknown';
  readonly reason: string;
  readonly evidenceRef: string | null;
  readonly recordedBy: string;
  readonly recordedAt: string;
}

export interface WorkspaceResourceScopeItem {
  readonly id: string;
  readonly userId: string;
  readonly resourceKind: 'page' | 'branch' | 'team' | 'ad_account';
  readonly resourceId: string;
  readonly scopeRole: 'operator' | 'lead_owner' | 'supervisor';
  readonly active: boolean;
  readonly grantedAt: string;
}

export interface OffboardingPreviewResponse {
  readonly targetUserId: string;
  readonly openOwnedLeadsCount: number;
  readonly openWorkItemsCount: number;
  readonly activeConversationAssignmentsCount: number;
  readonly activeResourceAssignmentsCount: number;
  readonly historicWonLeadsCount: number;
  readonly historicAuditPreserved: true;
}

export interface ScopedForecastResponse {
  readonly mixedCurrencySummed: false;
  readonly byCurrency: readonly {
    readonly currency: string;
    readonly eligibleDealsCount: number;
    readonly excludedDealsCount: number;
    readonly unweightedExpectedMinor: number;
    readonly weightedForecastMinor: number;
  }[];
}

export interface RevenuePeriodsComparisonResponse {
  readonly workspaceId: string;
  readonly asOfIso: string;
  readonly mixedCurrencySummed: false;
  readonly disclosure: string;
  readonly byCurrency: Readonly<Record<string, {
    readonly currency: string;
    readonly directOrdersWithoutLeadCount: number;
    readonly orderCohortByMonthMinor: Readonly<Record<string, number>>;
    readonly verifiedCashByMonthMinor: Readonly<Record<string, number>>;
    readonly unverifiedClaimedTotalMinor: number;
    readonly netVerifiedAsOfMinor: number;
  }>>;
}

export interface PricingEvaluationResponse {
  readonly baseSubtotalMinor: number;
  readonly appliedPromotions: readonly string[];
  readonly excludedPromotions?: ReadonlyArray<{ readonly policyCode: string; readonly reason: string }>;
  readonly totalDiscountPct: number;
  readonly finalTotalMinor: number;
  readonly currency: string;
  readonly requiresManagerApproval: boolean;
  readonly pricingAuthority: 'OFFICIAL_CATALOG_SNAPSHOT';
}

export interface MarketingInitiativeItem {
  readonly id: string;
  readonly code: string;
  readonly displayName: string;
  readonly goalDescription: string | null;
  readonly budgetMinor: number | null;
  readonly currency: string | null;
  readonly linkedCampaignRefs: readonly string[];
  readonly status: string;
}

export interface OptimizationExperimentItem {
  readonly id: string;
  readonly provider: string;
  readonly targetEntityRef: string;
  readonly hypothesis: string;
  readonly decision: 'accepted_manual_applied' | 'rejected' | 'held';
  readonly evaluationCaveats: string | null;
  readonly createdAt: string;
}
