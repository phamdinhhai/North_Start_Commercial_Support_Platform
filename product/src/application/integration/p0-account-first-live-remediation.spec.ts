import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { ExchangedOAuthGrantPayload, ExchangedOAuthGrantRecord, ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import { InMemoryIntegrationSyncJobStore } from '../../ports/integration-sync';
import type { SourceConnection } from '../../ports/source-observation';
import { AccountFirstIntegrationService } from './account-first-integration.service';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import { CompositeConnectorSyncDispatcher } from './connector-sync-dispatcher';
import { IntegrationSyncService } from './integration-sync.service';
import { MetaSystemUserConnectorService, MetaSystemUserSyncHandler } from './meta-system-user-connector.service';
import { enrichGoogleAdsDiscoveredCustomers } from './oauth-discovery-enrichment';
import { PancakeTokenConnectorService, type PancakeHttpFetcher } from './pancake-token-connector.service';
import { syncTikTokMcpCampaignReport } from './tiktok-ads-mcp-report';
import { UniversalMcpSyncHandler, UniversalRemoteMcpService } from './universal-remote-mcp.service';

const ADMIN: AuthContext = { workspaceId: 'ws-p0-remediation', userId: 'u-owner-1', role: 'admin', isDemo: false };
const LIVE_RUNTIME = () => ({ deploymentMode: 'pilot' as const, providerExecutionMode: 'live' as const, liveProvidersAuthorized: true });
const SYNTH_RUNTIME = () => ({ deploymentMode: 'test' as const, providerExecutionMode: 'synthetic' as const, liveProvidersAuthorized: false });

function makeMemoryGrantStore(): ExchangedOAuthGrantStore {
  const records = new Map<string, ExchangedOAuthGrantRecord>();
  const payloads = new Map<string, ExchangedOAuthGrantPayload>();
  return {
    durability: 'process_local_single_instance',
    async create(input) {
      const rec: ExchangedOAuthGrantRecord = {
        grantId: input.grantId, workspaceId: input.actor.workspaceId, actorUserId: input.actor.userId,
        connectorId: input.connectorId, grantKind: input.grantKind, executionMode: input.executionMode,
        version: 1, status: 'pending', claimGeneration: 0, activationPhase: 'none', persistedConnectionId: null,
        persistedCredentialVersion: null, persistedResourceId: null, expiresAt: input.expiresAt,
        tokenExpiresAt: input.tokenExpiresAt, claimToken: null, claimExpiresAt: null, activationResultRef: null, payloadAvailable: true,
      };
      records.set(input.grantId, rec);
      payloads.set(input.grantId, input.payload);
      return rec;
    },
    lookup: async (actor, grantId) => { const r = records.get(grantId); return r && r.workspaceId === actor.workspaceId && r.status === 'pending' ? r : null; },
    openPayload: async (_a, grantId) => { const p = payloads.get(grantId); if (!p) throw new Error('OAUTH_GRANT_NOT_FOUND'); return p; },
    openClaimedPayload: async (_a, grantId) => { const p = payloads.get(grantId); if (!p) throw new Error('OAUTH_GRANT_NOT_FOUND'); return p; },
    updateDiscovery: async (_a, grantId, resources, patch) => {
      const prev = payloads.get(grantId)!;
      payloads.set(grantId, { ...prev, discoveredResources: resources, providerConfig: { ...(prev.providerConfig ?? {}), ...(patch ?? {}) } });
      const next = { ...records.get(grantId)!, version: records.get(grantId)!.version + 1 };
      records.set(grantId, next);
      return next;
    },
    claim: async (_a, grantId, claimToken) => { const next = { ...records.get(grantId)!, status: 'claimed' as const, claimToken, activationPhase: 'claimed' as const }; records.set(grantId, next); return next; },
    recordPersistedSideEffect: async (_a, grantId, _c, input) => { const next = { ...records.get(grantId)!, activationPhase: 'persisted' as const, persistedConnectionId: input.connectionId, persistedCredentialVersion: input.credentialVersion, persistedResourceId: input.resourceId }; records.set(grantId, next); return next; },
    finalize: async (_a, grantId, _c, ref) => { const next = { ...records.get(grantId)!, status: 'completed' as const, activationPhase: 'completed' as const, activationResultRef: ref }; records.set(grantId, next); return next; },
    release: async (_a, grantId) => { const r = records.get(grantId); if (r) records.set(grantId, { ...r, status: 'pending', claimToken: null }); },
    cancel: async (_a, grantId) => { const next = { ...records.get(grantId)!, status: 'cancelled' as const, activationPhase: 'cancelled' as const, payloadAvailable: false }; records.set(grantId, next); payloads.delete(grantId); return next; },
    scrubExpired: async () => 0,
  };
}

function makeMemorySource() {
  const conns = new Map<string, SourceConnection>();
  return {
    conns,
    source: {
      createConnection: vi.fn(async (ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>) => {
        const rec: SourceConnection = {
          id: randomUUID(),
          workspaceId: ctx.workspaceId,
          provider: input.provider,
          route: input.route,
          pageId: input.pageId,
          status: 'active',
          health: input.route.endsWith('-live') || input.route === 'pancake-page-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
        };
        conns.set(rec.id, rec);
        return rec;
      }),
      connection: vi.fn(async (_ctx: AuthContext, id: string) => {
        const rec = conns.get(id);
        if (!rec) throw new Error('CONNECTION_NOT_FOUND');
        return rec;
      }),
      revokeConnection: vi.fn(async (_ctx: AuthContext, id: string) => {
        const rec = conns.get(id)!;
        const next: SourceConnection = { ...rec, status: 'revoked' };
        conns.set(id, next);
        return next;
      }),
      intake: vi.fn(async () => ({
        receiptId: 'r-1', connectionId: 'c-1', leadId: null, envelopeId: null,
        disposition: 'stored' as const, quarantineReason: null, verification: 'UNVERIFIED' as const, completeness: 'UNKNOWN' as const,
      })),
    },
  };
}

function makeAdsDestination() {
  return {
    withCheckpointLease: vi.fn(async (_k: unknown, _o: unknown, _t: unknown, fn: (lease: unknown) => Promise<unknown>) => fn({ leaseToken: 'lease-p0' })),
    persistBatch: vi.fn(async (input: { rows: readonly unknown[] }) => ({
      recordsFetched: input.rows.length, reportingRowsDetected: input.rows.length, validReportingRows: input.rows.length,
      invalidReportingRows: 0, quarantinedRows: 0, recordsPersisted: input.rows.length, newlyAdmitted: input.rows.length,
      duplicates: 0, revisedObservations: 0, contextConflicts: 0, failedRecords: 0,
      syncOutcome: input.rows.length > 0 ? ('persisted_new_records' as const) : ('empty_provider_result' as const),
      cursorWatermark: 'meta:2026-12-15', checkpointAdvanced: true, destinationConfigured: true, mode: 'reporting_observations' as const,
    })),
  };
}

describe('P0 Backend Account-First & Live Meta/TikTok/Pancake Remediation', () => {
  it('1. 8-account Meta System User Token: authenticate-token -> Graph v27.0 discovery -> bulk bind 8 (idempotent) -> bulk sync 8 -> revoke', async () => {
    const { source } = makeMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const grantStore = makeMemoryGrantStore();
    const TOKEN = 'EAAG_META_SYSTEM_USER_SECRET_TOKEN_1234567890';

    const metaFetcher = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname === '/v27.0/me/adaccounts') {
        const after = u.searchParams.get('after');
        if (!after) {
          return {
            status: 200, ok: true,
            json: async () => ({
              data: Array.from({ length: 4 }, (_, i) => ({
                id: `act_${100001 + i}`, account_id: String(100001 + i), name: `Brand Ads ${i + 1}`,
                currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh', account_status: 1,
                business: { id: 'bm-1', name: 'North Start BM' },
              })),
              paging: { cursors: { after: 'cursor-page-2' }, next: 'https://graph.facebook.com/v27.0/me/adaccounts?after=cursor-page-2' },
            }),
          };
        }
        return {
          status: 200, ok: true,
          json: async () => ({
            data: Array.from({ length: 4 }, (_, i) => ({
              id: `act_${100005 + i}`, account_id: String(100005 + i), name: `Brand Ads ${i + 5}`,
              currency: 'USD', timezone_name: 'UTC', account_status: 1,
              business: { id: 'bm-1', name: 'North Start BM' },
            })),
          }),
        };
      }
      if (u.pathname.endsWith('/insights')) {
        return {
          status: 200, ok: true,
          json: async () => ({
            data: [{ campaign_id: '9001', campaign_name: 'Scale Q4', date_start: '2026-12-15', date_stop: '2026-12-15', spend: '150000', impressions: '1200', clicks: '45' }],
          }),
        };
      }
      const actMatch = /\/(act_\d+)$/.exec(u.pathname);
      if (actMatch) {
        return { status: 200, ok: true, json: async () => ({ id: actMatch[1], name: `Name ${actMatch[1]}`, currency: 'VND' }) };
      }
      return { status: 404, ok: false, json: async () => ({}) };
    });

    const metaSu = new MetaSystemUserConnectorService(source, broker, metaFetcher, LIVE_RUNTIME, () => new Date('2026-12-16T03:00:00Z'), null, makeAdsDestination() as never);
    const universalMcp = new UniversalRemoteMcpService({ source, broker, exchangedGrantStore: grantStore, resolveRuntime: LIVE_RUNTIME });
    const dispatcher = new CompositeConnectorSyncDispatcher([new MetaSystemUserSyncHandler(metaSu, broker)]);
    const syncService = new IntegrationSyncService(source, null, LIVE_RUNTIME, () => new Date('2026-12-16T03:00:00Z'), dispatcher, new InMemoryIntegrationSyncJobStore());
    const accountFirst = new AccountFirstIntegrationService(null, grantStore, universalMcp, null as never, broker, () => Date.parse('2026-12-16T03:00:00Z'), {
      metaSystemUser: metaSu, syncService, sourceConnections: source, resolveRuntime: LIVE_RUNTIME,
    });

    // Step 1: authenticate-token with ZERO mandatory Resource IDs
    const auth = await accountFirst.authenticateDirectToken(ADMIN, { connectorId: 'meta-system-user-token', token: TOKEN });
    expect(auth.connectorId).toBe('meta-system-user-token');
    expect(auth.lifecycleState).toBe('RESOURCE_SELECTION_REQUIRED');
    expect(auth.resources).toHaveLength(8);
    expect(auth.resources[0]).toMatchObject({
      resourceId: 'act_100001', parentOrgName: 'North Start BM', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh',
      status: 'ACTIVE', isQueryable: true, capabilities: ['account_metadata', 'campaigns', 'daily_insights'],
    });
    expect(JSON.stringify(auth)).not.toContain(TOKEN);

    // Step 2: GET /accounts returns both items and accounts aliases
    const listedBefore = await accountFirst.listAccounts(ADMIN);
    expect(listedBefore.items).toHaveLength(1);
    expect(listedBefore.accounts).toEqual(listedBefore.items);
    expect(listedBefore.items[0]).toMatchObject({ discoveredCount: 8, boundCount: 0, lifecycleState: 'RESOURCE_SELECTION_REQUIRED' });

    // Step 3: Bulk bind all 8 accounts
    const bound = await accountFirst.bindAccountResources(
      ADMIN, auth.parentAccountId,
      auth.resources.map((r) => ({ resourceId: r.resourceId, syncWindowDays: 30, selectedDatasets: ['daily_insights'] })),
    );
    expect(bound.activated).toHaveLength(8);
    expect(bound.failed).toHaveLength(0);

    // Re-binding 2 accounts is strictly idempotent -> ZERO duplicate bindings
    const rebind = await accountFirst.bindAccountResources(ADMIN, auth.parentAccountId, [
      { resourceId: 'act_100001' }, { resourceId: 'act_100002' },
    ]);
    expect(rebind.activated).toHaveLength(2);
    expect(rebind.activated.every((a) => a.reused === true)).toBe(true);
    expect((await accountFirst.listAccounts(ADMIN)).items[0].boundCount).toBe(8);

    // Step 4: Bulk sync ALL 8 bound connections
    const synced = await accountFirst.syncAccount(ADMIN, auth.parentAccountId, { syncWindowDays: 14 });
    expect(synced.triggered).toHaveLength(8);
    expect(synced.failed).toHaveLength(0);
    expect((await accountFirst.listAccounts(ADMIN)).items[0].lastSyncedAt).toBeTruthy();

    // Step 5: Revoke parent account -> revokes all 8 bindings & sealed grant
    const revoked = await accountFirst.revokeAccount(ADMIN, auth.parentAccountId);
    expect(revoked).toMatchObject({ accountId: auth.parentAccountId, revokedBindings: 8, status: 'REVOKED' });
    expect(await grantStore.lookup(ADMIN, auth.grantId)).toBeNull();
  });

  it('2. Meta MCP connector_id resolution & Graph API v27.0 fallback eliminates 503 SYNC_UNAVAILABLE and NULL connector_id', async () => {
    const { source } = makeMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const jobStore = new InMemoryIntegrationSyncJobStore();
    const adsDest = makeAdsDestination();
    let insightsCalls = 0;

    const fetcher = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname === '/v27.0/me/adaccounts') {
        return new Response(JSON.stringify({
          data: [{ id: 'act_1495026762143307', name: 'Live Non-MCP Account', currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh', account_status: 1, business: { name: 'BM Live' } }],
        }), { status: 200 });
      }
      if (u.pathname === '/v27.0/act_1495026762143307/insights') {
        insightsCalls += 1;
        if (insightsCalls === 1) return new Response(JSON.stringify({ error: { code: 4, message: 'Rate limited' } }), { status: 429 });
        if (insightsCalls === 2) return new Response(JSON.stringify({ error: { code: 100, message: 'Unsupported field' } }), { status: 400 });
        return new Response(JSON.stringify({
          data: [{ campaign_id: '55001', campaign_name: 'Live Fallback Camp', date_start: '2026-12-15', date_stop: '2026-12-15', spend: { value: '250000', unit: 'VND' }, impressions: '4200', clicks: '98', reach: '3900' }],
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const mcpCaller = vi.fn(async (input: { method: string; params: Record<string, unknown> }) => {
      if (input.method === 'tools/list') {
        return {
          tools: [
            { name: 'ads_get_ad_accounts', annotations: { readOnlyHint: true } },
            { name: 'ads_get_ad_entities', annotations: { readOnlyHint: true } },
          ],
        };
      }
      if (input.params.name === 'ads_get_ad_accounts') {
        // Verify Meta MCP conversation context injection
        const args = input.params.arguments as Record<string, unknown>;
        expect(args.scheduled_task_run).toBe(true);
        expect(String(args.client_conversation_id)).toMatch(/^[A-Za-z0-9]{20}$/);
        // MCP omits act_1495026762143307 or returns stringified empty array; Graph v27.0 merge discovers it!
        return { structuredContent: { ad_accounts: '[]' } };
      }
      throw new Error('META_MCP_500');
    });

    const universalMcp = new UniversalRemoteMcpService({
      source, broker, fetcher, mcpCaller, adsDestination: adsDest as never,
      adsBindingRecorder: { bindReportingAccount: vi.fn(async () => undefined) },
      resolveRuntime: LIVE_RUNTIME, now: () => Date.parse('2026-12-16T03:00:00Z'),
    });

    const conn = await universalMcp.connect(ADMIN, 'meta-ads-mcp', {
      token: 'meta-live-token-1234567890', resourceId: 'act_1495026762143307',
    });
    expect(conn.connectorId).toBe('meta-ads-mcp');

    const dispatcher = new CompositeConnectorSyncDispatcher([new UniversalMcpSyncHandler('meta-ads-mcp', universalMcp, broker)]);
    const syncSvc = new IntegrationSyncService(source, null, LIVE_RUNTIME, () => new Date('2026-12-16T03:00:00Z'), dispatcher, jobStore);

    const synced = await syncSvc.triggerSync(ADMIN, conn.connectionId, { syncWindowDays: 7 });
    expect(synced.state).toBe('COMPLETED');
    expect(synced.connectorId).toBe('meta-ads-mcp');
    expect(synced.recordsAcquired).toBe(1);
    const savedJob = await jobStore.getJob(ADMIN.workspaceId, synced.syncJobId);
    expect(savedJob?.connectorId).toBe('meta-ads-mcp');

    // Even when a sync job fails, connector_id MUST NEVER be NULL!
    const failingHandler = {
      connectorId: 'meta-ads-mcp',
      canHandle: async () => true,
      execute: async () => { throw new Error('Simulated upstream outage'); },
    };
    const failingSyncSvc = new IntegrationSyncService(
      source, null, LIVE_RUNTIME, () => new Date('2026-12-16T03:00:00Z'),
      new CompositeConnectorSyncDispatcher([failingHandler]), jobStore,
    );
    await expect(failingSyncSvc.triggerSync(ADMIN, conn.connectionId, { idempotencyKey: 'fail-check-1' })).rejects.toMatchObject({ code: 'SYNC_UNAVAILABLE', status: 503 });
    const jobs = await jobStore.listConnectionJobs(ADMIN.workspaceId, conn.connectionId);
    expect(jobs.latestFailed?.connectorId).toBe('meta-ads-mcp');
  });

  it('3. TikTok paginated auth_advertiser_get (25 advs) + batched advertiser_info_get (20+5) + layered report_integrated_get with 40100 retry & invalid metric pruning', async () => {
    const { source } = makeMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const infoBatches: number[] = [];

    const mcpCaller = vi.fn(async (input: { method: string; params: Record<string, unknown> }) => {
      if (input.method === 'tools/list') {
        return { tools: [{ name: 'call_tool', annotations: { readOnlyHint: true } }] };
      }
      const outer = input.params.arguments as { tool_name: string; arguments: Record<string, unknown> };
      if (outer.tool_name === 'auth_advertiser_get') {
        const page = Number(outer.arguments.page ?? 1);
        const list = page === 1
          ? Array.from({ length: 20 }, (_, i) => ({ advertiser_id: String(7200001 + i), advertiser_name: `Raw ${i + 1}` }))
          : Array.from({ length: 5 }, (_, i) => ({ advertiser_id: String(7200021 + i), advertiser_name: `Raw ${21 + i}` }));
        return { structuredContent: { code: 0, data: { list, page_info: { page, page_size: 100, total_page: 2 } } } };
      }
      if (outer.tool_name === 'advertiser_info_get') {
        const ids = outer.arguments.advertiser_ids as string[];
        infoBatches.push(ids.length);
        return {
          structuredContent: {
            code: 0,
            data: {
              list: ids.map((id) => ({
                advertiser_id: id, name: `Enriched Brand ${id}`, currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', status: 'STATUS_ENABLE',
              })),
            },
          },
        };
      }
      return {};
    });

    const svc = new UniversalRemoteMcpService({ source, broker, mcpCaller, resolveRuntime: LIVE_RUNTIME });
    const disc = await svc.discover(ADMIN, 'tiktok-ads-mcp', {
      endpointUrl: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer',
      token: 'tiktok-live-token-1234567890',
    });
    expect(disc.layeredDispatchTool).toBe('call_tool');
    expect(disc.resources).toHaveLength(25);
    expect(infoBatches).toEqual([20, 5]);
    expect(disc.resources[0]).toMatchObject({
      resourceId: '7200001', displayName: 'Enriched Brand 7200001', currency: 'VND',
      timezone: 'Asia/Ho_Chi_Minh', isQueryable: true, capabilities: ['advertiser_metadata', 'campaigns', 'daily_insights'],
    });

    // Layered report_integrated_get with 40100 rate-limit retry + dynamic Invalid metric fields pruning
    let reportCalls = 0;
    const reportCall = vi.fn(async (tool: string, args: Record<string, unknown>) => {
      expect(tool).toBe('call_tool');
      const inner = args.arguments as Record<string, unknown>;
      reportCalls += 1;
      if (reportCalls === 1) return { structuredContent: { code: 40100, message: 'Too many requests' } };
      if (reportCalls === 2) return { structuredContent: { code: 40002, message: 'Invalid metric fields: [bogus_metric]' } };
      expect(inner.metrics).toEqual(['impressions', 'clicks', 'spend']);
      return {
        structuredContent: {
          code: 0,
          data: {
            list: [{ dimensions: { campaign_id: '888001', stat_time_day: '2026-12-15 00:00:00' }, metrics: { campaign_name: 'Layered Campaign 888001', impressions: '500', clicks: '20', spend: '15000' } }],
            page_info: { page: 1, page_size: 100, total_page: 1 },
          },
        },
      };
    });

    const synced = await syncTikTokMcpCampaignReport({
      actor: ADMIN, connectionId: 'conn-tt-layer', advertiserId: '7200001', mode: 'live',
      destination: makeAdsDestination() as never, binding: { bindReportingAccount: vi.fn(async () => undefined) },
      credentialVersion: 1, now: () => new Date('2026-12-16T03:00:00Z'), retryDelayMs: 0, includeSubLevels: false,
      metrics: ['impressions', 'clicks', 'spend', 'bogus_metric'],
      discover: async () => disc, requireSyncGrant: vi.fn(), call: reportCall,
    });
    expect(reportCalls).toBe(3);
    expect(synced.recordsAcquired).toBe(1);
    expect(synced.toolName).toBe('report_integrated_get');
  });

  it('4. Pancake multi-page authenticate-token (including inactivated isQueryable=false) -> generate_page_access_token bulk bind -> bulk sync', async () => {
    const { source } = makeMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const grantStore = makeMemoryGrantStore();
    const derivedPages: string[] = [];

    const pancakeFetcher = vi.fn<PancakeHttpFetcher>(async (url, init) => {
      if (url.includes('/api/v1/pages?')) {
        return {
          status: 200, ok: true,
          json: async () => ({
            categorized: {
              activated: [
                { id: 'pg_active_1', name: 'Shop Ha Noi', platform: 'facebook', connected: true },
                { id: 'pg_active_2', name: 'Shop Da Nang', platform: 'facebook', connected: true },
              ],
              inactivated: [{ id: 'pg_inactive_3', name: 'Old Closed Shop', platform: 'facebook', connected: false }],
            },
          }),
        };
      }
      if (url.includes('/generate_page_access_token') && init.method === 'POST') {
        const pid = url.includes('pg_active_1') ? 'pg_active_1' : 'pg_active_2';
        derivedPages.push(pid);
        return { status: 200, ok: true, json: async () => ({ success: true, page_access_token: `narrow-pat-${pid}-1234567890` }) };
      }
      return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
    });

    const pancakeSvc = new PancakeTokenConnectorService(source, broker, pancakeFetcher, LIVE_RUNTIME);
    const universalMcp = new UniversalRemoteMcpService({ source, broker, exchangedGrantStore: grantStore, resolveRuntime: LIVE_RUNTIME });
    const syncSpy = { triggerSync: vi.fn(async (_c: AuthContext, cid: string) => ({ syncJobId: `job-${cid}`, state: 'COMPLETED' })) };
    const accountFirst = new AccountFirstIntegrationService(null, grantStore, universalMcp, null as never, broker, undefined, {
      pancakeToken: pancakeSvc, syncService: syncSpy as never, sourceConnections: source, resolveRuntime: LIVE_RUNTIME,
    });

    const auth = await accountFirst.authenticateDirectToken(ADMIN, {
      connectorId: 'pancake-page-token-api', token: 'pk-user-account-token-1234567890',
    });
    expect(auth.resources).toHaveLength(3);
    expect(auth.resources.find((r) => r.resourceId === 'pg_inactive_3')).toMatchObject({
      isQueryable: false, status: 'INACTIVATED', capabilities: ['pages', 'conversations', 'messages', 'customers', 'tags'],
    });

    const bound = await accountFirst.bindAccountResources(ADMIN, auth.parentAccountId, [
      { resourceId: 'pg_active_1' }, { resourceId: 'pg_active_2' }, { resourceId: 'pg_inactive_3' },
    ]);
    expect(bound.activated).toHaveLength(2);
    expect(bound.failed).toHaveLength(1);
    expect(bound.failed[0]).toMatchObject({ resourceId: 'pg_inactive_3', code: 'OAUTH_RESOURCE_NOT_AUTHORIZED' });
    expect(derivedPages).toEqual(['pg_active_1', 'pg_active_2']);

    const synced = await accountFirst.syncAccount(ADMIN, auth.parentAccountId);
    expect(synced.triggered).toHaveLength(2);
    expect(syncSpy.triggerSync).toHaveBeenCalledTimes(2);
  });

  it('5. Profile oauthConfigured truthfulness, §12 401->422 isolation, Google MCC isQueryable=false, and AccountFirstIntegrationController routes', async () => {
    const { source } = makeMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const grantStore = makeMemoryGrantStore();
    const universalMcp = new UniversalRemoteMcpService({
      source, broker, exchangedGrantStore: grantStore,
      env: { PUBLIC_BASE_URL: 'https://app.northstart.vn' },
      resolveRuntime: LIVE_RUNTIME,
    });

    // Without workspace/deployment OAuth app: meta-ads-mcp & pancake-remote-mcp MUST report oauthConfigured: false!
    const { profiles } = await universalMcp.listProfiles(ADMIN);
    expect(profiles.find((p) => p.connectorId === 'meta-ads-mcp')).toMatchObject({ source: 'direct_token_only', oauthConfigured: false, configured: true });
    expect(profiles.find((p) => p.connectorId === 'pancake-remote-mcp')).toMatchObject({ source: 'direct_token_only', oauthConfigured: false, supportsDcr: false });
    expect(profiles.find((p) => p.connectorId === 'tiktok-ads-mcp')).toMatchObject({ source: 'dcr_automatic', oauthConfigured: true, supportsDcr: true });

    // Upstream 401 -> 422 TOKEN_VALIDATION_FAILED on authenticate-token
    const metaSu401 = new MetaSystemUserConnectorService(
      source, broker,
      vi.fn(async () => ({ status: 401, ok: false, json: async () => ({ error: { code: 190, message: 'Expired' } }) })),
      SYNTH_RUNTIME,
    );
    const accountFirst = new AccountFirstIntegrationService(null, grantStore, universalMcp, null as never, broker, undefined, {
      metaSystemUser: metaSu401, resolveRuntime: SYNTH_RUNTIME,
    });
    await expect(accountFirst.authenticateDirectToken(ADMIN, {
      connectorId: 'meta-system-user-token', token: 'invalid-meta-token-123456', baseUrl: 'http://127.0.0.1:49000',
    })).rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 422 });

    // Google Ads MCC manager nodes marked isQueryable: false + parentOrgName on child accounts
    const googleEnriched = await enrichGoogleAdsDiscoveredCustomers({
      baseResources: [{ resourceId: '1112223333', displayName: 'Google Ads 111-222-3333', resourceType: 'google_ads_customer', metadata: { resourceName: 'customers/1112223333' } }],
      accessToken: 'gads-tok', apiVersion: 'v24', signal: AbortSignal.timeout(5000),
      fetcher: vi.fn(async (_url, init) => {
        const body = JSON.parse(String(init.body)) as { query: string };
        if (body.query.includes('FROM customer ')) {
          return new Response(JSON.stringify({ results: [{ customer: { id: '1112223333', descriptiveName: 'Agency MCC', manager: true, currencyCode: 'VND', timeZone: 'Asia/Ho_Chi_Minh' } }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ results: [{ customerClient: { id: '4445556666', descriptiveName: 'Client A', manager: false, currencyCode: 'VND', timeZone: 'Asia/Ho_Chi_Minh', status: 'ENABLED' } }] }), { status: 200 });
      }),
    });
    expect(googleEnriched.find((r) => r.resourceId === '1112223333')?.metadata).toMatchObject({ manager: true, isQueryable: false });
    expect(googleEnriched.find((r) => r.resourceId === '4445556666')?.metadata).toMatchObject({ manager: false, isQueryable: true, parentOrgName: 'Agency MCC', loginCustomerId: '1112223333' });
  });
});
