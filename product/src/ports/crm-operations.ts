import type {
  CrmBranch,
  CrmCockpitLayoutPreset,
  CrmConfigImpactPreview,
  CrmCustomFieldDefinition,
  CrmDealStageHistoryEntry,
  CrmOperatingMode,
  CrmPipelineDefinition,
  CrmSlaRottingDefaults,
  CrmSmartView,
  CrmSmartViewDisplayPrefs,
  CrmSmartViewEntityKind,
  CrmSmartViewFilters,
  CrmSmartViewScope,
  CrmWorkspaceConfigVersionRecord,
} from '../domain/crm/crm.types';

export const CRM_OPERATIONS_STORE = Symbol('CRM_OPERATIONS_STORE');
export const CRM_OPERATIONS_SERVICE = Symbol('CRM_OPERATIONS_SERVICE');

export interface AppendConfigVersionStoreInput {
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
}

export interface UpsertBranchStoreInput {
  readonly workspaceId: string;
  readonly code: string;
  readonly name: string;
  readonly timezone: string;
  readonly active: boolean;
  readonly actorId: string;
}

export interface CreateSmartViewStoreInput {
  readonly workspaceId: string;
  readonly ownerUserId: string | null;
  readonly scope: CrmSmartViewScope;
  readonly entityKind: CrmSmartViewEntityKind;
  readonly name: string;
  readonly filters: CrmSmartViewFilters;
  readonly displayPrefs: CrmSmartViewDisplayPrefs;
  readonly isPinned: boolean;
  readonly actorId: string;
}

export interface RecordDistributionProposalIntentInput {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly targetOwnerUserId: string | null;
  readonly note: string | null;
  readonly actorId: string;
}

/**
 * Wave 7 CRM Operations Store Port.
 *
 * Covers versioned workspace config snapshots (I-05 append-only), optional branches,
 * Layer 5 personal & workspace smart views, pipeline-wide stage history for 4-perspective
 * funnel reporting, and audited distribution proposal intents.
 */
export interface CrmOperationsStore {
  appendConfigVersionSnapshot(
    input: AppendConfigVersionStoreInput,
  ): Promise<CrmWorkspaceConfigVersionRecord>;
  listConfigVersions(workspaceId: string): Promise<readonly CrmWorkspaceConfigVersionRecord[]>;

  listBranches(workspaceId: string): Promise<readonly CrmBranch[]>;
  getBranch(workspaceId: string, branchId: string): Promise<CrmBranch | null>;
  upsertBranch(input: UpsertBranchStoreInput): Promise<CrmBranch>;

  listSmartViews(
    workspaceId: string,
    userId: string,
    entityKind?: CrmSmartViewEntityKind,
  ): Promise<readonly CrmSmartView[]>;
  createSmartView(input: CreateSmartViewStoreInput): Promise<CrmSmartView>;
  deleteSmartView(
    workspaceId: string,
    viewId: string,
    actorId: string,
    canManageShared: boolean,
  ): Promise<{ readonly deleted: true; readonly viewId: string }>;

  listPipelineHistory(
    workspaceId: string,
    pipelineId: string,
  ): Promise<readonly CrmDealStageHistoryEntry[]>;

  recordDistributionProposalIntent(input: RecordDistributionProposalIntentInput): Promise<void>;
}
