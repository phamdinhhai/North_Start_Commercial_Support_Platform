import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProviderPortfolioGroups,
  buildProviderPortfolioGroupsFromInventory,
  resolveOperationalConnectionState,
} from './provider-portfolio-model.ts';

test('fallback portfolio never fabricates discovered=connected or eligible=discovered when loading or unavailable', () => {
  const connections = [
    { id: 'c1', provider: 'pancake', route: 'pancake-page-api', pageId: 'ttm_101', pageName: 'Page Alpha', status: 'active' },
    { id: 'c2', provider: 'pancake', route: 'pancake-remote-mcp', pageId: 'ttm_101', pageName: 'Page Alpha', status: 'active' },
    { id: 'c3', provider: 'pancake', route: 'pancake-page-api', pageId: 'ttm_102', pageName: 'Page Beta', status: 'revoked' },
    { id: 'c4', provider: 'meta-ads', route: 'meta-ads-mcp', pageId: '123456', displayName: 'Meta Account 1', status: 'active' },
  ];
  const accounts = [
    { id: 'acc-1', providerFamily: 'pancake', connectorId: 'pancake-page-api', lifecycleState: 'ACTIVE', discoveredCount: 29 },
    { id: 'acc-2', providerFamily: 'pancake', connectorId: 'pancake-remote-mcp', lifecycleState: 'ACTIVE', discoveredCount: 14 },
  ];

  const loadingGroups = buildProviderPortfolioGroups(connections, accounts, [], 'loading');
  const pancakeLoading = loadingGroups.find((g) => g.key === 'pancake');
  assert.ok(pancakeLoading);
  assert.equal(pancakeLoading.inventoryState, 'loading');
  assert.equal(pancakeLoading.discovered, null, 'must never fabricate discovered denominator during loading');
  assert.equal(pancakeLoading.eligible, null);
  assert.equal(pancakeLoading.unselected, null);
  assert.equal(pancakeLoading.connected, 1, 'REST + MCP on ttm_101 deduplicates to 1 connected canonical resource');
  assert.equal(pancakeLoading.revoked, 1, 'ttm_102 tracked separately as revoked');
  assert.equal(pancakeLoading.resources.length, 2);
  const alpha = pancakeLoading.resources.find((r) => r.resourceId === 'ttm_101');
  assert.deepEqual(alpha?.routeBadges.sort(), ['MCP', 'REST']);
  assert.equal(alpha?.canAddRoute, true);
  const beta = pancakeLoading.resources.find((r) => r.resourceId === 'ttm_102');
  assert.equal(beta?.canAddRoute, false, 'revoked resource cannot add routes');

  const unavailGroups = buildProviderPortfolioGroups(connections, accounts, [], 'unavailable');
  const metaUnavail = unavailGroups.find((g) => g.key === 'meta');
  assert.equal(metaUnavail?.inventoryState, 'unavailable');
  assert.equal(metaUnavail?.discovered, null, 'unavailable state never shows 1/1');
  assert.equal(metaUnavail?.resources[0]?.resourceId, 'act_123456', 'meta numeric ID canonicalized');
});

test('authoritative, partial, and stale backend inventory preserve distinct union denominators and multi-route bindings', () => {
  const payload = {
    workspaceId: 'ws-test',
    generatedAt: '2026-12-20T06:00:00.000Z',
    completeness: 'UNKNOWN',
    partial: false,
    providers: [
      {
        providerFamily: 'pancake',
        counts: {
          discovered: 29, eligible: 5, ineligible: 24, unselected: 2,
          connected: 3, paused: 0, revoked: 1, synced: 1, partial: 2, reconciled: 0, qualified: 0,
        },
        activeWebhooks: 1,
        pausedWebhooks: 0,
        hasRestRoute: true,
        hasMcpRoute: true,
        hasActiveAutoSync: false,
        unavailableByChannel: [{ channel: 'facebook', count: 24 }],
        resources: [
          {
            canonicalResourceKey: 'pancake:ttm_101',
            providerFamily: 'pancake',
            resourceId: 'ttm_101',
            displayName: 'Demo Page Gamma',
            nameResolved: true,
            nativeChannel: 'TikTok Business Messaging',
            avatarUrl: null,
            primaryConnectionId: 'conn-1',
            isQueryable: true,
            unavailableReason: null,
            stage: 'partial',
            routes: [
              { connectionId: 'conn-1', connectorId: 'pancake-page-api', route: 'pancake-page-api', routeFamily: 'rest', status: 'active', credentialVersion: 1, credentialState: 'active', credentialExpiresAt: null, webhookStatus: 'active', lastSyncState: 'PARTIAL', lastSyncAt: null, scheduleEnabled: true, schedulePaused: true },
              { connectionId: 'conn-2', connectorId: 'pancake-remote-mcp', route: 'pancake-remote-mcp', routeFamily: 'mcp', status: 'active', credentialVersion: 1, credentialState: 'active', credentialExpiresAt: null, webhookStatus: null, lastSyncState: 'COMPLETED', lastSyncAt: null, scheduleEnabled: false, schedulePaused: false },
            ],
            typedCounts: { receipts: 17440, quarantined: 0, conversations: 800, adRecords: null },
          },
        ],
      },
    ],
  };

  const auth = buildProviderPortfolioGroupsFromInventory(payload, 'authoritative');
  assert.equal(auth[0].inventoryState, 'authoritative');
  assert.equal(auth[0].discovered, 29);
  assert.equal(auth[0].eligible, 5);
  assert.equal(auth[0].ineligible, 24);
  assert.equal(auth[0].unselected, 2);
  assert.equal(auth[0].connected, 3);
  assert.deepEqual(auth[0].resources[0].routeBadges.sort(), ['MCP', 'REST', 'Webhook']);

  const stale = buildProviderPortfolioGroupsFromInventory(payload, 'stale');
  assert.equal(stale[0].inventoryState, 'stale');
  assert.equal(stale[0].discovered, 29);

  const partial = buildProviderPortfolioGroupsFromInventory({ ...payload, partial: true });
  assert.equal(partial[0].inventoryState, 'partial');
  assert.equal(auth[0].resources[0].operationalState, 'PARTIAL_DATA');
});

test('resolveOperationalConnectionState separates all 7 canonical operational lifecycle states', () => {
  const base = {
    canonicalResourceKey: 'tiktok:1',
    providerFamily: 'tiktok',
    resourceId: '1',
    displayName: 'Adv 1',
    nameResolved: true,
    nativeChannel: 'TikTok Ads',
    avatarUrl: null,
    primaryConnectionId: 'c1',
    isQueryable: true,
    unavailableReason: null,
    typedCounts: { receipts: 0, quarantined: 0, conversations: null, adRecords: 0 },
  };
  const mkRoute = (overrides = {}) => ({
    connectionId: 'c1', connectorId: 'tiktok-ads-mcp', route: 'tiktok-ads-mcp', routeFamily: 'mcp',
    status: 'active', credentialVersion: 1, credentialState: 'pending', credentialExpiresAt: null,
    webhookStatus: null, lastSyncState: null, lastSyncAt: null, scheduleEnabled: false, schedulePaused: false,
    ...overrides,
  });

  assert.equal(resolveOperationalConnectionState({ ...base, stage: 'connected', routes: [mkRoute()] }), 'CONNECTED');
  assert.equal(resolveOperationalConnectionState({ ...base, stage: 'connected', routes: [mkRoute({ credentialState: 'active' })] }), 'AUTHENTICATED');
  assert.equal(resolveOperationalConnectionState({ ...base, stage: 'synced', routes: [mkRoute({ credentialState: 'active', lastSyncState: 'COMPLETED' })] }), 'INITIAL_SYNC_COMPLETE');
  assert.equal(resolveOperationalConnectionState({ ...base, stage: 'partial', routes: [mkRoute({ credentialState: 'active', lastSyncState: 'RETRY_SCHEDULED' })] }), 'PARTIAL_DATA');
  assert.equal(resolveOperationalConnectionState({ ...base, stage: 'reconciled', routes: [mkRoute({ credentialState: 'active', lastSyncState: 'COMPLETED' })] }), 'SOURCE_RECONCILED');
  assert.equal(resolveOperationalConnectionState({ ...base, stage: 'qualified', routes: [mkRoute({ credentialState: 'active', lastSyncState: 'COMPLETED', scheduleEnabled: true, schedulePaused: false })] }), 'RECURRING_SYNC_QUALIFIED');
  assert.equal(resolveOperationalConnectionState({ ...base, stage: 'revoked', routes: [mkRoute({ credentialState: 'revoked', lastSyncState: 'REAUTHORIZATION_REQUIRED' })] }), 'REAUTHORIZATION_REQUIRED');
});
