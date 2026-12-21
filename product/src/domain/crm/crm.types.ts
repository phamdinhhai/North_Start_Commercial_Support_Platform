/**
 * Native CRM Core & Education/Training Business Profile — Domain Types.
 *
 * Canonical invariants:
 * - I-01 & I-02: Customer != Lead != ContactPoint != Deal — separate entities, never collapsed.
 * - I-05: Append-audited, reversible associations & deal stage history.
 * - I-06 & ID-1: Duplicate detection is candidate observation only — NEVER auto-merge.
 * - CE-1: Deal pipeline stages are configurable CRM state and never mutate canonical Lead state.
 */

export type CrmOperatingMode = 'native_crm' | 'crm_connected';
export type CrmCustomFieldType = 'text' | 'select' | 'date' | 'number' | 'boolean';
export type CrmCanonicalStateHint = 'New' | 'Accepted' | 'Contacting' | 'FollowUp' | 'Follow-up' | 'Won' | 'Lost' | 'Unknown';
export type CrmFieldTier = 'system' | 'standard' | 'custom';
export type CrmFieldSensitivity = 'public' | 'internal' | 'pii';
export type CrmFieldMandatoryContext = 'none' | 'intake' | 'qualification' | 'stage_exit' | 'action' | 'outcome';
export type CrmSubStatusCategory = 'active' | 'delay' | 'cancel';
export type CrmCockpitLayoutPreset = 'standard_cockpit' | 'telesales_high_velocity' | 'consultative_b2b';
export type CrmEpisodeKind = 'initial' | 'repeat_purchase' | 'renewal';
export type CrmSmartViewScope = 'personal' | 'workspace';
export type CrmSmartViewEntityKind = 'lead' | 'deal';

export interface CrmStageSubStatusReasons { readonly delay?: readonly string[]; readonly cancel?: readonly string[]; }
export interface CrmSlaRottingDefaults { readonly warningRatio?: number; readonly defaultRottingDays?: number; }

export interface CrmCustomFieldDefinition {
  readonly key: string;
  readonly label: string;
  readonly type: CrmCustomFieldType;
  readonly required?: boolean;
  readonly mandatoryContext?: CrmFieldMandatoryContext;
  readonly options?: readonly string[];
  readonly tier?: CrmFieldTier;
  readonly sensitivity?: CrmFieldSensitivity;
  readonly reportEligible?: boolean;
  readonly deprecated?: boolean;
  readonly defaultVisibleInCockpit?: boolean;
}

// ADR-011 (CE-1) — Deal stages carry a canonicalStateHint for operator guidance only; moving a Deal stage, levelCode, or sub-status never mutates canonical Lead status.
export interface CrmPipelineStageDefinition {
  readonly key: string;
  readonly label: string;
  readonly order: number;
  readonly canonicalStateHint: CrmCanonicalStateHint;
  readonly levelCode?: string | null;
  readonly probabilityPct?: number;
  readonly rottingAfterDays?: number | null;
  readonly mandatoryFieldsOnExit?: readonly string[];
  readonly subStatusReasons?: CrmStageSubStatusReasons;
  readonly isTerminal?: boolean;
}

export interface CrmPipelineDefinition {
  readonly id: string;
  readonly name: string;
  readonly stages: readonly CrmPipelineStageDefinition[];
}

export interface CrmWorkspaceProfile {
  readonly workspaceId: string;
  readonly profileKey: string;
  readonly displayName: string;
  readonly operatingMode: CrmOperatingMode;
  readonly customFields: readonly CrmCustomFieldDefinition[];
  readonly pipelines: readonly CrmPipelineDefinition[];
  readonly isDefault: boolean;
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
  readonly starterKitKey?: string;
  readonly configVersion?: number;
  readonly layoutPreset?: CrmCockpitLayoutPreset;
  readonly branchesEnabled?: boolean;
  readonly slaRottingDefaults?: CrmSlaRottingDefaults;
}

export interface CrmProductCatalogItem {
  readonly id: string;
  readonly workspaceId: string;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly durationLabel: string | null;
  readonly active: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type CrmIntakeMode = 'manual_capture' | 'conversation_link' | 'csv_import';
export type CrmSourceChannel = 'pancake' | 'meta' | 'tiktok' | 'zalo' | 'hotline' | 'walk_in' | 'website' | 'csv_import';
export type CrmContactPointKind = 'phone' | 'email' | 'zalo' | 'facebook' | 'other';

export interface CrmContactPoint {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly kind: CrmContactPointKind;
  readonly maskedValue: string;
  readonly isPrimary: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
}

/** Separate Customer entity (I-01: Customer != Lead). */
export interface CrmCustomer {
  readonly id: string;
  readonly workspaceId: string;
  readonly displayName: string;
  readonly notes: string | null;
  readonly customFields: Readonly<Record<string, unknown>>;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly contactPoints?: readonly CrmContactPoint[];
  readonly linkedLeadIds?: readonly string[];
  readonly pageName?: string | null;
  readonly pagePlatform?: string | null;
  readonly conversationCount?: number;
  readonly lastInteractionAt?: string | null;
  readonly tags?: readonly string[];
  readonly assigneeName?: string | null;
}

// ADR-012 (ID-1) — Customer-Lead association is manual, evidence-backed, append-audited, and reversible.
export type CrmCustomerLeadLinkAction = 'link' | 'unlink';

export interface CrmCustomerLeadLinkRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly leadId: string;
  readonly action: CrmCustomerLeadLinkAction;
  readonly reason: string;
  readonly evidenceRef: string | null;
  readonly supersedesLinkId: string | null;
  readonly actorId: string;
  readonly recordedAt: string;
}

export interface CrmCustomerDetail {
  readonly customer: CrmCustomer;
  readonly contactPoints: readonly CrmContactPoint[];
  readonly linkedLeadIds: readonly string[];
  readonly linkHistory: readonly CrmCustomerLeadLinkRecord[];
  readonly deals: readonly CrmDeal[];
}

export interface CrmLeadExtension {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly intakeMode: CrmIntakeMode;
  readonly sourceChannel: CrmSourceChannel;
  readonly conversationId: string | null;
  readonly connectionId: string | null;
  readonly phoneMasked: string | null;
  readonly emailMasked: string | null;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly isSynthetic: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly branchId?: string | null;
}

// ADR-012 (ID-1) — NCB-SASHI-02 duplicate candidate observation only; NEVER auto-merge.
export interface CrmDuplicateCandidate {
  readonly entityType: 'customer' | 'lead';
  readonly entityId: string;
  readonly displayName: string;
  readonly matchKind: 'phone' | 'email';
  readonly maskedValue: string;
  readonly autoMerged: false;
}

/** Separate Deal entity (I-01: Deal != Lead != Customer; CE-1: stageKey separate from canonical Lead state). */
export type CrmForecastCategory = 'pipeline' | 'best_case' | 'commit' | 'omitted';

export interface CrmDeal {
  readonly id: string;
  readonly workspaceId: string;
  readonly leadId: string;
  readonly leadDisplayName?: string | null;
  readonly customerId: string | null;
  readonly productId: string | null;
  readonly pipelineId: string;
  readonly stageKey: string;
  readonly title: string;
  readonly expectedValueMinor: number;
  readonly currency: string;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly subStatusCategory?: CrmSubStatusCategory;
  readonly subStatusReason?: string | null;
  readonly stageEnteredAt?: string;
  readonly branchId?: string | null;
  readonly episodeKind?: CrmEpisodeKind;
  readonly parentDealId?: string | null;
  readonly ownerUserId?: string | null; readonly expectedCloseDate?: string | null;
  readonly forecastCategory?: CrmForecastCategory; readonly alternativeGroupId?: string | null;
}

export interface CrmDealStageHistoryEntry {
  readonly id: string;
  readonly workspaceId: string;
  readonly dealId: string;
  readonly pipelineId: string;
  readonly fromStageKey: string | null;
  readonly toStageKey: string;
  readonly reason: string | null;
  readonly actorId: string;
  readonly recordedAt: string;
  readonly fromSubStatusCategory?: CrmSubStatusCategory | null;
  readonly toSubStatusCategory?: CrmSubStatusCategory;
  readonly toSubStatusReason?: string | null;
  readonly configVersion?: number;
  readonly unknownExceptions?: Readonly<Record<string, string>>;
}

export interface CrmLeadContext {
  readonly leadId: string;
  readonly extension: CrmLeadExtension | null;
  readonly linkedCustomer: {
    readonly customer: CrmCustomer;
    readonly link: CrmCustomerLeadLinkRecord;
  } | null;
  readonly deals: readonly CrmDeal[];
  readonly duplicateCandidates: readonly CrmDuplicateCandidate[];
}

export interface CrmDealsListResult {
  readonly items: readonly CrmDeal[];
  readonly stages: readonly CrmPipelineStageDefinition[];
}

export type CrmIdentityCandidateStatus = 'recorded' | 'deferred_error' | 'none';

export interface CrmIntakeResult {
  readonly leadId: string;
  readonly status: string;
  readonly isSynthetic: boolean;
  readonly dealId: string | null;
  readonly duplicateCandidates: readonly CrmDuplicateCandidate[];
  readonly identityCandidateStatus?: CrmIdentityCandidateStatus;
  readonly candidatePersistenceFailures?: number;
}

export interface CrmCsvPreviewRow {
  readonly rowIndex: number;
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly phoneMasked: string | null;
  readonly emailMasked: string | null;
  readonly isDuplicate: boolean;
  readonly duplicateCandidates: readonly CrmDuplicateCandidate[];
  readonly batchDuplicateOfRow: number | null;
}

export interface CrmCsvPreviewResult {
  readonly totalRows: number;
  readonly validCount: number;
  readonly invalidCount: number;
  readonly duplicateCount: number;
  readonly rows: readonly CrmCsvPreviewRow[];
}

export interface CrmCsvCommitRowResult {
  readonly rowIndex: number;
  readonly outcome: 'imported' | 'skipped_duplicate' | 'invalid';
  readonly leadId: string | null;
  readonly dealId: string | null;
  readonly errors: readonly string[];
  readonly duplicateCandidates: readonly CrmDuplicateCandidate[];
}

export interface CrmCsvCommitResult {
  readonly totalRows: number;
  readonly importedCount: number;
  readonly skippedDuplicateCount: number;
  readonly failedCount: number;
  readonly results: readonly CrmCsvCommitRowResult[];
}

// ============================================================================
// Wave 7 — CRM Flexibility, Versioned Config Governance, Branches & Reporting
// ============================================================================

export interface CrmBranch {
  readonly id: string;
  readonly workspaceId: string;
  readonly code: string;
  readonly name: string;
  readonly timezone: string;
  readonly active: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CrmConfigImpactStageRemoval {
  readonly pipelineId: string;
  readonly stageKey: string;
  readonly stageLabel: string;
  readonly affectedDealCount: number;
  readonly affectedDealIds: readonly string[];
}

export interface CrmConfigImpactPreview {
  readonly safeToPublish: boolean;
  readonly nextConfigVersion: number;
  readonly removedStagesWithActiveDeals: readonly CrmConfigImpactStageRemoval[];
  readonly removedEmptyStages: readonly { readonly pipelineId: string; readonly stageKey: string }[];
  readonly renamedStages: readonly { readonly pipelineId: string; readonly stageKey: string; readonly fromLabel: string; readonly toLabel: string }[];
  readonly addedMandatoryFields: readonly { readonly pipelineId: string; readonly stageKey: string; readonly addedFieldKeys: readonly string[] }[];
  readonly changedRottingThresholds: readonly { readonly pipelineId: string; readonly stageKey: string; readonly fromDays: number | null; readonly toDays: number | null }[];
  readonly removedCustomFieldKeys: readonly string[];
  readonly deprecatedCustomFieldKeys: readonly string[];
  readonly warnings: readonly string[];
}

export interface CrmWorkspaceConfigVersionRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly version: number;
  readonly starterKitKey: string;
  readonly displayName: string;
  readonly operatingMode: CrmOperatingMode;
  readonly customFields: readonly CrmCustomFieldDefinition[];
  readonly pipelines: readonly CrmPipelineDefinition[];
  readonly layoutPreset: CrmCockpitLayoutPreset;
  readonly branchesEnabled: boolean;
  readonly slaRottingDefaults: CrmSlaRottingDefaults;
  readonly changeSummary: string | null;
  readonly impactPreview: CrmConfigImpactPreview | Readonly<Record<string, unknown>>;
  readonly publishedBy: string;
  readonly publishedAt: string;
}

export interface CrmSmartViewFilters {
  readonly pipelineId?: string | null;
  readonly stageKeys?: readonly string[];
  readonly subStatusCategories?: readonly CrmSubStatusCategory[];
  readonly branchId?: string | null;
  readonly ownerId?: string | null;
  readonly onlyRotting?: boolean;
  readonly onlyDelay?: boolean;
  readonly search?: string | null;
  readonly customFieldEquals?: Readonly<Record<string, string | number | boolean>>;
}

export interface CrmSmartViewDisplayPrefs {
  readonly layoutPreset?: CrmCockpitLayoutPreset;
  readonly visibleColumns?: readonly string[];
  readonly sortBy?: string;
  readonly sortDirection?: 'asc' | 'desc';
  readonly groupByStage?: boolean;
}

export interface CrmSmartView {
  readonly id: string;
  readonly workspaceId: string;
  readonly ownerUserId: string | null;
  readonly scope: CrmSmartViewScope;
  readonly entityKind: CrmSmartViewEntityKind;
  readonly name: string;
  readonly filters: CrmSmartViewFilters;
  readonly displayPrefs: CrmSmartViewDisplayPrefs;
  readonly isPinned: boolean;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CrmDealRottingStatus {
  readonly isRotting: boolean;
  readonly isWarning: boolean;
  readonly daysInStage: number;
  readonly rottingAfterDays: number | null;
  readonly ratio: number;
}

export interface CrmStarterKitCatalogSeed {
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly durationLabel: string;
  readonly active: boolean;
}

export interface CrmStarterKitSmartViewSeed {
  readonly name: string;
  readonly entityKind: CrmSmartViewEntityKind;
  readonly filters: CrmSmartViewFilters;
  readonly displayPrefs: CrmSmartViewDisplayPrefs;
  readonly isPinned: boolean;
}

export interface CrmStarterKitDefinition {
  readonly key: string;
  readonly version: string;
  readonly displayName: string;
  readonly description: string;
  readonly layoutPreset: CrmCockpitLayoutPreset;
  readonly branchesEnabled: boolean;
  readonly slaRottingDefaults: CrmSlaRottingDefaults;
  readonly customFields: readonly CrmCustomFieldDefinition[];
  readonly pipelines: readonly CrmPipelineDefinition[];
  readonly starterCatalogItems: readonly CrmStarterKitCatalogSeed[];
  readonly recommendedSmartViews: readonly CrmStarterKitSmartViewSeed[];
}

export interface CrmFunnelStageRef {
  readonly stageKey: string;
  readonly stageLabel: string;
  readonly levelCode: string | null;
}

export interface CrmFunnelConversionRow extends CrmFunnelStageRef {
  readonly reachedCount: number;
  readonly cohortSize: number;
  readonly conversionPct: number;
}

export interface CrmFunnelStatusRow extends CrmFunnelStageRef {
  readonly totalCount: number;
  readonly activeCount: number;
  readonly delayCount: number;
  readonly cancelCount: number;
  readonly shareOfCohortPct: number;
}

export interface CrmStatusOccurrenceRow extends CrmFunnelStageRef {
  readonly transitionCount: number;
  readonly activeCount: number;
  readonly delayCount: number;
  readonly cancelCount: number;
  readonly uniqueDealCount: number;
}

export interface CrmRemainingStatusRow extends CrmFunnelStageRef {
  readonly probabilityPct: number;
  readonly openCount: number;
  readonly activeCount: number;
  readonly delayCount: number;
  readonly warningCount: number;
  readonly rottingCount: number;
  readonly expectedValueMinorTotal: number;
  readonly weightedForecastMinorTotal: number;
}

export interface CrmCommercialFunnelReports {
  readonly pipelineId: string;
  readonly pipelineName: string;
  readonly branchId: string | null;
  readonly windowStartIso: string;
  readonly windowEndIso: string;
  readonly computedAtIso: string;
  readonly cohortSize: number;
  /** Explicit ADR-008 truth notice: Weighted Pipeline Forecast is never Verified Revenue. */
  readonly revenueTruthNotice: string;
  readonly funnelConversion: readonly CrmFunnelConversionRow[];
  readonly funnelStatus: readonly CrmFunnelStatusRow[];
  readonly statusOccurrence: readonly CrmStatusOccurrenceRow[];
  readonly remainingStatus: {
    readonly metricKind: 'weighted_pipeline_forecast_not_verified_revenue';
    readonly totalOpenDeals: number;
    readonly totalDelayDeals: number;
    readonly totalWarningDeals: number;
    readonly totalRottingDeals: number;
    readonly expectedValueMinorTotal: number;
    readonly weightedForecastMinorTotal: number;
    readonly stages: readonly CrmRemainingStatusRow[];
  };
}

export interface CrmBulkOperationResult {
  readonly operation: string;
  readonly totalRequested: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly results: readonly { readonly targetId: string; readonly ok: boolean; readonly errorCode?: string; readonly errorMessage?: string }[];
}

/** I-06 & ADR-012: Repeat-purchase episode creates a new Deal/Lead without auto-merging Customer or overwriting prior Deals. */
export interface CrmRepeatPurchaseResult {
  readonly customerId: string;
  readonly parentDealId: string | null;
  readonly newLeadId: string;
  readonly newDeal: CrmDeal;
  readonly episodeKind: Exclude<CrmEpisodeKind, 'initial'>;
  readonly priorDealPreserved: true;
  readonly autoMerged: false;
}
