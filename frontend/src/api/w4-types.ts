/** Wave 4 API contracts: AI Sales Copilot, Operations Center (Distribution, Attention SLA, Automation), and Revenue Intelligence. */

import type {
  CopilotGenerationMode,
  CopilotModelTelemetry,
  CopilotProfileFamily,
} from './ai-automation-types';

export type {
  AutomationGovernedActionRecord,
  AutomationGovernedActionStatus,
  AutomationGovernedActionsListResponse,
  AutomationSyncCompletedResponse,
  CopilotCorrectionListResponse,
  CopilotCorrectionRecord,
  CopilotGenerationMode,
  CopilotModelTelemetry,
  CopilotProfileFamily,
} from './ai-automation-types';

export type EpistemicStatus = 'Confirmed' | 'Inferred' | 'Unknown';

export type CopilotNeedField =
  | 'courseInterest'
  | 'levelSignal'
  | 'schedulePreference'
  | 'goalSignal'
  | 'phoneMentioned';

export type CopilotObjectionKind = 'tuition' | 'schedule' | 'distance_or_online';

export type CopilotNextBestActionCode =
  | 'BOOK_LEVEL_TEST'
  | 'SEND_TUITION_AND_SCHEDULE'
  | 'FOLLOW_UP_DEPOSIT'
  | 'CLARIFY_NEEDS'
  | 'ESCALATE_UNANSWERED_SLA';

export type CopilotDraftStatus =
  | 'DRAFT_AVAILABLE'
  | 'NO_SUPPORTED_KNOWLEDGE'
  | 'INSUFFICIENT_CONTEXT';

export interface CopilotExtractedNeed {
  readonly field: CopilotNeedField;
  readonly value: string | null;
  readonly evidenceTier: EpistemicStatus;
  readonly receiptId: string | null;
  readonly excerpt: string | null;
}

export interface CopilotObjection {
  readonly kind: CopilotObjectionKind;
  readonly evidenceTier: Exclude<EpistemicStatus, 'Unknown'>;
  readonly receiptId: string | null;
  readonly excerpt: string;
}

export interface CopilotSuggestedQualification {
  readonly advisoryOnly: true;
  readonly fields: {
    readonly current_level: string | null;
    readonly target_course: string | null;
    readonly learning_goal: string | null;
    readonly preferred_schedule: string | null;
  };
}

export interface CopilotNextBestAction {
  readonly actionCode: CopilotNextBestActionCode;
  readonly label: string;
  readonly rationale: string;
}

export interface CopilotKnowledgeSource {
  readonly documentId: string;
  readonly revisionNumber: number;
  readonly title: string;
  readonly excerpt: string;
  readonly href: string;
}

export interface CopilotSpeakerBreakdown {
  readonly customer: number;
  readonly staff: number;
  readonly unknown: number;
  readonly total: number;
}

export interface CopilotAnalysisResponse {
  readonly mode: 'CONVERSATION_ANALYSIS' | 'LEAD_ANALYSIS';
  readonly profileFamily?: CopilotProfileFamily;
  readonly generationMode?: CopilotGenerationMode;
  readonly subject: Readonly<Record<string, string | null>>;
  readonly summary: string;
  readonly speakerBreakdown: CopilotSpeakerBreakdown;
  readonly latestCustomerInquiry: string | null;
  readonly extractedNeeds: readonly CopilotExtractedNeed[];
  readonly objections: readonly CopilotObjection[];
  readonly suggestedQualification: CopilotSuggestedQualification;
  readonly nextBestAction: CopilotNextBestAction;
  readonly draftStatus: CopilotDraftStatus;
  readonly replyDraft: string | null;
  readonly handoffBrief: string;
  readonly sources: readonly CopilotKnowledgeSource[];
  readonly modelTelemetry?: CopilotModelTelemetry | null;
  readonly modelFallbackCode?: string | null;
  readonly review: 'REQUIRES_HUMAN_REVIEW';
  readonly autoSendForbidden: true;
  readonly completeness: 'UNKNOWN';
}

export interface DistributionProposalView {
  readonly proposalId: string;
  readonly workspaceId: string;
  readonly leadId: string;
  readonly proposedRecipientUserId: string;
  readonly proposedByActorId: string;
  readonly policyId: string;
  readonly policyRevision: number;
  readonly status: 'proposed' | 'expired' | 'stale' | string;
  readonly statusReason: string | null;
  readonly visibilityState: 'active' | 'expired' | 'stale' | 'unknown' | string;
  readonly isExpiredAsOfRead: boolean;
  readonly isStale: boolean;
  readonly staleReasons: readonly string[];
  readonly requiresRecipientAcceptance: true;
  readonly ownershipMutated: false;
  readonly leadStateMutated: false;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly resolvedAt: string | null;
  readonly capacity?: {
    readonly scope: string;
    readonly bucketKey: string;
    readonly dayKey: string;
    readonly reservedCount: number | null;
    readonly capacityLimit: number | null;
    readonly remainingCapacity: number | null;
    readonly status: 'known' | 'UNKNOWN';
  };
  readonly fairnessDisclosure?: {
    readonly strategy: string;
    readonly selectedUserId: string;
    readonly disclosureStatus: 'known' | 'UNKNOWN';
  };
}

export interface DistributionProposalListResponse {
  readonly asOf: string;
  readonly scope: 'workspace' | 'recipient';
  readonly items: readonly DistributionProposalView[];
  readonly hasMore: boolean;
  readonly nextAfter?: string;
}

export interface LocalTimeInterval {
  readonly startMinute: number;
  readonly endMinute: number;
}

export interface AttentionSlaPolicySnapshot {
  readonly snapshotId: string;
  readonly policyId: string;
  readonly workspaceId: string;
  readonly policyRevision: number;
  readonly enabled: boolean;
  readonly clockMode: 'workspace_working_time' | 'assignee_working_time' | 'elapsed';
  readonly revisionStrategy: 'freeze_snapshot' | 'recompute_in_place' | 'conflict_manual_review';
  readonly dstAmbiguityPolicy: 'reject_unknown' | 'earlier_instant' | 'later_instant';
  readonly archivePolicy: 'lifecycle_only';
  readonly nextResponseMode: 'none' | 'after_each_human_reply' | 'once_per_cycle';
  readonly firstResponseTargetSeconds: number;
  readonly nextResponseTargetSeconds: number | null;
  readonly breachWarningRatioPercent: number;
  readonly ianaTimezone: string;
  readonly weeklySchedule: Readonly<Record<string, readonly LocalTimeInterval[]>>;
  readonly holidayOverrides: ReadonlyArray<{ readonly date: string; readonly intervals: readonly LocalTimeInterval[] }>;
}

export interface AttentionPolicyResponse {
  readonly active: AttentionSlaPolicySnapshot | null;
  readonly ownerPolicyStatus: 'CONFIGURED' | 'UNCONFIGURED_UNKNOWN';
}

export interface AttentionObligationSummaryItem {
  readonly obligationId: string;
  readonly revision: number;
  readonly lifecycleState: string;
  readonly effectiveLifecycleState?: string;
  readonly deadlineStatus: string;
  readonly dueAt: string | null;
  readonly deadlineUnknownReason?: string | null;
  readonly leadScope?: { readonly effectiveLeadId?: string | null };
  readonly conversationRef: {
    readonly sourceSystem: string;
    readonly nativeConversationId: string;
    readonly pageId: string | null;
  };
  readonly completeness?: string;
  readonly verification?: string;
  readonly customerDisplayName?: string | null;
  readonly pageName?: string | null;
  readonly nativeChannel?: string | null;
  readonly assigneeName?: string | null;
  readonly waitingMinutes?: number | null;
}

export type BoundedAutomationRuleKey =
  | 'UNASSIGNED_LEAD_ALERT'
  | 'UNACCEPTED_HANDOFF_REMINDER'
  | 'OVERDUE_WORKITEM_ESCALATION'
  | 'ATTENTION_SLA_BREACH_ESCALATION'
  | 'SYNC_SCHEDULE_DEGRADED_ALERT';

export type AutomationSeverity = 'info' | 'warning' | 'critical';

export type AutomationTargetEntityType =
  | 'lead'
  | 'handoff'
  | 'work_item'
  | 'attention_obligation'
  | 'sync_schedule';

export interface AutomationRuleConfig {
  readonly id: string | null;
  readonly workspaceId?: string;
  readonly ruleKey: BoundedAutomationRuleKey;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly thresholdMinutes: number;
  readonly severity: AutomationSeverity;
  readonly isCustomized?: boolean;
  readonly updatedBy?: string | null;
  readonly updatedAt?: string | null;
}

export interface AutomationRulePatch {
  readonly ruleKey: BoundedAutomationRuleKey;
  readonly enabled: boolean;
  readonly thresholdMinutes: number;
  readonly severity: AutomationSeverity;
}

export interface AutomationRulesResponse {
  readonly workspaceId: string;
  readonly killSwitchActive: boolean;
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
  readonly rules: readonly AutomationRuleConfig[];
}

export interface AutomationRulesUpdatePayload {
  readonly killSwitchActive?: boolean;
  readonly rules?: readonly AutomationRulePatch[];
}

export interface AutomationFinding {
  readonly id: string;
  readonly runId: string;
  readonly workspaceId: string;
  readonly ruleKey: BoundedAutomationRuleKey;
  readonly targetEntityType: AutomationTargetEntityType;
  readonly targetEntityId: string;
  readonly dedupKey: string;
  readonly severity: AutomationSeverity;
  readonly summary: string;
  readonly recommendedAction: string;
  readonly createdAt: string;
}

export interface AutomationDryRunImpact {
  readonly matchedLeadsCount: number;
  readonly existingOpenWorkItemsCount: number;
  readonly newActionableFindingsCount: number;
  readonly sideEffectsCount: 0;
  readonly sideEffectsBlocked: true;
}

export interface AutomationRunRecord {
  readonly runId: string;
  readonly workspaceId: string;
  readonly triggeredBy: string;
  readonly dryRun: boolean;
  readonly killSwitchActive: boolean;
  readonly evaluatedRules: number;
  readonly findingsCount: number;
  readonly startedAt: string;
  readonly dryRunImpact?: AutomationDryRunImpact;
  readonly completedAt: string;
  readonly findings: readonly AutomationFinding[];
}

export interface AutomationRunsListResponse {
  readonly items: readonly AutomationRunRecord[];
  readonly limit: number;
}

export type RevenueOrderSourceSystem = 'native_crm' | 'pancake_pos' | 'external_crm';
export type RevenuePaymentEntryKind = 'payment' | 'refund';
export type RevenuePaymentMethod = 'bank_transfer' | 'cash' | 'card' | 'cod' | 'other';
export type RevenuePaymentVerificationStatus = 'claimed' | 'corroborated' | 'disputed';
export type RevenueVerifiedStatus = 'CORROBORATED' | 'UNKNOWN';
export type RevenueRoasStatus = 'COMPUTED' | 'UNKNOWN';
export type RevenueCompleteness = 'COMPLETE' | 'PARTIAL' | 'UNKNOWN';

export interface CurrencyRevenueTotal {
  readonly currency: string;
  readonly grossOrdersMinor: number;
  readonly claimedPaymentsMinor: number;
  readonly verifiedRevenueMinor: number;
  readonly refundedMinor: number;
  readonly corroboratedOrdersCount: number;
  readonly uncorroboratedOrdersCount: number;
}

export interface AcquisitionToRevenueRow {
  readonly channel: string;
  readonly leads: number;
  readonly deals: number;
  readonly wonDeals: number;
  readonly corroboratedOrders: number;
  readonly lastTouchVerifiedByCurrency: Readonly<Record<string, number>>;
  readonly firstTouchVerifiedByCurrency: Readonly<Record<string, number>>;
  readonly adSpendByCurrency: Readonly<Record<string, number>>;
  readonly roasStatus: RevenueRoasStatus;
}

export interface FunnelLeakageReport {
  readonly totalLeads: number;
  readonly unassignedLeads: number;
  readonly leadsWithDeal: number;
  readonly dealsWon: number;
  readonly ordersCreated: number;
  readonly ordersCorroborated: number;
  readonly conversionLeadToOrderPct: number | null;
  readonly conversionOrderToVerifiedPct: number | null;
}

export interface StatusOccurrenceRow {
  readonly stageKey: string;
  readonly distinctLeads: number;
  readonly totalTransitions: number;
  readonly currentlyInStage: number;
}

export interface RevenueIntelligenceDisclosures {
  readonly completeness: RevenueCompleteness;
  readonly revenueRule: 'ONLY_CORROBORATED_PAYMENTS_MINUS_REFUNDS' | string;
  readonly mixedCurrencySummed: false;
}

export interface RevenueIntelligenceResponse {
  readonly window: '7d' | '30d' | 'all';
  readonly modelVersion: string;
  readonly attributionWindowDays: number;
  readonly generatedAt: string;
  readonly currencyTotals: readonly CurrencyRevenueTotal[];
  readonly acquisitionToRevenue: readonly AcquisitionToRevenueRow[];
  readonly funnelLeakage: FunnelLeakageReport;
  readonly statusOccurrence: readonly StatusOccurrenceRow[];
  readonly disclosures: RevenueIntelligenceDisclosures;
}

export interface RevenueAttributionRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly orderId: string;
  readonly leadId: string;
  readonly modelVersion: string;
  readonly lastQualifyingChannel: string;
  readonly firstTouchChannel: string;
  readonly campaignRef: string | null;
  readonly windowDays: number;
  readonly corroboratedRevenueMinor: number;
  readonly currency: string;
  readonly status: 'attributed' | 'unknown';
  readonly unknownReason: string | null;
  readonly computedAt: string;
}

export interface RevenuePaymentRecord {
  readonly id: string;
  readonly workspaceId?: string;
  readonly orderId: string;
  readonly entryKind: RevenuePaymentEntryKind;
  readonly amountMinor: number;
  readonly currency: string;
  readonly paymentMethod: RevenuePaymentMethod;
  readonly verificationStatus: RevenuePaymentVerificationStatus;
  readonly evidenceRef: string;
  readonly recordedBy?: string;
  readonly verifiedBy?: string | null;
  readonly verifiedAt?: string | null;
  readonly occurredAt?: string | null;
  readonly version?: number;
  readonly createdAt?: string;
}

export interface RevenueOrderRecord {
  readonly id: string;
  readonly workspaceId?: string;
  readonly leadId: string;
  readonly dealId?: string | null;
  readonly customerId?: string | null;
  readonly externalOrderRef?: string | null;
  readonly sourceSystem: RevenueOrderSourceSystem | string;
  readonly orderStatus?: string;
  readonly grossAmountMinor: number;
  readonly currency: string;
  readonly notes?: string | null;
  readonly claimedNetMinor?: number;
  readonly verifiedRevenueMinor?: number;
  readonly verifiedRevenueStatus?: RevenueVerifiedStatus;
  readonly unknownReason?: string | null;
  readonly payments: readonly RevenuePaymentRecord[];
  readonly latestAttribution?: RevenueAttributionRecord | null;
  readonly createdBy?: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export function formatMoneyMinor(minor: number | null | undefined, currency = 'VND'): string {
  if (typeof minor !== 'number' || !Number.isFinite(minor)) return 'UNKNOWN';
  const normalizedCurrency = currency.trim().toUpperCase() || 'VND';
  const zeroDecimal = normalizedCurrency === 'VND' || normalizedCurrency === 'JPY' || normalizedCurrency === 'KRW';
  const major = zeroDecimal ? minor : minor / 100;
  try {
    return new Intl.NumberFormat('vi-VN', {
      style: 'currency',
      currency: normalizedCurrency,
      maximumFractionDigits: zeroDecimal ? 0 : 2,
    }).format(major);
  } catch {
    return `${new Intl.NumberFormat('vi-VN').format(major)} ${normalizedCurrency}`;
  }
}

export function formatCurrencyRecord(record: Readonly<Record<string, number>> | null | undefined): string {
  if (!record) return 'UNKNOWN';
  const entries = Object.entries(record)
    .filter(([, amount]) => typeof amount === 'number' && Number.isFinite(amount) && amount !== 0)
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return 'UNKNOWN';
  return entries.map(([currency, amount]) => formatMoneyMinor(amount, currency)).join(' · ');
}

export function formatChannelRoas(row: Pick<AcquisitionToRevenueRow, 'roasStatus' | 'lastTouchVerifiedByCurrency' | 'adSpendByCurrency'>): string {
  if (row.roasStatus !== 'COMPUTED') return 'UNKNOWN';
  const ratios = Object.entries(row.adSpendByCurrency)
    .filter(([currency, spend]) => spend > 0 && (row.lastTouchVerifiedByCurrency[currency] ?? 0) > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, spend]) => {
      const revenue = row.lastTouchVerifiedByCurrency[currency]!;
      return `${(revenue / spend).toFixed(2)}x (${currency})`;
    });
  return ratios.length > 0 ? ratios.join(' · ') : 'UNKNOWN';
}

export function formatDateTimeVi(iso: string | null | undefined): string {
  if (!iso || iso === 'UNKNOWN') return 'UNKNOWN';
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('vi-VN') : iso;
}
