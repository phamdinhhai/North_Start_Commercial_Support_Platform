import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { InMemoryIntegrationSyncJobStore, type ConnectorSyncDispatcherPort } from '../../ports/integration-sync';
import type { SourceConnection } from '../../ports/source-observation';
import {
  extractPancakeAttachments,
  extractPancakeConversationMetadata,
} from '../../ports/pancake-content-sanitizer';
import { MAX_REPORTING_LOOKBACK_DAYS, normalizeLookbackDays, subtractIsoDays } from './connector-checkpoint-window';
import { resolveSyncHistoryWindow } from './sync-history-window';
import { IntegrationSyncService } from './integration-sync.service';
import { PancakeTokenSyncHandler } from './connector-sync-dispatcher';
import { readMetaMcpCampaignDay, syncMetaMcpCampaignReport } from './meta-ads-mcp-report';
import { MetaSystemUserSyncHandler } from './meta-system-user-connector.service';
import {
  PANCAKE_CHAT_MCP_READ_ONLY_TOOLS,
  TIKTOK_ADS_MCP_READ_ONLY_TOOLS,
} from './official-mcp-profiles';
import {
  ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS,
  assertAllowedPancakeMcpTool,
  PancakeMcpSyncHandler,
} from './pancake-mcp-connector.service';
import {
  discoverPancakePages,
  fetchPancakeConversations,
  inferPancakePagePlatform,
} from './pancake-token-http';
import { extractDisplayName, normalizeTimestamp } from './pancake-token-normalize';
import { mapPancakeMessagesResponseContext } from './pancake-native-customer-context';
import { AdaptiveRuntimeExtensionsService } from './adaptive-runtime-extensions.service';
import { RecurringSyncWorkerService } from './recurring-sync-worker.service';
import { InMemoryIntegrationSyncScheduleStore } from '../../ports/integration-sync-schedule';
import {
  hashWebhookCallbackSecret,
  PgPancakeWebhookAdmissionStore,
} from '../../infra/integration/pg-pancake-webhook-admission.store';
import { admitNativePancakeChatWebhook } from '../../api/pancake-webhook.controller';
import { PancakeWebhookAdminController } from '../../api/pancake-webhook-admin.controller';
import { PANCAKE_CHAT_OFFICIAL_SOURCE_IP } from '../../ports/pancake-webhook';

const ADMIN: AuthContext = { workspaceId: 'ws-t2', userId: 'u-admin', role: 'admin', isDemo: false };
const CONN_ID = '22222222-2222-4222-8222-222222222222';

function makeConnection(overrides: Partial<SourceConnection> = {}): SourceConnection {
  return {
    id: CONN_ID,
    workspaceId: ADMIN.workspaceId,
    provider: 'pancake',
    route: 'pancake-synthetic',
    pageId: 'ttm_12345',
    status: 'active',
    health: 'SYNTHETIC_ONLY',
    ...overrides,
  };
}

describe('Track 2 CP-UAT-01: 365-day window, custom dates & honest PARTIAL propagation', () => {
  it('decouples subtractIsoDays from 30d lookback while keeping normalizeLookbackDays capped at 30', () => {
    expect(subtractIsoDays('2026-12-19', 89)).toBe('2026-09-21');
    expect(subtractIsoDays('2026-12-19', 364)).toBe('2025-12-20');
    expect(normalizeLookbackDays(MAX_REPORTING_LOOKBACK_DAYS)).toBe(30);
    expect(() => normalizeLookbackDays(31)).toThrow(/INPUT_INVALID/);

    const now = new Date('2026-12-19T12:00:00.000Z');
    const w90 = resolveSyncHistoryWindow({ historyMode: 'preset_90d' }, now);
    expect(w90.dateCoverage.effectiveWindowDays).toBe(90);
    expect(w90.dateCoverage.effectiveSince).toBe('2026-09-20');
    expect(w90.dateCoverage.effectiveUntil).toBe('2026-12-18');

    const w365 = resolveSyncHistoryWindow({ historyMode: 'preset_365d' }, now);
    expect(w365.dateCoverage.effectiveWindowDays).toBe(365);
    expect(w365.dateCoverage.effectiveSince).toBe('2025-12-19');

    const wAll = resolveSyncHistoryWindow({ historyMode: 'all_available' }, now);
    expect(wAll.dateCoverage.effectiveWindowDays).toBe(365);
    expect(wAll.dateCoverage.boundedByProviderLimit).toBe(true);
    expect(wAll.dateCoverage.effectiveSince).toBe('2025-12-19');

    const wCustom = resolveSyncHistoryWindow({ historyMode: 'custom_range', sinceDate: '2026-01-01', untilDate: '2026-06-30' }, now);
    expect(wCustom.dateCoverage.effectiveWindowDays).toBe(181);
    expect(wCustom.dateCoverage.effectiveSince).toBe('2026-01-01');
  });

  it('propagates full scope in IntegrationSyncService, fingerprints datasets/dates, and uses adapter dateCoverage + PARTIAL', async () => {
    const dispatch = vi.fn().mockResolvedValue({
      connectorId: 'pancake-page-token-api',
      state: 'PARTIAL',
      truncated: true,
      recordsAcquired: 25,
      completeness: 'PARTIAL',
      continuationCursor: 'conv_25',
      dateCoverage: {
        historyMode: 'custom_range',
        requestedSince: '2026-01-01',
        requestedUntil: '2026-06-01',
        effectiveSince: '2026-03-01',
        effectiveUntil: '2026-06-01',
        effectiveWindowDays: 93,
        boundedByProviderLimit: true,
      },
      nextAction: 'partial',
    });
    const dispatcher: ConnectorSyncDispatcherPort = {
      resolveConnectorId: async () => 'pancake-page-token-api',
      dispatch,
    };
    const store = new InMemoryIntegrationSyncJobStore(() => new Date('2026-12-19T12:00:00.000Z'));
    const svc = new IntegrationSyncService(
      { connection: async () => makeConnection() },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => new Date('2026-12-19T12:00:00.000Z'),
      dispatcher,
      store,
    );

    const res = await svc.triggerSync(ADMIN, CONN_ID, {
      idempotencyKey: 'k-scope-1',
      historyMode: 'custom_range',
      sinceDate: '2026-01-01',
      untilDate: '2026-06-01',
      selectedDatasets: ['conversations', 'customers'],
      continuationCursor: 'conv_0',
    });

    expect(res.state).toBe('PARTIAL');
    expect(res.completeness).toBe('PARTIAL');
    expect(res.continuationCursor).toBe('conv_25');
    expect(res.dateCoverage?.effectiveSince).toBe('2026-03-01');
    expect(dispatch).toHaveBeenCalledWith(ADMIN, expect.any(Object), expect.objectContaining({
      historyMode: 'custom_range',
      sinceDate: '2026-01-01',
      untilDate: '2026-06-01',
      selectedDatasets: ['conversations', 'customers'],
      continuationCursor: 'conv_0',
    }));

    // Same idempotencyKey with different selectedDatasets must conflict (409)
    await expect(svc.triggerSync(ADMIN, CONN_ID, {
      idempotencyKey: 'k-scope-1',
      historyMode: 'custom_range',
      sinceDate: '2026-01-01',
      untilDate: '2026-06-01',
      selectedDatasets: ['conversations'],
    })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });
  });

  it('emits PARTIAL and forwards full scope in PancakeTokenSyncHandler and MetaSystemUserSyncHandler', async () => {
    const pkConnector = {
      syncConversations: vi.fn().mockResolvedValue({
        connectionId: CONN_ID, provider: 'pancake', pageId: 'ttm_12345', executionMode: 'synthetic',
        fetchedConversations: 20, pagesProcessed: 2, truncated: true, hasMore: true, continuationCursor: 'conv_20',
        acquiredReceipts: 20, duplicateReceipts: 0, completeness: 'PARTIAL', syncedAt: '2026-12-19T00:00:00.000Z', receipts: [],
      }),
    };
    const pkHandler = new PancakeTokenSyncHandler(pkConnector, {
      inspect: async () => ({ credentialVersion: 2, connectorId: 'pancake-page-token-api', authStrategy: 'page-access-token' } as never),
    });
    const pkOutcome = await pkHandler.execute(ADMIN, makeConnection(), {
      mode: 'manual', executionMode: 'synthetic', syncWindowDays: 90, sinceDate: '2026-09-20', untilDate: '2026-12-18',
      selectedDatasets: ['conversations', 'customers'], continuationCursor: 'conv_0',
    });
    expect(pkOutcome.state).toBe('PARTIAL');
    expect(pkOutcome.completeness).toBe('PARTIAL');
    expect(pkOutcome.continuationCursor).toBe('conv_20');
    expect(pkConnector.syncConversations).toHaveBeenCalledWith(ADMIN, CONN_ID, expect.objectContaining({
      syncWindowDays: 90, sinceDate: '2026-09-20', untilDate: '2026-12-18', selectedDatasets: ['conversations', 'customers'], continuationCursor: 'conv_0',
    }));

    const metaConnector = {
      syncInsights: vi.fn().mockResolvedValue({
        connectionId: CONN_ID, provider: 'meta-ads', connectorId: 'meta-system-user-token', adAccountId: 'act_1',
        executionMode: 'synthetic', insightsCount: 5, attributionState: 'UNKNOWN', adMutationsAttempted: 0,
        completeness: 'PARTIAL_RESUMABLE', nextCursor: 'after_5', hasMore: true, pagesProcessed: 1,
        effectiveAttributionSemantics: {} as never, syncedAt: '2026-12-19T00:00:00.000Z',
        persistence: { syncOutcome: 'persisted_new_records', recordsPersisted: 5, newlyAdmitted: 5, duplicates: 0, failedRecords: 0, cursorWatermark: '2026-12-18' } as never,
        syncOutcome: 'persisted_new_records', cursorWatermark: 'after_5',
      }),
    };
    const metaHandler = new MetaSystemUserSyncHandler(metaConnector, { inspect: async () => ({ credentialVersion: 1 } as never) });
    const metaOutcome = await metaHandler.execute(ADMIN, makeConnection({ provider: 'meta-ads', route: 'meta-ads-reporting', pageId: 'act_1' }), {
      mode: 'manual', executionMode: 'synthetic', syncWindowDays: 120, sinceDate: '2026-08-20', untilDate: '2026-12-18',
    });
    expect(metaOutcome.state).toBe('PARTIAL');
    expect(metaOutcome.continuationCursor).toBe('after_5');
    expect(metaConnector.syncInsights).toHaveBeenCalledWith(ADMIN, CONN_ID, expect.objectContaining({
      syncWindowDays: 120, timeRange: { since: '2026-08-20', until: '2026-12-18' },
    }));
  });

  it('chunks Meta Ads MCP reports across >30 days and preserves PARTIAL from Graph fallback', async () => {
    const seenRanges: string[] = [];
    const account = {
      resourceId: 'act_999', resourceName: 'Meta 999', displayName: 'Meta 999', resourceType: 'meta_ad_account' as const,
      metadata: { currency: 'USD', timezoneName: 'UTC', isAdsMcpEnabled: true },
    };
    const res = await readMetaMcpCampaignDay(account, new Date('2026-12-19T00:00:00.000Z'), async (_tool, args) => {
      const tr = JSON.parse(String(args.time_range)) as { since: string; until: string };
      seenRanges.push(`${tr.since}..${tr.until}`);
      return {
        structuredContent: {
          ad_entities: [{ id: '101', name: 'Camp 1', date_start: tr.since, date_stop: tr.since, amount_spent: '12.5', impressions: '100', clicks: '5' }],
        },
      };
    }, { sinceDate: '2026-10-01', untilDate: '2026-12-15' });
    expect(seenRanges.length).toBe(3); // 76 days -> 3 chunks of <=30d
    expect(res.rows.length).toBe(3);
    expect(res.syncStatus).toBe('COMPLETE');

    const fbSync = await syncMetaMcpCampaignReport({
      actor: ADMIN, connectionId: CONN_ID, accountId: 'act_999', mode: 'synthetic',
      destination: {
        withCheckpointLease: async (_k: unknown, _o: unknown, _t: unknown, fn: (lease: null) => Promise<unknown>) => fn(null),
        persistBatch: async () => ({ syncOutcome: 'persisted_new_records', recordsPersisted: 1, newlyAdmitted: 1, duplicates: 0, failedRecords: 0, invalidReportingRows: 0, cursorWatermark: null }) as never,
      } as never,
      binding: { bindReportingAccount: async () => undefined },
      credentialVersion: 1,
      now: () => new Date('2026-12-19T00:00:00.000Z'),
      syncWindowDays: 90,
      discover: async () => ({
        resources: [{ ...account, metadata: { ...account.metadata, isAdsMcpEnabled: false, graphApiFallbackAvailable: true } }],
        allowedReadOnlyTools: [],
      }) as never,
      requireSyncGrant: () => undefined,
      call: async () => ({}),
      graphFallback: async () => ({ rows: [{ campaign_id: '101' }], pages: 20, truncated: true, syncStatus: 'PARTIAL', continuationCursor: 'cur_20' }),
    });
    expect(fbSync.report.syncStatus).toBe('PARTIAL');
    expect(fbSync.report.truncated).toBe(true);
    expect(fbSync.report.continuationCursor).toBe('cur_20');
  });

  it('unifies Pancake MCP read-only allowlist, includes TikTok campaign_get, and propagates PARTIAL', async () => {
    expect(ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS).toBe(PANCAKE_CHAT_MCP_READ_ONLY_TOOLS);
    expect(PANCAKE_CHAT_MCP_READ_ONLY_TOOLS.has('get_page_customers')).toBe(true);
    expect(PANCAKE_CHAT_MCP_READ_ONLY_TOOLS.has('get_statistics')).toBe(true);
    expect(() => assertAllowedPancakeMcpTool('send_message')).toThrow(/not in the read-only allowlist/);
    expect(TIKTOK_ADS_MCP_READ_ONLY_TOOLS.has('campaign_get')).toBe(true);

    const mcpHandler = new PancakeMcpSyncHandler(
      {
        syncConversations: vi.fn().mockResolvedValue({
          connectionId: CONN_ID, provider: 'pancake', connectorId: 'pancake-remote-mcp', pageId: 'p1',
          toolName: 'list_conversations', executionMode: 'synthetic', fetchedConversations: 20,
          acquiredReceipts: 20, duplicateReceipts: 0, truncated: true, continuationCursor: 'c20',
          completeness: 'PARTIAL', syncedAt: '2026-12-19T00:00:00.000Z', receipts: [],
        }),
      },
      { inspect: async () => ({ connectorId: 'pancake-remote-mcp', authStrategy: 'mcp-token' } as never) },
    );
    const out = await mcpHandler.execute(ADMIN, makeConnection(), { mode: 'manual', executionMode: 'synthetic', sinceDate: '2026-01-01', untilDate: '2026-12-01' });
    expect(out.state).toBe('PARTIAL');
    expect(out.continuationCursor).toBe('c20');
  });
});

describe('Track 2 CP-UAT-04: Pancake full-field acquisition, pagination, sanitization & customer context', () => {
  it('infers Pancake page platforms from official Page.id prefixes and extracts avatarUrl', async () => {
    expect(inferPancakePagePlatform('igo_123')).toBe('instagram');
    expect(inferPancakePagePlatform('ttm_456')).toBe('tiktok_business_messaging');
    expect(inferPancakePagePlatform('zl_789')).toBe('zalo_oa');
    expect(inferPancakePagePlatform('pzl_111')).toBe('personal_zalo');
    expect(inferPancakePagePlatform('waba_222')).toBe('whatsapp_official');
    expect(inferPancakePagePlatform('1029384756')).toBe('facebook');

    const pages = await discoverPancakePages(async () => ({
      status: 200, ok: true,
      json: async () => ({
        pages: [{ id: 'ttm_456', name: 'TikTok Shop', avatar_url: 'https://cdn.example.com/av.png', is_activated: true }],
      }),
    }), 'http://127.0.0.1:49165', 'tok_12345678');
    expect(pages[0]?.platform).toBe('tiktok_business_messaging');
    expect(pages[0]?.avatarUrl).toBe('https://cdn.example.com/av.png');
  });

  it('fetches >10 conversations without silent drop, paginates messages via current_count, passes since/until, and preserves MessagesResponse', async () => {
    const requestedUrls: string[] = [];
    const convs = Array.from({ length: 14 }, (_, i) => ({
      id: `conv_${i + 1}`,
      page_id: 'ttm_456',
      type: 'INBOX',
      platform: 'tiktok_business_messaging',
      seen: i % 2 === 0,
      has_phone: true,
      message_count: i === 0 ? 45 : 1,
      page_customer: { id: `pc_${i + 1}`, name: `Page Cust ${i + 1}` },
    }));

    const fetcher = async (url: string) => {
      requestedUrls.push(url);
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/conversations')) {
        return { status: 200, ok: true, json: async () => ({ conversations: convs }) };
      }
      const cc = Number(parsed.searchParams.get('current_count') ?? '0');
      if (parsed.pathname.includes('/conv_1/messages')) {
        const batch = cc === 0
          ? Array.from({ length: 30 }, (_, idx) => ({ id: `m1_${idx + 1}`, message: `hi ${idx + 1}`, inserted_at: 1734566400 + idx }))
          : Array.from({ length: 15 }, (_, idx) => ({ id: `m1_${31 + idx}`, message: `hi ${31 + idx}`, inserted_at: 1734566430 + idx }));
        return {
          status: 200, ok: true,
          json: async () => ({
            messages: batch,
            conv_from: { id: 'psid_1', name: 'Conv From 1' },
            customers: [{ id: 'pc_1', name: 'Cust 1', fb_id: 'psid_1' }],
            ad_clicks: { pc_1: [{ ad_id: 'ad_777', clicked_at: '2026-12-18T00:00:00Z' }] },
            can_inbox: true,
            gender: 'female',
            birthday: '1995-05-05',
            lives_in: 'Hanoi',
            is_banned: false,
          }),
        };
      }
      const match = /\/(conv_\d+)\/messages/.exec(parsed.pathname);
      const cid = match?.[1] ?? 'conv_x';
      return {
        status: 200, ok: true,
        json: async () => ({ messages: [{ id: `${cid}_m1`, message: 'hello', inserted_at: '2026-12-18T10:00:00' }] }),
      };
    };

    const result = await fetchPancakeConversations(
      fetcher, 'http://127.0.0.1:49165', 'ttm_456', 'tok_12345678', 20, undefined, 50, 5,
      { sinceDate: '2026-09-01', untilDate: '2026-12-18' },
    );

    expect(requestedUrls[0]).toContain('since=');
    expect(requestedUrls[0]).toContain('until=');
    // All 14 conversations fetched (including #11..#14!)
    const convIds = new Set(result.messages.map((m) => m.conversationId));
    expect(convIds.size).toBe(14);
    expect(convIds.has('conv_14')).toBe(true);
    // conv_1 paginated via current_count=0 and current_count=30 -> 45 messages
    const conv1Msgs = result.messages.filter((m) => m.conversationId === 'conv_1');
    expect(conv1Msgs.length).toBe(45);
    expect(conv1Msgs[0]?.occurredAt).toBe('2024-12-19T00:00:00.000Z');
    expect(conv1Msgs[0]?.displayName).toBe('Page Cust 1');
    expect(conv1Msgs[0]?.threadType).toBe('INBOX');
    expect(conv1Msgs[0]?.pagePlatform).toBe('tiktok_business_messaging');
    expect(result.conversationContexts?.[0]?.rawMessagesResponse?.can_inbox).toBe(true);
  });

  it('sanitizes video_data.url, template/system_message attachments, threadType vs pagePlatform, tagsDetailed, displayName, timestamps, and ad_clicks object-map', () => {
    const attachments = extractPancakeAttachments({
      attachments: [
        { type: 'video', url: 'https://cdn.example.com/thumb.jpg', video_data: { url: 'https://cdn.example.com/video.mp4', width: 720, height: 1280 } },
        { type: 'template', title: 'Order Card', message: 'Confirmed #100', link: 'https://shop.example.com/o/100', payload: { buttons: [{ title: 'View' }] } },
        { type: 'system_message', message: 'Staff assigned conversation' },
      ],
    });
    expect(attachments[0]?.url).toBe('https://cdn.example.com/video.mp4');
    expect(attachments[0]?.previewUrl).toBe('https://cdn.example.com/thumb.jpg');
    expect(attachments[1]?.assetState).toBe('reference_only');
    expect(attachments[1]?.title).toBe('Order Card');
    expect(attachments[1]?.buttons?.length).toBe(1);
    expect(attachments[2]?.kind).toBe('system_message');
    expect(attachments[2]?.assetState).toBe('reference_only');

    const meta = extractPancakeConversationMetadata({
      type: 'INBOX',
      platform: 'tiktok_business_messaging',
      tags: [{ id: 't1', text: 'VIP', color: '#ff0000' }],
    });
    expect(meta.threadType).toBe('INBOX');
    expect(meta.pagePlatform).toBe('tiktok_business_messaging');
    expect(meta.tagsDetailed).toEqual([{ id: 't1', text: 'VIP', color: '#ff0000' }]);

    expect(extractDisplayName({ page_customer: { name: 'A' }, customers: [{ name: 'B' }], from: { name: 'C' } }, 'c1')).toBe('A');
    expect(extractDisplayName({ customers: [{ name: 'B' }], from: { name: 'C' } }, 'c1')).toBe('B');
    expect(extractDisplayName({}, 'c1', { conv_from: { name: 'ConvFrom' } })).toBe('ConvFrom');
    expect(normalizeTimestamp(1700000000)).toBe('2023-11-14T22:13:20.000Z');
    expect(normalizeTimestamp('1700000000000')).toBe('2023-11-14T22:13:20.000Z');

    const ctx = mapPancakeMessagesResponseContext({
      workspaceId: 'ws-t2', accountId: 'p1', pageId: 'p1', conversationId: 'c1',
      allowContactPii: true,
      messagesResponse: {
        ad_clicks: { cust_1: [{ ad_id: 'ad_1' }, { ad_id: 'ad_2' }] },
        matched_wa_fb_customers: { wa_1: { id: 'fb_99' } },
        gender: 'male', birthday: '1990-01-01', lives_in: 'HCMC', is_banned: false,
      },
    });
    expect(ctx.adClicks.length).toBe(2);
    expect(ctx.adClicks[0]?.ad_id).toBe('ad_1');
    expect(ctx.matchedWaFbCustomers.length).toBe(1);
    expect(ctx.gender).toBe('male');
    expect(ctx.livesIn).toBe('HCMC');
  });
});

describe('Track 2 CP-UAT-02: Durable webhook bindings, CSV reconciliation & recurring worker', () => {
  it('verifies SHA-256 hashed webhook binding via timingSafeEqual and exposes Admin register/list with 203.171.22.6 & single-slot disclosure', async () => {
    const store = new PgPancakeWebhookAdmissionStore(null, () => new Date('2026-12-19T00:00:00.000Z'));
    const adminCtrl = new PancakeWebhookAdminController(
      { resolve: () => ADMIN },
      store,
      { connection: async () => makeConnection({ pageId: 'pg_wh_1' }) } as never,
    );
    const registered = await adminCtrl.registerBinding({}, CONN_ID, {});
    expect(registered.allowedSourceIps).toEqual([PANCAKE_CHAT_OFFICIAL_SOURCE_IP]);
    expect(registered.singleSlotDisclosure).toContain('1 active webhook slot');

    const binding = await store.getBinding(CONN_ID);
    expect(binding?.callbackSecretHash).toBe(hashWebhookCallbackSecret(registered.callbackPathSecret));
    expect(binding?.callbackPathSecret).toBeUndefined();

    const admitted = await admitNativePancakeChatWebhook({
      store,
      connectionId: CONN_ID,
      callbackSecret: registered.callbackPathSecret,
      sourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
      payload: { type: 'messaging', page_id: 'pg_wh_1', request_id: 'req-1' },
    });
    expect(admitted.accepted).toBe(true);

    const listed = await adminCtrl.listBindings({});
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.allowedSourceIps).toEqual([PANCAKE_CHAT_OFFICIAL_SOURCE_IP]);
  });

  it('reconciles CSV against BOTH adaptive_reconciled_record and ads_reporting_observation', async () => {
    const ext = new AdaptiveRuntimeExtensionsService(
      {} as never,
      {} as never,
      { ingest: vi.fn(), listCanonical: async () => [] },
      {
        adsReportingStore: {
          record: vi.fn(),
          recordDelivery: vi.fn(),
          revise: vi.fn(),
          list: async () => [{
            id: 'obs-1', workspaceId: ADMIN.workspaceId, connectionId: CONN_ID, provider: 'meta-ads',
            credentialVersion: 1, nativeResourceId: 'act_1/campaigns/101', advertiserScope: 'act_1',
            periodStart: '2026-12-18', periodEnd: '2026-12-18', accountTimezone: 'UTC', currency: 'USD',
            units: 'meta-standard', queryShape: 'meta_ads.campaign.daily',
            dimensions: { campaignId: '101' }, metrics: { spend: 50, impressions: 1000, clicks: 25 },
            latestMetrics: { spend: 50, impressions: 1000, clicks: 25 }, revision: 1, freshness: 'current',
            contextDigest: {}, completeness: 'complete', observedAt: '2026-12-19T00:00:00.000Z',
          }],
        },
      },
    );
    const report = await ext.reconcileNativeAdsCsv(ADMIN, {
      provider: 'meta-ads',
      accountOrResource: 'act_1',
      csvText: 'date,campaign_id,currency,spend,impressions,clicks\n2026-12-18,101,USD,50,1000,25\n',
    });
    expect(report.matchedKeysCount).toBe(1);
    expect(report.reconciledExact).toBe(true);
    expect(report.discrepancies).toEqual([]);
  });

  it('forwards binding syncWindowDays & selectedDatasets in RecurringSyncWorkerService and drains adaptive jobs', async () => {
    let clockMs = Date.parse('2026-12-19T12:00:00.000Z');
    const now = () => new Date(clockMs);
    const dispatch = vi.fn().mockResolvedValue({ connectorId: 'pancake-page-token-api', state: 'COMPLETED', recordsAcquired: 3, nextAction: 'ok' });
    const schedules = new InMemoryIntegrationSyncScheduleStore(now);
    const jobs = new InMemoryIntegrationSyncJobStore(now);
    const drainer = { drainQueuedJobs: vi.fn().mockResolvedValue(2) };
    const worker = new RecurringSyncWorkerService(
      { connection: async () => makeConnection() },
      { canHandle: async () => true, resolveConnectorId: async () => 'pancake-page-token-api', dispatch },
      jobs,
      schedules,
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      now,
      60_000,
      { getBindingForConnection: async () => ({ syncWindowDays: 180, selectedDatasets: ['conversations', 'customers'] }) },
      drainer,
    );

    await worker.upsertSchedule(ADMIN, CONN_ID, { intervalSeconds: 300, enabled: true });
    clockMs = Date.parse('2026-12-19T13:00:00.000Z');
    const tick = await worker.runTick('worker-t2', 10);
    expect(tick.completed).toBe(1);
    expect(tick.adaptiveJobsDrained).toBe(2);
    expect(dispatch).toHaveBeenCalledWith(expect.any(Object), expect.any(Object), expect.objectContaining({
      syncWindowDays: 180,
      selectedDatasets: ['conversations', 'customers'],
    }));
  });
});
