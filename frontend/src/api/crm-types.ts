/** Native CRM (Configurable Pipelines, Cockpit, Reporting, Customer 360), Dashboard Summary, and Discovery API contracts. */

export interface CrmDuplicateCandidate {
  readonly leadId?: string; readonly entityType?: 'customer' | 'lead'; readonly entityId?: string;
  readonly displayName?: string; readonly status?: string; readonly phone?: string | null;
  readonly maskedValue?: string | null; readonly matchKind?: 'phone' | 'email' | string;
  readonly matchField?: string; readonly matchReason?: string; readonly customerId?: string | null;
  readonly autoMerged?: false;
}

export interface EducationCustomFields {
  readonly current_level?: string; readonly target_course?: string; readonly learning_goal?: string;
  readonly preferred_schedule?: string; readonly expected_start_date?: string; readonly [key: string]: string | undefined;
}

export interface CrmIntakeResponse {
  readonly leadId: string; readonly displayName?: string; readonly customerId?: string | null; readonly dealId?: string | null;
  readonly isSynthetic?: boolean; readonly duplicateCandidates?: readonly CrmDuplicateCandidate[]; readonly warnings?: readonly string[];
}

export interface CrmCsvPreviewRow {
  readonly rowNumber: number; readonly displayName?: string; readonly phone?: string | null; readonly email?: string | null;
  readonly sourceChannel?: string | null; readonly valid: boolean; readonly errors?: readonly string[]; readonly duplicateCandidates?: readonly CrmDuplicateCandidate[];
}

export interface CrmCsvPreviewResponse {
  readonly totalRows: number; readonly validRows: number; readonly invalidRows: number; readonly duplicateCount?: number;
  readonly rows?: readonly CrmCsvPreviewRow[]; readonly previewRows?: readonly CrmCsvPreviewRow[]; readonly errors?: readonly string[];
}

export interface CrmCsvCommitResponse {
  readonly createdCount: number; readonly skippedCount?: number; readonly errorCount?: number; readonly createdLeadIds?: readonly string[];
  readonly items?: ReadonlyArray<{ readonly leadId: string; readonly displayName?: string }>; readonly errors?: readonly string[];
}

export type CrmCockpitLayoutPreset = 'standard_cockpit' | 'telesales_high_velocity' | 'consultative_b2b';
export type CrmSubStatusCategory = 'active' | 'delay' | 'cancel';

export interface CrmPipelineStage {
  readonly key: string;
  readonly stageKey?: string;
  readonly label: string;
  readonly order?: number;
  readonly canonicalStateHint?: string | null;
  readonly levelCode?: string | null;
  readonly probabilityPct?: number | null;
  readonly rottingAfterDays?: number | null;
  readonly mandatoryFieldsOnExit?: readonly string[];
  readonly subStatusReasons?: Readonly<Record<string, readonly string[]>>;
  readonly isTerminal?: boolean;
  readonly description?: string;
}

export interface CrmPipelineDefinition {
  readonly id: string; readonly name: string; readonly description?: string;
  readonly isDefault?: boolean; readonly stages: readonly CrmPipelineStage[];
}
export type CrmFieldMandatoryContext = 'none' | 'intake' | 'qualification' | 'stage_exit' | 'action' | 'outcome';
export interface CrmCustomFieldDefinition {
  readonly key: string; readonly label: string; readonly type?: string; readonly required?: boolean;
  readonly mandatoryContext?: CrmFieldMandatoryContext; readonly options?: readonly string[];
  readonly placeholder?: string; readonly tier?: 'system' | 'standard' | 'custom';
  readonly sensitivity?: 'public' | 'internal' | 'pii'; readonly reportEligible?: boolean;
  readonly deprecated?: boolean; readonly defaultVisibleInCockpit?: boolean;
}
export function isCustomFieldRequiredAtIntake(
  field: Pick<CrmCustomFieldDefinition, 'required' | 'mandatoryContext' | 'deprecated'>,
): boolean {
  if (field.deprecated) return false;
  return field.mandatoryContext !== undefined ? field.mandatoryContext === 'intake' : Boolean(field.required);
}
export interface CrmSlaRottingDefaults {
  readonly warningRatio?: number; readonly defaultRottingDays?: number;
  readonly warningThresholdRatio?: number; readonly defaultRottingAfterDays?: number; readonly [key: string]: unknown;
}

export interface CrmProfileResponse {
  readonly workspaceId?: string;
  readonly profileKey?: string;
  readonly displayName?: string;
  readonly operatingMode?: 'native_crm' | 'crm_connected';
  readonly templateKey?: string;
  readonly templateName?: string;
  readonly starterKitKey?: string | null;
  readonly vertical?: string;
  readonly configVersion?: number;
  readonly layoutPreset?: CrmCockpitLayoutPreset;
  readonly branchesEnabled?: boolean;
  readonly slaRottingDefaults?: CrmSlaRottingDefaults;
  readonly pipelines?: readonly CrmPipelineDefinition[];
  readonly stages?: readonly CrmPipelineStage[];
  readonly customFields?: readonly CrmCustomFieldDefinition[];
  readonly customFieldDefinitions?: readonly CrmCustomFieldDefinition[];
}

export type CrmWorkspaceProfile = CrmProfileResponse;

export interface CrmBranch {
  readonly branchId?: string;
  readonly id?: string;
  readonly workspaceId?: string;
  readonly code?: string;
  readonly name: string;
  readonly timezone?: string;
  readonly region?: string | null;
  readonly active?: boolean;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface CrmSmartView {
  readonly viewId?: string;
  readonly id?: string;
  readonly name: string;
  readonly entityKind: 'lead' | 'deal';
  readonly scope?: 'personal' | 'workspace';
  readonly ownerUserId?: string | null;
  readonly filters: Readonly<Record<string, unknown>>;
  readonly isPinned?: boolean;
  readonly isDefault?: boolean;
  readonly createdAt?: string;
}

export interface CrmStarterKitDefinition {
  readonly key: string;
  readonly version?: string;
  readonly displayName?: string;
  readonly name?: string;
  readonly description?: string;
  readonly vertical?: string;
  readonly layoutPreset?: CrmCockpitLayoutPreset;
  readonly branchesEnabled?: boolean;
  readonly slaRottingDefaults?: CrmSlaRottingDefaults;
  readonly customFields?: readonly CrmCustomFieldDefinition[];
  readonly pipelines?: readonly CrmPipelineDefinition[];
  readonly starterCatalogItems?: readonly CrmCatalogItem[];
  readonly recommendedSmartViews?: readonly Partial<CrmSmartView>[];
  readonly highlights?: readonly string[];
}

export interface CrmConfigImpactStageRemoval {
  readonly pipelineId: string; readonly stageKey: string; readonly stageLabel: string;
  readonly affectedDealCount: number; readonly affectedDealIds: readonly string[];
}
export interface CrmConfigImpactPreview {
  readonly safeToPublish: boolean; readonly nextConfigVersion: number;
  readonly removedStagesWithActiveDeals: readonly CrmConfigImpactStageRemoval[];
  readonly removedEmptyStages: readonly { readonly pipelineId: string; readonly stageKey: string }[];
  readonly renamedStages: readonly { readonly pipelineId: string; readonly stageKey: string; readonly fromLabel: string; readonly toLabel: string }[];
  readonly addedMandatoryFields: readonly { readonly pipelineId: string; readonly stageKey: string; readonly addedFieldKeys: readonly string[] }[];
  readonly changedRottingThresholds: readonly { readonly pipelineId: string; readonly stageKey: string; readonly fromDays: number | null; readonly toDays: number | null }[];
  readonly removedCustomFieldKeys: readonly string[]; readonly deprecatedCustomFieldKeys?: readonly string[];
  readonly warnings: readonly string[];
}
export interface CrmWorkspaceConfigVersionRecord {
  readonly id?: string; readonly workspaceId?: string; readonly version?: number; readonly configVersion?: number;
  readonly starterKitKey?: string | null; readonly displayName?: string; readonly operatingMode?: 'native_crm' | 'crm_connected';
  readonly layoutPreset?: CrmCockpitLayoutPreset; readonly branchesEnabled?: boolean; readonly changeSummary?: string | null;
  readonly impactPreview?: CrmConfigImpactPreview | Readonly<Record<string, unknown>>;
  readonly actorUserId?: string; readonly publishedBy?: string; readonly publishedAt?: string;
  readonly createdAt?: string; readonly summary?: string; readonly reason?: string;
}
export interface CrmDealRottingStatus {
  readonly isRotting: boolean; readonly isWarning: boolean; readonly daysInStage: number;
  readonly rottingAfterDays: number | null; readonly ratio: number | null;
}

export interface CrmDealStageHistoryEntry {
  readonly historyId?: string;
  readonly id?: string;
  readonly dealId: string;
  readonly fromStageKey?: string | null;
  readonly toStageKey: string;
  readonly subStatusCategory?: CrmSubStatusCategory | null;
  readonly subStatusReason?: string | null;
  readonly reason?: string | null;
  readonly actorUserId?: string | null;
  readonly occurredAt?: string;
  readonly createdAt?: string;
}

export interface CrmCatalogItem {
  readonly catalogItemId?: string;
  readonly id?: string;
  readonly code?: string;
  readonly name: string;
  readonly category?: string;
  readonly tuitionMinor?: number | null;
  readonly priceMinor?: number | null;
  readonly currency?: string;
  readonly durationLabel?: string | null;
  readonly active?: boolean;
}

export interface CrmDealRecord {
  readonly dealId?: string;
  readonly id?: string;
  readonly leadId: string;
  readonly leadDisplayName?: string;
  readonly customerId?: string | null;
  readonly pipelineId?: string | null;
  readonly title: string;
  readonly stageKey: string;
  readonly subStatusCategory?: CrmSubStatusCategory | null;
  readonly subStatusReason?: string | null;
  readonly stageEnteredAt?: string | null;
  readonly branchId?: string | null;
  readonly episodeKind?: 'initial' | 'repeat_purchase' | 'renewal' | string | null;
  readonly parentDealId?: string | null;
  readonly rotting?: CrmDealRottingStatus | null;
  readonly canonicalLeadStatus?: string | null;
  readonly catalogItemId?: string | null;
  readonly catalogItemName?: string | null;
  readonly expectedValueMinor?: number | null;
  readonly currency?: string;
  readonly ownerUserId?: string | null;
  readonly updatedAt?: string;
  readonly createdAt?: string;
  readonly notes?: string | null;
}

export interface CrmBulkOperationItemResult {
  readonly targetId?: string;
  readonly id?: string;
  readonly dealId?: string;
  readonly leadId?: string;
  readonly ok?: boolean;
  readonly status?: string;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly code?: string;
  readonly message?: string;
}

export interface CrmBulkOperationResult {
  readonly operation?: string;
  readonly totalRequested?: number;
  readonly succeededCount?: number;
  readonly failedCount?: number;
  readonly results?: readonly CrmBulkOperationItemResult[];
  readonly items?: readonly CrmBulkOperationItemResult[];
  readonly auditNote?: string;
}

export interface CrmFunnelStageRef {
  readonly stageKey: string;
  readonly stageLabel?: string;
  readonly label?: string;
  readonly levelCode?: string | null;
}

export interface CrmFunnelConversionRow extends CrmFunnelStageRef {
  readonly reachedCount?: number;
  readonly cohortSize?: number;
  readonly count?: number;
  readonly conversionPct?: number | null;
  readonly conversionFromStartPct?: number | null;
  readonly conversionFromPreviousPct?: number | null;
  readonly conversionRatePct?: number | null;
}

export interface CrmFunnelStatusRow extends CrmFunnelStageRef {
  readonly totalCount?: number;
  readonly activeCount?: number;
  readonly delayCount?: number;
  readonly cancelCount?: number;
  readonly shareOfCohortPct?: number;
}

export interface CrmStatusOccurrenceRow extends CrmFunnelStageRef {
  readonly transitionCount?: number;
  readonly activeCount?: number;
  readonly delayCount?: number;
  readonly cancelCount?: number;
  readonly uniqueDealCount?: number;
  readonly enteredCount?: number;
  readonly exitedCount?: number;
  readonly occurrences?: number;
}

export interface CrmRemainingStatusRow extends CrmFunnelStageRef {
  readonly probabilityPct?: number | null;
  readonly openCount?: number;
  readonly activeCount?: number;
  readonly delayCount?: number;
  readonly warningCount?: number;
  readonly rottingCount?: number;
  readonly count?: number;
  readonly expectedValueMinorTotal?: number;
  readonly expectedValueMinor?: number;
  readonly weightedForecastMinorTotal?: number;
  readonly weightedForecastMinor?: number;
}

export interface CrmRemainingStatusSummary {
  readonly metricKind?: 'weighted_pipeline_forecast_not_verified_revenue' | string;
  readonly totalOpenDeals?: number;
  readonly totalDelayDeals?: number;
  readonly totalWarningDeals?: number;
  readonly totalRottingDeals?: number;
  readonly expectedValueMinorTotal?: number;
  readonly weightedForecastMinorTotal?: number;
  readonly stages?: readonly CrmRemainingStatusRow[];
}

export interface CrmCommercialFunnelReports {
  readonly pipelineId?: string | null;
  readonly pipelineName?: string | null;
  readonly branchId?: string | null;
  readonly windowStartIso?: string;
  readonly windowEndIso?: string;
  readonly computedAtIso?: string;
  readonly cohortSize?: number;
  readonly from?: string | null;
  readonly to?: string | null;
  readonly generatedAt?: string;
  readonly attentionAvailable?: boolean;
  readonly managerCockpit?: {
    readonly unassignedLeads: number;
    readonly pendingAcceptances: number;
    readonly overdueWork: number;
    readonly outcomesWithOpenWork: number;
    readonly incompleteContext: number;
    readonly overdueAttention: number | null;
    readonly attentionReconciliation: number | null;
    readonly degradedSchedules: number;
  };
  readonly revenueTruthNotice?: string;
  readonly verifiedRevenueStatus?: string;
  readonly totals?: {
    readonly cohortSize?: number;
    readonly openDeals?: number;
    readonly rottingDeals?: number;
    readonly warningDeals?: number;
    readonly expectedValueMinor?: number;
    readonly weightedForecastMinor?: number;
  };
  readonly funnelConversion?: readonly CrmFunnelConversionRow[];
  readonly funnelStatus?: readonly CrmFunnelStatusRow[];
  readonly statusOccurrence?: readonly CrmStatusOccurrenceRow[];
  readonly remainingStatus?: CrmRemainingStatusSummary | readonly CrmRemainingStatusRow[];
}

export interface CrmRepeatPurchaseResult {
  readonly customerId: string;
  readonly parentDealId?: string | null;
  readonly newLeadId?: string;
  readonly leadId?: string;
  readonly newDeal?: CrmDealRecord;
  readonly dealId?: string | null;
  readonly episodeKind: 'repeat_purchase' | 'renewal';
  readonly priorDealPreserved?: true | boolean;
  readonly autoMerged?: false | boolean;
  readonly title?: string;
  readonly message?: string;
}

export interface CrmCustomerChannel {
  readonly channel: string;
  readonly handle: string;
  readonly label?: string;
  readonly verified?: boolean;
}

export interface CrmCustomerLinkedLead {
  readonly leadId: string;
  readonly displayName?: string;
  readonly status?: string;
  readonly linkedAt?: string;
  readonly reason?: string;
}

export interface CrmCustomerContactPoint {
  readonly id?: string; readonly kind: 'phone' | 'email' | 'zalo' | 'facebook' | 'other';
  readonly maskedValue?: string; readonly value?: string; readonly isPrimary?: boolean;
}

export interface CrmCustomerRecord {
  readonly customerId?: string; readonly id?: string; readonly displayName: string;
  readonly avatarUrl?: string | null; readonly phone?: string | null; readonly email?: string | null;
  readonly gender?: string | null; readonly birthday?: string | null; readonly livesIn?: string | null;
  readonly levelName?: string | null; readonly orderCount?: number | null; readonly purchasedAmount?: number | null;
  readonly channels?: readonly CrmCustomerChannel[];
  readonly contactPoints?: readonly CrmCustomerContactPoint[];
  readonly linkedLeads?: readonly CrmCustomerLinkedLead[];
  readonly linkedLeadIds?: readonly string[];
  readonly notes?: string | null;
  readonly pageName?: string | null; readonly pagePlatform?: string | null; readonly conversationCount?: number;
  readonly lastInteractionAt?: string | null; readonly tags?: readonly string[]; readonly assigneeName?: string | null;
  readonly createdAt?: string; readonly updatedAt?: string;
}

export interface CrmLeadContextResponse {
  readonly leadId?: string;
  readonly extension?: {
    readonly customFieldValues?: Readonly<Record<string, unknown>>;
    readonly sourceChannel?: string;
    readonly phoneMasked?: string | null;
    readonly emailMasked?: string | null;
  } | null;
  readonly customFields?: Record<string, unknown>;
  readonly educationFields?: EducationCustomFields;
  readonly deals?: readonly CrmDealRecord[];
  readonly duplicateCandidates?: readonly CrmDuplicateCandidate[];
  readonly customer?: CrmCustomerRecord | null;
  readonly linkedCustomer?: CrmCustomerRecord | { readonly customer?: CrmCustomerRecord | null } | null;
}

export interface DashboardSummaryResponse {
  readonly leadTrend?: readonly { readonly date: string; readonly count: number }[];
  readonly window?: '7d' | '30d' | 'all';
  readonly classification?: string;
  readonly generatedAt?: string;
  readonly attentionAvailable?: boolean;
  readonly managerCockpit?: {
    readonly unassignedLeads: number;
    readonly pendingAcceptances: number;
    readonly overdueWork: number;
    readonly outcomesWithOpenWork: number;
    readonly incompleteContext: number;
    readonly overdueAttention: number | null;
    readonly attentionReconciliation: number | null;
    readonly degradedSchedules: number;
  };
  readonly leads?: { readonly total?: number; readonly unassigned?: number; readonly newInWindow?: number };
  readonly workItems?: { readonly open?: number; readonly dueToday?: number; readonly overdue?: number; readonly pendingAcceptance?: number };
  readonly attention?: { readonly openObligations?: number; readonly overdueObligations?: number; readonly open?: number; readonly overdue?: number; readonly breaching?: number; readonly reconciliationRequired?: number };
  readonly integrations?: {
    readonly activeConnections?: number; readonly degradedSchedules?: number; readonly totalConnections?: number;
    readonly healthyStreams?: number; readonly degradedStreams?: number; readonly syncHealthStatus?: string;
  };
  readonly revenue?: { readonly verifiedStatus?: string; readonly completeness?: string };
  readonly recentLeads?: ReadonlyArray<{ readonly leadId: string; readonly displayName: string; readonly status: string; readonly ownerUserId?: string }>;
}

export interface DiscoveredPancakePage {
  readonly pageId: string;
  readonly name: string;
  readonly platform?: string;
  readonly username?: string | null;
}

export const DEFAULT_GENERAL_SALES_STAGES: readonly CrmPipelineStage[] = [
  { key: 'new_inquiry', label: 'New Inquiry', order: 1, probabilityPct: 10, rottingAfterDays: 2, canonicalStateHint: 'New' },
  { key: 'qualified', label: 'Qualified', order: 2, probabilityPct: 35, rottingAfterDays: 4, canonicalStateHint: 'Contacting' },
  { key: 'proposal_sent', label: 'Proposal Sent', order: 3, probabilityPct: 65, rottingAfterDays: 7, mandatoryFieldsOnExit: ['expected_budget'], canonicalStateHint: 'Follow-up' },
  { key: 'won_claimed', label: 'Won (Claimed)', order: 4, probabilityPct: 100, rottingAfterDays: null, isTerminal: true, canonicalStateHint: 'Won' },
  { key: 'lost_closed', label: 'Lost / Closed', order: 5, probabilityPct: 0, rottingAfterDays: null, isTerminal: true, canonicalStateHint: 'Lost' },
];
export const DEFAULT_GENERAL_SALES_FIELDS: readonly CrmCustomFieldDefinition[] = [
  { key: 'expected_budget', label: 'Expected Budget', type: 'number', required: false, mandatoryContext: 'stage_exit' },
  { key: 'decision_timeline', label: 'Decision Timeline', type: 'select', required: false, options: ['Immediate (< 2 weeks)', 'This Month', 'This Quarter', 'Exploring / Later'] },
];
export const DEFAULT_EDUCATION_STAGES: readonly CrmPipelineStage[] = [
  { key: 'inquiry_received', label: 'Tiếp nhận tư vấn', order: 1, probabilityPct: 10, rottingAfterDays: 3, canonicalStateHint: 'Accepted' },
  { key: 'level_assessment', label: 'Kiểm tra đầu vào', order: 2, probabilityPct: 25, rottingAfterDays: 5, canonicalStateHint: 'Contacting' },
  { key: 'course_counseling', label: 'Tư vấn lộ trình', order: 3, probabilityPct: 45, rottingAfterDays: 7, canonicalStateHint: 'Follow-up' },
  { key: 'awaiting_enrollment', label: 'Chờ ghi danh / Học phí', order: 4, probabilityPct: 75, rottingAfterDays: 7, canonicalStateHint: 'Follow-up' },
  { key: 'enrolled_won', label: 'Đã ghi danh (Won)', order: 5, probabilityPct: 100, rottingAfterDays: null, isTerminal: true, canonicalStateHint: 'Won' },
  { key: 'deferred_lost', label: 'Tạm hoãn / Không đăng ký', order: 6, probabilityPct: 0, rottingAfterDays: null, isTerminal: true, canonicalStateHint: 'Lost' },
];
export const EDUCATION_FIELD_LABELS: Readonly<Record<string, string>> = {
  current_level: 'Trình độ hiện tại', target_course: 'Khóa học mục tiêu', learning_goal: 'Mục tiêu học tập',
  preferred_schedule: 'Lịch học mong muốn', expected_start_date: 'Dự kiến khai giảng',
};
export const LAYOUT_PRESET_LABELS: Readonly<Record<CrmCockpitLayoutPreset, string>> = {
  standard_cockpit: 'Chuẩn cân bằng (Standard Cockpit)',
  telesales_high_velocity: 'Telesales tốc độ cao (High-Velocity)',
  consultative_b2b: 'Tư vấn chuyên sâu (Consultative B2B)',
};
export function resolveProfilePipelines(profile?: CrmProfileResponse | null): readonly CrmPipelineDefinition[] {
  if (profile?.pipelines?.length) return profile.pipelines;
  if (profile?.stages?.length) {
    return [{ id: profile.profileKey ?? profile.templateKey ?? 'default', name: profile.displayName ?? profile.templateName ?? 'Pipeline mặc định', isDefault: true, stages: profile.stages }];
  }
  return [{ id: 'general-sales-default', name: 'Standard Sales Pipeline', isDefault: true, stages: DEFAULT_GENERAL_SALES_STAGES }];
}
export function resolveProfileStages(profile?: CrmProfileResponse | null, pipelineId?: string | null): readonly CrmPipelineStage[] {
  if (profile?.pipelines?.length) {
    const matched = pipelineId ? profile.pipelines.find(p => p.id === pipelineId) : (profile.pipelines.find(p => p.isDefault) ?? profile.pipelines[0]);
    const target = matched ?? profile.pipelines[0];
    if (target?.stages?.length) return target.stages;
  }
  return profile?.stages?.length ? profile.stages : DEFAULT_GENERAL_SALES_STAGES;
}
export function resolveProfileCustomFields(profile?: CrmProfileResponse | null): readonly CrmCustomFieldDefinition[] {
  if (profile?.customFields?.length) return profile.customFields;
  if (profile?.customFieldDefinitions?.length) return profile.customFieldDefinitions;
  return DEFAULT_GENERAL_SALES_FIELDS;
}
export function formatVnd(minor: number | null | undefined): string {
  if (typeof minor !== 'number' || !Number.isFinite(minor)) return 'UNKNOWN';
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(minor);
}
