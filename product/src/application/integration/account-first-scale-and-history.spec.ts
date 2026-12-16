import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { ExchangedOAuthGrantPayload, ExchangedOAuthGrantRecord, ExchangedOAuthGrantStore } from '../../ports/exchanged-oauth-grant';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import { AccountFirstIntegrationService, ACTIVATION_BATCH_SIZE } from './account-first-integration.service';
import {
  META_CANONICAL_CAMPAIGN_DAILY_QUERY_SHAPE,
  syncMetaMcpCampaignReport,
} from './meta-ads-mcp-report';
import { PancakeTokenConnectorService, AesGcmCredentialBroker } from './pancake-token-connector.service';
import { resolveSyncHistoryWindow } from './sync-history-window';

const ADMIN: AuthContext = { workspaceId: 'ws-scale-test', userId: 'u-admin', role: 'admin', isDemo: false };
const FIXED_NOW = () => new Date('2026-12-16T06:00:00.000Z');
const CUSTODY_KEY = Buffer.alloc(32, 0x3a);

function makeInMemoryGrantStore(): ExchangedOAuthGrantStore {
  const records = new Map<string, { rec: ExchangedOAuthGrantRecord; payload: ExchangedOAuthGrantPayload }>();
  return {
    create: vi.fn(async (input) => {
      const rec = {
        grantId: input.grantId, workspaceId: input.actor.workspaceId, actorUserId: input.actor.userId,
        connectorId: input.connectorId, grantKind: input.grantKind, executionMode: input.executionMode,
        version: 1, status: 'pending', claimGeneration: 0, activationPhase: 'none',
        persistedConnectionId: null, persistedCredentialVersion: null, persistedResourceId: null,
        expiresAt: input.expiresAt, tokenExpiresAt: input.tokenExpiresAt, claimToken: null,
        payloadAvailable: true, createdAt: FIXED_NOW().toISOString(), updatedAt: FIXED_NOW().toISOString(),
      } as unknown as ExchangedOAuthGrantRecord;
      records.set(input.grantId, { rec, payload: input.payload });
      return rec;
    }),
    lookup: vi.fn(async (_ctx, grantId) => records.get(grantId)?.rec ?? null),
    openPayload: vi.fn(async (_ctx, grantId) => records.get(grantId)!.payload),
    updateDiscovery: vi.fn(async (_ctx, grantId, discoveredResources, providerConfigPatch) => {
      const entry = records.get(grantId)!;
      entry.payload = { ...entry.payload, discoveredResources, providerConfig: { ...entry.payload.providerConfig, ...providerConfigPatch } };
      return entry.rec;
    }),
    markActivated: vi.fn(async (_ctx, grantId) => records.get(grantId)?.rec ?? null),
    cancel: vi.fn(async (_ctx, grantId) => {
      const rec = records.get(grantId)!.rec;
      records.delete(grantId);
      return { ...rec, status: 'cancelled' as const };
    }),
  } as unknown as ExchangedOAuthGrantStore;
}

function makeMockSourcePort() {
  let seq = 0;
  const conns = new Map<string, { id: string; workspaceId: string; provider: 'pancake'; route: 'pancake-page-api' | 'pancake-synthetic'; pageId: string; status: 'active' | 'revoked'; health: 'LIVE_READ_ONLY' | 'SYNTHETIC_ONLY'; createdAt: string }>();
  return {
    createConnection: vi.fn(async (ctx: AuthContext, input: { provider: 'pancake'; route: 'pancake-page-api' | 'pancake-synthetic'; pageId: string }) => {
      const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
      const conn = { id, workspaceId: ctx.workspaceId, ...input, status: 'active' as const, health: (input.route === 'pancake-page-api' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY') as 'LIVE_READ_ONLY' | 'SYNTHETIC_ONLY', createdAt: FIXED_NOW().toISOString() };
      conns.set(id, conn);
      return conn;
    }),
    connection: vi.fn(async (_ctx: AuthContext, id: string) => conns.get(id)!),
    revokeConnection: vi.fn(async (_ctx: AuthContext, id: string) => ({ ...conns.get(id)!, status: 'revoked' as const })),
    intake: vi.fn(async () => ({ id: 'rcpt-1' } as never)),
  };
}

describe('Pancake public_api/v2 binding, Account-First scale (>50), Flexible History & Meta Hybrid Dedup (§7–§10)', () => {
  it('binds Pancake pages using official public_api/v2 + page_id query param even when generated page_access_token is a JWT', async () => {
    const source = makeMockSourcePort();
    const broker = new AesGcmCredentialBroker(CUSTODY_KEY);
    const seenUrls: string[] = [];
    const fakeJwtPageToken = 'eyJhbGciOiJIUzI1NiJ9.eyJwYWdlIjoiMSJ9.c2lnbmF0dXJlMTIzNDU2Nzg5MA';

    const fetcher = vi.fn(async (url: string, init: { method: 'GET' | 'POST' }) => {
      seenUrls.push(`${init.method} ${url}`);
      if (url.includes('/api/v1/pages?access_token=')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            categorized: {
              activated: [
                { id: 'ttm_-000mRIRcGcyZhCQ7jEta5hsG6xE4KsMhAxp', name: 'Anh Anh Sensei', platform: 'tiktok_business_messaging', is_activated: true, connected: true },
              ],
              inactivated: [
                { id: '976723002198056', name: 'Inactive Page', platform: 'facebook', is_activated: false, connected: false },
              ],
            },
          }),
        };
      }
      if (init.method === 'POST' && url.includes('/generate_page_access_token')) {
        expect(url).toContain('page_id=ttm_-000mRIRcGcyZhCQ7jEta5hsG6xE4KsMhAxp');
        return { status: 200, ok: true, json: async () => ({ success: true, page_access_token: fakeJwtPageToken }) };
      }
      if (url.includes('/api/public_api/v2/pages/ttm_-000mRIRcGcyZhCQ7jEta5hsG6xE4KsMhAxp/conversations')) {
        expect(url).toContain(`page_access_token=${fakeJwtPageToken}`);
        expect(url).not.toContain('current_count=');
        return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
      }
      // Reject legacy v1 paths to prove v2 is used first for derived JWT page_access_token!
      return { status: 200, ok: true, json: async () => ({ success: false, message: 'Wrong API version' }) };
    });

    const pancake = new PancakeTokenConnectorService(
      source,
      broker,
      fetcher as never,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      FIXED_NOW,
    );

    const res = await pancake.connectAccountPages(ADMIN, {
      accessToken: 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoiMSJ9.dXNlcnRva2VuMTIzNDU2Nzg5MA',
      pageIds: ['ttm_-000mRIRcGcyZhCQ7jEta5hsG6xE4KsMhAxp'],
    });

    expect(res.failed).toEqual([]);
    expect(res.activated).toHaveLength(1);
    expect(res.activated[0].pageId).toBe('ttm_-000mRIRcGcyZhCQ7jEta5hsG6xE4KsMhAxp');
    expect(seenUrls.some((u) => u.includes('/api/public_api/v2/pages/ttm_-000mRIRcGcyZhCQ7jEta5hsG6xE4KsMhAxp/conversations'))).toBe(true);
  });

  it('surfaces explicit Pancake page-admin denial reason when generate_page_access_token fails and user token is rejected', async () => {
    const source = makeMockSourcePort();
    const broker = new AesGcmCredentialBroker(CUSTODY_KEY);

    const fetcher = vi.fn(async (url: string, init: { method: 'GET' | 'POST' }) => {
      if (url.includes('/api/v1/pages?access_token=')) {
        return { status: 200, ok: true, json: async () => ({ categorized: { activated: [{ id: 'pg_001', name: 'Page 1', is_activated: true }] } }) };
      }
      if (init.method === 'POST' && url.includes('/generate_page_access_token')) {
        return { status: 200, ok: true, json: async () => ({ success: false, message: 'User is not admin of page' }) };
      }
      return { status: 200, ok: true, json: async () => ({ success: false }) };
    });

    const pancake = new PancakeTokenConnectorService(
      source,
      broker,
      fetcher as never,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      FIXED_NOW,
    );

    const res = await pancake.connectAccountPages(ADMIN, {
      accessToken: 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoiMSJ9.dXNlcnRva2VuMTIzNDU2Nzg5MA',
      pageIds: ['pg_001'],
    });

    expect(res.activated).toHaveLength(0);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0].message).toContain('User is not admin of page');
  });

  it('retries Pancake HTTP 429 with backoff and batches multi-page binding into one connectAccountPages call', async () => {
    const source = makeMockSourcePort();
    const broker = new AesGcmCredentialBroker(CUSTODY_KEY);
    let convAttempts = 0;
    const fetcher = vi.fn(async (url: string, init: { method: 'GET' | 'POST' }) => {
      if (url.includes('/api/v1/pages?access_token=')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            categorized: {
              activated: [
                { id: 'pg_1', name: 'Page 1', platform: 'tiktok_business_messaging', is_activated: true, connected: true },
                { id: 'pg_2', name: 'Page 2', platform: 'tiktok_business_messaging', is_activated: true, connected: true },
                { id: 'pg_3', name: 'Page 3', platform: 'tiktok_business_messaging', is_activated: true, connected: true },
              ],
            },
          }),
        };
      }
      if (init.method === 'POST' && url.includes('/generate_page_access_token')) {
        return { status: 200, ok: true, json: async () => ({ success: true, page_access_token: 'pk_derived_token_12345678' }) };
      }
      convAttempts += 1;
      // Simulate transient HTTP 429 on first attempt -> must retry and succeed!
      if (convAttempts === 1) {
        return { status: 429, ok: false, json: async () => ({ success: false, message: 'Too Many Requests' }) };
      }
      return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
    });

    const pancake = new PancakeTokenConnectorService(
      source,
      broker,
      fetcher as never,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      FIXED_NOW,
    );
    const connectSpy = vi.spyOn(pancake, 'connectAccountPages');
    const grantStore = makeInMemoryGrantStore();
    const svc = new AccountFirstIntegrationService(
      null, grantStore, {} as never, {} as never, broker, () => FIXED_NOW().getTime(),
      {
        pancakeToken: pancake,
        resolveRuntime: () => ({ deploymentMode: 'pilot', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      },
    );

    const auth = await svc.authenticateDirectToken(ADMIN, {
      connectorId: 'pancake-page-token-api',
      token: 'fabricated-pancake-user-token-123456',
      baseUrl: 'http://127.0.0.1:4199',
    });
    const bound = await svc.bindAccountResources(ADMIN, auth.parentAccountId, [
      { resourceId: 'pg_1' }, { resourceId: 'pg_2' }, { resourceId: 'pg_3' },
    ]);

    expect(bound.failed).toEqual([]);
    expect(bound.activated).toHaveLength(3);
    // Single batched connectAccountPages call instead of 3 separate discover+bind cycles!
    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(convAttempts).toBe(4); // 1 transient 429 + 3 successful probes
  });

  it.each([1, 8, 25, 50, 51, 125, 200])(
    'activates %i fabricated resources seamlessly via automatic bounded multi-batching with idempotent retry (§7)',
    async (count) => {
      const grantStore = makeInMemoryGrantStore();
      const broker = new AesGcmCredentialBroker(CUSTODY_KEY);
      const fabricatedAccounts = Array.from({ length: count }, (_, idx) => ({
        resourceId: `act_${100000 + idx}`,
        resourceName: `Fabricated Ad Account #${idx + 1}`,
        displayName: `Fabricated Ad Account #${idx + 1}`,
        resourceType: 'meta_ad_account' as const,
        parentOrgName: 'Fabricated Holding Co',
        currency: 'VND',
        timezone: 'Asia/Ho_Chi_Minh',
        status: 'ACTIVE',
        isQueryable: true,
        unavailableReason: null,
        capabilities: ['campaigns', 'daily_insights'],
        metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh', isQueryable: true, graphApiFallbackAvailable: true },
      }));

      let connSeq = 0;
      const metaSystemUser = {
        discoverAdAccounts: vi.fn(async () => ({ accounts: fabricatedAccounts })),
        validateAndConnect: vi.fn(async (_ctx: AuthContext, input: { adAccountId: string }) => ({
          connectionId: `00000000-0000-4000-8000-${String(++connSeq).padStart(12, '0')}`,
          provider: 'meta-ads' as const,
          connectorId: 'meta-system-user-token' as const,
          authStrategy: 'system-user-token' as const,
          adAccountId: input.adAccountId,
          accountName: `Account ${input.adAccountId}`,
          currency: 'VND',
          credentialVersion: 1,
          status: 'active' as const,
          executionMode: 'synthetic' as const,
          liveBindingRecorded: true,
          validatedAt: FIXED_NOW().toISOString(),
        })),
      };

      const svc = new AccountFirstIntegrationService(
        null,
        grantStore,
        {} as never,
        {} as never,
        broker,
        () => FIXED_NOW().getTime(),
        {
          metaSystemUser,
          resolveRuntime: () => ({ deploymentMode: 'pilot', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
        },
      );

      const auth = await svc.authenticateDirectToken(ADMIN, {
        connectorId: 'meta-system-user-token',
        token: 'fabricated-meta-token-1234567890',
        baseUrl: 'http://127.0.0.1:4100',
      });
      expect(auth.resources).toHaveLength(count);

      const selection = fabricatedAccounts.map((a) => ({ resourceId: a.resourceId, resourceName: a.displayName, syncWindowDays: 365 }));
      const bound = await svc.bindAccountResources(ADMIN, auth.parentAccountId, selection);

      expect(bound.failed).toHaveLength(0);
      expect(bound.activated).toHaveLength(count);
      expect(bound.batchCount).toBe(Math.ceil(count / ACTIVATION_BATCH_SIZE));
      expect(metaSystemUser.validateAndConnect).toHaveBeenCalledTimes(count);

      // Idempotent replay reuses existing bindings without recreating connections
      const replayed = await svc.bindAccountResources(ADMIN, auth.parentAccountId, selection.slice(0, Math.min(3, count)));
      expect(replayed.activated.every((a) => a.reused === true)).toBe(true);
      expect(metaSystemUser.validateAndConnect).toHaveBeenCalledTimes(count);
    },
  );

  it('resolves 7/30/90/365/custom_range/all_available historical sync windows with truthful dateCoverage (§8)', () => {
    const now = FIXED_NOW();

    expect(resolveSyncHistoryWindow({ historyMode: 'preset_7d' }, now).dateCoverage.effectiveWindowDays).toBe(7);
    expect(resolveSyncHistoryWindow({ historyMode: 'preset_30d' }, now).dateCoverage.effectiveWindowDays).toBe(30);
    expect(resolveSyncHistoryWindow({ historyMode: 'preset_90d' }, now).dateCoverage.effectiveWindowDays).toBe(90);

    const w365 = resolveSyncHistoryWindow({ historyMode: 'preset_365d' }, now);
    expect(w365.syncWindowDays).toBe(365);
    expect(w365.dateCoverage.boundedByProviderLimit).toBe(false);

    const custom = resolveSyncHistoryWindow({ historyMode: 'custom_range', sinceDate: '2026-01-01', untilDate: '2026-06-30' }, now);
    expect(custom.syncWindowDays).toBe(181);
    expect(custom.dateCoverage.effectiveSince).toBe('2026-01-01');
    expect(custom.dateCoverage.effectiveUntil).toBe('2026-06-30');

    const allAvail = resolveSyncHistoryWindow({ historyMode: 'all_available' }, now);
    expect(allAvail.syncWindowDays).toBe(365);
    expect(allAvail.dateCoverage.boundedByProviderLimit).toBe(true);
    expect(allAvail.dateCoverage.requestedSince).toBeNull();

    expect(() => resolveSyncHistoryWindow({ historyMode: 'custom_range', sinceDate: '2026-07-01', untilDate: '2026-06-01' }, now)).toThrow();
  });

  it('enforces Meta hybrid routing credential guard & canonical queryShape dedup across MCP and Graph fallback (§10)', async () => {
    const persistedInputs: Array<{ queryShape: string }> = [];
    const fakeStore = {
      admitReportingRow: vi.fn(async (input: { queryShape: string }) => {
        persistedInputs.push({ queryShape: input.queryShape });
        return { observation: { id: 'obs-1' }, duplicate: persistedInputs.length > 1, revised: false, contextConflict: false };
      }),
    };
    const bridge = new AdsConnectorDestinationBridge(fakeStore as never, null);
    const binding = { bindReportingAccount: vi.fn(async () => ({})) };
    const sampleRow = {
      campaign_id: '23850001',
      campaign_name: 'Campaign A',
      date_start: '2026-12-15',
      date_stop: '2026-12-15',
      account_currency: 'VND',
      account_timezone: 'Asia/Ho_Chi_Minh',
      metrics: { spend: 120000, impressions: 5000, clicks: 120, reach: 4200 },
    };

    // 1. Deny Graph fallback when credential is explicitly ineligible for Graph API audience
    await expect(
      syncMetaMcpCampaignReport({
        actor: ADMIN,
        connectionId: '00000000-0000-4000-8000-000000000001',
        accountId: 'act_1001',
        mode: 'synthetic',
        destination: bridge,
        binding,
        credentialVersion: 1,
        now: FIXED_NOW,
        discover: async () => ({
          connectorId: 'meta-ads-mcp',
          endpointUrl: 'http://127.0.0.1:4100/mcp',
          authHeaderMode: 'authorization-bearer',
          allowedReadOnlyTools: [],
          blockedToolNames: [],
          resources: [{
            resourceId: 'act_1001', resourceName: 'Act 1', displayName: 'Act 1', resourceType: 'meta_ad_account',
            metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh', graphApiFallbackAvailable: false },
          }],
        }),
        requireSyncGrant: () => undefined,
        call: async () => ({}),
        graphFallback: async () => ({ rows: [sampleRow], pages: 1 }),
      }),
    ).rejects.toMatchObject({ code: 'OAUTH_RESOURCE_NOT_AUTHORIZED', status: 403 });

    // 2. When Graph fallback IS eligible, both MCP and Graph fallback persist under identical canonical queryShape
    const graphRes = await syncMetaMcpCampaignReport({
      actor: ADMIN,
      connectionId: '00000000-0000-4000-8000-000000000001',
      accountId: 'act_1001',
      mode: 'synthetic',
      destination: bridge,
      binding,
      credentialVersion: 1,
      now: FIXED_NOW,
      discover: async () => ({
        connectorId: 'meta-ads-mcp',
        endpointUrl: 'http://127.0.0.1:4100/mcp',
        authHeaderMode: 'authorization-bearer',
        allowedReadOnlyTools: [],
        blockedToolNames: [],
        resources: [{
          resourceId: 'act_1001', resourceName: 'Act 1', displayName: 'Act 1', resourceType: 'meta_ad_account',
          metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh', graphApiFallbackAvailable: true },
        }],
      }),
      requireSyncGrant: () => undefined,
      call: async () => ({}),
      graphFallback: async () => ({ rows: [sampleRow], pages: 1 }),
    });

    expect(graphRes.report.acquisitionRoute).toBe('graph_v27_fallback');
    expect(persistedInputs[0].queryShape).toBe(META_CANONICAL_CAMPAIGN_DAILY_QUERY_SHAPE);
  });
});
