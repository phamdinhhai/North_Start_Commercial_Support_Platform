import type { AuthContext } from './auth';
import type {
  DurableAcquisitionMode,
  DurableAdaptiveJob,
  DurableAdaptiveRoute,
  DurableObjectType,
  DurableRouteProvider,
  RevisionAwareDelivery,
  RevisionAwareDisposition,
  RevisionFieldConflict,
  RevisionFieldValue,
} from './adaptive-acquisition';

export const ADAPTIVE_ACQUISITION_STORE = Symbol('ADAPTIVE_ACQUISITION_STORE');
export const ADAPTIVE_GOVERNANCE_STORE = Symbol('ADAPTIVE_GOVERNANCE_STORE');
export const ADAPTIVE_RECONCILER_STORE = Symbol('ADAPTIVE_RECONCILER_STORE');
export const ADAPTIVE_CONNECTOR_DISPATCHER = Symbol('ADAPTIVE_CONNECTOR_DISPATCHER');
export const ADAPTIVE_RUNTIME_EXTENSIONS = Symbol('ADAPTIVE_RUNTIME_EXTENSIONS');
export const MEDIA_ASSET_STORE = Symbol('MEDIA_ASSET_STORE');
export const LEAD_FORM_INTAKE_STORE = Symbol('LEAD_FORM_INTAKE_STORE');

export interface AdaptiveRepairProposalView {
  readonly proposalId: string;
  readonly workspaceId: string;
  readonly routeId: string;
  readonly provider: string;
  readonly objectType: string;
  readonly requestedScope: Readonly<Record<string, unknown>>;
  readonly evidenceSummary: string;
  readonly riskLevel: 'low' | 'medium' | 'high';
  readonly status: 'proposed' | 'approved' | 'rejected' | 'dispatched' | 'completed' | 'failed';
  readonly proposedBy: string;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly dispatchedJobId: string | null;
  readonly reconciliationSummary: Readonly<Record<string, unknown>> | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AdaptiveAcquisitionStorePort {
  listRoutes(actor: AuthContext | null): Promise<readonly DurableAdaptiveRoute[]>;
  listJobs(actor: AuthContext | null, limit?: number): Promise<readonly DurableAdaptiveJob[]>;
  upsertRoute(actor: AuthContext | null, route: Omit<DurableAdaptiveRoute, 'workspaceId'>): Promise<DurableAdaptiveRoute>;
  enqueueJob(
    actor: AuthContext | null,
    input: {
      readonly routeId: string;
      readonly mode: DurableAcquisitionMode;
      readonly requiredScopes: readonly string[];
      readonly executionMode: 'offline_fixture' | 'live_authorized';
      readonly requestedBy: DurableAdaptiveJob['requestedBy'];
      readonly partitionStart?: string | null;
      readonly partitionEnd?: string | null;
      readonly maxRetries?: number;
      readonly idempotencySalt?: string;
      readonly operation?: string;
      readonly dataCategory?: string;
    },
  ): Promise<{ readonly job: DurableAdaptiveJob; readonly deduplicated: boolean }>;
  claimLease(
    actor: AuthContext | null,
    jobId: string,
    workerId: string,
    options?: {
      readonly ttlSeconds?: number;
      readonly executionMode?: 'offline_fixture' | 'live_authorized';
      readonly requiredScopes?: readonly string[];
      readonly operation?: string;
      readonly dataCategory?: string;
      readonly reserveRequests?: number;
      readonly reserveBytes?: number;
    },
  ): Promise<DurableAdaptiveJob>;
  advanceCheckpoint(
    actor: AuthContext | null,
    input: {
      readonly jobId: string;
      readonly workerId: string;
      readonly fencingToken: number;
      readonly cursor: string;
      readonly nextStatus: 'running' | 'partial' | 'completed' | 'failed';
      readonly failureReason?: string | null;
      readonly executionReceipt?: Readonly<Record<string, unknown>>;
    },
  ): Promise<DurableAdaptiveJob>;
}

export interface OutboundGrantMeterInput {
  readonly workspaceId: string;
  readonly provider: string;
  readonly accountOrResource: string;
  readonly connectionId: string | null;
  readonly grantRef: string | null;
  readonly routeQualificationState: string;
  readonly operation: string;
  readonly dataCategory: string;
  readonly partitionStart?: string | null;
  readonly partitionEnd?: string | null;
  readonly reserveRequests?: number;
  readonly reserveBytes?: number;
}

export type OutboundGrantMeterOutcome =
  | {
      readonly ok: true;
      readonly grantId: string | null;
      readonly grantKind: 'bounded_live_qualification' | 'operational_read' | null;
      readonly remainingRequests?: number;
      readonly remainingBytes?: number;
    }
  | { readonly ok: false; readonly code: string; readonly reason: string };

export interface AdaptiveGrantSnapshot {
  readonly grantId: string;
  readonly workspaceId: string;
  readonly provider: string;
  readonly accountOrResource: string;
  readonly grantKind: 'bounded_live_qualification' | 'operational_read';
  readonly allowedOperations: readonly string[];
  readonly allowedDataCategories: readonly string[];
  readonly dateWindowStart: string;
  readonly dateWindowEnd: string;
  readonly maxRequests: number;
  readonly requestsUsed: number;
  readonly maxBytes: number;
  readonly bytesUsed: number;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly status: 'active' | 'revoked' | 'expired' | 'exhausted';
}

export interface AdaptiveGovernanceStorePort {
  setKillSwitch(actor: AuthContext | null, provider: string, killed: boolean, reason: string): Promise<void>;
  getGrant?(actor: AuthContext | null, grantId: string): Promise<AdaptiveGrantSnapshot | null>;
  authorizeAndMeterOutboundRequest(input: OutboundGrantMeterInput): Promise<OutboundGrantMeterOutcome>;
  createRepairProposal(
    actor: AuthContext | null,
    input: {
      readonly routeId: string;
      readonly provider: string;
      readonly objectType: string;
      readonly requestedScope: Readonly<Record<string, unknown>>;
      readonly evidenceSummary: string;
      readonly riskLevel: 'low' | 'medium' | 'high';
    },
  ): Promise<AdaptiveRepairProposalView>;
  listRepairProposals(actor: AuthContext | null): Promise<readonly AdaptiveRepairProposalView[]>;
  approveRepairProposal(actor: AuthContext | null, proposalId: string): Promise<AdaptiveRepairProposalView>;
  markProposalDispatched(
    actor: AuthContext | null,
    proposalId: string,
    jobId: string,
    reconciliationSummary?: Readonly<Record<string, unknown>>,
    finalStatus?: 'dispatched' | 'completed',
  ): Promise<AdaptiveRepairProposalView>;
}

export interface AdaptiveConnectorDispatchInput {
  readonly routeId: string;
  readonly connectionId: string;
  readonly workerId: string;
  readonly baseUrl: string;
  readonly executionMode: 'offline_fixture' | 'live_authorized';
  readonly enforceGrantMetering?: boolean;
  readonly dataCategory?: string;
  readonly partitionStart?: string | null;
  readonly partitionEnd?: string | null;
  readonly maxMessagesPerBatch?: number;
  readonly maxBatchesThisRun?: number;
  readonly maxConversations?: number;
  readonly maxMessages?: number;
  readonly maxCallsPerSecondPerPage?: number;
  readonly currentCountMode?: 'offset_from_newest' | 'backward_index_from_total' | 'uncalibrated_single_page';
  readonly allowContactPii?: boolean;
  readonly includeHierarchyEdges?: readonly ('adsets' | 'adgroups' | 'ads' | 'adcreatives' | 'leadgen_forms')[];
  readonly leadFormPageId?: string;
  readonly reportGrain?: 'campaign' | 'adset' | 'adgroup' | 'ad';
  readonly pageSize?: number;
  readonly maxPagesPerRun?: number;
  readonly interactionCategory?: 'sales_inquiry' | 'customer_service' | 'support_ticket' | 'order_follow_up' | 'unknown';
  readonly hasExplicitCommercialTrigger?: boolean;
  readonly existingJobId?: string;
  readonly idempotencySalt?: string;
}

export interface AdaptiveConnectorDispatchResult {
  readonly jobId: string;
  readonly routeId: string;
  readonly provider: DurableRouteProvider;
  readonly executionMode: 'offline_fixture' | 'live_authorized';
  readonly outboundRequestsCount: number;
  readonly outboundBytesCount: number;
  readonly recordsAcquired: number;
  readonly recordsPersisted: number;
  readonly leadsCreated: number;
  readonly historyCompleteness: string;
}

export interface AdaptiveConnectorDispatcherPort {
  dispatchConnectorJob(actor: AuthContext, input: AdaptiveConnectorDispatchInput): Promise<AdaptiveConnectorDispatchResult>;
}

export interface CrossRouteReconciledView {
  readonly canonicalKey: string;
  readonly provider: string;
  readonly accountOrResource?: string;
  readonly objectType: string;
  readonly partitionDay?: string | null;
  readonly lifecycleState?: 'active' | 'deleted' | 'revoked';
  readonly latestEffectiveAt?: string;
  readonly firstIngestedAt?: string;
  readonly lastIngestedAt?: string;
  readonly observedViaRoutes?: readonly string[];
  readonly receiptIds?: readonly string[];
  readonly fieldProvenance?: Readonly<Record<string, { readonly authorityPrecedence?: number }>>;
  readonly resolvedFields: Readonly<Record<string, RevisionFieldValue>>;
  readonly conflicts: readonly RevisionFieldConflict[];
  readonly hasVisibleConflict: boolean;
}

export interface CrossRouteReconcilerPort {
  ingest(
    actor: AuthContext | null,
    delivery: RevisionAwareDelivery,
  ): Promise<{ readonly receiptId: string; readonly disposition: RevisionAwareDisposition; readonly record: CrossRouteReconciledView }>;
  getRecord?(
    actor: AuthContext | null,
    canonicalKey: string,
  ): Promise<CrossRouteReconciledView | null>;
  listCanonical?(
    actor: AuthContext | null,
    provider?: string,
  ): Promise<readonly CrossRouteReconciledView[]>;
}

export interface AdaptiveRuntimeExtensionsPort {
  runPancakeCalibration(actor: AuthContext, input: Record<string, unknown>): Promise<Record<string, unknown>>;
  runPancakeExtendedStream(actor: AuthContext, input: Record<string, unknown>): Promise<Record<string, unknown>>;
  runAdsAsyncReport(actor: AuthContext, input: Record<string, unknown>): Promise<Record<string, unknown>>;
  reconcileNativeAdsCsv(actor: AuthContext, input: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export type MediaDomainKind = 'avatar' | 'conversation_attachment' | 'ad_creative' | 'knowledge_asset';
export type MediaStorageModeKind = 'reference_only' | 'temporary_cache' | 'durable_storage';

export interface MediaAssetView {
  readonly assetId: string;
  readonly workspaceId: string;
  readonly domain: MediaDomainKind;
  readonly storageMode: MediaStorageModeKind;
  readonly state: string;
  readonly provider: string;
  readonly sourceObjectRef: string;
  readonly redactedSourceUrl: string | null;
  readonly mimeType: string | null;
  readonly detectedMimeType: string | null;
  readonly sizeBytes: number | null;
  readonly sha256: string | null;
  readonly retentionExpiresAt: string | null;
  readonly ownerLeadId: string | null;
}

export interface MediaAssetStorePort {
  registerOrFetch(
    actor: AuthContext | null,
    input: {
      readonly domain: MediaDomainKind;
      readonly storageMode: MediaStorageModeKind;
      readonly provider: string;
      readonly sourceObjectRef: string;
      readonly sourceUrl?: string | null;
      readonly mimeType?: string | null;
      readonly contentBytes?: Buffer | null;
      readonly allowLoopbackForSynthetic?: boolean;
      readonly ttlSeconds?: number;
      readonly ownerLeadId?: string | null;
    },
  ): Promise<MediaAssetView>;
  streamAuthorized(
    actor: AuthContext | null,
    assetId: string,
    options?: {
      readonly authorizedLeadIds?: readonly string[];
      readonly authorizedSourceRefs?: readonly string[];
      readonly lazyFetchReference?: boolean;
      readonly allowLoopbackForSynthetic?: boolean;
    },
  ): Promise<{ readonly record: MediaAssetView; readonly bytes: Buffer | null }>;
  refreshFromUpstream(
    actor: AuthContext | null,
    assetId: string,
    upstreamResolver: (existing: MediaAssetView) => Promise<string>,
    options?: { readonly allowLoopbackForSynthetic?: boolean; readonly ttlSeconds?: number },
  ): Promise<MediaAssetView>;
  revoke(actor: AuthContext | null, assetId: string): Promise<MediaAssetView>;
  purgeExpiredTemporaryCache(workspaceId?: string): Promise<number>;
}
