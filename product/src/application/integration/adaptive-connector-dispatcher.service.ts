import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import type {
  AdaptiveAcquisitionStorePort, AdaptiveConnectorDispatcherPort, AdaptiveConnectorDispatchInput,
  AdaptiveConnectorDispatchResult, AdaptiveGovernanceStorePort, CrossRouteReconcilerPort,
} from '../../ports/adaptive-runtime-ports';
import type {
  ApiKeyBundle, CredentialBrokerPort, McpTokenBundle, OAuth2CredentialBundle, PageAccessTokenBundle, SystemUserTokenBundle,
} from '../../ports/connector-credential-bundle';
import type { SourceIntegrationStore } from '../../ports/source-observation';
import type { AdsReportingStore } from '../../ports/ads-reporting';
import { PancakeDurableHistoryService } from './pancake-durable-history.service';
import type { PancakeHistoricalPageSource } from './pancake-resumable-history';
import { isRecord } from './pancake-token-normalize';
import type { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import { dispatchNativeAdsAcquisition, type NativeAdsHierarchyEdge } from './adaptive-ads-native-dispatcher';
import {
  assertMetaLeadFormsPageAuthorized,
  PACKET1_DEFAULT_CUSTOMER_MAX_PAGES,
  readBoundedResponseUtf8,
  resolveImmutablePancakeGrantScope,
  scrubSecretText,
  type ResolvedPancakeGrantScope,
} from './adaptive-grant-scope';
import { loadVerifiedPancakeCalibrationMode, resolveBoundPancakeCurrentCountMode } from './pancake-calibration.service';
import { executePancakeDurableCustomerDirectoryJob, type CanonicalCustomerProjector } from './pancake-durable-customer-directory.service';
import { fetchPancakeCustomerDirectory } from './pancake-native-customer-context';

export const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const PANCAKE_V2_CONVERSATIONS_PAGE_SIZE = 60;
const PANCAKE_V1_MESSAGES_PAGE_SIZE = 30;
const PANCAKE_V1_CUSTOMERS_PAGE_SIZE = 100;

export const OFFICIAL_LIVE_PROVIDER_ORIGINS: Readonly<Record<'pancake' | 'meta-ads' | 'tiktok-ads', string>> = Object.freeze({
  pancake: 'https://pages.fm',
  'meta-ads': 'https://graph.facebook.com',
  'tiktok-ads': 'https://business-api.tiktok.com',
});

export interface AdaptiveDispatcherCredential {
  readonly pancakePageAccessToken?: string;
  readonly metaAccessToken?: string;
  readonly tiktokAccessToken?: string;
}

export type AdaptiveCredentialResolver = (req: {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly provider: DurableAdaptiveRoute['provider'];
  readonly accountOrResource: string;
}) => Promise<AdaptiveDispatcherCredential>;

export interface AdaptiveDispatcherOptions {
  readonly credentialBroker?: CredentialBrokerPort;
  readonly resolveCredential?: AdaptiveCredentialResolver;
  readonly maxResponseBytes?: number;
  readonly requestTimeoutMs?: number;
  readonly maxRateLimitRetries?: number;
  readonly retryBaseDelayMs?: number;
  readonly fetcher?: typeof fetch;
  readonly adsReportingStore?: AdsReportingStore | null;
  readonly adsDestinationBridge?: AdsConnectorDestinationBridge | null;
  readonly projectCanonicalCustomer?: CanonicalCustomerProjector;
}

interface MeteredRequestOpts {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly executionMode: 'offline_fixture' | 'live_authorized';
  readonly enforceGrantMetering: boolean;
  readonly operation: string;
  readonly dataCategory: string;
  readonly partitionStart?: string | null;
  readonly partitionEnd?: string | null;
  readonly headers?: Record<string, string>;
  readonly secretToRedact?: string;
  readonly stats: { requests: number; bytes: number };
}

function resolveBoundaryOrigin(
  provider: DurableAdaptiveRoute['provider'],
  rawUrl: string | undefined,
  executionMode: 'offline_fixture' | 'live_authorized',
): string {
  if (executionMode === 'offline_fixture') {
    let parsed: URL;
    try { parsed = new URL((rawUrl ?? '').trim()); } catch { throw new DurableAdaptiveError('BOUNDARY_URL_INVALID', 400); }
    if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') {
      throw new DurableAdaptiveError('SYNTHETIC_BOUNDARY_MUST_BE_LOOPBACK', 403, 'offline_fixture may only target 127.0.0.1 loopback synthetic provider');
    }
    return parsed.origin;
  }
  if (provider !== 'pancake' && provider !== 'meta-ads' && provider !== 'tiktok-ads') {
    throw new DurableAdaptiveError('UNSUPPORTED_LIVE_PROVIDER', 400);
  }
  const officialOrigin = OFFICIAL_LIVE_PROVIDER_ORIGINS[provider];
  const supplied = (rawUrl ?? '').trim();
  if (supplied) {
    let parsed: URL;
    try { parsed = new URL(supplied); } catch { throw new DurableAdaptiveError('BOUNDARY_URL_INVALID', 400); }
    if (parsed.protocol !== 'https:' || parsed.origin !== officialOrigin || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new DurableAdaptiveError('LIVE_ORIGIN_NOT_ALLOWLISTED', 403, `live_authorized mode only permits official server-side origin for ${provider}`);
    }
  }
  return officialOrigin;
}

/**
 * B.2 / P02 Real NestJS-Composed Adaptive Connector Dispatcher.
 * Enforces server-side allowlisted provider origins & credential custody in live_authorized mode,
 * official Pancake/Meta/TikTok API paths, streaming byte caps & timeouts during body reads,
 * atomic per-request/per-byte grant metering, and HTTP 200 provider error quirk detection.
 */
export class AdaptiveConnectorDispatcherService implements AdaptiveConnectorDispatcherPort {
  private readonly pancakeHistory: PancakeDurableHistoryService;
  private readonly credentialBroker?: CredentialBrokerPort;
  private readonly resolveCredential?: AdaptiveCredentialResolver;
  private readonly maxResponseBytes: number;
  private readonly requestTimeoutMs: number;
  private readonly maxRateLimitRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetcher: typeof fetch;
  private readonly adsReportingStore?: AdsReportingStore | null;
  private readonly adsDestinationBridge?: AdsConnectorDestinationBridge | null;
  private readonly projectCanonicalCustomer?: CanonicalCustomerProjector;

  constructor(
    private readonly acquisition: AdaptiveAcquisitionStorePort,
    private readonly governance: AdaptiveGovernanceStorePort,
    private readonly reconciler: CrossRouteReconcilerPort,
    private readonly sourceStore: Pick<SourceIntegrationStore, 'intake'> & Partial<Pick<SourceIntegrationStore, 'getConnection'>>,
    options: AdaptiveDispatcherOptions = {},
  ) {
    this.pancakeHistory = new PancakeDurableHistoryService(acquisition, reconciler, sourceStore);
    this.credentialBroker = options.credentialBroker;
    this.resolveCredential = options.resolveCredential;
    this.maxResponseBytes = Math.max(256, options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES);
    this.requestTimeoutMs = Math.max(250, options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    this.maxRateLimitRetries = Math.max(0, Math.min(3, Math.trunc(options.maxRateLimitRetries ?? 0)));
    this.retryBaseDelayMs = Math.max(0, Math.min(2_000, Math.trunc(options.retryBaseDelayMs ?? 25)));
    this.fetcher = options.fetcher ?? fetch;
    this.adsReportingStore = options.adsReportingStore ?? null;
    this.adsDestinationBridge = options.adsDestinationBridge ?? null;
    this.projectCanonicalCustomer = options.projectCanonicalCustomer;
  }

  private async resolveLiveCredential(workspaceId: string, connectionId: string, route: DurableAdaptiveRoute): Promise<AdaptiveDispatcherCredential> {
    if (this.resolveCredential) {
      return this.resolveCredential({ workspaceId, connectionId, provider: route.provider, accountOrResource: route.accountOrResource });
    }
    if (!this.credentialBroker) {
      throw new DurableAdaptiveError('LIVE_CREDENTIAL_REQUIRED', 403, 'Server-side credential broker is required for live_authorized dispatch');
    }
    const candidatesByProvider: Record<'pancake' | 'meta-ads' | 'tiktok-ads', readonly string[]> = {
      pancake: ['pancake-page-token-api', 'pancake-remote-mcp'],
      'meta-ads': ['meta-system-user-token', 'meta-ads-oauth', 'meta-ads-mcp'],
      'tiktok-ads': ['tiktok-ads-oauth', 'tiktok-ads-mcp'],
    };
    for (const connectorId of candidatesByProvider[route.provider as 'pancake' | 'meta-ads' | 'tiktok-ads'] ?? []) {
      try {
        const { bundle } = await this.credentialBroker.resolve<PageAccessTokenBundle | ApiKeyBundle | McpTokenBundle | SystemUserTokenBundle | OAuth2CredentialBundle>({
          workspaceId, connectionId, connectorId, resourceId: route.accountOrResource, capability: 'sync', executionMode: 'live', connectionStatus: 'active',
        });
        if (route.provider === 'pancake') {
          const tok = bundle.strategy === 'page-access-token' ? bundle.pageAccessToken : bundle.strategy === 'mcp-token' ? bundle.mcpToken : bundle.strategy === 'api-key' ? bundle.apiKey : undefined;
          if (tok) return { pancakePageAccessToken: tok };
        } else if (route.provider === 'meta-ads') {
          const tok = bundle.strategy === 'system-user-token' ? bundle.systemUserToken : bundle.strategy === 'oauth2-bundle' ? bundle.accessToken : bundle.strategy === 'mcp-token' ? bundle.mcpToken : undefined;
          if (tok) return { metaAccessToken: tok };
        } else if (route.provider === 'tiktok-ads') {
          const tok = bundle.strategy === 'oauth2-bundle' ? bundle.accessToken : bundle.strategy === 'mcp-token' ? bundle.mcpToken : bundle.strategy === 'api-key' ? bundle.apiKey : undefined;
          if (tok) return { tiktokAccessToken: tok };
        }
      } catch { continue; }
    }
    throw new DurableAdaptiveError('LIVE_CREDENTIAL_UNAVAILABLE', 403, `Unable to resolve active live credential for ${route.provider}`);
  }

  private async meterGrant(
    route: DurableAdaptiveRoute,
    opts: MeteredRequestOpts,
    reserveRequests: number,
    reserveBytes: number,
  ): Promise<{ readonly remainingRequests?: number; readonly remainingBytes?: number }> {
    const outcome = await this.governance.authorizeAndMeterOutboundRequest({
      workspaceId: opts.workspaceId, provider: route.provider, accountOrResource: route.accountOrResource,
      connectionId: route.connectionId ?? opts.connectionId, grantRef: route.authorizationGrantRef,
      routeQualificationState: route.qualificationState, operation: opts.operation, dataCategory: opts.dataCategory,
      partitionStart: opts.partitionStart, partitionEnd: opts.partitionEnd, reserveRequests, reserveBytes,
    });
    if (!outcome.ok) throw new DurableAdaptiveError(outcome.code, 403, scrubSecretText(outcome.reason, opts.secretToRedact));
    return { remainingRequests: outcome.remainingRequests, remainingBytes: outcome.remainingBytes };
  }

  private async meteredGetJson<T>(route: DurableAdaptiveRoute, url: string, opts: MeteredRequestOpts): Promise<T> {
    const mustMeter = opts.executionMode === 'live_authorized' || opts.enforceGrantMetering;
    for (let attempt = 0; attempt <= this.maxRateLimitRetries; attempt += 1) {
      let streamByteCeiling = this.maxResponseBytes;
      let grantByteCapped = false;
      if (mustMeter) {
        const pre = await this.meterGrant(route, opts, 1, 0);
        if (typeof pre.remainingBytes === 'number') {
          if (pre.remainingBytes <= 0) {
            throw new DurableAdaptiveError('GRANT_BYTE_BUDGET_EXHAUSTED', 403, 'Grant byte budget exhausted before outbound fetch');
          }
          if (pre.remainingBytes < streamByteCeiling) {
            streamByteCeiling = pre.remainingBytes;
            grantByteCapped = true;
          }
        }
      }

      let res: Response;
      try {
        res = await this.fetcher(url, {
          method: 'GET', headers: { accept: 'application/json', ...(opts.headers ?? {}) },
          redirect: 'error', signal: AbortSignal.timeout(this.requestTimeoutMs),
        });
      } catch (error) {
        throw new DurableAdaptiveError('PROVIDER_FETCH_FAILED', 502, error instanceof Error ? scrubSecretText(error.message, opts.secretToRedact) : 'Provider fetch failed');
      }

      let rawText: string;
      let byteLen: number;
      try {
        const bounded = await readBoundedResponseUtf8(res, streamByteCeiling);
        rawText = bounded.text;
        byteLen = bounded.bytes;
      } catch (error) {
        if (error instanceof DurableAdaptiveError) {
          if (grantByteCapped && error.code === 'PROVIDER_RESPONSE_TOO_LARGE') {
            throw new DurableAdaptiveError('GRANT_BYTE_BUDGET_EXHAUSTED', 403, 'Response stream aborted: exceeded remaining grant byte budget');
          }
          throw error;
        }
        throw new DurableAdaptiveError('PROVIDER_STREAM_FAILED', 502, error instanceof Error ? scrubSecretText(error.message, opts.secretToRedact) : 'Response stream failed');
      }

      opts.stats.requests += 1;
      opts.stats.bytes += byteLen;
      if (mustMeter && byteLen > 0) await this.meterGrant(route, opts, 0, byteLen);

      if (res.status === 429 && attempt < this.maxRateLimitRetries) {
        const retryAfterSec = Number(res.headers?.get?.('retry-after') ?? '');
        const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec >= 0
          ? Math.min(2_000, Math.round(retryAfterSec * 1000))
          : this.retryBaseDelayMs * (attempt + 1);
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      if (!res.ok) throw new DurableAdaptiveError(res.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_HTTP_ERROR', 502, `HTTP ${res.status}`);
      if (opts.secretToRedact && (rawText.includes(opts.secretToRedact) || rawText.includes(encodeURIComponent(opts.secretToRedact)))) {
        throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed secret-echo safety check');
      }

      let parsed: unknown;
      try { parsed = JSON.parse(rawText); } catch { throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from provider'); }
      if (route.provider === 'pancake' && isRecord(parsed) && parsed.success === false) {
        throw new DurableAdaptiveError('PROVIDER_API_ERROR', 502, typeof parsed.message === 'string' ? scrubSecretText(parsed.message, opts.secretToRedact) : 'Pancake returned success=false');
      }
      if (route.provider === 'tiktok-ads' && isRecord(parsed) && typeof parsed.code === 'number' && parsed.code !== 0) {
        throw new DurableAdaptiveError(parsed.code === 40100 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_API_ERROR', 502, typeof parsed.message === 'string' ? scrubSecretText(parsed.message, opts.secretToRedact) : `TikTok returned code ${parsed.code}`);
      }
      return parsed as T;
    }
    throw new DurableAdaptiveError('PROVIDER_RATE_LIMITED', 502, 'HTTP 429');
  }

  async dispatchConnectorJob(actor: AuthContext, input: AdaptiveConnectorDispatchInput): Promise<AdaptiveConnectorDispatchResult> {
    if (actor.role !== 'admin') throw new DurableAdaptiveError('FORBIDDEN', 403);
    const routes = await this.acquisition.listRoutes(actor);
    const route = routes.find((r) => r.routeId === input.routeId);
    if (!route) throw new DurableAdaptiveError('ROUTE_NOT_FOUND', 404);
    const baseOrigin = resolveBoundaryOrigin(route.provider, input.baseUrl, input.executionMode);
    const isLive = input.executionMode === 'live_authorized';

    const liveCred = isLive ? await this.resolveLiveCredential(actor.workspaceId, input.connectionId, route) : {};
    const stats = { requests: 0, bytes: 0 };
    const serverDerivedCategory = route.provider === 'pancake'
      ? (route.objectType === 'customer_profile' ? 'customer_directory' : 'conversation_metadata')
      : 'ads_insights';
    if (isLive && input.dataCategory && input.dataCategory !== serverDerivedCategory) {
      throw new DurableAdaptiveError('GRANT_DATA_CATEGORY_MISMATCH', 403, `Caller-supplied category ${input.dataCategory} cannot override server-derived category ${serverDerivedCategory}`);
    }

    // §2 Load immutable persisted grant server-side (when store supports getGrant & grantRef is bound)
    const persistedGrant = route.authorizationGrantRef && this.governance.getGrant
      ? await this.governance.getGrant(actor, route.authorizationGrantRef)
      : null;
    if (isLive && this.governance.getGrant && !persistedGrant) {
      throw new DurableAdaptiveError('GRANT_REQUIRED', 403, 'Persisted adaptive_acquisition_grant required for live_authorized dispatch');
    }

    const effectivePartitionStart = input.partitionStart ?? persistedGrant?.dateWindowStart ?? null;
    const effectivePartitionEnd = input.partitionEnd ?? persistedGrant?.dateWindowEnd ?? null;
    if (persistedGrant && effectivePartitionStart && effectivePartitionEnd) {
      if (effectivePartitionStart < persistedGrant.dateWindowStart || effectivePartitionEnd > persistedGrant.dateWindowEnd) {
        throw new DurableAdaptiveError(
          'GRANT_DATE_WINDOW_EXCEEDED', 403,
          `Requested partition ${effectivePartitionStart}..${effectivePartitionEnd} widens grant ${persistedGrant.dateWindowStart}..${persistedGrant.dateWindowEnd}`,
        );
      }
    }

    const meterBase: MeteredRequestOpts = {
      workspaceId: actor.workspaceId, connectionId: input.connectionId, executionMode: input.executionMode,
      enforceGrantMetering: Boolean(input.enforceGrantMetering || isLive), operation: 'backfill',
      dataCategory: isLive ? serverDerivedCategory : (input.dataCategory ?? serverDerivedCategory),
      partitionStart: effectivePartitionStart, partitionEnd: effectivePartitionEnd, stats,
    };

    if (route.provider === 'pancake') {
      const grantScope = persistedGrant || !isLive
        ? resolveImmutablePancakeGrantScope({
            grant: persistedGrant, isLive, provider: route.provider,
            accountOrResource: route.accountOrResource, workspaceId: actor.workspaceId,
            callerPartitionStart: input.partitionStart, callerPartitionEnd: input.partitionEnd,
            callerMaxConversations: input.maxConversations, callerMaxMessages: input.maxMessages,
            callerMaxCallsPerSecond: input.maxCallsPerSecondPerPage, callerAllowContactPii: input.allowContactPii,
          })
        : null;
      if (route.objectType === 'customer_profile') {
        const pageId = route.accountOrResource;
        const tok = liveCred.pancakePageAccessToken;
        if (isLive && !tok) throw new DurableAdaptiveError('LIVE_CREDENTIAL_UNAVAILABLE', 403, 'Missing Pancake page_access_token');
        return executePancakeDurableCustomerDirectoryJob({
          actor, route, workerId: input.workerId, executionMode: input.executionMode,
          grantScope, partitionStart: effectivePartitionStart, partitionEnd: effectivePartitionEnd,
          pageSize: input.pageSize, maxPagesPerRun: input.maxPagesPerRun,
          existingJobId: input.existingJobId, idempotencySalt: input.idempotencySalt,
          stats, acquisition: this.acquisition, reconciler: this.reconciler,
          projectCanonicalCustomer: this.projectCanonicalCustomer,
          fetchPage: async ({ sinceSec, untilSec, pageNumber, pageSize }) => {
            const u = isLive
              ? new URL(`/api/public_api/v1/pages/${encodeURIComponent(pageId)}/page_customers`, baseOrigin)
              : new URL(`/v1/pages/${encodeURIComponent(pageId)}/page_customers`, baseOrigin);
            if (isLive && tok) u.searchParams.set('page_access_token', tok);
            u.searchParams.set('since', String(sinceSec)); u.searchParams.set('until', String(untilSec));
            u.searchParams.set('page_number', String(pageNumber)); u.searchParams.set('page_size', String(pageSize));
            const payload = await this.meteredGetJson<{ readonly customers?: readonly Record<string, unknown>[]; readonly data?: readonly Record<string, unknown>[]; readonly total?: number }>(
              route, u.toString(), { ...meterBase, secretToRedact: tok },
            );
            return { customers: Array.isArray(payload.customers) ? payload.customers : Array.isArray(payload.data) ? payload.data : [], total: typeof payload.total === 'number' ? payload.total : null };
          },
        });
      }
      const verifiedMode = isLive ? await loadVerifiedPancakeCalibrationMode(this.reconciler, actor, route.accountOrResource) : null;
      const boundCurrentCountMode = resolveBoundPancakeCurrentCountMode({
        isLive, callerRequestedMode: input.currentCountMode, verifiedServerMode: verifiedMode,
      });
      const source = this.buildPancakeSource(route, baseOrigin, isLive, liveCred.pancakePageAccessToken, meterBase, grantScope);
      const res = await this.pancakeHistory.executeResumableHistoryJob(actor, {
        routeId: route.routeId, connectionId: input.connectionId, pageId: route.accountOrResource,
        workerId: input.workerId, source, executionMode: input.executionMode,
        conversationBatchSize: isLive ? PANCAKE_V2_CONVERSATIONS_PAGE_SIZE : undefined,
        maxMessagesPerBatch: input.maxMessagesPerBatch ?? 100, maxBatchesThisRun: input.maxBatchesThisRun ?? 4,
        maxConversations: grantScope?.maxConversations ?? input.maxConversations,
        maxMessages: grantScope?.maxMessages ?? input.maxMessages,
        grantWindowStart: grantScope?.grantWindowStartUtc ?? null,
        grantWindowEndExclusive: grantScope?.grantWindowEndExclusiveUtc ?? null,
        sinceSec: grantScope?.sinceSec, untilSec: grantScope?.untilSec,
        maxCallsPerSecondPerPage: grantScope?.maxCallsPerSecondPerPage ?? input.maxCallsPerSecondPerPage,
        currentCountMode: boundCurrentCountMode,
        mediaRetrievalAuthorized: grantScope?.mediaRetrievalAuthorized ?? false,
        allowContactPii: grantScope?.allowContactPii ?? false,
        dataCategory: meterBase.dataCategory, partitionStart: effectivePartitionStart, partitionEnd: effectivePartitionEnd,
        interactionCategory: input.interactionCategory ?? 'unknown', hasExplicitCommercialTrigger: input.hasExplicitCommercialTrigger === true,
        existingJobId: input.existingJobId, idempotencySalt: input.idempotencySalt,
      });
      return {
        jobId: res.jobId, routeId: route.routeId, provider: route.provider, executionMode: input.executionMode,
        outboundRequestsCount: stats.requests, outboundBytesCount: stats.bytes,
        recordsAcquired: res.totalMessagesAcquired, recordsPersisted: res.totalReceiptsPersisted,
        leadsCreated: res.totalLeadsCreated, historyCompleteness: res.historyCompleteness,
      };
    }

    // §1 / §4 Meta Lead Forms stay excluded unless BOTH ads_lead_forms AND Page-specific authorization are established!
    const requestedEdges = (input.includeHierarchyEdges ?? []) as readonly NativeAdsHierarchyEdge[];
    if (isLive && requestedEdges.includes('leadgen_forms')) {
      assertMetaLeadFormsPageAuthorized(persistedGrant, input.leadFormPageId);
    }

    return dispatchNativeAdsAcquisition({
      actor, route, connectionId: input.connectionId, workerId: input.workerId,
      baseOrigin, executionMode: input.executionMode, metaApiVersion: 'v25.0',
      accessToken: route.provider === 'meta-ads' ? liveCred.metaAccessToken : liveCred.tiktokAccessToken,
      partitionStart: effectivePartitionStart, partitionEnd: effectivePartitionEnd,
      includeHierarchyEdges: requestedEdges.length > 0 ? requestedEdges : undefined,
      leadFormPageId: input.leadFormPageId,
      reportGrain: input.reportGrain,
      pageSize: input.pageSize,
      maxPagesPerRun: input.maxPagesPerRun,
      existingJobId: input.existingJobId, idempotencySalt: input.idempotencySalt,
      stats, acquisition: this.acquisition, reconciler: this.reconciler,
      adsReportingStore: this.adsReportingStore, adsDestinationBridge: this.adsDestinationBridge,
      meteredFetch: async (req) => this.meteredGetJson(route, req.url, {
        ...meterBase,
        dataCategory: isLive ? req.dataCategory : (input.dataCategory ?? req.dataCategory),
        operation: req.operation ?? meterBase.operation,
        headers: req.headers, secretToRedact: req.secretToRedact,
      }),
    });
  }

  private buildPancakeSource(
    route: DurableAdaptiveRoute, baseOrigin: string, isLive: boolean, pancakeToken: string | undefined,
    meterBase: MeteredRequestOpts, grantScope: ResolvedPancakeGrantScope | null,
  ): PancakeHistoricalPageSource {
    const pageId = route.accountOrResource;
    if (!isLive) {
      return {
        fetchConversationDirectory: async (offset, limit) => {
          const payload = await this.meteredGetJson<{ readonly conversations?: readonly Record<string, unknown>[] } | readonly Record<string, unknown>[]>(
            route, `${baseOrigin}/v1/pages/${encodeURIComponent(pageId)}/conversations?offset=${offset}&limit=${limit}`, meterBase,
          );
          return Array.isArray(payload) ? payload : ((payload as { readonly conversations?: readonly Record<string, unknown>[] }).conversations ?? []);
        },
        fetchConversationMessages: async (convId, offset, limit) =>
          this.meteredGetJson(route, `${baseOrigin}/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(convId)}/messages?offset=${offset}&limit=${limit}`, meterBase),
        fetchCustomerProfile: async (customerId) =>
          this.meteredGetJson(route, `${baseOrigin}/v1/pages/${encodeURIComponent(pageId)}/customers/${encodeURIComponent(customerId)}`, meterBase),
      };
    }

    if (!pancakeToken) throw new DurableAdaptiveError('LIVE_CREDENTIAL_UNAVAILABLE', 403, 'Missing Pancake page_access_token');
    const customerCache = new Map<string, Record<string, unknown>>();
    let customersLoaded = false;
    return {
      paginationMode: 'pancake_native_v1',
      fetchConversationDirectory: async (_offset, _limit, lastConversationId, query) => {
        const u = new URL(`/api/public_api/v2/pages/${encodeURIComponent(pageId)}/conversations`, baseOrigin);
        u.searchParams.set('page_access_token', pancakeToken);
        if (lastConversationId) u.searchParams.set('last_conversation_id', lastConversationId);
        if (query?.sinceSec !== undefined) u.searchParams.set('since', String(query.sinceSec));
        if (query?.untilSec !== undefined) u.searchParams.set('until', String(query.untilSec));
        if (query?.orderBy) u.searchParams.set('order_by', query.orderBy);
        if (query?.fields) u.searchParams.set('fields', query.fields);
        const payload = await this.meteredGetJson<{ readonly conversations?: readonly Record<string, unknown>[] }>(route, u.toString(), { ...meterBase, secretToRedact: pancakeToken });
        return Array.isArray(payload.conversations) ? payload.conversations : [];
      },
      fetchConversationMessages: async (conversationId, currentCount) => {
        const u = new URL(`/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(conversationId)}/messages`, baseOrigin);
        u.searchParams.set('page_access_token', pancakeToken);
        if (currentCount > 0) u.searchParams.set('current_count', String(currentCount));
        const payload = await this.meteredGetJson<Record<string, unknown>>(route, u.toString(), { ...meterBase, secretToRedact: pancakeToken });
        const messages = Array.isArray(payload.messages) ? (payload.messages as Record<string, unknown>[]) : [];
        return {
          messages, hasMore: messages.length >= PANCAKE_V1_MESSAGES_PAGE_SIZE,
          pageId: typeof payload.page_id === 'string' ? payload.page_id : null,
          conversationId: typeof payload.conversation_id === 'string' ? payload.conversation_id : null,
          messageCount: typeof payload.message_count === 'number' ? payload.message_count : null,
          rawResponse: payload,
        };
      },
      // §3 Canonical multi-page customer directory acquisition using approved grant date window (zero Date.now()-30d fallback!)
      fetchCustomerProfile: async (customerId) => {
        if (!customersLoaded) {
          customersLoaded = true;
          if (grantScope?.allowCustomerDirectory === false) return null;
          const nowSec = Math.floor(Date.now() / 1000);
          const sinceSec = grantScope?.sinceSec ?? (nowSec - 14 * 86400);
          const untilSec = grantScope?.untilSec ?? nowSec;
          const dir = await fetchPancakeCustomerDirectory({
            workspaceId: meterBase.workspaceId, accountId: pageId, pageId,
            sinceSec, untilSec, pageSize: PANCAKE_V1_CUSTOMERS_PAGE_SIZE,
            maxPages: PACKET1_DEFAULT_CUSTOMER_MAX_PAGES,
            allowContactPii: grantScope?.allowContactPii === true,
            fetchPage: async ({ pageNumber, pageSize }) => {
              const u = new URL(`/api/public_api/v1/pages/${encodeURIComponent(pageId)}/page_customers`, baseOrigin);
              u.searchParams.set('page_access_token', pancakeToken);
              u.searchParams.set('since', String(sinceSec));
              u.searchParams.set('until', String(untilSec));
              u.searchParams.set('page_number', String(pageNumber));
              u.searchParams.set('page_size', String(pageSize));
              const payload = await this.meteredGetJson<{ readonly customers?: readonly Record<string, unknown>[]; readonly data?: readonly Record<string, unknown>[]; readonly total?: number }>(
                route, u.toString(), { ...meterBase, secretToRedact: pancakeToken },
              );
              const customers = Array.isArray(payload.customers) ? payload.customers : Array.isArray(payload.data) ? payload.data : [];
              return { customers, total: typeof payload.total === 'number' ? payload.total : null };
            },
          });
          for (const rec of dir.records) {
            const rawLike: Record<string, unknown> = {
              id: rec.identity.pageCustomerId, psid: rec.identity.psid, customer_id: rec.identity.globalCustomerId,
              name: rec.name, avatar: rec.avatarUrl, updated_at: rec.updatedAt,
              aiTrainingAuthorized: false, identityEvidence: rec.identity,
            };
            if (rec.identity.pageCustomerId) customerCache.set(rec.identity.pageCustomerId, rawLike);
            if (rec.identity.psid) customerCache.set(rec.identity.psid, rawLike);
          }
        }
        return customerCache.get(customerId) ?? null;
      },
    };
  }
}
