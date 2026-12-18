import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import type {
  AdaptiveAcquisitionStorePort, AdaptiveConnectorDispatcherPort, AdaptiveConnectorDispatchInput,
  AdaptiveConnectorDispatchResult, AdaptiveGovernanceStorePort, CrossRouteReconcilerPort,
} from '../../ports/adaptive-runtime-ports';
import type {
  ApiKeyBundle, CredentialBrokerPort, OAuth2CredentialBundle, PageAccessTokenBundle, SystemUserTokenBundle,
} from '../../ports/connector-credential-bundle';
import type { SourceIntegrationStore } from '../../ports/source-observation';
import { PancakeDurableHistoryService } from './pancake-durable-history.service';
import type { PancakeHistoricalPageSource } from './pancake-resumable-history';
import { isRecord, redactSensitiveUrlTokens } from './pancake-token-normalize';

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
  readonly fetcher?: typeof fetch;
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

function scrubSecretText(text: string, secret?: string): string {
  let out = redactSensitiveUrlTokens(text);
  if (secret && secret.length >= 4) {
    out = out.split(secret).join('[REDACTED]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) out = out.split(encoded).join('[REDACTED]');
  }
  return out;
}

async function readBoundedResponseUtf8(res: Response, maxBytes: number): Promise<{ readonly text: string; readonly bytes: number }> {
  const declaredLen = res.headers?.get('content-length');
  if (declaredLen !== null && declaredLen !== undefined && Number.isFinite(Number(declaredLen)) && Number(declaredLen) > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new DurableAdaptiveError('PROVIDER_RESPONSE_TOO_LARGE', 413, `Response content-length exceeds ${maxBytes} byte cap`);
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new DurableAdaptiveError('PROVIDER_RESPONSE_TOO_LARGE', 413, `Streaming response exceeded ${maxBytes} byte cap`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock?.();
    }
    return { text: Buffer.concat(chunks).toString('utf8'), bytes: totalBytes };
  }
  const rawText = await res.text();
  const bytes = Buffer.byteLength(rawText, 'utf8');
  if (bytes > maxBytes) throw new DurableAdaptiveError('PROVIDER_RESPONSE_TOO_LARGE', 413, `Response exceeded ${maxBytes} byte cap`);
  return { text: rawText, bytes };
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
  private readonly fetcher: typeof fetch;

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
    this.fetcher = options.fetcher ?? fetch;
  }

  private async resolveLiveCredential(workspaceId: string, connectionId: string, route: DurableAdaptiveRoute): Promise<AdaptiveDispatcherCredential> {
    if (this.resolveCredential) {
      return this.resolveCredential({ workspaceId, connectionId, provider: route.provider, accountOrResource: route.accountOrResource });
    }
    if (!this.credentialBroker) {
      throw new DurableAdaptiveError('LIVE_CREDENTIAL_REQUIRED', 403, 'Server-side credential broker is required for live_authorized dispatch');
    }
    const candidatesByProvider: Record<'pancake' | 'meta-ads' | 'tiktok-ads', readonly string[]> = {
      pancake: ['pancake-page-token-api'], 'meta-ads': ['meta-system-user-token', 'meta-ads-oauth'], 'tiktok-ads': ['tiktok-ads-oauth'],
    };
    for (const connectorId of candidatesByProvider[route.provider as 'pancake' | 'meta-ads' | 'tiktok-ads'] ?? []) {
      try {
        const { bundle } = await this.credentialBroker.resolve<PageAccessTokenBundle | ApiKeyBundle | SystemUserTokenBundle | OAuth2CredentialBundle>({
          workspaceId, connectionId, connectorId, resourceId: route.accountOrResource, capability: 'sync', executionMode: 'live', connectionStatus: 'active',
        });
        if (route.provider === 'pancake') {
          const tok = bundle.strategy === 'page-access-token' ? bundle.pageAccessToken : bundle.strategy === 'api-key' ? bundle.apiKey : undefined;
          if (tok) return { pancakePageAccessToken: tok };
        } else if (route.provider === 'meta-ads') {
          const tok = bundle.strategy === 'system-user-token' ? bundle.systemUserToken : bundle.strategy === 'oauth2-bundle' ? bundle.accessToken : undefined;
          if (tok) return { metaAccessToken: tok };
        } else if (route.provider === 'tiktok-ads') {
          const tok = bundle.strategy === 'oauth2-bundle' ? bundle.accessToken : bundle.strategy === 'api-key' ? bundle.apiKey : undefined;
          if (tok) return { tiktokAccessToken: tok };
        }
      } catch { continue; }
    }
    throw new DurableAdaptiveError('LIVE_CREDENTIAL_UNAVAILABLE', 403, `Unable to resolve active live credential for ${route.provider}`);
  }

  private async meterGrant(route: DurableAdaptiveRoute, opts: MeteredRequestOpts, reserveRequests: number, reserveBytes: number): Promise<void> {
    const outcome = await this.governance.authorizeAndMeterOutboundRequest({
      workspaceId: opts.workspaceId, provider: route.provider, accountOrResource: route.accountOrResource,
      connectionId: route.connectionId ?? opts.connectionId, grantRef: route.authorizationGrantRef,
      routeQualificationState: route.qualificationState, operation: opts.operation, dataCategory: opts.dataCategory,
      partitionStart: opts.partitionStart, partitionEnd: opts.partitionEnd, reserveRequests, reserveBytes,
    });
    if (!outcome.ok) throw new DurableAdaptiveError(outcome.code, 403, scrubSecretText(outcome.reason, opts.secretToRedact));
  }

  private async meteredGetJson<T>(route: DurableAdaptiveRoute, url: string, opts: MeteredRequestOpts): Promise<T> {
    const mustMeter = opts.executionMode === 'live_authorized' || opts.enforceGrantMetering;
    if (mustMeter) await this.meterGrant(route, opts, 1, 0);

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
      const bounded = await readBoundedResponseUtf8(res, this.maxResponseBytes);
      rawText = bounded.text;
      byteLen = bounded.bytes;
    } catch (error) {
      if (error instanceof DurableAdaptiveError) throw error;
      throw new DurableAdaptiveError('PROVIDER_STREAM_FAILED', 502, error instanceof Error ? scrubSecretText(error.message, opts.secretToRedact) : 'Response stream failed');
    }

    opts.stats.requests += 1;
    opts.stats.bytes += byteLen;
    if (mustMeter && byteLen > 0) await this.meterGrant(route, opts, 0, byteLen);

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

  async dispatchConnectorJob(actor: AuthContext, input: AdaptiveConnectorDispatchInput): Promise<AdaptiveConnectorDispatchResult> {
    if (actor.role !== 'admin') throw new DurableAdaptiveError('FORBIDDEN', 403);
    const routes = await this.acquisition.listRoutes(actor);
    const route = routes.find((r) => r.routeId === input.routeId);
    if (!route) throw new DurableAdaptiveError('ROUTE_NOT_FOUND', 404);
    const baseOrigin = resolveBoundaryOrigin(route.provider, input.baseUrl, input.executionMode);
    const isLive = input.executionMode === 'live_authorized';

    const liveCred = isLive ? await this.resolveLiveCredential(actor.workspaceId, input.connectionId, route) : {};
    const stats = { requests: 0, bytes: 0 };
    const meterBase: MeteredRequestOpts = {
      workspaceId: actor.workspaceId, connectionId: input.connectionId, executionMode: input.executionMode,
      enforceGrantMetering: Boolean(input.enforceGrantMetering || isLive), operation: 'backfill',
      dataCategory: input.dataCategory ?? (route.provider === 'pancake' ? 'conversation_metadata' : 'ads_insights'),
      partitionStart: input.partitionStart, partitionEnd: input.partitionEnd, stats,
    };

    if (route.provider === 'pancake') {
      const source = this.buildPancakeSource(route, baseOrigin, isLive, liveCred.pancakePageAccessToken, meterBase);
      const res = await this.pancakeHistory.executeResumableHistoryJob(actor, {
        routeId: route.routeId, connectionId: input.connectionId, pageId: route.accountOrResource,
        workerId: input.workerId, source, executionMode: input.executionMode,
        conversationBatchSize: isLive ? PANCAKE_V2_CONVERSATIONS_PAGE_SIZE : undefined,
        maxMessagesPerBatch: input.maxMessagesPerBatch ?? 100, maxBatchesThisRun: input.maxBatchesThisRun ?? 4,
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

    const { job } = await this.acquisition.enqueueJob(actor, {
      routeId: route.routeId, mode: 'backfill', requiredScopes: ['ads.read'], executionMode: input.executionMode,
      requestedBy: 'human_operator', partitionStart: input.partitionStart ?? null, partitionEnd: input.partitionEnd ?? null,
      idempotencySalt: input.idempotencySalt,
    });
    const leased = await this.acquisition.claimLease(actor, job.jobId, input.workerId, { executionMode: input.executionMode, requiredScopes: ['ads.read'] });
    const { nameById, insightRows } = await this.fetchAdsCampaignsAndInsights(route, baseOrigin, isLive, liveCred, meterBase, input.partitionStart, input.partitionEnd);

    let persisted = 0;
    for (const row of insightRows) {
      const camp = nameById.get(row.campaignId);
      await this.reconciler.ingest(actor, {
        routeId: route.routeId, routeFamily: route.routeFamily, authorityPrecedence: route.authorityPrecedence,
        provider: route.provider, accountOrResource: route.accountOrResource, objectType: 'ads_reporting_observation',
        nativeKey: isLive ? `live:${row.campaignId}:${row.date}` : `${row.campaignId}:${row.date}`,
        partitionDay: row.date, occurredAt: `${row.date}T00:00:00.000Z`, sourceVersion: row.revision ?? '1', lifecycleAction: 'upsert',
        fields: {
          campaignId: row.campaignId, campaignName: camp?.name ?? '__UNKNOWN__', campaignStatus: camp?.status ?? '__UNKNOWN__',
          currency: row.currency, spend: row.spend, impressions: row.impressions, clicks: row.clicks, executionNamespace: input.executionMode,
        },
      });
      persisted += 1;
    }

    await this.acquisition.advanceCheckpoint(actor, {
      jobId: leased.jobId, workerId: input.workerId, fencingToken: leased.fencingToken,
      cursor: `ads:${persisted}:${stats.requests}`, nextStatus: 'completed',
      executionReceipt: { executionMode: input.executionMode, outboundRequestsCount: stats.requests, outboundBytesCount: stats.bytes, recordsAcquired: insightRows.length, recordsPersisted: persisted },
    });
    return {
      jobId: leased.jobId, routeId: route.routeId, provider: route.provider, executionMode: input.executionMode,
      outboundRequestsCount: stats.requests, outboundBytesCount: stats.bytes,
      recordsAcquired: insightRows.length, recordsPersisted: persisted, leadsCreated: 0,
      historyCompleteness: 'BOUNDED_PARTITION_DENOMINATOR_UNKNOWN',
    };
  }

  private buildPancakeSource(
    route: DurableAdaptiveRoute, baseOrigin: string, isLive: boolean, pancakeToken: string | undefined, meterBase: MeteredRequestOpts,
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
      fetchConversationDirectory: async (_offset, _limit, lastConversationId) => {
        const u = new URL(`/api/public_api/v2/pages/${encodeURIComponent(pageId)}/conversations`, baseOrigin);
        u.searchParams.set('page_access_token', pancakeToken);
        if (lastConversationId) u.searchParams.set('last_conversation_id', lastConversationId);
        const payload = await this.meteredGetJson<{ readonly conversations?: readonly Record<string, unknown>[] }>(route, u.toString(), { ...meterBase, secretToRedact: pancakeToken });
        return Array.isArray(payload.conversations) ? payload.conversations : [];
      },
      fetchConversationMessages: async (conversationId, offset) => {
        const u = new URL(`/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(conversationId)}/messages`, baseOrigin);
        u.searchParams.set('page_access_token', pancakeToken);
        u.searchParams.set('current_count', String(offset));
        const payload = await this.meteredGetJson<{ readonly messages?: readonly Record<string, unknown>[] }>(route, u.toString(), { ...meterBase, secretToRedact: pancakeToken });
        const messages = Array.isArray(payload.messages) ? payload.messages : [];
        return { messages, hasMore: messages.length >= PANCAKE_V1_MESSAGES_PAGE_SIZE };
      },
      fetchCustomerProfile: async (customerId) => {
        if (!customersLoaded) {
          customersLoaded = true;
          const u = new URL(`/api/public_api/v1/pages/${encodeURIComponent(pageId)}/page_customers`, baseOrigin);
          u.searchParams.set('page_access_token', pancakeToken);
          u.searchParams.set('page_number', '1');
          u.searchParams.set('page_size', String(PANCAKE_V1_CUSTOMERS_PAGE_SIZE));
          const payload = await this.meteredGetJson<{ readonly customers?: readonly Record<string, unknown>[]; readonly data?: readonly Record<string, unknown>[] }>(route, u.toString(), { ...meterBase, secretToRedact: pancakeToken });
          for (const c of Array.isArray(payload.customers) ? payload.customers : Array.isArray(payload.data) ? payload.data : []) {
            const cid = typeof c.id === 'string' || typeof c.id === 'number' ? String(c.id) : null;
            if (cid) customerCache.set(cid, c);
          }
        }
        return customerCache.get(customerId) ?? null;
      },
    };
  }

  private async fetchAdsCampaignsAndInsights(
    route: DurableAdaptiveRoute, baseOrigin: string, isLive: boolean, liveCred: AdaptiveDispatcherCredential,
    meterBase: MeteredRequestOpts, partitionStart?: string | null, partitionEnd?: string | null,
  ): Promise<{
    readonly nameById: Map<string, { readonly id: string; readonly name: string; readonly status?: string }>;
    readonly insightRows: readonly { readonly campaignId: string; readonly date: string; readonly currency: string; readonly spend: number | string; readonly impressions: number | string; readonly clicks: number | string; readonly revision?: string }[];
  }> {
    if (!isLive) {
      const campaigns = await this.meteredGetJson<{ readonly items: readonly { readonly id: string; readonly name: string; readonly status?: string }[] }>(route, `${baseOrigin}/v1/${route.provider}/${encodeURIComponent(route.accountOrResource)}/campaigns`, meterBase);
      const insights = await this.meteredGetJson<{ readonly items: readonly { readonly campaignId: string; readonly date: string; readonly currency: string; readonly spend: number; readonly impressions: number; readonly clicks: number; readonly revision?: string }[] }>(route, `${baseOrigin}/v1/${route.provider}/${encodeURIComponent(route.accountOrResource)}/insights`, meterBase);
      return { nameById: new Map(campaigns.items.map((c) => [c.id, c])), insightRows: insights.items };
    }
    if (route.provider === 'meta-ads') {
      const tok = liveCred.metaAccessToken;
      if (!tok) throw new DurableAdaptiveError('LIVE_CREDENTIAL_UNAVAILABLE', 403, 'Missing Meta Ads Bearer token');
      const act = route.accountOrResource.startsWith('act_') ? route.accountOrResource : `act_${route.accountOrResource}`;
      const headers = { Authorization: `Bearer ${tok}` };
      const camps = await this.meteredGetJson<{ readonly data?: readonly { readonly id: string; readonly name: string; readonly status?: string }[] }>(route, `${baseOrigin}/v25.0/${encodeURIComponent(act)}/campaigns?fields=id,name,status&limit=100`, { ...meterBase, headers, secretToRedact: tok });
      const insUrl = new URL(`/v25.0/${encodeURIComponent(act)}/insights`, baseOrigin);
      insUrl.searchParams.set('level', 'campaign');
      insUrl.searchParams.set('time_increment', '1');
      insUrl.searchParams.set('fields', 'campaign_id,campaign_name,date_start,spend,impressions,clicks,account_currency');
      if (partitionStart && partitionEnd) insUrl.searchParams.set('time_range', JSON.stringify({ since: partitionStart, until: partitionEnd }));
      const ins = await this.meteredGetJson<{ readonly data?: readonly Record<string, unknown>[] }>(route, insUrl.toString(), { ...meterBase, headers, secretToRedact: tok });
      return {
        nameById: new Map((camps.data ?? []).map((c) => [c.id, c])),
        insightRows: (ins.data ?? []).map((r) => ({ campaignId: String(r.campaign_id ?? ''), date: String(r.date_start ?? partitionStart ?? '1970-01-01'), currency: String(r.account_currency ?? 'UNKNOWN'), spend: String(r.spend ?? '0'), impressions: String(r.impressions ?? '0'), clicks: String(r.clicks ?? '0') })),
      };
    }
    const tok = liveCred.tiktokAccessToken;
    if (!tok) throw new DurableAdaptiveError('LIVE_CREDENTIAL_UNAVAILABLE', 403, 'Missing TikTok Ads Access-Token');
    const headers = { 'Access-Token': tok };
    const campUrl = new URL('/open_api/v1.3/campaign/get/', baseOrigin);
    campUrl.searchParams.set('advertiser_id', route.accountOrResource);
    campUrl.searchParams.set('page', '1');
    campUrl.searchParams.set('page_size', '100');
    const camps = await this.meteredGetJson<{ readonly data?: { readonly list?: readonly Record<string, unknown>[] } }>(route, campUrl.toString(), { ...meterBase, headers, secretToRedact: tok });
    const repUrl = new URL('/open_api/v1.3/report/integrated/get/', baseOrigin);
    repUrl.searchParams.set('advertiser_id', route.accountOrResource);
    repUrl.searchParams.set('report_type', 'BASIC');
    repUrl.searchParams.set('data_level', 'AUCTION_CAMPAIGN');
    repUrl.searchParams.set('dimensions', JSON.stringify(['campaign_id', 'stat_time_day']));
    repUrl.searchParams.set('metrics', JSON.stringify(['spend', 'impressions', 'clicks']));
    repUrl.searchParams.set('page', '1');
    repUrl.searchParams.set('page_size', '100');
    if (partitionStart) repUrl.searchParams.set('start_date', partitionStart);
    if (partitionEnd) repUrl.searchParams.set('end_date', partitionEnd);
    const rep = await this.meteredGetJson<{ readonly data?: { readonly list?: readonly { readonly dimensions?: Record<string, unknown>; readonly metrics?: Record<string, unknown> }[] } }>(route, repUrl.toString(), { ...meterBase, headers, secretToRedact: tok });
    return {
      nameById: new Map((camps.data?.list ?? []).map((c) => [String(c.campaign_id ?? ''), { id: String(c.campaign_id ?? ''), name: String(c.campaign_name ?? '__UNKNOWN__'), status: typeof c.operation_status === 'string' ? c.operation_status : undefined }])),
      insightRows: (rep.data?.list ?? []).map((r) => ({ campaignId: String(r.dimensions?.campaign_id ?? ''), date: String(r.dimensions?.stat_time_day ?? partitionStart ?? '1970-01-01').slice(0, 10), currency: 'UNKNOWN', spend: String(r.metrics?.spend ?? '0'), impressions: String(r.metrics?.impressions ?? '0'), clicks: String(r.metrics?.clicks ?? '0') })),
    };
  }
}
