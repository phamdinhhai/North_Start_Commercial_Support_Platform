import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import type {
  AdaptiveAcquisitionStorePort,
  AdaptiveConnectorDispatcherPort,
  AdaptiveConnectorDispatchInput,
  AdaptiveConnectorDispatchResult,
  AdaptiveGovernanceStorePort,
  CrossRouteReconcilerPort,
} from '../../ports/adaptive-runtime-ports';
import type { SourceIntegrationStore } from '../../ports/source-observation';
import { PancakeDurableHistoryService } from './pancake-durable-history.service';
import type { PancakeHistoricalPageSource } from './pancake-resumable-history';

function assertSafeBoundaryUrl(rawUrl: string, executionMode: 'offline_fixture' | 'live_authorized'): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new DurableAdaptiveError('BOUNDARY_URL_INVALID', 400);
  }
  if (executionMode === 'offline_fixture') {
    if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') {
      throw new DurableAdaptiveError('SYNTHETIC_BOUNDARY_MUST_BE_LOOPBACK', 403, 'offline_fixture may only target 127.0.0.1 loopback synthetic provider');
    }
    return parsed;
  }
  if (parsed.protocol !== 'https:') {
    throw new DurableAdaptiveError('LIVE_BOUNDARY_MUST_BE_HTTPS', 403);
  }
  return parsed;
}

/**
 * B.2 Real NestJS-Composed Adaptive Connector Dispatcher.
 * Routes approved adaptive jobs through the canonical scheduler/worker lease,
 * per-request & per-byte atomic grant metering, real HTTP protocol boundary,
 * PancakeDurableHistoryService (for Pancake) or Ads Insights/Campaigns join (for Meta/TikTok),
 * PgSourceIntegrationStore.intake() (strict AG-02 commercial intake), and PgCrossRouteReconcilerStore.
 * NEVER fabricates repair receipts and NEVER writes synthetic data into live namespaces.
 */
export class AdaptiveConnectorDispatcherService implements AdaptiveConnectorDispatcherPort {
  private readonly pancakeHistory: PancakeDurableHistoryService;

  constructor(
    private readonly acquisition: AdaptiveAcquisitionStorePort,
    private readonly governance: AdaptiveGovernanceStorePort,
    private readonly reconciler: CrossRouteReconcilerPort,
    private readonly sourceStore: Pick<SourceIntegrationStore, 'intake'>,
  ) {
    this.pancakeHistory = new PancakeDurableHistoryService(acquisition, reconciler, sourceStore);
  }

  private async meteredGetJson<T>(
    route: DurableAdaptiveRoute,
    url: string,
    opts: {
      readonly workspaceId: string;
      readonly connectionId: string;
      readonly executionMode: 'offline_fixture' | 'live_authorized';
      readonly enforceGrantMetering: boolean;
      readonly operation: string;
      readonly dataCategory: string;
      readonly partitionStart?: string | null;
      readonly partitionEnd?: string | null;
      readonly stats: { requests: number; bytes: number };
    },
  ): Promise<T> {
    const mustMeter = opts.executionMode === 'live_authorized' || opts.enforceGrantMetering;
    if (mustMeter) {
      const pre = await this.governance.authorizeAndMeterOutboundRequest({
        workspaceId: opts.workspaceId,
        provider: route.provider,
        accountOrResource: route.accountOrResource,
        connectionId: route.connectionId ?? opts.connectionId,
        grantRef: route.authorizationGrantRef,
        routeQualificationState: route.qualificationState,
        operation: opts.operation,
        dataCategory: opts.dataCategory,
        partitionStart: opts.partitionStart,
        partitionEnd: opts.partitionEnd,
        reserveRequests: 1,
        reserveBytes: 0,
      });
      if (!pre.ok) {
        throw new DurableAdaptiveError(pre.code, 403, pre.reason);
      }
    }

    const res = await fetch(url, { method: 'GET', redirect: 'error' });
    const rawText = await res.text();
    const byteLen = Buffer.byteLength(rawText, 'utf8');
    opts.stats.requests += 1;
    opts.stats.bytes += byteLen;

    if (mustMeter && byteLen > 0) {
      const post = await this.governance.authorizeAndMeterOutboundRequest({
        workspaceId: opts.workspaceId,
        provider: route.provider,
        accountOrResource: route.accountOrResource,
        connectionId: route.connectionId ?? opts.connectionId,
        grantRef: route.authorizationGrantRef,
        routeQualificationState: route.qualificationState,
        operation: opts.operation,
        dataCategory: opts.dataCategory,
        partitionStart: opts.partitionStart,
        partitionEnd: opts.partitionEnd,
        reserveRequests: 0,
        reserveBytes: byteLen,
      });
      if (!post.ok) {
        throw new DurableAdaptiveError(post.code, 403, post.reason);
      }
    }

    if (!res.ok) {
      throw new DurableAdaptiveError(res.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_HTTP_ERROR', 502, `HTTP ${res.status}`);
    }
    return JSON.parse(rawText) as T;
  }

  async dispatchConnectorJob(
    actor: AuthContext,
    input: AdaptiveConnectorDispatchInput,
  ): Promise<AdaptiveConnectorDispatchResult> {
    if (actor.role !== 'admin') throw new DurableAdaptiveError('FORBIDDEN', 403);
    const base = assertSafeBoundaryUrl(input.baseUrl, input.executionMode);
    const routes = await this.acquisition.listRoutes(actor);
    const route = routes.find((r) => r.routeId === input.routeId);
    if (!route) throw new DurableAdaptiveError('ROUTE_NOT_FOUND', 404);
    if (input.executionMode === 'live_authorized' && route.provider !== 'pancake' && route.provider !== 'meta-ads' && route.provider !== 'tiktok-ads') {
      throw new DurableAdaptiveError('UNSUPPORTED_LIVE_PROVIDER', 400);
    }

    const stats = { requests: 0, bytes: 0 };
    const enforceGrantMetering = Boolean(input.enforceGrantMetering || input.executionMode === 'live_authorized');
    const dataCategory = input.dataCategory ?? (route.provider === 'pancake' ? 'conversation_metadata' : 'ads_insights');

    if (route.provider === 'pancake') {
      const baseOrigin = base.origin;
      const pageId = route.accountOrResource;
      const source: PancakeHistoricalPageSource = {
        fetchConversationDirectory: async (offset, limit) => {
          const url = `${baseOrigin}/v1/pages/${encodeURIComponent(pageId)}/conversations?offset=${offset}&limit=${limit}`;
          const payload = await this.meteredGetJson<{ readonly conversations?: readonly Record<string, unknown>[] } | readonly Record<string, unknown>[]>(
            route,
            url,
            {
              workspaceId: actor.workspaceId,
              connectionId: input.connectionId,
              executionMode: input.executionMode,
              enforceGrantMetering,
              operation: 'backfill',
              dataCategory,
              partitionStart: input.partitionStart,
              partitionEnd: input.partitionEnd,
              stats,
            },
          );
          return Array.isArray(payload) ? payload : ((payload as { readonly conversations?: readonly Record<string, unknown>[] }).conversations ?? []);
        },
        fetchConversationMessages: async (conversationId, offset, limit) => {
          const url = `${baseOrigin}/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(conversationId)}/messages?offset=${offset}&limit=${limit}`;
          return this.meteredGetJson(route, url, {
            workspaceId: actor.workspaceId,
            connectionId: input.connectionId,
            executionMode: input.executionMode,
            enforceGrantMetering,
            operation: 'backfill',
            dataCategory,
            partitionStart: input.partitionStart,
            partitionEnd: input.partitionEnd,
            stats,
          });
        },
        fetchCustomerProfile: async (customerId) => {
          const url = `${baseOrigin}/v1/pages/${encodeURIComponent(pageId)}/customers/${encodeURIComponent(customerId)}`;
          return this.meteredGetJson(route, url, {
            workspaceId: actor.workspaceId,
            connectionId: input.connectionId,
            executionMode: input.executionMode,
            enforceGrantMetering,
            operation: 'backfill',
            dataCategory,
            partitionStart: input.partitionStart,
            partitionEnd: input.partitionEnd,
            stats,
          });
        },
      };

      const res = await this.pancakeHistory.executeResumableHistoryJob(actor, {
        routeId: route.routeId,
        connectionId: input.connectionId,
        pageId: route.accountOrResource,
        workerId: input.workerId,
        source,
        maxMessagesPerBatch: input.maxMessagesPerBatch ?? 100,
        maxBatchesThisRun: input.maxBatchesThisRun ?? 4,
        interactionCategory: input.interactionCategory ?? 'unknown',
        hasExplicitCommercialTrigger: input.hasExplicitCommercialTrigger === true,
        existingJobId: input.existingJobId,
        idempotencySalt: input.idempotencySalt,
      });

      return {
        jobId: res.jobId,
        routeId: route.routeId,
        provider: route.provider,
        executionMode: input.executionMode,
        outboundRequestsCount: stats.requests,
        outboundBytesCount: stats.bytes,
        recordsAcquired: res.totalMessagesAcquired,
        recordsPersisted: res.totalReceiptsPersisted,
        leadsCreated: res.totalLeadsCreated,
        historyCompleteness: res.historyCompleteness,
      };
    }

    // Meta Ads / TikTok Ads protocol dispatch with campaign-name join + per-request grant metering
    const { job } = await this.acquisition.enqueueJob(actor, {
      routeId: route.routeId,
      mode: 'backfill',
      requiredScopes: ['ads.read'],
      executionMode: input.executionMode,
      requestedBy: 'human_operator',
      partitionStart: input.partitionStart ?? null,
      partitionEnd: input.partitionEnd ?? null,
      idempotencySalt: input.idempotencySalt,
    });
    const leased = await this.acquisition.claimLease(actor, job.jobId, input.workerId, {
      executionMode: input.executionMode,
      requiredScopes: ['ads.read'],
    });
    const campaigns = await this.meteredGetJson<{ readonly items: readonly { readonly id: string; readonly name: string; readonly status?: string }[] }>(
      route,
      `${base.origin}/v1/${route.provider}/${encodeURIComponent(route.accountOrResource)}/campaigns`,
      {
        workspaceId: actor.workspaceId,
        connectionId: input.connectionId,
        executionMode: input.executionMode,
        enforceGrantMetering,
        operation: 'backfill',
        dataCategory,
        partitionStart: input.partitionStart,
        partitionEnd: input.partitionEnd,
        stats,
      },
    );
    const nameById = new Map(campaigns.items.map((c) => [c.id, c]));
    const insights = await this.meteredGetJson<{
      readonly items: readonly {
        readonly campaignId: string;
        readonly date: string;
        readonly currency: string;
        readonly spend: number;
        readonly impressions: number;
        readonly clicks: number;
        readonly revision?: string;
      }[];
    }>(
      route,
      `${base.origin}/v1/${route.provider}/${encodeURIComponent(route.accountOrResource)}/insights`,
      {
        workspaceId: actor.workspaceId,
        connectionId: input.connectionId,
        executionMode: input.executionMode,
        enforceGrantMetering,
        operation: 'backfill',
        dataCategory,
        partitionStart: input.partitionStart,
        partitionEnd: input.partitionEnd,
        stats,
      },
    );

    let persisted = 0;
    for (const row of insights.items) {
      const camp = nameById.get(row.campaignId);
      await this.reconciler.ingest(actor, {
        routeId: route.routeId,
        routeFamily: route.routeFamily,
        authorityPrecedence: route.authorityPrecedence,
        provider: route.provider,
        accountOrResource: route.accountOrResource,
        objectType: 'ads_reporting_observation',
        nativeKey: `${row.campaignId}:${row.date}`,
        partitionDay: row.date,
        occurredAt: `${row.date}T00:00:00.000Z`,
        sourceVersion: row.revision ?? '1',
        lifecycleAction: 'upsert',
        fields: {
          campaignId: row.campaignId,
          campaignName: camp?.name ?? '__UNKNOWN__',
          campaignStatus: camp?.status ?? '__UNKNOWN__',
          currency: row.currency,
          spend: row.spend,
          impressions: row.impressions,
          clicks: row.clicks,
          executionNamespace: input.executionMode,
        },
      });
      persisted += 1;
    }

    await this.acquisition.advanceCheckpoint(actor, {
      jobId: leased.jobId,
      workerId: input.workerId,
      fencingToken: leased.fencingToken,
      cursor: `ads:${persisted}:${stats.requests}`,
      nextStatus: 'completed',
      executionReceipt: {
        executionMode: input.executionMode,
        outboundRequestsCount: stats.requests,
        outboundBytesCount: stats.bytes,
        recordsAcquired: insights.items.length,
        recordsPersisted: persisted,
      },
    });

    return {
      jobId: leased.jobId,
      routeId: route.routeId,
      provider: route.provider,
      executionMode: input.executionMode,
      outboundRequestsCount: stats.requests,
      outboundBytesCount: stats.bytes,
      recordsAcquired: insights.items.length,
      recordsPersisted: persisted,
      leadsCreated: 0,
      historyCompleteness: 'BOUNDED_PARTITION_DENOMINATOR_UNKNOWN',
    };
  }
}
