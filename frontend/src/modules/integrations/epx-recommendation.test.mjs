import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CATALOG_SHOWCASE_ITEMS,
  findEligibleAlternativeConnectors,
  isGoogleAdsSidecarReady,
  resolveRecommendedConnectorId,
} from './epx-recommendation.ts';

function makeEligibility(overrides = {}) {
  return {
    workspaceId: 'ws-1',
    providerExecutionMode: 'live',
    scopedPilotActive: false,
    scopedPilotConnectors: [],
    workspaceActiveConnectionCount: 0,
    workspaceSyntheticConnectionCount: 0,
    workspaceConnections: [],
    providers: [],
    connectors: [],
    completeness: 'UNKNOWN',
    ...overrides,
  };
}

test('CATALOG_SHOWCASE_ITEMS uses MCP-first defaults without trapping Google Ads in unconfigured sidecar', () => {
  const byKey = new Map(CATALOG_SHOWCASE_ITEMS.map((i) => [i.key, i]));
  assert.equal(byKey.get('meta-ads')?.connectorId, 'meta-ads-mcp');
  assert.equal(byKey.get('tiktok-ads')?.connectorId, 'tiktok-ads-mcp');
  assert.equal(byKey.get('google-ads')?.connectorId, 'google-ads-oauth');
  assert.equal(byKey.get('pancake-chat')?.connectorId, 'pancake-page-token-api');
});

test('resolveRecommendedConnectorId prefers MCP-first defaults and respects server-provided recommendedConnectorId', () => {
  const liveNoSidecar = makeEligibility({
    connectors: [
      { connectorId: 'meta-ads-mcp', platformFamily: 'meta', capabilityId: 'meta.ads_reporting', eligibility: 'enabled_live', setup: 'not_required', authentication: 'not_authenticated', resourceBinding: 'unbound', sync: 'idle', dataAvailability: 'none', workspaceActiveConnectionCount: 0, workspaceSyntheticConnectionCount: 0 },
      { connectorId: 'tiktok-ads-mcp', platformFamily: 'tiktok', capabilityId: 'tiktok_ads.reporting', eligibility: 'enabled_live', setup: 'not_required', authentication: 'not_authenticated', resourceBinding: 'unbound', sync: 'idle', dataAvailability: 'none', workspaceActiveConnectionCount: 0, workspaceSyntheticConnectionCount: 0 },
      { connectorId: 'google-ads-mcp', platformFamily: 'google-ads', capabilityId: 'google_ads.reporting', eligibility: 'enabled_live', setup: 'not_required', authentication: 'not_authenticated', resourceBinding: 'unbound', sync: 'idle', dataAvailability: 'none', workspaceActiveConnectionCount: 0, workspaceSyntheticConnectionCount: 0, primaryBlocker: { code: 'SIDECAR_URL_AND_TOKEN_REQUIRED' } },
      { connectorId: 'google-ads-oauth', platformFamily: 'google-ads', capabilityId: 'google_ads.reporting', eligibility: 'enabled_live', setup: 'configured', authentication: 'not_authenticated', resourceBinding: 'unbound', sync: 'idle', dataAvailability: 'none', workspaceActiveConnectionCount: 0, workspaceSyntheticConnectionCount: 0 },
      { connectorId: 'pancake-page-token-api', platformFamily: 'pancake', capabilityId: 'pancake.conversations', eligibility: 'enabled_live', setup: 'not_required', authentication: 'not_authenticated', resourceBinding: 'unbound', sync: 'idle', dataAvailability: 'none', workspaceActiveConnectionCount: 0, workspaceSyntheticConnectionCount: 0 },
    ],
  });

  assert.equal(resolveRecommendedConnectorId({ showcaseKey: 'meta-ads', providerId: 'meta', eligibility: liveNoSidecar }), 'meta-ads-mcp');
  assert.equal(resolveRecommendedConnectorId({ showcaseKey: 'tiktok-ads', providerId: 'tiktok', eligibility: liveNoSidecar }), 'tiktok-ads-mcp');
  assert.equal(resolveRecommendedConnectorId({ showcaseKey: 'google-ads', providerId: 'google-ads', eligibility: liveNoSidecar }), 'google-ads-oauth');
  assert.equal(resolveRecommendedConnectorId({ showcaseKey: 'pancake-chat', providerId: 'pancake', eligibility: liveNoSidecar }), 'pancake-page-token-api');
  assert.equal(isGoogleAdsSidecarReady(liveNoSidecar), false);

  const liveWithSidecar = makeEligibility({
    providers: [{ id: 'google-ads', eligible: true, recommendedConnectorId: 'google-ads-mcp', operatorSidecarConfigured: true }],
    connectors: [
      { connectorId: 'google-ads-mcp', platformFamily: 'google-ads', capabilityId: 'google_ads.reporting', eligibility: 'enabled_live', setup: 'configured', authentication: 'not_authenticated', resourceBinding: 'unbound', sync: 'idle', dataAvailability: 'none', workspaceActiveConnectionCount: 0, workspaceSyntheticConnectionCount: 0, operatorSidecarConfigured: true },
      { connectorId: 'google-ads-oauth', platformFamily: 'google-ads', capabilityId: 'google_ads.reporting', eligibility: 'enabled_live', setup: 'configured', authentication: 'not_authenticated', resourceBinding: 'unbound', sync: 'idle', dataAvailability: 'none', workspaceActiveConnectionCount: 0, workspaceSyntheticConnectionCount: 0 },
    ],
  });
  assert.equal(isGoogleAdsSidecarReady(liveWithSidecar), true);
  assert.equal(resolveRecommendedConnectorId({ showcaseKey: 'google-ads', providerId: 'google-ads', eligibility: liveWithSidecar }), 'google-ads-mcp');

  const serverOverride = makeEligibility({
    providers: [{ id: 'meta', eligible: true, recommendedConnectorId: 'meta-system-user-token' }],
  });
  assert.equal(resolveRecommendedConnectorId({ showcaseKey: 'meta-ads', providerId: 'meta', eligibility: serverOverride }), 'meta-system-user-token');
  assert.equal(resolveRecommendedConnectorId({ showcaseKey: 'meta-leads', providerId: 'meta', defaultConnectorId: 'meta-lead-ads-oauth', eligibility: serverOverride }), 'meta-lead-ads-oauth');
});

test('findEligibleAlternativeConnectors returns 1-click eligible alternatives when selected method is blocked', () => {
  const scopedEligibility = makeEligibility({
    providerExecutionMode: 'disabled',
    scopedPilotActive: true,
    scopedPilotConnectors: ['google-ads-oauth'],
    connectors: [
      { connectorId: 'google-ads-mcp', platformFamily: 'google-ads', capabilityId: 'google_ads.reporting', eligibility: 'disabled_by_operator', setup: 'not_required', authentication: 'not_authenticated', resourceBinding: 'unbound', sync: 'blocked', dataAvailability: 'none', workspaceActiveConnectionCount: 0, workspaceSyntheticConnectionCount: 0 },
      { connectorId: 'google-ads-oauth', platformFamily: 'google-ads', capabilityId: 'google_ads.reporting', eligibility: 'scoped_read_pilot', setup: 'configured', authentication: 'not_authenticated', resourceBinding: 'unbound', sync: 'idle', dataAvailability: 'none', workspaceActiveConnectionCount: 0, workspaceSyntheticConnectionCount: 0 },
    ],
  });

  const alts = findEligibleAlternativeConnectors({
    selectedConnectorId: 'google-ads-mcp',
    candidates: [
      { connectorId: 'google-ads-oauth', label: 'Đăng nhập tài khoản Google Ads' },
      { connectorId: 'google-ads-service-account', label: 'Service Account' },
    ],
    eligibility: scopedEligibility,
    environment: 'pilot',
  });
  assert.deepEqual(alts.map((a) => a.connectorId), ['google-ads-oauth']);
});
