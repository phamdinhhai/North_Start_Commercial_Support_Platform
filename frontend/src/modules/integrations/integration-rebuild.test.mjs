import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EPX_METHOD_BUSINESS_LABELS, CONNECTION_HEALTH_LABELS } from './epx-profiles.ts';
import { MCP_CONNECTOR_META } from './mcp-connect-helpers.ts';
import {
  defaultSelectedDatasetIds,
  normalizeRawResource,
  resolveDatasetsForConnector,
  resolveTokenCopy,
  summarizeResourceEligibility,
} from './integration-onboarding-helpers.ts';
import {
  buildConnectionRouteBindings,
  buildConnectionTypedCounts,
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
} from './integration-overview-helpers.ts';
import { buildProviderPortfolioGroupsFromInventory } from './provider-portfolio-model.ts';
import { runBatchedActivationAndSync } from './resource-batching.ts';

const here = import.meta.dirname;
const read = (file) => fs.readFileSync(path.resolve(here, file), 'utf8');

test('Part A.1: Meta Direct Graph vs Meta Ads MCP, Pancake REST vs Remote MCP (supportsDcr: false), and TikTok MCP vs Business API v1.3 labeling', () => {
  assert.match(EPX_METHOD_BUSINESS_LABELS['meta-system-user-token'].label, /Meta Graph API trực tiếp/i);
  assert.match(EPX_METHOD_BUSINESS_LABELS['meta-ads-mcp'].label, /mcp\.facebook\.com\/ads/i);
  assert.doesNotMatch(EPX_METHOD_BUSINESS_LABELS['meta-ads-mcp'].label, /System User Token/i);

  assert.match(EPX_METHOD_BUSINESS_LABELS['pancake-page-token-api'].label, /pages\.fm/i);
  assert.match(EPX_METHOD_BUSINESS_LABELS['pancake-remote-mcp'].label, /mcp\.pancake\.biz/i);
  assert.equal(MCP_CONNECTOR_META['pancake-remote-mcp'].supportsDcr, false);

  assert.match(EPX_METHOD_BUSINESS_LABELS['tiktok-ads-mcp'].label, /Official Remote MCP OAuth/i);
  assert.match(EPX_METHOD_BUSINESS_LABELS['tiktok-ads-oauth'].label, /Business API v1\.3/i);

  const metaGraphCopy = resolveTokenCopy('meta-system-user-token');
  const metaMcpCopy = resolveTokenCopy('meta-ads-mcp');
  assert.match(metaGraphCopy.label, /Graph API trực tiếp/i);
  assert.match(metaMcpCopy.label, /mcp\.facebook\.com\/ads/i);
  assert.doesNotMatch(metaMcpCopy.label, /System User Token/i);
});

test('Part A.2: Dynamic capability data plan separates core vs extended and keeps Lead Forms / privileged binary writes UNSELECTED by default', () => {
  const metaDatasets = resolveDatasetsForConnector('meta-system-user-token', 'meta');
  const metaDefaultIds = defaultSelectedDatasetIds(metaDatasets);
  assert.ok(metaDatasets.some((d) => d.group === 'core'));
  assert.ok(metaDatasets.some((d) => d.group === 'extended'));
  assert.equal(metaDefaultIds.includes('campaigns'), true);
  assert.equal(metaDefaultIds.includes('daily_insights'), true);
  assert.equal(metaDefaultIds.includes('lead_forms'), false, 'Lead Forms must be unselected by default');
  assert.equal(metaDefaultIds.includes('creatives_metadata'), false, 'Extended binary-gated datasets must be unselected by default');

  const pancakeDatasets = resolveDatasetsForConnector('pancake-page-token-api', 'pancake');
  const pancakeDefaults = defaultSelectedDatasetIds(pancakeDatasets);
  assert.equal(pancakeDefaults.includes('conversations'), true);
  assert.equal(pancakeDefaults.includes('customers'), true);
  assert.equal(pancakeDefaults.includes('attachments_metadata'), false);
  assert.equal(pancakeDefaults.includes('realtime_webhook'), false);
});

test('Part A.2: 29+ page eligibility breakdown groups unavailable pages accurately by native channel', () => {
  const rawResources = [
    ...Array.from({ length: 3 }, (_, i) => ({
      resourceId: `fb-live-${i + 1}`, displayName: `Fanpage Active ${i + 1}`, nativeChannel: 'facebook', isQueryable: true,
    })),
    ...Array.from({ length: 24 }, (_, i) => ({
      resourceId: `fb-off-${i + 1}`, displayName: `Fanpage Inactive ${i + 1}`, platform: 'facebook', isQueryable: false,
      unavailableReason: 'Chưa kích hoạt trên Pancake',
    })),
    { resourceId: 'zalo-1', displayName: 'Zalo cá nhân Sales', metadata: { channel: 'zalo_personal', isQueryable: false, unavailableReason: 'Chưa kích hoạt trên Pancake' } },
    { resourceId: 'tt-1', displayName: 'TikTok Shop Official', metadata: { platform: 'tiktok', isQueryable: false, unavailableReason: 'Chưa kích hoạt trên Pancake' } },
  ];
  const normalized = rawResources.map(normalizeRawResource);
  const breakdown = summarizeResourceEligibility(normalized, 'trang');
  assert.equal(breakdown.total, 29);
  assert.equal(breakdown.eligibleCount, 3);
  assert.equal(breakdown.unavailableCount, 26);
  assert.deepEqual(breakdown.unavailableByChannel, [
    { channelLabel: 'Facebook', count: 24 },
    { channelLabel: 'TikTok', count: 1 },
    { channelLabel: 'Zalo cá nhân', count: 1 },
  ]);
  assert.match(breakdown.summaryText, /3\/29 trang khả dụng/);
  assert.match(breakdown.summaryText, /24 Facebook/);
  assert.match(breakdown.summaryText, /1 Zalo cá nhân/);
  assert.match(breakdown.summaryText, /1 TikTok/);
});

test('Part A.2: runBatchedActivationAndSync forwards historyMode, sinceDate, untilDate, syncWindowDays, and selectedDatasets', async () => {
  const calls = [];
  const res = await runBatchedActivationAndSync({
    request: async (reqPath, init) => {
      calls.push({ path: reqPath, body: JSON.parse(init.body) });
      if (reqPath.endsWith('/bindings')) {
        return {
          parentAccountId: 'acc-1',
          connectorId: 'pancake-page-token-api',
          activated: [{ resourceId: 'p1', displayName: 'Page 1', connectionId: 'conn-1' }],
          failed: [],
        };
      }
      return { triggered: [{ connectionId: 'conn-1', resourceId: 'p1', syncJobId: 'job-1', state: 'COMPLETED' }], failed: [] };
    },
    extractCode: () => null,
    extractMessage: (_e, fb) => fb,
    connectorId: 'pancake-page-token-api',
    parentAccountId: 'acc-1',
    grantId: null,
    items: [{ resourceId: 'p1', resourceName: 'Page 1', selectedDatasets: ['conversations', 'customers'], syncWindowDays: 45 }],
    syncWindowDays: 45,
    historyMode: 'custom_range',
    sinceDate: '2026-10-01',
    untilDate: '2026-11-14',
    selectedDatasets: ['conversations', 'customers'],
    isActive: () => true,
    onProgress: () => {},
  });
  assert.ok(res);
  const syncCall = calls.find((c) => c.path.endsWith('/sync'));
  assert.ok(syncCall);
  assert.equal(syncCall.body.historyMode, 'custom_range');
  assert.equal(syncCall.body.sinceDate, '2026-10-01');
  assert.equal(syncCall.body.untilDate, '2026-11-14');
  assert.equal(syncCall.body.syncWindowDays, 45);
  assert.deepEqual(syncCall.body.selectedDatasets, ['conversations', 'customers']);
});

test('Part A.3: Overview separates Live vs Synthetic, displays logical names & typed counts, 6 tabs, Pancake webhook safety, and dynamic CSV dates + currency', () => {
  const conn = {
    id: 'c1', provider: 'pancake', route: 'pancake-page-api', pageId: '100999',
    resourceName: 'Fanpage Học viện IELTS', status: 'active', dataOrigin: 'live',
    typedCounts: { pagesOrAccounts: 3, conversations: 120, messages: 890, receipts: 42 },
    delivery: { receiptCount: 42, quarantineCount: 0, lastReceiptAt: '2026-12-18T10:00:00Z' },
  };
  assert.equal(resolveConnectionDataOrigin(conn), 'live');
  assert.equal(resolveConnectionDisplayName(conn), 'Fanpage Học viện IELTS');
  const counts = buildConnectionTypedCounts(conn);
  assert.ok(counts.some((c) => c.label === 'Số biên nhận' && c.value === '42'));
  assert.ok(counts.some((c) => c.label === 'Số hội thoại / tin nhắn' && c.value.includes('120')));
  const bindings = buildConnectionRouteBindings(conn);
  assert.ok(bindings.some((b) => b.family === 'Webhook' && b.title.includes('203.171.22.6')));

  assert.equal(CONNECTION_HEALTH_LABELS.partial_sync, 'Đồng bộ một phần · Có thể tiếp tục (PARTIAL)');
  assert.equal(CONNECTION_HEALTH_LABELS.pending_approval, 'Chờ phê duyệt');
  assert.equal(CONNECTION_HEALTH_LABELS.needs_reauthorization, 'Cần kết nối lại');

  const tabsSrc = read('ResourceDetailTabs.tsx');
  for (const tabLabel of ['Tổng quan', 'Dữ liệu & Độ phủ', 'Tuyến & Quyền', 'Đồng bộ & Lịch sử', 'Webhook & Sự kiện', 'Chẩn đoán']) {
    assert.ok(tabsSrc.includes(tabLabel), `Missing resource detail tab: ${tabLabel}`);
  }
  assert.match(tabsSrc, /203\.171\.22\.6/);
  assert.match(tabsSrc, /1 slot bổ sung\/Trang/);
  assert.match(tabsSrc, /n8n/);
  assert.match(tabsSrc, /\/v1\/integrations\/pancake\/webhooks\/\$\{encodeURIComponent\(connection\.id\)\}\/register/);

  const csvSrc = read('AdaptiveRepairAndCsvPanel.tsx');
  assert.doesNotMatch(csvSrc, /2026-12-15/, 'Hardcoded 2026-12-15 dates must be removed');
  assert.match(csvSrc, /ads-csv-partition-start/);
  assert.match(csvSrc, /ads-csv-partition-end/);
  assert.match(csvSrc, /currency:\s*normalizedCurrency/);

  const workspaceSrc = read('EpxConnectionWorkspace.tsx');
  assert.doesNotMatch(workspaceSrc, /fetched:\s*receipts,\s*persisted:\s*receipts/, 'Must never equate receipts to fetched+persisted');

  for (const file of [
    'CapabilityDataPlanPicker.tsx', 'ConnectionBackfillBar.tsx', 'ConnectionsOverviewList.tsx',
    'ResourceDetailTabs.tsx', 'integration-overview-helpers.ts', 'ConnectionJobsPanel.tsx',
    'EpxConnectionWorkspace.tsx', 'IntegrationsPage.tsx', 'AdaptiveRepairAndCsvPanel.tsx',
    'ProviderResourcePortfolio.tsx', 'provider-portfolio-model.ts',
  ]) {
    const lines = read(file).split(/\r?\n/).length;
    assert.ok(lines < 500, `${file} must stay < 500 lines (got ${lines})`);
  }
});

test('WS-2: >50-resource onboarding batching (60 eligible of 75) & canonical inventory union with native names and multi-route dedupe', async () => {
  // 1. 75 resources (60 eligible + 15 ineligible) -> 2 batched activations (50 + 10)
  const raw75 = [
    ...Array.from({ length: 60 }, (_, i) => ({
      resourceId: `ttm_page_${i + 1}`,
      displayName: `Trang Kinh Doanh ${i + 1}`,
      nativeChannel: 'tiktok',
      isQueryable: true,
    })),
    ...Array.from({ length: 15 }, (_, i) => ({
      resourceId: `fb_off_${i + 1}`,
      displayName: `Fanpage Chua Kich Hoat ${i + 1}`,
      nativeChannel: 'facebook',
      isQueryable: false,
      unavailableReason: 'Chưa kích hoạt trên Pancake',
    })),
  ];
  const normalized = raw75.map(normalizeRawResource);
  const summary = summarizeResourceEligibility(normalized, 'trang');
  assert.equal(summary.total, 75);
  assert.equal(summary.eligibleCount, 60);
  assert.equal(summary.unavailableCount, 15);

  const batchCalls = [];
  const progressEvents = [];
  const eligibleItems = normalized
    .filter((r) => r.isQueryable)
    .map((r) => ({ resourceId: r.resourceId, resourceName: r.displayName, selectedDatasets: ['conversations', 'customers'], syncWindowDays: 30 }));
  const outcome = await runBatchedActivationAndSync({
    request: async (reqPath, init) => {
      const body = JSON.parse(init.body);
      batchCalls.push({ path: reqPath, count: (body.resources ?? body.connectionIds ?? []).length });
      if (reqPath.endsWith('/bindings')) {
        return {
          parentAccountId: 'acc-75',
          connectorId: 'pancake-page-token-api',
          activated: body.resources.map((r) => ({ resourceId: r.resourceId, displayName: r.resourceName, connectionId: `conn-${r.resourceId}` })),
          failed: [],
        };
      }
      return {
        triggered: body.connectionIds.map((cid) => ({ connectionId: cid, resourceId: cid.replace('conn-', ''), syncJobId: `job-${cid}`, state: 'COMPLETED' })),
        failed: [],
      };
    },
    extractCode: () => null,
    extractMessage: (_e, fb) => fb,
    connectorId: 'pancake-page-token-api',
    parentAccountId: 'acc-75',
    grantId: null,
    items: eligibleItems,
    syncWindowDays: 30,
    historyMode: 'preset_30d',
    selectedDatasets: ['conversations', 'customers'],
    isActive: () => true,
    onProgress: (p) => progressEvents.push(p),
  });
  assert.ok(outcome);
  assert.equal(outcome.activated.length, 60);
  assert.equal(outcome.syncTriggered.length, 60);
  const bindBatches = batchCalls.filter((c) => c.path.endsWith('/bindings')).map((c) => c.count);
  assert.deepEqual(bindBatches, [50, 10]);
  assert.ok(progressEvents.length >= 2);

  // 2. Authoritative native pageName fallback in resolveConnectionDisplayName
  assert.equal(
    resolveConnectionDisplayName({ provider: 'pancake', pageId: 'ttm_-000QI_XpG1_EacQm4Z69rgQ6dRt4Q2_-xkH', pageName: 'Học tiếng Nhật cùng cô Yoko' }),
    'Học tiếng Nhật cùng cô Yoko',
  );

  // 3. Canonical portfolio inventory projection preserves 10-stage counts & deduplicates multi-route resources
  const groups = buildProviderPortfolioGroupsFromInventory({
    workspaceId: 'ws-test',
    generatedAt: '2026-12-20T00:00:00Z',
    completeness: 'UNKNOWN',
    providers: [
      {
        providerFamily: 'pancake',
        counts: { discovered: 29, eligible: 4, ineligible: 25, unselected: 1, connected: 3, paused: 0, revoked: 0, synced: 2, partial: 1, reconciled: 1, qualified: 1 },
        activeWebhooks: 1,
        pausedWebhooks: 0,
        hasRestRoute: true,
        hasMcpRoute: true,
        hasActiveAutoSync: false,
        unavailableByChannel: [{ channel: 'Facebook Messenger', count: 24 }, { channel: 'Zalo cá nhân', count: 1 }],
        resources: [
          {
            canonicalResourceKey: 'pancake:ttm_1',
            providerFamily: 'pancake',
            resourceId: 'ttm_1',
            displayName: 'Học tiếng Nhật cùng cô Yoko',
            nameResolved: true,
            nativeChannel: 'TikTok Business Messaging',
            avatarUrl: null,
            primaryConnectionId: 'conn-1',
            isQueryable: true,
            unavailableReason: null,
            stage: 'qualified',
            routes: [
              { connectionId: 'conn-1', connectorId: 'pancake-page-token-api', route: 'pancake-page-api', routeFamily: 'rest', status: 'active', credentialVersion: 1, credentialState: 'active', credentialExpiresAt: null, webhookStatus: 'active', lastSyncState: 'COMPLETED', lastSyncAt: null, scheduleEnabled: true, schedulePaused: true },
              { connectionId: 'conn-1-mcp', connectorId: 'pancake-remote-mcp', route: 'pancake-remote-mcp', routeFamily: 'mcp', status: 'active', credentialVersion: 1, credentialState: 'active', credentialExpiresAt: null, webhookStatus: null, lastSyncState: 'COMPLETED', lastSyncAt: null, scheduleEnabled: false, schedulePaused: false },
            ],
            typedCounts: { receipts: 17440, quarantined: 0, conversations: 800, adRecords: null },
          },
        ],
      },
    ],
  });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].discovered, 29);
  assert.equal(groups[0].ineligible, 25);
  assert.equal(groups[0].unselected, 1);
  assert.equal(groups[0].connected, 3);
  assert.equal(groups[0].resources[0].name, 'Học tiếng Nhật cùng cô Yoko');
  assert.deepEqual(groups[0].resources[0].routeBadges, ['REST', 'MCP', 'Webhook']);
});
