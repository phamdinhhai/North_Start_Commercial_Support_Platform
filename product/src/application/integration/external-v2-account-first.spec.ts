import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { ExchangedOAuthGrantPayload, ExchangedOAuthGrantRecord, ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import type { PancakeHttpFetcher } from './pancake-token-http';
import { PancakeTokenConnectorService } from './pancake-token-connector.service';
import { UniversalRemoteMcpService } from './universal-remote-mcp.service';
import { AccountFirstIntegrationService } from './account-first-integration.service';
import { ProviderTokenRefreshService } from './provider-token-refresh.service';
import { normalizeDiscoveredMcpResources } from './universal-remote-mcp-helpers';
import { readMetaMcpCampaignDay } from './meta-ads-mcp-report';
import { IntegrationEligibilityService } from './integration-eligibility.service';
import { OFFICIAL_MCP_PROFILES } from './official-mcp-profiles';

const ADMIN: AuthContext = { workspaceId: 'ws-ext-v2', userId: 'u-admin', role: 'admin', isDemo: false };

function makeInMemorySource() {
  const conns = new Map<string, any>();
  let seq = 0;
  const createOrConnect = vi.fn(async (ctx: AuthContext, input: any) => {
    seq += 1;
    const id = `conn-${seq}`;
    const rec = {
      id,
      workspaceId: ctx.workspaceId,
      provider: input.provider,
      connectorId: input.connectorId ?? input.provider,
      route: input.route ?? 'mcp',
      pageId: input.pageId,
      accountId: input.accountId ?? input.pageId,
      status: 'active',
      executionMode: input.executionMode ?? 'live',
      createdAt: new Date().toISOString(),
    };
    conns.set(id, rec);
    return rec;
  });
  return {
    conns,
    source: {
      connect: createOrConnect,
      createConnection: createOrConnect,
      connection: vi.fn(async (_ctx: AuthContext, id: string) => {
        const rec = conns.get(id);
        if (!rec) throw new Error('NOT_FOUND');
        return rec;
      }),
      listConnections: vi.fn(async () => [...conns.values()]),
      revoke: vi.fn(async (_ctx: AuthContext, id: string) => {
        const rec = conns.get(id);
        if (rec) rec.status = 'revoked';
        return rec;
      }),
      revokeConnection: vi.fn(async (_ctx: AuthContext, id: string) => {
        const rec = conns.get(id);
        if (rec) rec.status = 'revoked';
        return rec;
      }),
      intake: vi.fn(async () => ({ disposition: 'stored' })),
    } as any,
  };
}

function makeInMemoryDurableGrants(): ExchangedOAuthGrantStore {
  const records = new Map<string, ExchangedOAuthGrantRecord>();
  const payloads = new Map<string, ExchangedOAuthGrantPayload>();
  return {
    durability: 'postgres_encrypted',
    async create(input) {
      const rec: ExchangedOAuthGrantRecord = {
        grantId: input.grantId,
        workspaceId: input.actor.workspaceId,
        actorUserId: input.actor.userId,
        connectorId: input.connectorId,
        grantKind: input.grantKind,
        executionMode: input.executionMode,
        version: 1,
        status: 'pending',
        claimGeneration: 0,
        activationPhase: 'none',
        persistedConnectionId: null,
        persistedCredentialVersion: null,
        persistedResourceId: null,
        expiresAt: input.expiresAt,
        tokenExpiresAt: input.tokenExpiresAt,
        claimToken: null,
        claimExpiresAt: null,
        activationResultRef: null,
        payloadAvailable: true,
      };
      records.set(input.grantId, rec);
      payloads.set(input.grantId, input.payload);
      return rec;
    },
    async lookup(actor, grantId) {
      const rec = records.get(grantId);
      if (!rec || rec.workspaceId !== actor.workspaceId) return null;
      return rec;
    },
    async openPayload(_actor, grantId) {
      const p = payloads.get(grantId);
      if (!p) throw new Error('OAUTH_GRANT_NOT_FOUND');
      return p;
    },
    async openClaimedPayload(_actor, grantId) {
      const p = payloads.get(grantId);
      if (!p) throw new Error('OAUTH_GRANT_NOT_FOUND');
      return p;
    },
    async updateDiscovery(_actor, grantId, resources, providerConfigPatch) {
      const rec = records.get(grantId)!;
      const prev = payloads.get(grantId)!;
      payloads.set(grantId, {
        ...prev,
        discoveredResources: resources,
        providerConfig: { ...(prev.providerConfig ?? {}), ...(providerConfigPatch ?? {}) },
      });
      const updated = { ...rec, version: rec.version + 1 };
      records.set(grantId, updated);
      return updated;
    },
    async claim(_actor, grantId, claimToken) {
      const rec = records.get(grantId)!;
      const updated: ExchangedOAuthGrantRecord = { ...rec, status: 'claimed', claimToken, activationPhase: 'claimed' };
      records.set(grantId, updated);
      return updated;
    },
    async recordPersistedSideEffect(_actor, grantId, _claim, input) {
      const rec = records.get(grantId)!;
      const updated: ExchangedOAuthGrantRecord = {
        ...rec,
        activationPhase: 'persisted',
        persistedConnectionId: input.connectionId,
        persistedCredentialVersion: input.credentialVersion,
        persistedResourceId: input.resourceId,
      };
      records.set(grantId, updated);
      return updated;
    },
    async finalize(_actor, grantId, _claim, ref) {
      const rec = records.get(grantId)!;
      const updated: ExchangedOAuthGrantRecord = { ...rec, status: 'completed', activationPhase: 'completed', activationResultRef: ref };
      records.set(grantId, updated);
      return updated;
    },
    async release(_actor, grantId) {
      const rec = records.get(grantId);
      if (rec) records.set(grantId, { ...rec, status: 'pending', claimToken: null });
    },
    async cancel(_actor, grantId) {
      const rec = records.get(grantId)!;
      const updated: ExchangedOAuthGrantRecord = { ...rec, status: 'cancelled', activationPhase: 'cancelled' };
      records.set(grantId, updated);
      return updated;
    },
    scrubExpired: async () => 0,
  };
}

describe('External Platform V2 — Account-First, Auth Lifecycle & Data Completeness (§5–§32)', () => {
  it('§6/§7: prioritizes TikTok Flat endpoint and prevents TikTok Marketing App config from hijacking MCP DCR', async () => {
    expect(OFFICIAL_MCP_PROFILES['tiktok-ads-mcp'].canonicalEndpoints[0]).toContain('tt-ads-mcp-flat');
    expect(OFFICIAL_MCP_PROFILES['pancake-remote-mcp'].supportsOAuth).toBe(true);
    expect(OFFICIAL_MCP_PROFILES['pancake-remote-mcp'].supportsDcr).toBe(true);

    const { source } = makeInMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const workspaceConfig = {
      resolveForOAuth: vi.fn(async () => ({ clientId: 'marketing-app-id', clientSecret: 'marketing-app-secret' })),
      storeState: vi.fn(async () => {}),
    } as any;
    const dcrCalls: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('/oauth/register')) {
        dcrCalls.push(url);
        return new Response(JSON.stringify({ client_id: 'dcr-client-tiktok', client_secret: 'dcr-secret-tiktok' }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as any;

    const service = new UniversalRemoteMcpService({
      source,
      broker,
      workspaceConfig,
      fetcher,
      resolveRuntime: () => ({ deploymentMode: 'development', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      env: { PUBLIC_BASE_URL: 'http://127.0.0.1:3000' },
    });

    const started = await service.startOAuth(ADMIN, 'tiktok-ads-mcp', {});
    expect(started.dcrUsed).toBe(true);
    expect(dcrCalls.length).toBe(1);
    expect(started.authorizeUrl).toContain('client_id=dcr-client-tiktok');
    expect(workspaceConfig.resolveForOAuth).not.toHaveBeenCalled();
  });

  it('§8 + §15: persists OAuth grant BEFORE discovery failure, recovers via Retry Discovery, and bulk-activates multiple resources without re-login', async () => {
    const { source } = makeInMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const durableGrants = makeInMemoryDurableGrants();
    let discoveryAttempt = 0;

    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('/oauth/register')) {
        return new Response(JSON.stringify({ client_id: 'dcr-tt', client_secret: 'dcr-sec' }), { status: 200 });
      }
      if (url.includes('/oauth/token')) {
        return new Response(JSON.stringify({
          access_token: 'tt-live-access-token-1234567890',
          refresh_token: 'tt-live-refresh-token-1234567890',
          expires_in: 3600,
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as any;

    const mcpCaller = vi.fn(async (input: any) => {
      if (input.method === 'tools/list') {
        return {
          tools: [
            { name: 'auth_advertiser_get', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
            { name: 'report_integrated_get', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
          ],
        };
      }
      if (input.method === 'tools/call') {
        discoveryAttempt += 1;
        if (discoveryAttempt === 1) {
          throw new Error('TEMPORARY_UPSTREAM_TIMEOUT');
        }
        return {
          structuredContent: {
            data: {
              list: [
                { advertiser_id: '7100001', advertiser_name: 'Brand A Ads' },
                { advertiser_id: '7100002', advertiser_name: 'Brand B Ads' },
              ],
            },
          },
        };
      }
      return {};
    });

    const service = new UniversalRemoteMcpService({
      source,
      broker,
      exchangedGrantStore: durableGrants,
      fetcher,
      mcpCaller,
      resolveRuntime: () => ({ deploymentMode: 'development', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      env: { PUBLIC_BASE_URL: 'http://127.0.0.1:3000' },
    });

    const started = await service.startOAuth(ADMIN, 'tiktok-ads-mcp', {});
    const state = new URL(started.authorizeUrl).searchParams.get('state')!;
    const cb = await service.handleOAuthCallback({
      connectorId: 'tiktok-ads-mcp',
      actor: ADMIN,
      query: { code: 'auth-code-1', state },
    });

    // §8: Token was exchanged & persisted BEFORE discovery failed; user is NOT forced to re-login!
    expect(cb.ok).toBe(true);
    expect(cb.grantId).toBeTruthy();
    expect(cb.redirectUrl).toContain('discoveryStatus=failed_retryable');
    expect(cb.resources).toEqual([]);

    const accountFirst = new AccountFirstIntegrationService(null, durableGrants, service, null as any, broker);
    const retried = await accountFirst.retryGrantDiscovery(ADMIN, cb.grantId!);
    expect(retried.discoveryState).toBe('RESOURCE_SELECTION_REQUIRED');
    expect(retried.resources).toHaveLength(2);

    // §15: Bulk activate 2 authorized advertisers + 1 unauthorized ID in one call -> partial success, zero re-login!
    const bulk = await accountFirst.activateGrantBulk(ADMIN, cb.grantId!, [
      { resourceId: '7100001', syncWindowDays: 30 },
      { resourceId: '7100002', syncWindowDays: 7 },
      { resourceId: '9999999-unauthorized' },
    ]);
    expect(bulk.activated).toHaveLength(2);
    expect(bulk.failed).toHaveLength(1);
    expect(bulk.failed[0].resourceId).toBe('9999999-unauthorized');
  });

  it('§9/§10: refreshes expiring tokens atomically, deduplicates concurrent refresh calls, and marks invalid_grant as REAUTHORIZATION_REQUIRED', async () => {
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const nowMs = Date.now();
    await broker.store(ADMIN, {
      workspaceId: ADMIN.workspaceId,
      connectionId: 'conn-refresh-1',
      connectorId: 'tiktok-ads-mcp',
      resourceId: '7100001',
      allowedCapabilities: ['validate', 'read', 'sync'],
      allowedExecutionModes: ['live'],
      // Envelope has no hard expiry when refreshToken is present; bundle carries tokenExpiresAt.
      expiresAt: null,
      bundle: {
        strategy: 'mcp-token',
        mcpServerUrl: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat',
        mcpToken: 'old-access-token-1234567890',
        authHeaderMode: 'authorization-bearer',
        refreshToken: 'old-refresh-token-1234567890',
        tokenExpiresAt: new Date(nowMs + 60_000).toISOString(),
        tokenEndpoint: 'https://business-api.tiktok.com/open_mcp/oauth/token',
        oauthClientId: 'dcr-client',
        oauthClientSecret: 'dcr-secret',
      } as any,
    });

    let outboundCalls = 0;
    const refreshFetcher = vi.fn(async () => {
      outboundCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({
        access_token: 'new-access-token-1234567890',
        refresh_token: 'new-refresh-token-1234567890',
        expires_in: 7200,
      }), { status: 200 });
    });

    const refresher = new ProviderTokenRefreshService(broker, refreshFetcher, () => nowMs);
    const [r1, r2] = await Promise.all([
      refresher.ensureFreshCredential({ actor: ADMIN, connectionId: 'conn-refresh-1', connectorId: 'tiktok-ads-mcp', resourceId: '7100001', executionMode: 'live' }),
      refresher.ensureFreshCredential({ actor: ADMIN, connectionId: 'conn-refresh-1', connectorId: 'tiktok-ads-mcp', resourceId: '7100001', executionMode: 'live' }),
    ]);

    expect(outboundCalls).toBe(1);
    expect(r1.status).toBe('REFRESHED');
    expect(r2.status).toBe('REFRESHED');
    expect(r1.credentialVersion).toBe(2);

    // Simulate permanent invalid_grant when access token has expired -> REAUTHORIZATION_REQUIRED
    const invalidRefresher = new ProviderTokenRefreshService(
      broker,
      vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })),
      () => nowMs + 7300_000,
    );
    const rev = await invalidRefresher.ensureFreshCredential({
      actor: ADMIN, connectionId: 'conn-refresh-1', connectorId: 'tiktok-ads-mcp', resourceId: '7100001', executionMode: 'live',
    });
    expect(rev.status).toBe('REAUTHORIZATION_REQUIRED');
    expect(rev.errorCode).toBe('invalid_grant');
  });

  it('§12 + §13: maps upstream MCP 401 to 422 TOKEN_VALIDATION_FAILED and lets recurring syncConnection work under sync-only authority', async () => {
    const { source } = makeInMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const service = new UniversalRemoteMcpService({
      source,
      broker,
      mcpCaller: vi.fn(async () => {
        const err = new Error('MCP HTTP 401') as Error & { code: string };
        err.code = 'MCP_BINDING_REVOKED';
        throw err;
      }),
      resolveRuntime: () => ({ deploymentMode: 'development', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
    });

    await expect(service.discover(ADMIN, 'meta-ads-mcp', { token: 'expired-meta-token-1234567890' })).rejects.toMatchObject({
      code: 'TOKEN_VALIDATION_FAILED',
      status: 422,
    });

    // §13: syncConnection must work even when runtime gate only authorizes 'sync' (not 'discover')!
    const syncConn = await source.createConnection(ADMIN, { provider: 'meta-ads', connectorId: 'meta-ads-mcp', pageId: 'act_101', executionMode: 'live' });
    await broker.store(ADMIN, {
      workspaceId: ADMIN.workspaceId,
      connectionId: syncConn.id,
      connectorId: 'meta-ads-mcp',
      resourceId: 'act_101',
      allowedCapabilities: ['validate', 'read', 'sync'],
      allowedExecutionModes: ['live'],
      bundle: {
        strategy: 'mcp-token',
        mcpServerUrl: 'https://mcp.facebook.com/ads',
        mcpToken: 'valid-meta-token-1234567890',
        authHeaderMode: 'authorization-bearer',
      } as any,
    });
    const syncService = new UniversalRemoteMcpService({
      source,
      broker,
      adsDestination: {
        withCheckpointLease: vi.fn(async (_k: unknown, _o: unknown, _ttl: unknown, fn: (lease: unknown) => Promise<unknown>) => fn({ leaseToken: 'lease-1' })),
        persistBatch: vi.fn(async () => ({ persisted: 0, duplicates: 0, revised: 0, quarantined: 0, newlyAdmitted: 0 })),
      } as any,
      adsBindingRecorder: { bindReportingAccount: vi.fn(async () => {}) } as any,
      mcpCaller: vi.fn(async (input: any) => {
        if (input.method === 'tools/list') {
          return {
            tools: [
              { name: 'ads_get_ad_accounts', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'ads_get_ad_entities', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
            ],
          };
        }
        if (input.params?.name === 'ads_get_ad_entities') {
          return { structuredContent: { ad_entities: [] } };
        }
        return { structuredContent: { data: [{ id: 'act_101', name: 'Main Ad Account', currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh', is_ads_mcp_enabled: true }] } };
      }),
      resolveRuntime: () => ({ deploymentMode: 'development', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
    });
    const syncRes = await syncService.syncConnection(ADMIN, 'meta-ads-mcp', syncConn.id);
    expect(syncRes.toolName).toBe('ads_get_ad_entities');
  });

  it('§17: Account-First Pancake connectAccountPages discovers Pages and derives narrow Page Access Tokens with zero manual Page ID', async () => {
    const { source } = makeInMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url, init) => {
      if (url.includes('/api/v1/pages?')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            categorized: {
              activated: [
                { id: 'page-1001', name: 'Shop Ha Noi', platform: 'facebook' },
                { id: 'page-1002', name: 'Shop TP HCM', platform: 'facebook' },
              ],
            },
          }),
        };
      }
      if (url.includes('/generate_page_access_token') && init?.method === 'POST') {
        const pid = url.includes('page-1001') ? 'page-1001' : 'page-1002';
        return {
          status: 200,
          ok: true,
          json: async () => ({ success: true, page_access_token: `derived-pat-${pid}-abcdef1234567890` }),
        };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({ conversations: [] }),
      };
    });

    const pancake = new PancakeTokenConnectorService(
      source,
      broker,
      fetcher,
      () => ({ deploymentMode: 'development', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
    );
    const out = await pancake.connectAccountPages(ADMIN, {
      accessToken: 'user-account-token-xyz-1234567890abcdef',
      pageIds: ['page-1001', 'page-1002'],
    });
    expect(out.discoveredCount).toBe(2);
    expect(out.activated).toHaveLength(2);
    expect(out.failed).toHaveLength(0);
    expect(out.activated.every((a) => a.status === 'active')).toBe(true);
  });

  it('§18 + §24 + §30: preserves >12 Meta ad accounts, zero-spend & truthful null metrics, and explicit custody readiness flags', async () => {
    const rawAccounts = Array.from({ length: 18 }, (_, i) => ({
      id: `act_${100000 + i}`,
      name: `Account ${i + 1}`,
      currency: 'VND',
      is_ads_mcp_enabled: true,
    }));
    const normalized = normalizeDiscoveredMcpResources('meta-ads-mcp', { structuredContent: { data: rawAccounts } });
    expect(normalized).toHaveLength(18);

    const dayResult = await readMetaMcpCampaignDay(
      {
        resourceId: 'act_100000',
        resourceName: 'Account 1',
        displayName: 'Account 1',
        resourceType: 'meta_ad_account',
        metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh' },
      },
      new Date('2026-12-15T12:00:00Z'),
      async () => ({
        structuredContent: {
          ad_entities: [
            { id: '100001', name: 'Zero Spend Campaign', date_start: '2026-12-14', date_stop: '2026-12-14', amount_spent: { value: '0', unit: 'VND' }, impressions: 120, clicks: 0 },
            { id: '100002', name: 'Missing Metrics Campaign', date_start: '2026-12-14', date_stop: '2026-12-14' },
          ],
        },
      }),
    );
    expect(dayResult.rows).toHaveLength(2);
    expect((dayResult.rows[0].metrics as Record<string, unknown>).spend).toBe(0);
    expect((dayResult.rows[1].metrics as Record<string, unknown>).spend).toBeNull();
    expect((dayResult.rows[1].metrics as Record<string, unknown>).impressions).toBeNull();

    const eligibility = new IntegrationEligibilityService(
      null,
      null,
      new AesGcmCredentialBroker(randomBytes(32)),
      () => ({ deploymentMode: 'development', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      { PUBLIC_BASE_URL: 'http://127.0.0.1:3000' },
    );
    const view = await eligibility.project(ADMIN);
    expect(view.credentialStoreReady).toBe(true);
    expect(view.canonicalCallbackOrigin).toBe('http://127.0.0.1:3000');
  });
});
