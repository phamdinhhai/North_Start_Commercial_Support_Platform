import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { DurableAdaptiveJob, DurableAdaptiveRoute, RevisionAwareDelivery } from '../../ports/adaptive-acquisition';
import type {
  AdaptiveAcquisitionStorePort,
  AdaptiveGovernanceStorePort,
  CrossRouteReconcilerPort,
  OutboundGrantMeterInput,
} from '../../ports/adaptive-runtime-ports';
import type { SourceConnection, SourceObservation } from '../../ports/source-observation';
import {
  admitNativePancakeChatWebhook,
  InMemoryPancakeChatWebhookAdmissionStore,
  PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
  PANCAKE_CHAT_WEBHOOK_EVENTS,
} from '../../api/pancake-webhook.controller';
import { AdaptiveConnectorDispatcherService } from './adaptive-connector-dispatcher.service';
import { recordPancakeCalibrationEvidence } from './pancake-calibration.service';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import { PancakeDurableHistoryService } from './pancake-durable-history.service';
import {
  ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS,
  assertAllowedPancakeMcpTool,
  PancakeMcpConnectorService,
  type PancakeMcpHttpFetcher,
} from './pancake-mcp-connector.service';
import { discoverPancakePages, fetchPancakeConversations, type PancakeHttpFetcher } from './pancake-token-http';
import {
  buildPancakeSourceObservation,
  buildProtectedEvidencePayload,
  normalizeConversationMessages,
  normalizeTimestamp,
} from './pancake-token-normalize';

const ADMIN: AuthContext = { workspaceId: 'ws-p02', userId: 'u-admin-p02', role: 'admin', isDemo: false };
const PAGE_TOKEN = 'pk_live_secret_token_9988776655443322';
const META_TOKEN = 'meta_live_bearer_secret_112233445566';
const TIKTOK_TOKEN = 'tt_live_access_secret_556677889900';

function makeInMemoryRuntime(route: DurableAdaptiveRoute, connRoute: SourceConnection['route']) {
  const meteredCalls: OutboundGrantMeterInput[] = [];
  const observations: SourceObservation[] = [];
  const reconciled: RevisionAwareDelivery[] = [];
  let jobCounter = 0;

  const makeJob = (overrides: Partial<DurableAdaptiveJob>): DurableAdaptiveJob => ({
    jobId: `job-${jobCounter}`, workspaceId: ADMIN.workspaceId, routeId: route.routeId, idempotencyKey: `idem-${jobCounter}`,
    provider: route.provider, accountOrResource: route.accountOrResource, objectType: route.objectType,
    mode: 'backfill', priorityRank: 100, status: 'queued', requestedBy: 'human_operator',
    partitionStart: null, partitionEnd: null, checkpointCursor: null, attemptCount: 0, maxRetries: 3,
    fencingToken: 0, leaseOwner: null, leaseExpiresAt: null, executionReceipt: null, lastError: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), finishedAt: null, ...overrides,
  });

  const acquisition: AdaptiveAcquisitionStorePort = {
    listRoutes: async () => [route],
    listJobs: async () => [],
    upsertRoute: async () => route,
    enqueueJob: async (_a, input) => {
      jobCounter += 1;
      return { job: makeJob({ mode: input.mode, requestedBy: input.requestedBy, partitionStart: input.partitionStart ?? null, partitionEnd: input.partitionEnd ?? null }), deduplicated: false };
    },
    claimLease: async (_a, jobId, workerId) => makeJob({ jobId, status: 'running', fencingToken: 1, leaseOwner: workerId, leaseExpiresAt: new Date(Date.now() + 60_000).toISOString() }),
    advanceCheckpoint: async (_a, input) => makeJob({ jobId: input.jobId, status: input.nextStatus, checkpointCursor: input.cursor, fencingToken: input.fencingToken, leaseOwner: input.workerId, executionReceipt: input.executionReceipt ?? null }),
  };

  const governance: AdaptiveGovernanceStorePort = {
    setKillSwitch: async () => undefined,
    authorizeAndMeterOutboundRequest: async (input) => {
      meteredCalls.push(input);
      return { ok: true, grantId: 'grant-p02', grantKind: 'operational_read' };
    },
    createRepairProposal: async () => { throw new Error('unused'); },
    listRepairProposals: async () => [],
    approveRepairProposal: async () => { throw new Error('unused'); },
    markProposalDispatched: async () => { throw new Error('unused'); },
  };

  const reconciledMap = new Map<string, { canonicalKey: string; provider: string; objectType: string; resolvedFields: Record<string, string | number | boolean | null>; conflicts: []; hasVisibleConflict: false }>();
  const reconciler: CrossRouteReconcilerPort = {
    ingest: async (_a, delivery) => {
      reconciled.push(delivery);
      const canonicalKey = `${delivery.provider}|${delivery.objectType}|${delivery.accountOrResource}|${delivery.nativeKey}`;
      const record = { canonicalKey, provider: delivery.provider, objectType: delivery.objectType, resolvedFields: { ...(delivery.fields ?? {}) }, conflicts: [] as [], hasVisibleConflict: false as const };
      reconciledMap.set(canonicalKey, record);
      return { receiptId: `rec-${reconciled.length}`, disposition: 'admitted', record };
    },
    getRecord: async (_a, canonicalKey) => reconciledMap.get(canonicalKey) ?? null,
  };

  const sourceStore = {
    getConnection: async (_ws: string, id: string): Promise<SourceConnection | null> => ({
      id, workspaceId: ADMIN.workspaceId, provider: route.provider === 'pancake' ? 'pancake' : 'meta-ads',
      route: connRoute, pageId: route.accountOrResource, status: 'active',
      health: connRoute === 'pancake-page-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
    }),
    intake: async (_a: AuthContext, connectionId: string, obs: SourceObservation) => {
      observations.push(obs);
      return {
        receiptId: obs.receiptId, connectionId, leadId: null, envelopeId: `env-${observations.length}`,
        disposition: 'stored' as const, quarantineReason: null, verification: 'UNVERIFIED' as const, completeness: 'UNKNOWN' as const,
      };
    },
  };

  return { acquisition, governance, reconciler, sourceStore, meteredCalls, observations, reconciled };
}

function makeRoute(provider: 'pancake' | 'meta-ads' | 'tiktok-ads', accountOrResource: string): DurableAdaptiveRoute {
  return {
    routeId: `route-${provider}`, workspaceId: ADMIN.workspaceId, provider, accountOrResource,
    objectType: provider === 'pancake' ? 'conversation_message' : 'ads_reporting_observation',
    routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'], authorityPrecedence: 100,
    fieldCoverage: ['id'], allowedScope: [provider === 'pancake' ? 'messages.read' : 'ads.read'],
    credentialId: null, retentionPolicy: 'immutable', costEstimate: 'low_api_quota',
    rateLimitBehavior: 'backoff', replaySupport: 'cursor', contentPrivacyBoundary: 'full_authorized_content',
    lastSuccessAt: null, lastFailureReason: null, qualificationState: 'QUALIFIED_LIVE',
    freshnessTargetMinutes: 15, unavailableReason: null, connectionId: '11111111-1111-4111-8111-111111111111',
    authorizationGrantRef: 'grant-p02',
  };
}

describe('P02 Pancake Native Data Plane & Adaptive Dispatcher Closure (D01-D05, PAN01-PAN04)', () => {
  let server: http.Server;
  let loopbackBase = '';
  let pancakeSuccessFalse = false;
  let tiktokErrorCode = 0;
  const recordedRequests: Array<{ url: string; headers: http.IncomingHttpHeaders }> = [];

  beforeAll(async () => {
    const thirtyOneMsgs = Array.from({ length: 31 }, (_, i) => ({
      id: `m-live-${i + 1}`,
      conversation_id: 'conv-live-1',
      page_id: 'page-live-01',
      from: i === 0 ? { id: 'cust-live-1', name: 'Nguyen Lan' } : { id: 'page-live-01', admin_id: 'adm-7', name: 'Staff' },
      inserted_at: `2026-12-18T08:${String(i).padStart(2, '0')}:00`,
      message: `Live msg #${i + 1}`,
    }));

    server = http.createServer((req, res) => {
      recordedRequests.push({ url: req.url ?? '/', headers: req.headers });
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');

      if (u.pathname === '/api/public_api/v2/pages/page-live-01/conversations') {
        if (pancakeSuccessFalse) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ success: false, message: 'Token rejected for https://pages.fm/api?page_access_token=pk_other_secret_123456' }));
          return;
        }
        const list = u.searchParams.get('last_conversation_id')
          ? []
          : [{ id: 'conv-live-1', page_id: 'page-live-01', customers: [{ id: 'cust-live-1', name: 'Nguyen Lan' }], type: 'INBOX' }];
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ success: true, conversations: list }));
        return;
      }

      if (u.pathname === '/api/public_api/v1/pages/page-live-01/conversations/conv-live-1/messages') {
        const currentCount = Number(u.searchParams.get('current_count') ?? '0');
        const slice = thirtyOneMsgs.slice(currentCount, currentCount + 30);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ success: true, messages: slice }));
        return;
      }

      if (u.pathname === '/api/public_api/v1/pages/page-live-01/page_customers') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ success: true, customers: [{ id: 'cust-live-1', name: 'Nguyen Lan', avatar: 'https://cdn.pages.fm/a.jpg' }], total: 1 }));
        return;
      }

      if (u.pathname === '/v25.0/act_9001') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'act_9001', currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh', account_status: 1 }));
        return;
      }
      if (u.pathname === '/v25.0/act_9001/campaigns') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'camp-meta-1', name: 'Meta Live Q4', status: 'ACTIVE' }] }));
        return;
      }
      if (u.pathname === '/v25.0/act_9001/insights') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ campaign_id: 'camp-meta-1', date_start: '2026-12-17', account_currency: 'VND', spend: '500000', impressions: '10000', clicks: '200' }] }));
        return;
      }
      if (u.pathname === '/open_api/v1.3/advertiser/info/') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(tiktokErrorCode !== 0 ? { code: tiktokErrorCode, message: 'Too many requests', request_id: 'tt-req-err' } : { code: 0, message: 'OK', request_id: 'tt-req-adv', data: { list: [{ advertiser_id: '77001', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' }] } }));
        return;
      }
      if (u.pathname === '/open_api/v1.3/campaign/get/') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(tiktokErrorCode !== 0 ? { code: tiktokErrorCode, message: 'Too many requests', request_id: 'tt-req-err-c' } : { code: 0, message: 'OK', request_id: 'tt-req-camp', data: { list: [{ campaign_id: '7700100001', campaign_name: 'TikTok Live Q4' }] } }));
        return;
      }
      if (u.pathname === '/open_api/v1.3/report/integrated/get/') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 0, message: 'OK', request_id: 'tt-req-rep', data: { list: [{ dimensions: { campaign_id: '7700100001', stat_time_day: '2026-12-17 00:00:00' }, metrics: { spend: '250000', impressions: '5000', clicks: '90' } }] } }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    loopbackBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const makeLoopbackInterceptFetcher = (expectedOrigin: string): typeof fetch =>
    async (input, init) => {
      const target = new URL(String(input));
      expect(target.origin).toBe(expectedOrigin);
      const redirected = `${loopbackBase}${target.pathname}${target.search}`;
      return fetch(redirected, init);
    };

  it('D01/D02/D05: enforces official live origins, server-side credential custody, official Pancake v2/v1 endpoints, HTTP 200 error quirks, token redaction & live isolation', async () => {
    const route = makeRoute('pancake', 'page-live-01');
    const rt = makeInMemoryRuntime(route, 'pancake-page-api');
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    await broker.store(ADMIN, {
      workspaceId: ADMIN.workspaceId, connectionId: route.connectionId!, connectorId: 'pancake-page-token-api',
      resourceId: 'page-live-01', allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['live'],
      bundle: { strategy: 'page-access-token', pageId: 'page-live-01', pageAccessToken: PAGE_TOKEN, baseUrl: 'https://pages.fm' },
    });

    const dispatcher = new AdaptiveConnectorDispatcherService(rt.acquisition, rt.governance, rt.reconciler, rt.sourceStore, {
      credentialBroker: broker,
      fetcher: makeLoopbackInterceptFetcher('https://pages.fm'),
    });

    // Rejects arbitrary HTTPS origin AND wrong provider official origin
    await expect(dispatcher.dispatchConnectorJob(ADMIN, {
      routeId: route.routeId, connectionId: route.connectionId!, workerId: 'w-1',
      baseUrl: 'https://evil.attacker.example', executionMode: 'live_authorized',
    })).rejects.toMatchObject({ code: 'LIVE_ORIGIN_NOT_ALLOWLISTED', status: 403 });

    await expect(dispatcher.dispatchConnectorJob(ADMIN, {
      routeId: route.routeId, connectionId: route.connectionId!, workerId: 'w-1',
      baseUrl: 'https://graph.facebook.com', executionMode: 'live_authorized',
    })).rejects.toMatchObject({ code: 'LIVE_ORIGIN_NOT_ALLOWLISTED', status: 403 });

    // Record verified server-side current_count calibration evidence (offset_from_newest) before live >30-msg dispatch
    await recordPancakeCalibrationEvidence(rt.reconciler, ADMIN, route.routeId, {
      pageId: 'page-live-01', verifiedMode: 'offset_from_newest', probeConversationId: 'conv-live-1',
      probeMessageCount: 31, probePage0Count: 30, probePage1Count: 1, probeDisjointCount: 1, probeRequestsUsed: 2,
      calibratedAt: '2026-12-18T08:00:00.000Z', evidenceDigest: 'p02-closure-cal',
      executionMode: 'live_authorized', grantId: 'grant-live-cal-01',
    });
    rt.reconciled.length = 0;

    // Official live dispatch acquires 31 messages across 2 v1 pages (current_count=0 & 30) + v2 directory + v1 page_customers
    recordedRequests.length = 0;
    const res = await dispatcher.dispatchConnectorJob(ADMIN, {
      routeId: route.routeId, connectionId: route.connectionId!, workerId: 'w-live',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized',
      interactionCategory: 'sales_inquiry', hasExplicitCommercialTrigger: true,
    });
    expect(res.recordsAcquired).toBe(31);
    expect(res.recordsPersisted).toBe(31);
    expect(recordedRequests.some((r) => r.url.startsWith('/api/public_api/v2/pages/page-live-01/conversations?page_access_token='))).toBe(true);
    expect(recordedRequests.some((r) => r.url.includes('/api/public_api/v1/pages/page-live-01/conversations/conv-live-1/messages') && !r.url.includes('current_count='))).toBe(true);
    expect(recordedRequests.some((r) => r.url.includes('/api/public_api/v1/pages/page-live-01/conversations/conv-live-1/messages') && r.url.includes('current_count=30'))).toBe(true);
    expect(recordedRequests.some((r) => r.url.includes('/api/public_api/v1/pages/page-live-01/page_customers') && r.url.includes('page_size=100'))).toBe(true);
    expect(recordedRequests.every((r) => !r.url.startsWith('/v1/pages/'))).toBe(true);

    // D02: Strict live authority + NEVER trusts caller sales_inquiry + stable hash sourceVersion (not batchesExecuted)
    expect(rt.observations[0]).toMatchObject({
      route: 'pancake-page-api', sourceAuthority: 'authorized_live_api', synthetic: false,
      occurredAt: '2026-12-18T08:00:00.000Z',
      rawPayload: { original: { interactionCategory: 'unknown', hasExplicitCommercialTrigger: false, commercialTriggerVerified: false } },
    });
    expect(rt.reconciled[0]?.sourceVersion).toMatch(/^v-[a-f0-9]{16}$/);
    expect(rt.reconciled[0]?.sourceVersion).not.toBe('1');
    expect(rt.meteredCalls.some((m) => (m.reserveRequests ?? 0) === 1)).toBe(true);
    expect(rt.meteredCalls.some((m) => (m.reserveBytes ?? 0) > 0)).toBe(true);

    // D02: Cross-namespace mutation blocked (synthetic job targeting live connection route)
    const histSvc = new PancakeDurableHistoryService(rt.acquisition, rt.reconciler, rt.sourceStore);
    await expect(histSvc.executeResumableHistoryJob(ADMIN, {
      routeId: route.routeId, connectionId: route.connectionId!, pageId: 'page-live-01', workerId: 'w-bad',
      executionMode: 'offline_fixture', maxMessagesPerBatch: 10, maxBatchesThisRun: 1,
      source: { fetchConversationDirectory: async () => [], fetchConversationMessages: async () => ({ messages: [], hasMore: false }) },
    })).rejects.toMatchObject({ code: 'EXECUTION_NAMESPACE_MISMATCH', status: 403 });

    // D01/D05: Pancake HTTP 200 { success: false } quirk + secret token redaction in error message
    pancakeSuccessFalse = true;
    const err = await dispatcher.dispatchConnectorJob(ADMIN, {
      routeId: route.routeId, connectionId: route.connectionId!, workerId: 'w-err',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized',
    }).catch((e) => e);
    pancakeSuccessFalse = false;
    expect(err).toMatchObject({ code: 'PROVIDER_API_ERROR', status: 502 });
    expect(String(err.message)).not.toContain('pk_other_secret_123456');
    expect(String(err.message)).toContain('[REDACTED]');
  });

  it('D01/D05: enforces streaming byte cap via getReader()+cancel() before buffering & Meta/TikTok official live auth/quirks', async () => {
    const route = makeRoute('pancake', 'page-live-01');
    const rt = makeInMemoryRuntime(route, 'pancake-page-api');
    let chunksRead = 0;
    let cancelled = false;

    const streamingDispatcher = new AdaptiveConnectorDispatcherService(rt.acquisition, rt.governance, rt.reconciler, rt.sourceStore, {
      maxResponseBytes: 1024,
      resolveCredential: async () => ({ pancakePageAccessToken: PAGE_TOKEN }),
      fetcher: (async () => ({
        ok: true, status: 200, headers: new Headers(),
        body: {
          getReader: () => ({
            read: async () => { chunksRead += 1; return { done: false, value: new Uint8Array(600) }; },
            cancel: async () => { cancelled = true; },
            releaseLock: () => undefined,
          }),
        },
      })) as unknown as typeof fetch,
    });
    await expect(streamingDispatcher.dispatchConnectorJob(ADMIN, {
      routeId: route.routeId, connectionId: route.connectionId!, workerId: 'w-cap',
      baseUrl: 'https://pages.fm', executionMode: 'live_authorized',
    })).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_TOO_LARGE', status: 413 });
    expect(chunksRead).toBe(2);
    expect(cancelled).toBe(true);

    // Meta Ads official Graph v25.0 + Authorization: Bearer
    const metaRoute = makeRoute('meta-ads', 'act_9001');
    const metaRt = makeInMemoryRuntime(metaRoute, 'meta-ads-live');
    recordedRequests.length = 0;
    const metaDispatcher = new AdaptiveConnectorDispatcherService(metaRt.acquisition, metaRt.governance, metaRt.reconciler, metaRt.sourceStore, {
      resolveCredential: async () => ({ metaAccessToken: META_TOKEN }),
      fetcher: makeLoopbackInterceptFetcher('https://graph.facebook.com'),
    });
    const metaRes = await metaDispatcher.dispatchConnectorJob(ADMIN, {
      routeId: metaRoute.routeId, connectionId: metaRoute.connectionId!, workerId: 'w-meta',
      baseUrl: 'https://graph.facebook.com', executionMode: 'live_authorized',
    });
    expect(metaRes.recordsPersisted).toBe(1);
    expect(recordedRequests.some((r) => r.url.startsWith('/v25.0/act_9001/campaigns') && r.headers.authorization === `Bearer ${META_TOKEN}`)).toBe(true);

    // TikTok Ads official v1.3 + Access-Token + HTTP 200 { code: 40100 } quirk
    const ttRoute = makeRoute('tiktok-ads', '77001');
    const ttRt = makeInMemoryRuntime(ttRoute, 'tiktok-ads-live');
    const ttDispatcher = new AdaptiveConnectorDispatcherService(ttRt.acquisition, ttRt.governance, ttRt.reconciler, ttRt.sourceStore, {
      resolveCredential: async () => ({ tiktokAccessToken: TIKTOK_TOKEN }),
      fetcher: makeLoopbackInterceptFetcher('https://business-api.tiktok.com'),
    });
    tiktokErrorCode = 40100;
    const ttErr = await ttDispatcher.dispatchConnectorJob(ADMIN, {
      routeId: ttRoute.routeId, connectionId: ttRoute.connectionId!, workerId: 'w-tt',
      baseUrl: 'https://business-api.tiktok.com', executionMode: 'live_authorized',
    }).catch((e) => e);
    tiktokErrorCode = 0;
    expect(ttErr).toMatchObject({ code: 'PROVIDER_RATE_LIMITED', status: 502 });
    expect(String(ttErr.message)).not.toContain(TIKTOK_TOKEN);
    const ttOk = await ttDispatcher.dispatchConnectorJob(ADMIN, {
      routeId: ttRoute.routeId, connectionId: ttRoute.connectionId!, workerId: 'w-tt-ok',
      baseUrl: 'https://business-api.tiktok.com', executionMode: 'live_authorized',
    });
    expect(ttOk.recordsPersisted).toBe(1);
    expect(recordedRequests.some((r) => r.url.startsWith('/open_api/v1.3/campaign/get/') && r.headers['access-token'] === TIKTOK_TOKEN)).toBe(true);
  });

  it('PAN01: inline previews NEVER suppress /messages fetch, previews NEVER promote to canonical messages, UTC+0 offset-less parsed as UTC, & dual pages shape', async () => {
    expect(normalizeTimestamp('2026-12-18T08:30:00')).toBe('2026-12-18T08:30:00.000Z');
    expect(normalizeTimestamp('2026-12-18 08:30:00.250')).toBe('2026-12-18T08:30:00.250Z');

    // Dual pages[] + categorized.{activated,inactivated,hidden,nopermission,activated_page_ids}
    const pagesFetcher: PancakeHttpFetcher = vi.fn(async () => ({
      status: 200, ok: true,
      json: async () => ({
        pages: [{ id: 'pg-top-1', name: 'Top Array Page', platform: 'facebook', connected: true }],
        categorized: {
          activated_page_ids: ['pg-cat-1', 'pg-top-1'],
          activated: [{ id: 'pg-cat-1', name: 'Categorized Active', platform: 'zalo', connected: true }],
          inactivated: [{ id: 'pg-inact', name: 'Inactive Page' }],
          hidden: [{ id: 'pg-hidden', name: 'Hidden Page' }],
          nopermission: [{ id: 'pg-noperm', name: 'NoPerm Page' }],
        },
      }),
    }));
    const pages = await discoverPancakePages(pagesFetcher, 'https://pages.fm', PAGE_TOKEN);
    expect(pages.map((p) => [p.pageId, p.isQueryable])).toEqual([
      ['pg-cat-1', true], ['pg-top-1', true], ['pg-inact', false], ['pg-hidden', false], ['pg-noperm', false],
    ]);

    // Inline preview NEVER suppresses /messages fetch AND preview-only conv NEVER becomes canonical message
    let threadCalls = 0;
    const convFetcher: PancakeHttpFetcher = vi.fn(async (url) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/conversations')) {
        if (u.searchParams.get('last_conversation_id')) return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
        return {
          status: 200, ok: true,
          json: async () => ({
            success: true,
            conversations: [
              { id: 'c-inline', page_id: 'pg-1', snippet: 'Preview only', messages: [{ id: 'inline-stub', message: 'Stale inline preview' }] },
              { id: 'c-snippet-only', page_id: 'pg-1', snippet: 'Should never be promoted', last_message: 'Should never be promoted', last_message_id: 'lm-9' },
            ],
          }),
        };
      }
      threadCalls += 1;
      if (u.pathname.includes('/c-inline/messages')) {
        return { status: 200, ok: true, json: async () => ({ success: true, messages: [{ id: 'm-full-1', message: 'Authoritative thread msg', from: { id: 'cust-1' }, inserted_at: '2026-12-18T09:00:00' }] }) };
      }
      return { status: 200, ok: true, json: async () => ({ success: false, message: 'No messages' }) };
    });

    const synced = await fetchPancakeConversations(convFetcher, 'https://pages.fm', 'pg-1', PAGE_TOKEN, 10);
    expect(threadCalls).toBe(2);
    expect(synced.messages).toHaveLength(1);
    expect(synced.messages[0]).toMatchObject({ messageId: 'm-full-1', utterance: 'Authoritative thread msg', occurredAt: '2026-12-18T09:00:00.000Z' });
  });

  it('PAN02/PAN03/PAN04: no timestamp/sender fabrication, revision-aware is_removed tombstones excluded from AI, & bounded protected evidence with fieldLossAccounting', () => {
    const hugeField = 'X'.repeat(5000);
    const normalized = normalizeConversationMessages(
      [
        { id: 'm-unknown', from: { id: '', name: 'No Id' }, message: 'Who sent this?' },
        { id: 'm-edited', from: { admin_id: 'adm-1', name: 'Staff' }, inserted_at: '2026-12-18T10:00:00', message: 'Updated price', edit_history: [{ old: 'Old price' }] },
        { id: 'm-removed', from: { id: 'cust-9' }, inserted_at: '2026-12-18T10:05:00', message: 'Secret deleted text', is_removed: true, removed_by: 'adm-9' },
        { id: 'm-huge', from: { id: 'cust-9' }, inserted_at: '2026-12-18T10:10:00', message: hugeField, extra_blob: 'Y'.repeat(4000) },
      ],
      'conv-pan', 'pg-pan', 'Customer', '2026-12-18T12:00:00Z',
    );

    // PAN02: no conversation updated_at fallback & no unsafe sender inference
    expect(normalized[0]!.occurredAt).toBeNull();
    expect(normalized[0]!.speaker).toBe('unknown');
    expect(normalized[0]!.fieldAuthority).toEqual({ occurredAt: 'unknown_omitted', speaker: 'unknown_omitted' });

    // PAN03: edited revision + is_removed tombstone excluded from AI retrieval
    expect(normalized[1]!.speaker).toBe('staff');
    expect(normalized[1]!.fieldAuthority?.speaker).toBe('from_admin_id');
    expect(normalized[1]!.revision).toMatch(/^edit:v1:[a-f0-9]{12}$/);

    const removedObs = buildPancakeSourceObservation({
      connectorId: 'pancake-page-token-api', pageId: 'pg-pan', route: 'pancake-page-api',
      executionMode: 'live', observedAt: '2026-12-18T10:06:00.000Z', msg: normalized[2]!,
    });
    expect(removedObs.lifecycle).toBe('deletion-labelled');
    expect(removedObs.native.revision).toMatch(/^removed:v0:[a-f0-9]{12}$/);
    expect(removedObs.rawPayload.utterance).toBe('');
    expect(removedObs.rawPayload.original).toMatchObject({ isRemoved: true, excludeFromAiRetrieval: true, removedBy: 'adm-9' });

    // PAN04: bounded protected evidence payload + explicit fieldLossAccounting (truncation & dropped fields)
    expect(normalized[3]!.fieldLossAccounting?.truncatedFields).toContain('message');
    expect(normalized[3]!.fieldLossAccounting?.truncatedFields).toContain('extra_blob');
    expect(normalized[3]!.fieldLossAccounting!.originalByteSize).toBeGreaterThan(normalized[3]!.fieldLossAccounting!.retainedByteSize);
    const tightEvidence = buildProtectedEvidencePayload({ a: '1', b: '2', c: 'long-dropped-value-exceeding-cap' }, [], 24);
    expect(tightEvidence.fieldLossAccounting.droppedFields).toContain('c');
  });

  it('D03: admits all 5 native Pancake Chat webhook events with callback secret, IP allowlist, page_id binding, request_id idempotency & monotonic version dedup', async () => {
    const store = new InMemoryPancakeChatWebhookAdmissionStore();
    const secret = 'pk_chat_wh_unguessable_secret_0123456789abcdef';
    store.registerBinding({
      connectionId: 'conn-wh-1', workspaceId: ADMIN.workspaceId, boundPageId: 'pg-wh-1',
      callbackPathSecret: secret, status: 'active', enforceSourceIpAllowlist: true,
    });

    // Rejects wrong secret (401), wrong source IP (403), foreign page_id (403), unsupported event (400)
    await expect(admitNativePancakeChatWebhook({ store, connectionId: 'conn-wh-1', callbackSecret: 'wrong_secret_0123456789abcdef012345', sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP, payload: { type: 'messaging', page_id: 'pg-wh-1' } })).rejects.toMatchObject({ code: 'INVALID_WEBHOOK_SECRET', status: 401 });
    await expect(admitNativePancakeChatWebhook({ store, connectionId: 'conn-wh-1', callbackSecret: secret, sourceIp: '198.51.100.9', payload: { type: 'messaging', page_id: 'pg-wh-1' } })).rejects.toMatchObject({ code: 'WEBHOOK_SOURCE_IP_DENIED', status: 403 });
    await expect(admitNativePancakeChatWebhook({ store, connectionId: 'conn-wh-1', callbackSecret: secret, sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP, payload: { type: 'messaging', page_id: 'pg-foreign' } })).rejects.toMatchObject({ code: 'WEBHOOK_PAGE_BINDING_MISMATCH', status: 403 });
    await expect(admitNativePancakeChatWebhook({ store, connectionId: 'conn-wh-1', callbackSecret: secret, sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP, payload: { type: 'pos_order', page_id: 'pg-wh-1' } })).rejects.toMatchObject({ code: 'UNSUPPORTED_WEBHOOK_EVENT', status: 400 });

    // Admits all 5 official events (including IPv4-mapped IPv6) within <5s ACK without POS HMAC
    for (const evt of PANCAKE_CHAT_WEBHOOK_EVENTS) {
      const res = await admitNativePancakeChatWebhook({
        store, connectionId: 'conn-wh-1', callbackSecret: secret, sourceIp: `::ffff:${PANCAKE_CHAT_OFFICIAL_SOURCE_IP}`,
        payload: evt === 'conversation'
          ? { type: evt, page_id: 'pg-wh-1', id: 'conv-wh-1', version: 5, request_id: `req-${evt}` }
          : { type: evt, page_id: 'pg-wh-1', request_id: `req-${evt}` },
      });
      expect(res.accepted).toBe(true);
      expect(res.disposition).toBe('admitted');
      expect(res.ackWithinMs).toBeLessThan(5000);
    }

    // request_id idempotency & monotonic conversation version deduplication
    const dupReq = await admitNativePancakeChatWebhook({ store, connectionId: 'conn-wh-1', callbackSecret: secret, sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP, payload: { type: 'conversation', page_id: 'pg-wh-1', id: 'conv-wh-1', version: 5, request_id: 'req-conversation' } });
    expect(dupReq.disposition).toBe('duplicate_request_id');
    const staleEq = await admitNativePancakeChatWebhook({ store, connectionId: 'conn-wh-1', callbackSecret: secret, sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP, payload: { type: 'conversation', page_id: 'pg-wh-1', id: 'conv-wh-1', version: 5, request_id: 'req-new-1' } });
    expect(staleEq).toMatchObject({ accepted: false, disposition: 'stale_version_ignored', lastProcessedVersion: 5 });
    const staleOld = await admitNativePancakeChatWebhook({ store, connectionId: 'conn-wh-1', callbackSecret: secret, sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP, payload: { type: 'conversation', page_id: 'pg-wh-1', id: 'conv-wh-1', version: 4, request_id: 'req-new-2' } });
    expect(staleOld).toMatchObject({ accepted: false, disposition: 'stale_version_ignored', lastProcessedVersion: 5 });
    const newer = await admitNativePancakeChatWebhook({ store, connectionId: 'conn-wh-1', callbackSecret: secret, sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP, payload: { type: 'conversation', page_id: 'pg-wh-1', id: 'conv-wh-1', version: 6, request_id: 'req-new-3' } });
    expect(newer).toMatchObject({ accepted: true, disposition: 'admitted', version: 6 });
  });

  it('D04: qualifies expanded read-only Pancake MCP tools across all 9 domains, enforces X-Pancake-Read-Only: true & fails closed on write tools', async () => {
    for (const tool of ['list_pages', 'list_conversations', 'get_messages', 'get_page_customers', 'list_tags', 'list_users', 'list_posts', 'get_statistics', 'list_ads']) {
      expect(ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS.has(tool)).toBe(true);
      expect(assertAllowedPancakeMcpTool(tool, { readOnlyHint: true })).toBe(tool);
    }
    for (const bad of ['send_message', 'reply_conversation', 'delete_message', 'assign_conversation', 'add_tag', 'update_customer', 'create_post', 'ban_user']) {
      expect(() => assertAllowedPancakeMcpTool(bad)).toThrowError(expect.objectContaining({ code: 'TOOL_NOT_ALLOWED', status: 403 }));
    }

    const seenHeaders: Record<string, string>[] = [];
    const mcpFetcher: PancakeMcpHttpFetcher = vi.fn(async (_url, init) => {
      seenHeaders.push(init.headers);
      const req = JSON.parse(init.body) as { method: string };
      if (req.method === 'initialize') return { status: 200, ok: true, json: async () => ({ jsonrpc: '2.0', id: '1', result: { protocolVersion: '2025-03-26' } }) };
      return {
        status: 200, ok: true,
        json: async () => ({
          jsonrpc: '2.0', id: '2',
          result: {
            tools: [
              { name: 'get_page_customers', annotations: { readOnlyHint: true } },
              { name: 'get_statistics', annotations: { readOnlyHint: true } },
              { name: 'list_ads', annotations: { readOnlyHint: true } },
              { name: 'send_message', annotations: { readOnlyHint: false } },
              { name: 'assign_conversation', annotations: { readOnlyHint: true } },
            ],
          },
        }),
      };
    });

    const connId = '22222222-2222-4222-8222-222222222222';
    const conn: SourceConnection = { id: connId, workspaceId: ADMIN.workspaceId, provider: 'pancake', route: 'pancake-synthetic', pageId: 'pg-mcp-1', status: 'active', health: 'SYNTHETIC_ONLY' };
    const svc = new PancakeMcpConnectorService(
      { createConnection: async () => conn, connection: async () => conn, revokeConnection: async () => conn, intake: vi.fn() },
      new AesGcmCredentialBroker(randomBytes(32)),
      mcpFetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    await svc.validateAndConnect(ADMIN, { pageId: 'pg-mcp-1', mcpServerUrl: 'http://127.0.0.1:49999/mcp', mcpToken: 'mcp_tok_0123456789' });
    const disc = await svc.discoverTools(ADMIN, connId);
    expect(disc.allowedTools.map((t) => t.name)).toEqual(['get_page_customers', 'get_statistics', 'list_ads']);
    expect(disc.blockedToolNames).toEqual(['send_message', 'assign_conversation']);
    expect(seenHeaders.every((h) => h['x-pancake-read-only'] === 'true')).toBe(true);
  });
});
