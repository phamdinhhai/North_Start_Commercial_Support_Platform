/** Wave 4 API contracts: AI Sales Copilot, Operations Center (Distribution, Attention SLA, Automation), and Revenue Intelligence. */

export type EpistemicStatus = 'Confirmed' | 'Inferred' | 'Unknown';

export interface CopilotCitation {
  readonly excerpt?: string;
  readonly receiptId?: string;
  readonly messageId?: string;
  readonly source?: string;
}

export interface CopilotExtractedItem {
  readonly key?: string;
  readonly label?: string;
  readonly category?: string;
  readonly value: string;
  readonly status?: EpistemicStatus | string;
  readonly certainty?: EpistemicStatus | string;
  readonly epistemicStatus?: EpistemicStatus | string;
  readonly citation?: CopilotCitation | string;
  readonly excerpt?: string;
}

export interface CopilotNextBestAction {
  readonly title?: string;
  readonly action: string;
  readonly rationale?: string;
  readonly priority?: string;
  readonly qualificationStatus?: string;
  readonly missingInfo?: readonly string[];
  readonly suggestedQuestions?: readonly string[];
}

export interface CopilotKnowledgeSource {
  readonly documentId?: string;
  readonly id?: string;
  readonly title: string;
  readonly category?: string;
  readonly snippet?: string;
  readonly excerpt?: string;
  readonly approvalStatus?: string;
}

export interface CopilotReplyDraft {
  readonly text?: string;
  readonly content?: string;
  readonly body?: string;
  readonly tone?: string;
  readonly warnings?: readonly string[];
  readonly sources?: readonly CopilotKnowledgeSource[];
}

export interface CopilotHandoffBrief {
  readonly summary?: string;
  readonly context?: string;
  readonly proposedAction?: string;
  readonly keyFacts?: readonly string[];
  readonly openQuestions?: readonly string[];
}

export interface CopilotAnalysisResponse {
  readonly mode?: 'conversation' | 'lead';
  readonly generatedAt?: string;
  readonly advisoryOnly?: boolean;
  readonly draftOnly?: boolean;
  readonly completeness?: string;
  readonly verification?: string;
  readonly summary?: string;
  readonly extractedFacts?: readonly CopilotExtractedItem[];
  readonly needs?: readonly CopilotExtractedItem[];
  readonly objections?: readonly CopilotExtractedItem[];
  readonly nextBestAction?: CopilotNextBestAction | string;
  readonly qualification?: {
    readonly status?: string;
    readonly readiness?: string;
    readonly summary?: string;
    readonly missingFields?: readonly string[];
    readonly suggestedQuestions?: readonly string[];
  };
  readonly replyDraft?: CopilotReplyDraft | string;
  readonly handoffBrief?: CopilotHandoffBrief | string;
  readonly sources?: readonly CopilotKnowledgeSource[];
  readonly disclosures?: readonly string[];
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
}

export type BoundedAutomationRuleCode =
  | 'UNASSIGNED_LEAD_ALERT'
  | 'UNACCEPTED_HANDOFF_REMINDER'
  | 'OVERDUE_WORKITEM_ESCALATION'
  | 'ATTENTION_SLA_BREACH_ESCALATION'
  | 'SYNC_SCHEDULE_DEGRADED_ALERT';

export interface AutomationRuleConfig {
  readonly ruleCode: BoundedAutomationRuleCode;
  readonly enabled: boolean;
  readonly thresholdMinutes?: number;
  readonly thresholdCount?: number;
  readonly threshold?: number;
  readonly cooldownMinutes?: number;
  readonly severity?: string;
  readonly description?: string;
  readonly updatedAt?: string;
}

export interface AutomationRulesResponse {
  readonly killSwitchEnabled?: boolean;
  readonly globalKillSwitch?: boolean;
  readonly rules: readonly AutomationRuleConfig[];
  readonly updatedAt?: string;
}

export interface AutomationFinding {
  readonly findingId?: string;
  readonly ruleCode: string;
  readonly entityType?: string;
  readonly entityId?: string;
  readonly leadId?: string;
  readonly severity?: string;
  readonly message?: string;
  readonly summary?: string;
  readonly actionTaken?: string;
}

export interface AutomationRunRecord {
  readonly runId: string;
  readonly executedAt?: string;
  readonly createdAt?: string;
  readonly dryRun: boolean;
  readonly status: string;
  readonly actorId?: string;
  readonly triggeredBy?: string;
  readonly killSwitchBlocked?: boolean;
  readonly findingsCount?: number;
  readonly findings?: readonly AutomationFinding[];
  readonly summary?: string;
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
