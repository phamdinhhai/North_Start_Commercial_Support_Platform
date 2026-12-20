import type {
  CrmCockpitLayoutPreset,
  CrmConfigImpactPreview,
  CrmContactPointKind,
  CrmCustomFieldDefinition,
  CrmCustomer,
  CrmCustomerDetail,
  CrmCustomerLeadLinkRecord,
  CrmDeal,
  CrmDealStageHistoryEntry,
  CrmDuplicateCandidate,
  CrmEpisodeKind,
  CrmIntakeMode,
  CrmLeadExtension,
  CrmOperatingMode,
  CrmPipelineDefinition,
  CrmProductCatalogItem,
  CrmSlaRottingDefaults,
  CrmSourceChannel,
  CrmSubStatusCategory,
  CrmWorkspaceProfile,
} from '../domain/crm/crm.types';

export const NATIVE_CRM_STORE = Symbol('NATIVE_CRM_STORE');
export const NATIVE_CRM_SERVICE = Symbol('NATIVE_CRM_SERVICE');

export type NativeCrmErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'PROFILE_INVALID'
  | 'PRODUCT_NOT_FOUND'
  | 'CUSTOMER_NOT_FOUND'
  | 'LEAD_NOT_FOUND'
  | 'LEAD_ACCESS_DENIED'
  | 'DEAL_NOT_FOUND'
  | 'PIPELINE_NOT_FOUND'
  | 'STAGE_NOT_FOUND'
  | 'LINK_CONFLICT'
  | 'LINK_NOT_FOUND'
  | 'MANDATORY_EXIT_FIELDS_MISSING'
  | 'MANDATORY_FIELD_MISSING'
  | 'CONFIG_IMPACT_BLOCKED'
  | 'CONFIG_VERSION_CONFLICT'
  | 'BRANCH_NOT_FOUND'
  | 'STARTER_KIT_NOT_FOUND'
  | 'SMART_VIEW_NOT_FOUND'
  | 'DISTRIBUTION_DISABLED'
  | 'CRM_STORAGE_UNAVAILABLE';

export class NativeCrmError extends Error {
  constructor(
    readonly code: NativeCrmErrorCode,
    readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 503,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'NativeCrmError';
  }
}

export interface SaveWorkspaceProfileStoreInput {
  readonly workspaceId: string;
  readonly profileKey: string;
  readonly displayName: string;
  readonly operatingMode: CrmOperatingMode;
  readonly customFields: readonly CrmCustomFieldDefinition[];
  readonly pipelines: readonly CrmPipelineDefinition[];
  readonly actorId: string;
  readonly starterKitKey?: string;
  readonly configVersion?: number;
  readonly layoutPreset?: CrmCockpitLayoutPreset;
  readonly branchesEnabled?: boolean;
  readonly slaRottingDefaults?: CrmSlaRottingDefaults;
  readonly changeSummary?: string | null;
  readonly impactPreview?: CrmConfigImpactPreview | Readonly<Record<string, unknown>>;
}

export interface UpsertCatalogItemStoreInput {
  readonly workspaceId: string;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly durationLabel: string | null;
  readonly active: boolean;
  readonly actorId: string;
}

export interface UpsertLeadExtensionStoreInput {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly intakeMode: CrmIntakeMode;
  readonly sourceChannel: CrmSourceChannel;
  readonly conversationId: string | null;
  readonly connectionId: string | null;
  readonly phoneNormalized: string | null;
  readonly phoneMasked: string | null;
  readonly emailNormalized: string | null;
  readonly emailMasked: string | null;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly isSynthetic: boolean;
  readonly actorId: string;
  readonly branchId?: string | null;
}

/** Internal store projection retaining normalized match keys for workspace duplicate lookup. */
export interface CrmLeadExtensionRecord {
  readonly extension: CrmLeadExtension;
  readonly phoneNormalized: string | null;
  readonly emailNormalized: string | null;
}

export interface DuplicateCandidateQuery {
  readonly phoneNormalized?: string | null;
  readonly emailNormalized?: string | null;
  readonly excludeLeadId?: string;
}

export interface CreateContactPointStoreInput {
  readonly kind: CrmContactPointKind;
  readonly normalizedValue: string;
  readonly maskedValue: string;
  readonly isPrimary: boolean;
}

export interface CreateCustomerStoreInput {
  readonly workspaceId: string;
  readonly displayName: string;
  readonly notes: string | null;
  readonly customFields: Readonly<Record<string, unknown>>;
  readonly contactPoints: readonly CreateContactPointStoreInput[];
  readonly actorId: string;
}

export interface LinkCustomerLeadStoreInput {
  readonly workspaceId: string;
  readonly customerId: string;
  readonly leadId: string;
  readonly reason: string;
  readonly evidenceRef: string;
  readonly actorId: string;
}

export interface UnlinkCustomerLeadStoreInput {
  readonly workspaceId: string;
  readonly customerId: string;
  readonly leadId: string;
  readonly reason: string;
  readonly actorId: string;
}

export interface CreateDealStoreInput {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly customerId: string | null;
  readonly productId: string | null;
  readonly pipelineId: string;
  readonly stageKey: string;
  readonly title: string;
  readonly expectedValueMinor: number;
  readonly currency: string;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly actorId: string;
  readonly reason?: string;
  readonly subStatusCategory?: CrmSubStatusCategory;
  readonly subStatusReason?: string | null;
  readonly branchId?: string | null;
  readonly episodeKind?: CrmEpisodeKind;
  readonly parentDealId?: string | null;
  readonly configVersion?: number;
  readonly ownerUserId?: string | null;
  readonly expectedCloseDate?: string | null;
  readonly forecastCategory?: 'pipeline' | 'best_case' | 'commit' | 'omitted';
  readonly alternativeGroupId?: string | null;
}

export interface MoveDealStageStoreInput {
  readonly workspaceId: string;
  readonly dealId: string;
  readonly stageKey: string;
  readonly reason: string | null;
  readonly actorId: string;
  readonly subStatusCategory?: CrmSubStatusCategory;
  readonly subStatusReason?: string | null;
  readonly customFieldUpdates?: Readonly<Record<string, unknown>>;
  readonly configVersion?: number;
  readonly unknownExceptions?: Readonly<Record<string, string>>;
}

export interface ListDealsStoreQuery {
  readonly pipelineId?: string;
  readonly stageKey?: string;
  readonly leadId?: string;
  readonly branchId?: string;
  readonly subStatusCategory?: CrmSubStatusCategory;
  readonly authorizedSalesUserId?: string;
}

export interface NativeCrmStore {
  readonly supportsScopedCustomerList?: boolean;
  readonly supportsScopedDealList?: boolean;
  getWorkspaceProfile(workspaceId: string): Promise<CrmWorkspaceProfile | null>;
  saveWorkspaceProfile(input: SaveWorkspaceProfileStoreInput): Promise<CrmWorkspaceProfile>;

  listCatalog(workspaceId: string): Promise<readonly CrmProductCatalogItem[]>;
  getCatalogItem(workspaceId: string, productId: string): Promise<CrmProductCatalogItem | null>;
  upsertCatalogItem(input: UpsertCatalogItemStoreInput): Promise<CrmProductCatalogItem>;
  listCatalogPriceHistory?(workspaceId: string, productId: string): Promise<readonly CrmProductPriceRevision[]>;
  seedEducationCatalog(workspaceId: string, actorId: string): Promise<readonly CrmProductCatalogItem[]>;

  upsertLeadExtension(input: UpsertLeadExtensionStoreInput): Promise<CrmLeadExtension>;
  getLeadExtensionRecord(workspaceId: string, leadId: string): Promise<CrmLeadExtensionRecord | null>;
  findDuplicateCandidates(
    workspaceId: string,
    query: DuplicateCandidateQuery,
  ): Promise<readonly CrmDuplicateCandidate[]>;

  listCustomers(
    workspaceId: string,
    options?: { readonly search?: string; readonly limit?: number; readonly authorizedSalesUserId?: string },
  ): Promise<readonly CrmCustomer[]>;
  createCustomer(input: CreateCustomerStoreInput): Promise<CrmCustomerDetail>;
  getCustomerDetail(workspaceId: string, customerId: string): Promise<CrmCustomerDetail | null>;
  linkCustomerLead(input: LinkCustomerLeadStoreInput): Promise<CrmCustomerLeadLinkRecord>;
  unlinkCustomerLead(input: UnlinkCustomerLeadStoreInput): Promise<CrmCustomerLeadLinkRecord>;
  getActiveLinkedCustomerForLead(
    workspaceId: string,
    leadId: string,
  ): Promise<{ readonly customer: CrmCustomer; readonly link: CrmCustomerLeadLinkRecord } | null>;

  listDeals(workspaceId: string, query?: ListDealsStoreQuery): Promise<readonly CrmDeal[]>;
  getDeal(workspaceId: string, dealId: string): Promise<CrmDeal | null>;
  createDeal(input: CreateDealStoreInput): Promise<CrmDeal>;
  moveDealStage(
    input: MoveDealStageStoreInput,
  ): Promise<{ readonly deal: CrmDeal; readonly historyEntry: CrmDealStageHistoryEntry }>;
  listDealStageHistory(workspaceId: string, dealId: string): Promise<readonly CrmDealStageHistoryEntry[]>;
  listAllDealStageHistoryForPipeline(
    workspaceId: string,
    pipelineId: string,
  ): Promise<readonly CrmDealStageHistoryEntry[]>;
  findCommittedCsvBatch?(
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<Record<string, unknown> | null>;
  saveCommittedCsvBatch?(input: {
    readonly workspaceId: string;
    readonly idempotencyKey: string;
    readonly fileSha256: string;
    readonly intakeKind: string;
    readonly sourceChannel: string;
    readonly actorUserId: string;
    readonly result: Record<string, unknown>;
  }): Promise<void>;
}

export interface CrmProductPriceRevision {
  readonly id: string;
  readonly productId: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly revisionNo?: number | null;
  readonly effectiveFrom: string;
  readonly createdBy: string;
  readonly createdAt: string;
}
