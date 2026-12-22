import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import type {
  AdaptiveAcquisitionStorePort,
  AdaptiveGovernanceStorePort,
  AdaptiveRuntimeExtensionsPort,
  CrossRouteReconcilerPort,
} from '../../ports/adaptive-runtime-ports';
import type { AdsReportingProvider, AdsReportingStore } from '../../ports/ads-reporting';
import type { ApiKeyBundle, CredentialBrokerPort, McpTokenBundle, OAuth2CredentialBundle, PageAccessTokenBundle, SystemUserTokenBundle } from '../../ports/connector-credential-bundle';
import { readBoundedResponseUtf8, scrubSecretText } from './adaptive-grant-scope';
import {
  assertIsoDate,
  assertValidIanaTimezone,
  asyncGrainResourceSegment,
  normalizeMetaAsyncLevel,
  normalizeTikTokAsyncGrain,
  resolveAdaptiveOrigin,
  type AdsAsyncOperationGrant,
  type AsyncInsightProjectedRow,
} from './adaptive-ads-async-scope';
import {
  executeMetaAsyncInsightsReport,
  executeTikTokAsyncReportTask,
  executeTikTokLeadTaskDownload,
} from './adaptive-ads-async-reports';
import { persistCanonicalRow } from './adaptive-ads-native-helpers';
import {
  compareNativeCsvAgainstNorthStart,
  parseNativeAdsExportCsv,
  type ComparableAdsMetricRow,
} from './native-export-reconciler';
import { executeServerPancakeCalibrationProbe } from './pancake-calibration.service';
import {
  acquirePancakeExtendedStreamNative,
  type PancakeExtendedNativeKind,
} from './pancake-extended-native-acquisition';
import type { TikTokApiVersion } from './tiktok-native-reporting';

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;

export interface AdaptiveRuntimeExtensionsOptions {
  readonly credentialBroker?: CredentialBrokerPort;
  readonly adsReportingStore?: AdsReportingStore | null;
  readonly fetcher?: typeof fetch;
  readonly maxResponseBytes?: number;
  readonly requestTimeoutMs?: number;
}

/**
 * W01/W02/W03/W04 Real NestJS-Composed Runtime Extensions Service.
 * Connects Pancake server-side calibration, resumable Pancake extended streams (stats, staff perf,
 * posts, sip_call_logs, type=COMMENT bodies), resumable Meta/TikTok async reports + lead tasks
 * (with canonical PgAdsReportingStore projection), and PG16-backed native CSV reconciliation
 * directly through AdaptiveAcquisitionController with per-request grant metering and PG16 checkpoints.
 */
export class AdaptiveRuntimeExtensionsService implements AdaptiveRuntimeExtensionsPort {
  private readonly fetcher: typeof fetch;
  private readonly maxBytes: number;
  private readonly timeoutMs: number;

  constructor(
    private readonly acquisition: AdaptiveAcquisitionStorePort,
    private readonly governance: AdaptiveGovernanceStorePort,
    private readonly reconciler: CrossRouteReconcilerPort,
    private readonly opts: AdaptiveRuntimeExtensionsOptions = {},
  ) {
    this.fetcher = opts.fetcher ?? fetch;
    this.maxBytes = Math.max(256, opts.maxResponseBytes ?? DEFAULT_MAX_BYTES);
    this.timeoutMs = Math.max(250, opts.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS);
  }

  private async loadRoute(actor: AuthContext, routeId: string): Promise<DurableAdaptiveRoute> {
    if (actor.role !== 'admin') throw new DurableAdaptiveError('FORBIDDEN', 403);
    const routes = await this.acquisition.listRoutes(actor);
    const route = routes.find((r) => r.routeId === routeId);
    if (!route) throw new DurableAdaptiveError('ROUTE_NOT_FOUND', 404);
    return route;
  }

  private async resolveLiveToken(actor: AuthContext, connectionId: string, route: DurableAdaptiveRoute): Promise<string> {
    if (!this.opts.credentialBroker) throw new DurableAdaptiveError('LIVE_CREDENTIAL_REQUIRED', 403);
    const connectors: Record<'pancake' | 'meta-ads' | 'tiktok-ads', readonly string[]> = {
      pancake: ['pancake-page-token-api', 'pancake-remote-mcp'],
      'meta-ads': ['meta-system-user-token', 'meta-ads-oauth', 'meta-ads-mcp'],
      'tiktok-ads': ['tiktok-ads-oauth', 'tiktok-ads-mcp'],
    };
    for (const connectorId of connectors[route.provider as 'pancake' | 'meta-ads' | 'tiktok-ads'] ?? []) {
      try {
        const { bundle } = await this.opts.credentialBroker.resolve<PageAccessTokenBundle | ApiKeyBundle | McpTokenBundle | SystemUserTokenBundle | OAuth2CredentialBundle>({
          workspaceId: actor.workspaceId, connectionId, connectorId, resourceId: route.accountOrResource,
          capability: 'sync', executionMode: 'live', connectionStatus: 'active',
        });
        if (bundle.strategy === 'page-access-token') return bundle.pageAccessToken;
        if (bundle.strategy === 'system-user-token') return bundle.systemUserToken;
        if (bundle.strategy === 'oauth2-bundle') return bundle.accessToken;
        if (bundle.strategy === 'mcp-token') return bundle.mcpToken;
        if (bundle.strategy === 'api-key') return bundle.apiKey;
      } catch { continue; }
    }
    throw new DurableAdaptiveError('LIVE_CREDENTIAL_UNAVAILABLE', 403);
  }

  private async meteredFetchJson<T>(
    actor: AuthContext,
    route: DurableAdaptiveRoute,
    params: {
      readonly url: string;
      readonly method: 'GET' | 'POST';
      readonly connectionId: string;
      readonly executionMode: 'offline_fixture' | 'live_authorized';
      readonly enforceGrantMetering: boolean;
      readonly operation: string;
      readonly dataCategory: string;
      readonly partitionStart?: string | null;
      readonly partitionEnd?: string | null;
      readonly body?: Record<string, unknown>;
      readonly headers?: Record<string, string>;
      readonly secretToRedact?: string;
      readonly stats: { requests: number; bytes: number };
    },
  ): Promise<T> {
    const mustMeter = params.executionMode === 'live_authorized' || params.enforceGrantMetering;
    let ceiling = this.maxBytes;
    if (mustMeter) {
      const pre = await this.governance.authorizeAndMeterOutboundRequest({
        workspaceId: actor.workspaceId, provider: route.provider, accountOrResource: route.accountOrResource,
        connectionId: route.connectionId ?? params.connectionId, grantRef: route.authorizationGrantRef,
        routeQualificationState: route.qualificationState, operation: params.operation, dataCategory: params.dataCategory,
        partitionStart: params.partitionStart, partitionEnd: params.partitionEnd, reserveRequests: 1, reserveBytes: 0,
      });
      if (!pre.ok) throw new DurableAdaptiveError(pre.code, 403, scrubSecretText(pre.reason, params.secretToRedact));
      if (typeof pre.remainingBytes === 'number' && pre.remainingBytes < ceiling) {
        if (pre.remainingBytes <= 0) throw new DurableAdaptiveError('GRANT_BYTE_BUDGET_EXHAUSTED', 403);
        ceiling = pre.remainingBytes;
      }
    }
    let res: Response;
    try {
      res = await this.fetcher(params.url, {
        method: params.method,
        headers: { accept: 'application/json', ...(params.method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(params.headers ?? {}) },
        body: params.method === 'POST' ? JSON.stringify(params.body ?? {}) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const msg = scrubSecretText(error instanceof Error ? error.message : 'network error', params.secretToRedact);
      throw new DurableAdaptiveError('PROVIDER_FETCH_FAILED', 502, msg);
    }
    const bounded = await readBoundedResponseUtf8(res, ceiling);
    if (params.secretToRedact && params.secretToRedact.length >= 6 && bounded.text.includes(params.secretToRedact)) {
      throw new DurableAdaptiveError('PROVIDER_SECRET_ECHO_BLOCKED', 502, 'Provider echoed credential secret');
    }
    params.stats.requests += 1;
    params.stats.bytes += bounded.bytes;
    if (mustMeter && bounded.bytes > 0) {
      const post = await this.governance.authorizeAndMeterOutboundRequest({
        workspaceId: actor.workspaceId, provider: route.provider, accountOrResource: route.accountOrResource,
        connectionId: route.connectionId ?? params.connectionId, grantRef: route.authorizationGrantRef,
        routeQualificationState: route.qualificationState, operation: params.operation, dataCategory: params.dataCategory,
        partitionStart: params.partitionStart, partitionEnd: params.partitionEnd, reserveRequests: 0, reserveBytes: bounded.bytes,
      });
      if (!post.ok) throw new DurableAdaptiveError(post.code, 403, scrubSecretText(post.reason, params.secretToRedact));
    }
    if (!res.ok) throw new DurableAdaptiveError(res.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_HTTP_ERROR', 502, `HTTP ${res.status}`);
    try { return JSON.parse(bounded.text) as T; } catch { throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502); }
  }

  /** W02-17 Real HTTP/composed server-side Pancake `current_count` calibration (<=3 metered GETs). */
  async runPancakeCalibration(actor: AuthContext, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const route = await this.loadRoute(actor, String(input.routeId ?? ''));
    if (route.provider !== 'pancake') throw new DurableAdaptiveError('INPUT_INVALID', 400, 'Pancake route required');
    const executionMode = input.executionMode === 'live_authorized' ? 'live_authorized' : 'offline_fixture';
    const baseOrigin = resolveAdaptiveOrigin('pancake', typeof input.baseUrl === 'string' ? input.baseUrl : undefined, executionMode);
    const connectionId = String(input.connectionId ?? route.connectionId ?? '');
    const conversationId = String(input.conversationId ?? '').trim();
    const reportedMessageCount = Number(input.reportedMessageCount ?? 0);
    if (!conversationId || !Number.isSafeInteger(reportedMessageCount)) throw new DurableAdaptiveError('INPUT_INVALID', 400);
    const token = executionMode === 'live_authorized' ? await this.resolveLiveToken(actor, connectionId, route) : 'offline-fixture-token';
    const stats = { requests: 0, bytes: 0 };

    const result = await executeServerPancakeCalibrationProbe({
      actor, reconciler: this.reconciler, routeId: route.routeId, pageId: route.accountOrResource,
      conversationId, reportedMessageCount, grantId: executionMode === 'live_authorized' ? route.authorizationGrantRef : null,
      executionMode,
      fetchMessagesPage: async (currentCount) => {
        const u = new URL(`/api/public_api/v1/pages/${encodeURIComponent(route.accountOrResource)}/conversations/${encodeURIComponent(conversationId)}/messages`, baseOrigin);
        if (executionMode === 'live_authorized') u.searchParams.set('page_access_token', token);
        if (currentCount > 0) u.searchParams.set('current_count', String(currentCount));
        const payload = await this.meteredFetchJson<{ readonly messages?: readonly Record<string, unknown>[]; readonly message_count?: number }>(actor, route, {
          url: u.toString(), method: 'GET', connectionId, executionMode,
          enforceGrantMetering: Boolean(input.enforceGrantMetering || executionMode === 'live_authorized'),
          operation: 'read', dataCategory: 'conversation_metadata', secretToRedact: executionMode === 'live_authorized' ? token : undefined, stats,
        });
        return { messages: Array.isArray(payload.messages) ? payload.messages : [], messageCount: typeof payload.message_count === 'number' ? payload.message_count : reportedMessageCount };
      },
    });
    return { ...result, executionMode, outboundRequestsCount: stats.requests, outboundBytesCount: stats.bytes };
  }

  /** W02-08/10/11/12 Real HTTP/composed resumable Pancake extended stream execution with PG16 checkpoints. */
  async runPancakeExtendedStream(actor: AuthContext, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const route = await this.loadRoute(actor, String(input.routeId ?? ''));
    if (route.provider !== 'pancake') throw new DurableAdaptiveError('INPUT_INVALID', 400, 'Pancake route required');
    const kind = String(input.kind ?? '') as PancakeExtendedNativeKind;
    if (!['statistics', 'staff_performance', 'posts', 'call_logs', 'comment_conversations'].includes(kind)) {
      throw new DurableAdaptiveError('INPUT_INVALID', 400, `Unsupported Pancake extended stream kind: ${kind}`);
    }
    const executionMode = input.executionMode === 'live_authorized' ? 'live_authorized' : 'offline_fixture';
    const mustMeter = Boolean(input.enforceGrantMetering || executionMode === 'live_authorized');
    const baseOrigin = resolveAdaptiveOrigin('pancake', typeof input.baseUrl === 'string' ? input.baseUrl : undefined, executionMode);
    const connectionId = String(input.connectionId ?? route.connectionId ?? '');
    const workerId = String(input.workerId ?? 'adaptive-ext-worker');
    const token = executionMode === 'live_authorized' ? await this.resolveLiveToken(actor, connectionId, route) : 'offline-fixture-token';
    const partitionDay = String(input.partitionDay ?? new Date().toISOString().slice(0, 10));
    const sinceSec = Number(input.sinceSec ?? Math.floor(Date.parse(`${partitionDay}T00:00:00Z`) / 1000));
    const untilSec = Number(input.untilSec ?? sinceSec + 86399);
    if (!Number.isFinite(sinceSec) || !Number.isFinite(untilSec) || untilSec < sinceSec) {
      throw new DurableAdaptiveError('INPUT_INVALID', 400, 'Invalid sinceSec/untilSec range');
    }

    const persistedGrant = route.authorizationGrantRef && this.governance.getGrant
      ? await this.governance.getGrant(actor, route.authorizationGrantRef)
      : null;
    if (mustMeter && persistedGrant) {
      const startDay = new Date(sinceSec * 1000).toISOString().slice(0, 10);
      const endDay = new Date(untilSec * 1000).toISOString().slice(0, 10);
      if ((persistedGrant.dateWindowStart && startDay < persistedGrant.dateWindowStart) ||
          (persistedGrant.dateWindowEnd && endDay > persistedGrant.dateWindowEnd)) {
        throw new DurableAdaptiveError('GRANT_DATE_WINDOW_EXCEEDED', 403, 'sinceSec/untilSec exceeds approved grant date window');
      }
    }
    const allowContactPii = mustMeter
      ? (input.allowContactPii === true && Boolean(persistedGrant?.allowedDataCategories.includes('customer_pii')))
      : (input.allowContactPii === true && (persistedGrant ? persistedGrant.allowedDataCategories.includes('customer_pii') : true));

    const dataCategory = kind === 'call_logs' ? 'call_logs_metadata'
      : kind === 'statistics' ? 'page_statistics'
        : kind === 'staff_performance' ? 'staff_performance' : 'page_posts';
    const existingJobId = typeof input.existingJobId === 'string' && input.existingJobId.trim() ? input.existingJobId.trim() : undefined;

    const jobId = existingJobId ?? (await this.acquisition.enqueueJob(actor, {
      routeId: route.routeId, mode: 'backfill', requiredScopes: ['messages.read'], executionMode, requestedBy: 'human_operator',
      partitionStart: partitionDay, partitionEnd: partitionDay, maxRetries: 5,
      idempotencySalt: typeof input.idempotencySalt === 'string' ? input.idempotencySalt : `${kind}:${partitionDay}`,
      operation: 'backfill', dataCategory,
    })).job.jobId;
    const leased = await this.acquisition.claimLease(actor, jobId, workerId, {
      executionMode, requiredScopes: ['messages.read'], operation: 'backfill', dataCategory, reserveRequests: 0,
    });
    const prev = leased.checkpointCursor ? JSON.parse(leased.checkpointCursor) as { nextPageNumber?: number; nextLastConversationId?: string | null } : {};
    const stats = { requests: 0, bytes: 0 };

    const outcome = await acquirePancakeExtendedStreamNative(kind, {
      actor, reconciler: this.reconciler, routeId: route.routeId, pageId: route.accountOrResource,
      baseOrigin, pageAccessToken: token, sinceSec, untilSec, partitionDay,
      allowContactPii,
      sipPackageId: typeof input.sipPackageId === 'string' ? input.sipPackageId : undefined,
      startPage: prev.nextPageNumber ?? (typeof input.startPage === 'number' ? input.startPage : 1),
      lastConversationId: prev.nextLastConversationId ?? (typeof input.lastConversationId === 'string' ? input.lastConversationId : null),
      maxPages: typeof input.maxPages === 'number' ? input.maxPages : 5,
      pageSize: typeof input.pageSize === 'number' ? input.pageSize : 30,
      meteredGetJson: async <T>(url: string, cat: string) => this.meteredFetchJson<T>(actor, route, {
        url, method: 'GET', connectionId, executionMode,
        enforceGrantMetering: mustMeter,
        operation: 'backfill', dataCategory: cat, partitionStart: partitionDay, partitionEnd: partitionDay,
        secretToRedact: executionMode === 'live_authorized' ? token : undefined, stats,
      }),
    });

    await this.acquisition.advanceCheckpoint(actor, {
      jobId: leased.jobId, workerId, fencingToken: leased.fencingToken,
      cursor: JSON.stringify({ kind, nextPageNumber: outcome.nextPageNumber, nextLastConversationId: outcome.nextLastConversationId, exhausted: outcome.exhausted }),
      nextStatus: outcome.exhausted ? 'completed' : 'partial',
      executionReceipt: { kind, pagesFetched: outcome.pagesFetched, persistedCount: outcome.persistedCount, quarantinedCount: outcome.quarantinedCount, leadsCreated: 0 },
    });
    return { jobId: leased.jobId, kind, ...outcome, outboundRequestsCount: stats.requests, outboundBytesCount: stats.bytes };
  }

  /** W03-08/W04-07/W04-08 Real HTTP/composed resumable Meta/TikTok async reports & lead tasks + canonical PgAdsReportingStore projection. */
  async runAdsAsyncReport(actor: AuthContext, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const route = await this.loadRoute(actor, String(input.routeId ?? ''));
    if (route.provider !== 'meta-ads' && route.provider !== 'tiktok-ads') throw new DurableAdaptiveError('INPUT_INVALID', 400);
    const executionMode = input.executionMode === 'live_authorized' ? 'live_authorized' : 'offline_fixture';
    const mustMeter = Boolean(input.enforceGrantMetering || executionMode === 'live_authorized');
    const baseOrigin = resolveAdaptiveOrigin(route.provider, typeof input.baseUrl === 'string' ? input.baseUrl : undefined, executionMode);
    const connectionId = String(input.connectionId ?? route.connectionId ?? '');
    const workerId = String(input.workerId ?? 'adaptive-ads-async-worker');
    const partitionStart = String(input.partitionStart ?? '').trim();
    const partitionEnd = String(input.partitionEnd ?? '').trim();
    const taskKind = input.taskKind === 'lead_task' ? 'lead_task' : 'insights_async';

    let validatedStart = partitionStart;
    let validatedEnd = partitionEnd;
    let validatedTimezone = '';
    let validatedGrainRaw: unknown = input.reportGrain ?? input.level;
    if (taskKind === 'insights_async') {
      validatedStart = assertIsoDate(partitionStart, 'ASYNC_REPORT_DATE_REQUIRED', 'partitionStart');
      validatedEnd = assertIsoDate(partitionEnd, 'ASYNC_REPORT_DATE_REQUIRED', 'partitionEnd');
      if (validatedEnd < validatedStart) {
        throw new DurableAdaptiveError('ASYNC_REPORT_DATE_INVALID', 400, 'partitionEnd must be >= partitionStart');
      }
      validatedTimezone = assertValidIanaTimezone(input.accountTimezone);
      if (route.provider === 'meta-ads') normalizeMetaAsyncLevel(validatedGrainRaw);
      else normalizeTikTokAsyncGrain(validatedGrainRaw);
    }

    const persistedGrant = route.authorizationGrantRef && this.governance.getGrant
      ? await this.governance.getGrant(actor, route.authorizationGrantRef)
      : null;
    if (mustMeter) {
      if (!persistedGrant) throw new DurableAdaptiveError('GRANT_REQUIRED', 403, 'Persisted adaptive grant required');
      if (taskKind === 'insights_async') {
        if ((persistedGrant.dateWindowStart && validatedStart < persistedGrant.dateWindowStart) ||
            (persistedGrant.dateWindowEnd && validatedEnd > persistedGrant.dateWindowEnd)) {
          throw new DurableAdaptiveError('GRANT_DATE_WINDOW_EXCEEDED', 403, 'Async report partition exceeds grant date window');
        }
      }
    }
    const pageId = String(input.pageId ?? '').trim();
    if (taskKind === 'lead_task') {
      if (!pageId) throw new DurableAdaptiveError('INPUT_INVALID', 400, 'Non-empty pageId is required for TikTok lead_task');
      if (mustMeter && !persistedGrant?.allowedDataCategories.includes('ads_lead_forms')) {
        throw new DurableAdaptiveError('GRANT_DATA_CATEGORY_MISMATCH', 403, 'Grant does not authorize ads_lead_forms');
      }
    }
    const allowContactPii = mustMeter
      ? (input.allowContactPii === true && Boolean(persistedGrant?.allowedDataCategories.includes('customer_pii')))
      : (input.allowContactPii === true && (persistedGrant ? persistedGrant.allowedDataCategories.includes('customer_pii') : true));

    const grantedOperations: AdsAsyncOperationGrant[] = persistedGrant
      ? (persistedGrant.allowedOperations.filter((op): op is AdsAsyncOperationGrant =>
          op === 'get_read_only' || op === 'async_report_task' || op === 'lead_task_create' || op === 'reporting_subscription'))
      : (Array.isArray(input.grantedOperations) ? (input.grantedOperations as AdsAsyncOperationGrant[]) : ['get_read_only']);
    if (grantedOperations.length === 0) grantedOperations.push('get_read_only');

    const token = executionMode === 'live_authorized' ? await this.resolveLiveToken(actor, connectionId, route) : undefined;
    const headers: Record<string, string> = token
      ? (route.provider === 'meta-ads' ? { Authorization: `Bearer ${token}` } : { 'Access-Token': token })
      : {};
    const jobOperation = taskKind === 'lead_task' ? 'lead_task_create' : 'async_report_task';
    const jobDataCategory = taskKind === 'lead_task' ? 'ads_lead_forms' : 'ads_insights';
    const existingJobId = typeof input.existingJobId === 'string' && input.existingJobId.trim() ? input.existingJobId.trim() : undefined;
    const jobId = existingJobId ?? (await this.acquisition.enqueueJob(actor, {
      routeId: route.routeId, mode: 'backfill', requiredScopes: ['ads.read'], executionMode, requestedBy: 'human_operator',
      partitionStart: partitionStart || null, partitionEnd: partitionEnd || null, maxRetries: 5,
      idempotencySalt: typeof input.idempotencySalt === 'string' ? input.idempotencySalt : `${taskKind}:${partitionStart}:${partitionEnd}`,
      operation: jobOperation,
      dataCategory: jobDataCategory,
    })).job.jobId;
    const leased = await this.acquisition.claimLease(actor, jobId, workerId, {
      executionMode, requiredScopes: ['ads.read'], operation: jobOperation, dataCategory: jobDataCategory, reserveRequests: 0,
    });
    const prev = leased.checkpointCursor ? JSON.parse(leased.checkpointCursor) as { taskId?: string; nextAfterCursor?: string | null } : {};
    const stats = { requests: 0, bytes: 0 };

    const meteredFetch = async <T>(req: {
      readonly url: string; readonly method: 'GET' | 'POST'; readonly dataCategory: 'ads_insights' | 'ads_lead_forms';
      readonly operation: string; readonly body?: Record<string, unknown>; readonly headers?: Record<string, string>;
    }) => this.meteredFetchJson<T>(actor, route, {
      ...req, connectionId, executionMode,
      enforceGrantMetering: mustMeter,
      partitionStart: partitionStart || null, partitionEnd: partitionEnd || null,
      secretToRedact: token, stats,
    });

    let canonicalProjected = 0;
    const onInsightRow = async (row: AsyncInsightProjectedRow) => {
      if (!this.opts.adsReportingStore || !connectionId) return;
      const seg = asyncGrainResourceSegment(row.reportGrain);
      const nativeResourceId = row.provider === 'meta-ads'
        ? `${row.accountOrResource}/${seg}/${row.entityId}`
        : `advertisers/${row.accountOrResource}/${seg}/${row.entityId}`;
      const units = row.provider === 'meta-ads' ? 'meta-standard' : 'tiktok-standard';
      const metrics: Record<string, unknown> = { spend: row.spend, impressions: row.impressions, clicks: row.clicks, ...(row.conversions !== null ? { conversions: row.conversions } : {}) };
      const contextDigest: Record<string, unknown> = {
        connectorId: row.provider === 'meta-ads' ? 'meta-system-user-token' : 'tiktok-ads-oauth',
        executionMode: executionMode === 'live_authorized' ? 'live' : 'synthetic',
        currency: row.currency, accountTimezone: row.accountTimezone, units, reportGrain: row.reportGrain, attributionState: 'UNKNOWN', source: 'async_report',
      };
      const provenance: Record<string, unknown> = { via: 'adaptive-runtime-extensions', routeId: route.routeId, executionMode, campaignId: row.campaignId, entityId: row.entityId, reportGrain: row.reportGrain, accountTimezone: row.accountTimezone };
      const deliveryDigest = createHash('sha256').update(JSON.stringify({ nativeResourceId, dateStart: row.dateStart, dateEnd: row.dateEnd, metrics }), 'utf8').digest('hex').slice(0, 24);
      await persistCanonicalRow(
        this.opts.adsReportingStore,
        {
          workspaceId: actor.workspaceId, connectionId, provider: row.provider, credentialVersion: 1,
          nativeResourceId, advertiserScope: row.accountOrResource, periodStart: row.dateStart, periodEnd: row.dateEnd,
          accountTimezone: row.accountTimezone, currency: row.currency, units, queryShape: `${row.provider}.async_report.${row.reportGrain}`,
          dimensions: { entityLevel: row.reportGrain, nativeResourceId, ...(row.campaignId ? { campaignId: row.campaignId } : {}) },
          metrics, contextDigest, completeness: 'complete',
        },
        `async-ads:${row.provider}:${connectionId}:${nativeResourceId}:${row.dateStart}:${row.dateEnd}:${deliveryDigest}`,
        provenance,
      );
      canonicalProjected += 1;
    };

    const accountCurrency = typeof input.accountCurrency === 'string' && input.accountCurrency.trim() ? input.accountCurrency.trim().toUpperCase() : null;
    const outcome = route.provider === 'meta-ads'
      ? await executeMetaAsyncInsightsReport({
          actor, route, reconciler: this.reconciler, baseOrigin, metaApiVersion: 'v25.0', grantedOperations,
          partitionStart: validatedStart, partitionEnd: validatedEnd,
          accountTimezone: validatedTimezone, accountCurrency,
          level: normalizeMetaAsyncLevel(validatedGrainRaw).apiLevel,
          existingTaskId: prev.taskId ?? null, startAfterCursor: prev.nextAfterCursor ?? null,
          maxPolls: typeof input.maxPolls === 'number' ? input.maxPolls : 5,
          maxPages: typeof input.maxPages === 'number' ? input.maxPages : 10,
          headers, meteredFetch, onInsightRow,
        })
      : taskKind === 'lead_task'
        ? await executeTikTokLeadTaskDownload({
            actor, route, reconciler: this.reconciler, baseOrigin,
            pageId, grantedOperations, existingTaskId: prev.taskId ?? null,
            allowContactPii, headers, meteredFetch,
          })
        : await executeTikTokAsyncReportTask({
            actor, route, reconciler: this.reconciler, baseOrigin,
            apiVersion: (input.apiVersion === 'v2.0' ? 'v2.0' : 'v1.3') as TikTokApiVersion,
            grantedOperations, partitionStart: validatedStart, partitionEnd: validatedEnd,
            accountTimezone: validatedTimezone, accountCurrency,
            reportGrain: normalizeTikTokAsyncGrain(validatedGrainRaw).canonicalGrain,
            existingTaskId: prev.taskId ?? null,
            maxPolls: typeof input.maxPolls === 'number' ? input.maxPolls : 5,
            headers, meteredFetch, onInsightRow,
          });

    const nextStatus = outcome.status === 'COMPLETED'
      ? 'completed'
      : (outcome.status === 'FAILED' || outcome.status === 'EXPIRED' ? 'failed' : 'partial');
    await this.acquisition.advanceCheckpoint(actor, {
      jobId: leased.jobId, workerId, fencingToken: leased.fencingToken,
      cursor: JSON.stringify({ taskId: outcome.taskId, nextAfterCursor: outcome.nextAfterCursor, status: outcome.status }),
      nextStatus,
      ...(nextStatus === 'failed' ? { failureReason: `ASYNC_REPORT_${outcome.status}` } : {}),
      executionReceipt: { ...outcome, canonicalProjected },
    });
    return { jobId: leased.jobId, ...outcome, canonicalProjected, outboundRequestsCount: stats.requests, outboundBytesCount: stats.bytes };
  }

  /** W01-09/W03-09/W04-09 Real PG16-backed Native CSV Export Reconciliation endpoint (deduped per grain key). */
  async reconcileNativeAdsCsv(actor: AuthContext, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (actor.role !== 'admin' && actor.role !== 'manager') throw new DurableAdaptiveError('FORBIDDEN', 403);
    const provider = String(input.provider ?? '').trim();
    const accountOrResource = String(input.accountOrResource ?? '').trim();
    const csvText = typeof input.csvText === 'string' ? input.csvText : '';
    const partitionStart = typeof input.partitionStart === 'string' ? input.partitionStart : null;
    const partitionEnd = typeof input.partitionEnd === 'string' ? input.partitionEnd : null;
    const extra = input as Record<string, unknown>;
    const targetLevel = typeof extra.entityLevel === 'string' ? extra.entityLevel.trim().toLowerCase() : 'campaign';
    const targetCurrency = typeof extra.currency === 'string' ? extra.currency.trim().toUpperCase() : null;
    if (!provider || !accountOrResource || !csvText.trim()) throw new DurableAdaptiveError('INPUT_INVALID', 400);
    if (!this.reconciler.listCanonical) throw new DurableAdaptiveError('RECONCILER_LIST_UNAVAILABLE', 501);
    const records = await this.reconciler.listCanonical(actor, provider);
    const latestByGrain = new Map<string, { readonly rank: number; readonly effectiveAt: string; readonly row: ComparableAdsMetricRow }>();
    const upsertGrain = (k: string, rank: number, eff: string, row: ComparableAdsMetricRow) => {
      const prev = latestByGrain.get(k);
      if (!prev || rank > prev.rank || (rank === prev.rank && eff >= prev.effectiveAt)) latestByGrain.set(k, { rank, effectiveAt: eff, row });
    };
    for (const r of records) {
      if (r.objectType !== 'ads_reporting_observation' || (r.accountOrResource && r.accountOrResource !== accountOrResource)) continue;
      const day = r.partitionDay ?? '';
      if ((partitionStart && day && day < partitionStart) || (partitionEnd && day && day > partitionEnd)) continue;
      const f = r.resolvedFields;
      const rowLevel = String(f.entityLevel ?? 'campaign').trim().toLowerCase();
      const currency = String(f.currency ?? 'UNKNOWN').toUpperCase();
      if (f.syntheticControlPlaneOnly === true || (targetLevel && rowLevel !== targetLevel) || (targetCurrency && currency !== targetCurrency)) continue;
      const entityId = String(f.entityId ?? f.campaignId ?? '');
      upsertGrain(`${day}|${entityId}|${currency}`, Number(r.fieldProvenance?.spend?.authorityPrecedence ?? 0), String(r.latestEffectiveAt ?? ''), {
        date: day, entityId, entityLevel: rowLevel, currency, spend: f.spend != null ? String(f.spend) : null, impressions: f.impressions != null ? String(f.impressions) : null, clicks: f.clicks != null ? String(f.clicks) : null, conversions: f.conversions != null ? String(f.conversions) : null,
      });
    }
    if (this.opts.adsReportingStore && (provider === 'meta-ads' || provider === 'tiktok-ads' || provider === 'google-ads')) {
      const obsRows = await this.opts.adsReportingStore.list(actor.workspaceId, { provider: provider as AdsReportingProvider, advertiserScope: accountOrResource, ...(partitionStart ? { periodStart: partitionStart } : {}), ...(partitionEnd ? { periodEnd: partitionEnd } : {}) });
      for (const obs of obsRows) {
        const day = obs.periodStart;
        const dims = obs.dimensions ?? {};
        const obsLevel = String(dims.entityLevel ?? dims.level ?? 'campaign').trim().toLowerCase();
        const currency = (obs.currency || 'UNKNOWN').toUpperCase();
        if ((partitionStart && day < partitionStart) || (partitionEnd && day > partitionEnd) || (targetLevel && obsLevel !== targetLevel) || (targetCurrency && currency !== targetCurrency)) continue;
        const entityId = String(dims.campaignId ?? dims.campaign_id ?? dims.adId ?? dims.entityId ?? obs.nativeResourceId.split('/').at(-1) ?? '');
        const m = obs.latestMetrics ?? obs.metrics ?? {};
        upsertGrain(`${day}|${entityId}|${currency}`, 100, obs.observedAt, {
          date: day, entityId, entityLevel: obsLevel, currency, spend: m.spend != null ? String(m.spend) : null, impressions: m.impressions != null ? String(m.impressions) : null, clicks: m.clicks != null ? String(m.clicks) : null, conversions: m.conversions != null ? String(m.conversions) : null,
        });
      }
    }
    const report = compareNativeCsvAgainstNorthStart(parseNativeAdsExportCsv(csvText), [...latestByGrain.values()].map((e) => e.row));
    return { provider, accountOrResource, entityLevel: targetLevel, partitionStart, partitionEnd, ...report };
  }
}
