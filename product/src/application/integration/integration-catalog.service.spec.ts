import { describe, expect, it, vi } from 'vitest';
import { IntegrationCatalogService } from './integration-catalog.service';
import {
  ALL_CONNECTOR_MANIFESTS,
  CONNECTOR_REGISTRY,
  DEFAULT_COMPOSED_CONNECTOR_IDS,
  validateExecutableRegistry,
} from './connector-registry';
import type { AuthContext } from '../../ports/auth';
import { validateConnectorRegistryComposition } from '../../ports/connector-factory';
import type { ConnectorManifest } from '../../ports/integration-catalog';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false };

describe('IntegrationCatalogService', () => {
  it('returns all seven provider families with honest non-live status and counts active workspace connections', async () => {
    const listConnections = vi.fn().mockResolvedValue([
      { id: 'c-1', workspaceId: 'ws-a', provider: 'google-ads', route: 'google-ads-reporting', pageId: '1234567890', status: 'active' },
      { id: 'c-2', workspaceId: 'ws-a', provider: 'meta-ads', route: 'meta-ads-reporting', pageId: 'act_1', status: 'active' },
      { id: 'c-3', workspaceId: 'ws-a', provider: 'meta-page', route: 'meta-page-synthetic', pageId: 'p-1', status: 'revoked' },
      { id: 'c-4', workspaceId: 'ws-a', provider: 'pancake', route: 'pancake-synthetic', pageId: 'pk-1', status: 'active' },
      { id: 'c-5', workspaceId: 'ws-a', provider: 'hubspot', route: 'hubspot-private-app', pageId: '45678901', status: 'active' },
    ]);
    const service = new IntegrationCatalogService(
      { listConnections },
      { deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false },
    );
    const catalog = await service.list(admin);

    expect(listConnections).toHaveBeenCalledWith('ws-a');
    expect(catalog.workspaceId).toBe('ws-a');
    expect(catalog.environment).toBe('isolated-synthetic');
    expect(catalog.completeness).toBe('UNKNOWN');
    expect(catalog.providers.map(p => p.id)).toEqual([
      'meta', 'google-ads', 'tiktok', 'pancake', 'zalo-oa', 'zalo-personal', 'hubspot',
    ]);
    expect(catalog.providers.every(p => p.liveConnectable === false)).toBe(true);
    expect(catalog.providers.find(p => p.id === 'google-ads')?.activeConnectionCount).toBe(1);
    expect(catalog.providers.find(p => p.id === 'meta')?.activeConnectionCount).toBe(1);
    expect(catalog.providers.find(p => p.id === 'pancake')?.activeConnectionCount).toBe(1);
    expect(catalog.providers.find(p => p.id === 'hubspot')?.activeConnectionCount).toBe(1);
    expect(catalog.providers.find(p => p.id === 'zalo-personal')?.status).toBe('RESTRICTED');
    expect(catalog.providers.find(p => p.id === 'zalo-personal')?.capabilities.authMethod).toBe('unofficial-session');
  });

  it('works cleanly with no backing store in memory mode and distinguishes production environment', async () => {
    const service = new IntegrationCatalogService(null, {
      deploymentMode: 'production',
      providerExecutionMode: 'disabled',
      liveProvidersAuthorized: false,
    });
    const catalog = await service.list(admin);

    expect(catalog.environment).toBe('production');
    expect(catalog.providers).toHaveLength(7);
    expect(catalog.providers.every(p => p.activeConnectionCount === 0)).toBe(true);
    expect(catalog.providers.every(p => p.missingPrerequisites.length > 0)).toBe(true);
  });

  it('distinguishes pilot with liveProvidersAuthorized=true from isolated-synthetic', async () => {
    const service = new IntegrationCatalogService(null, {
      deploymentMode: 'pilot',
      providerExecutionMode: 'live',
      liveProvidersAuthorized: true,
    });
    const catalog = await service.list(admin);
    expect(catalog.environment).toBe('pilot');
  });

  it('exposes multi-connector executable manifests with truthful lifecycle, destination, and blocker metadata', async () => {
    const service = new IntegrationCatalogService(null, {
      deploymentMode: 'test',
      providerExecutionMode: 'synthetic',
      liveProvidersAuthorized: false,
    });
    const catalog = await service.list(admin);

    const byId = new Map(catalog.providers.map(p => [p.id, p]));

    expect(byId.get('pancake')?.connectors.map(c => c.connectorId)).toEqual([
      'pancake-page-token-api',
      'pancake-remote-mcp',
      'pancake-pos-api',
      'pancake-pos-mcp',
    ]);
    expect(byId.get('meta')?.connectors.map(c => c.connectorId)).toEqual([
      'meta-ads-oauth',
      'meta-system-user-token',
      'meta-lead-ads-oauth',
      'meta-ads-mcp',
    ]);
    expect(byId.get('google-ads')?.connectors.map(c => c.connectorId)).toEqual([
      'google-ads-oauth',
      'google-ads-mcp',
      'google-ads-service-account',
    ]);
    expect(byId.get('tiktok')?.connectors.map(c => c.connectorId)).toEqual(['tiktok-ads-oauth', 'tiktok-ads-mcp']);
    expect(byId.get('zalo-oa')?.connectors.map(c => c.connectorId)).toEqual(['zalo-oa-oauth']);
    expect(byId.get('zalo-personal')?.connectors.map(c => c.connectorId)).toEqual(['zalo-personal-companion']);
    expect(byId.get('hubspot')?.connectors.map(c => c.connectorId)).toEqual([
      'hubspot-oauth',
      'hubspot-private-app',
    ]);

    const pancakePage = byId.get('pancake')?.connectors.find(c => c.connectorId === 'pancake-page-token-api');
    expect(pancakePage).toMatchObject({
      authStrategies: ['page-access-token'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'inbox',
      connectEndpoint: '/v1/integrations/connectors/pancake-token/connect',
      syncExecutable: true,
      officialAdminUrl: 'https://pages.fm',
    });

    const pancakeMcp = byId.get('pancake')?.connectors.find(c => c.connectorId === 'pancake-remote-mcp');
    expect(pancakeMcp).toMatchObject({
      authStrategies: ['mcp-token'],
      executionMechanisms: ['remote-mcp'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'inbox',
      connectEndpoint: '/v1/integrations/pancake-mcp/connect',
      syncExecutable: true,
      officialAdminUrl: 'https://docs.pancake.biz/pancake/st-f12/st-p3?lang=vi',
    });

    const pancakePos = byId.get('pancake')?.connectors.find(c => c.connectorId === 'pancake-pos-api');
    expect(pancakePos).toMatchObject({
      authStrategies: ['api-key'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'crm-context',
      connectEndpoint: '/v1/integrations/connectors/pancake-pos/connect',
      syncExecutable: true,
    });

    const hubspotPrivateApp = byId.get('hubspot')?.connectors.find(c => c.connectorId === 'hubspot-private-app');
    expect(hubspotPrivateApp).toMatchObject({
      authStrategies: ['private-app-token'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'crm-context',
      connectEndpoint: '/v1/integrations/connectors/hubspot-private-app/connect',
      syncExecutable: true,
    });

    const metaSystemUser = byId.get('meta')?.connectors.find(c => c.connectorId === 'meta-system-user-token');
    expect(metaSystemUser).toMatchObject({
      authStrategies: ['system-user-token'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'ads',
      connectEndpoint: '/v1/integrations/connectors/meta-system-user/connect',
      syncExecutable: true,
    });

    const metaAdsOAuth = byId.get('meta')?.connectors.find(c => c.connectorId === 'meta-ads-oauth');
    expect(metaAdsOAuth).toMatchObject({
      authStrategies: ['oauth2-auth-code'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'ads',
      connectEndpoint: '/v1/integrations/connectors/meta-ads/connect',
      syncExecutable: true,
    });

    const metaLeadAds = byId.get('meta')?.connectors.find(c => c.connectorId === 'meta-lead-ads-oauth');
    expect(metaLeadAds).toMatchObject({
      authStrategies: ['oauth2-auth-code', 'page-access-token'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'leads',
      connectEndpoint: '/v1/integrations/connectors/meta-lead-ads/connect',
      syncExecutable: true,
    });

    const tiktokAds = byId.get('tiktok')?.connectors.find(c => c.connectorId === 'tiktok-ads-oauth');
    expect(tiktokAds).toMatchObject({
      authStrategies: ['oauth2-auth-code'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'ads',
      connectEndpoint: '/v1/integrations/connectors/tiktok-ads/connect',
      syncExecutable: true,
    });

    const zaloOa = byId.get('zalo-oa')?.connectors.find(c => c.connectorId === 'zalo-oa-oauth');
    expect(zaloOa).toMatchObject({
      authStrategies: ['oauth2-pkce', 'oauth2-auth-code'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'inbox',
      connectEndpoint: '/v1/integrations/connectors/zalo-oa/connect',
      syncExecutable: true,
    });

    const hubspotOAuth = byId.get('hubspot')?.connectors.find(c => c.connectorId === 'hubspot-oauth');
    expect(hubspotOAuth).toMatchObject({
      authStrategies: ['oauth2-auth-code'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'crm-context',
      connectEndpoint: '/v1/integrations/connectors/hubspot-oauth/connect',
      syncExecutable: true,
    });

    const googleAdsOAuth = byId.get('google-ads')?.connectors.find(c => c.connectorId === 'google-ads-oauth');
    expect(googleAdsOAuth).toMatchObject({
      authStrategies: ['oauth2-auth-code', 'developer-token-bundle'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'ads',
      connectEndpoint: '/v1/integrations/connectors/google-ads-oauth/connect',
      syncExecutable: true,
    });

    const googleAdsMcp = byId.get('google-ads')?.connectors.find(c => c.connectorId === 'google-ads-mcp');
    expect(googleAdsMcp).toMatchObject({
      authStrategies: ['mcp-token', 'oauth2-auth-code', 'developer-token-bundle'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'ads',
      connectEndpoint: '/v1/integrations/connectors/google-ads-mcp/connect',
      syncExecutable: true,
    });

    const googleAdsSa = byId.get('google-ads')?.connectors.find(c => c.connectorId === 'google-ads-service-account');
    expect(googleAdsSa).toMatchObject({
      authStrategies: ['service-account', 'developer-token-bundle'],
      implemented: true,
      syntheticVerified: true,
      liveVerified: false,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      productDestination: 'ads',
      connectEndpoint: '/v1/integrations/connectors/google-ads-sa/connect',
      syncExecutable: true,
    });

    for (const connector of catalog.providers.flatMap(p => p.connectors)) {
      expect(connector.syncExecutable).toBe(true);
      expect(connector.connectEndpoint).toMatch(/^\/v1\/integrations\//);
      expect(connector.lifecycleStage).toBe('composed');
    }

    const zaloPersonal = byId.get('zalo-personal')?.connectors[0];
    expect(zaloPersonal).toMatchObject({
      official: false,
      authStrategies: ['unofficial-session'],
      runtimeLocation: 'local-companion',
      status: 'CONFIGURATION_REQUIRED',
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      syncExecutable: true,
      connectEndpoint: '/v1/integrations/connectors/zalo-personal-companion/connect',
    });

    const allConnectors = catalog.providers.flatMap(p => p.connectors);
    const uniqueIds = new Set(allConnectors.map(c => c.connectorId));
    expect(uniqueIds.size).toBe(allConnectors.length);

    for (const connector of allConnectors) {
      expect(connector.liveVerified).toBe(false);
      expect(connector.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(connector.authStrategies.length).toBeGreaterThan(0);
      expect(connector.executionMechanisms.length).toBeGreaterThan(0);
      expect(connector.prerequisites.length).toBeGreaterThan(0);
      expect(connector.officialAdminUrl).toMatch(/^https:\/\//);
      expect(['inbox', 'ads', 'leads', 'crm-context']).toContain(connector.productDestination);
      if (!connector.implemented) {
        expect(connector.syntheticVerified).toBe(false);
        expect(connector.liveVerified).toBe(false);
        expect(connector.blockerClass).toBe('ENGINEERING_INCOMPLETE');
        expect(connector.lifecycleStage).toBe('research');
        expect(connector.syncExecutable).toBe(false);
        expect(connector.connectEndpoint).toBeNull();
      }
      for (const field of connector.fields) {
        expect(['text', 'secret', 'url', 'select']).toContain(field.type);
        if (field.type === 'select') {
          expect(field.options?.length ?? 0).toBeGreaterThan(0);
        }
      }
    }
  });

  it('projects syncExecutable, connectEndpoint, and blockerClass honestly from composedConnectorIds', async () => {
    const onlyTokenService = new IntegrationCatalogService(
      null,
      { deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false },
      new Set(['pancake-page-token-api']),
    );
    const catalog = await onlyTokenService.list(admin);
    const pancake = catalog.providers.find(p => p.id === 'pancake')!;

    const pageToken = pancake.connectors.find(c => c.connectorId === 'pancake-page-token-api')!;
    expect(pageToken.syncExecutable).toBe(true);
    expect(pageToken.lifecycleStage).toBe('composed');
    expect(pageToken.blockerClass).toBe('OWNER_AUTHORIZATION_REQUIRED');
    expect(pageToken.connectEndpoint).toBe('/v1/integrations/connectors/pancake-token/connect');

    const remoteMcp = pancake.connectors.find(c => c.connectorId === 'pancake-remote-mcp')!;
    expect(remoteMcp.syncExecutable).toBe(false);
    expect(remoteMcp.lifecycleStage).toBe('implemented');
    expect(remoteMcp.blockerClass).toBe('ENGINEERING_INCOMPLETE');
    expect(remoteMcp.connectEndpoint).toBeNull();
  });

  it('validateExecutableRegistry never lets unimplemented or uncomposed connectors lie about readiness', () => {
    const base = CONNECTOR_REGISTRY.pancake[0];
    const dishonestUnimplemented: ConnectorManifest = {
      ...base,
      connectorId: 'fake-unimplemented',
      implemented: false,
      syntheticVerified: true,
      liveVerified: true,
      blockerClass: 'OWNER_AUTHORIZATION_REQUIRED',
      lifecycleStage: 'composed',
      connectEndpoint: '/v1/integrations/fake/connect',
      syncExecutable: true,
    };
    const dishonestOperationalUnverified: ConnectorManifest = {
      ...base,
      connectorId: 'composed-unverified',
      implemented: true,
      liveVerified: false,
      blockerClass: 'OPERATIONALLY_READY',
      lifecycleStage: 'implemented',
      syncExecutable: false,
    };

    const projected = validateExecutableRegistry(
      [dishonestUnimplemented, dishonestOperationalUnverified],
      new Set(['fake-unimplemented', 'composed-unverified']),
    );

    expect(projected[0]).toMatchObject({
      connectorId: 'fake-unimplemented',
      implemented: false,
      syntheticVerified: false,
      liveVerified: false,
      blockerClass: 'ENGINEERING_INCOMPLETE',
      lifecycleStage: 'research',
      connectEndpoint: null,
      syncExecutable: false,
    });
    expect(projected[1]).toMatchObject({
      connectorId: 'composed-unverified',
      blockerClass: 'LIVE_VERIFICATION_REQUIRED',
      lifecycleStage: 'composed',
      syncExecutable: true,
    });
  });

  it('validates all 17 DEFAULT_COMPOSED_CONNECTOR_IDS against validateConnectorRegistryComposition with zero drift', () => {
    const stubHandler = (connectorId: string) => ({
      connectorId,
      canHandle: () => false,
      execute: async () => ({ connectorId, state: 'COMPLETED' as const, recordsAcquired: 0, nextAction: 'ok' }),
    });
    const composed = validateConnectorRegistryComposition(ALL_CONNECTOR_MANIFESTS, [
      { connectorId: 'pancake-page-token-api', providerId: 'pancake', authStrategy: 'page-access-token', connectEndpoint: '/v1/integrations/connectors/pancake-token/connect', productDestination: 'inbox', syncHandler: stubHandler('pancake-page-token-api') },
      { connectorId: 'pancake-remote-mcp', providerId: 'pancake', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/pancake-mcp/connect', productDestination: 'inbox', syncHandler: stubHandler('pancake-remote-mcp') },
      { connectorId: 'pancake-pos-api', providerId: 'pancake', authStrategy: 'api-key', connectEndpoint: '/v1/integrations/connectors/pancake-pos/connect', productDestination: 'crm-context', syncHandler: stubHandler('pancake-pos-api') },
      { connectorId: 'pancake-pos-mcp', providerId: 'pancake', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/mcp/pancake-pos-mcp/connect', productDestination: 'crm-context', syncHandler: stubHandler('pancake-pos-mcp') },
      { connectorId: 'zalo-oa-oauth', providerId: 'zalo-oa', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/zalo-oa/connect', productDestination: 'inbox', syncHandler: stubHandler('zalo-oa-oauth') },
      { connectorId: 'zalo-personal-companion', providerId: 'zalo-personal', authStrategy: 'unofficial-session', connectEndpoint: '/v1/integrations/connectors/zalo-personal-companion/connect', productDestination: 'inbox', syncHandler: stubHandler('zalo-personal-companion') },
      { connectorId: 'hubspot-oauth', providerId: 'hubspot', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/hubspot-oauth/connect', productDestination: 'crm-context', syncHandler: stubHandler('hubspot-oauth') },
      { connectorId: 'hubspot-private-app', providerId: 'hubspot', authStrategy: 'private-app-token', connectEndpoint: '/v1/integrations/connectors/hubspot-private-app/connect', productDestination: 'crm-context', syncHandler: stubHandler('hubspot-private-app') },
      { connectorId: 'meta-ads-oauth', providerId: 'meta', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/meta-ads/connect', productDestination: 'ads', syncHandler: stubHandler('meta-ads-oauth') },
      { connectorId: 'meta-system-user-token', providerId: 'meta', authStrategy: 'system-user-token', connectEndpoint: '/v1/integrations/connectors/meta-system-user/connect', productDestination: 'ads', syncHandler: stubHandler('meta-system-user-token') },
      { connectorId: 'meta-lead-ads-oauth', providerId: 'meta', authStrategy: 'page-access-token', connectEndpoint: '/v1/integrations/connectors/meta-lead-ads/connect', productDestination: 'leads', syncHandler: stubHandler('meta-lead-ads-oauth') },
      { connectorId: 'meta-ads-mcp', providerId: 'meta', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/mcp/meta-ads-mcp/connect', productDestination: 'ads', syncHandler: stubHandler('meta-ads-mcp') },
      { connectorId: 'google-ads-oauth', providerId: 'google-ads', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/google-ads-oauth/connect', productDestination: 'ads', syncHandler: stubHandler('google-ads-oauth') },
      { connectorId: 'google-ads-mcp', providerId: 'google-ads', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/connectors/google-ads-mcp/connect', productDestination: 'ads', syncHandler: stubHandler('google-ads-mcp') },
      { connectorId: 'google-ads-service-account', providerId: 'google-ads', authStrategy: 'service-account', connectEndpoint: '/v1/integrations/connectors/google-ads-sa/connect', productDestination: 'ads', syncHandler: stubHandler('google-ads-service-account') },
      { connectorId: 'tiktok-ads-oauth', providerId: 'tiktok', authStrategy: 'oauth2-auth-code', connectEndpoint: '/v1/integrations/connectors/tiktok-ads/connect', productDestination: 'ads', syncHandler: stubHandler('tiktok-ads-oauth') },
      { connectorId: 'tiktok-ads-mcp', providerId: 'tiktok', authStrategy: 'mcp-token', connectEndpoint: '/v1/integrations/mcp/tiktok-ads-mcp/connect', productDestination: 'ads', syncHandler: stubHandler('tiktok-ads-mcp') },
    ]);
    expect(composed.composedConnectorIds).toEqual(DEFAULT_COMPOSED_CONNECTOR_IDS);
    expect(composed.composedConnectorIds.size).toBe(17);
    expect(composed.syncHandlers).toHaveLength(17);
    expect(ALL_CONNECTOR_MANIFESTS).toHaveLength(17);
  });

  it('enforces GR05-F03 webhook manifest honesty: never overclaims live webhook ingress when fixture-gated or unimplemented', async () => {
    const service = new IntegrationCatalogService(null, {
      deploymentMode: 'production',
      providerExecutionMode: 'disabled',
      liveProvidersAuthorized: false,
    });
    const catalog = await service.list(admin);

    for (const provider of catalog.providers) {
      expect(provider.capabilities.webhooks).toBe(false);
      for (const connector of provider.connectors) {
        expect(connector.capabilities.webhooks).toBe(false);
        expect(connector.executionMechanisms).not.toContain('webhook');
      }
    }
  });

  it('honestly classifies Google Ads Self-hosted MCP Sidecar and TikTok Official Remote MCP prerequisites (§14, §22)', async () => {
    const service = new IntegrationCatalogService(null, {
      deploymentMode: 'development',
      providerExecutionMode: 'synthetic',
      liveProvidersAuthorized: false,
    });
    const catalog = await service.list(admin);
    const byId = new Map(catalog.providers.map((p) => [p.id, p]));

    expect(byId.get('google-ads')?.requirementsSummary).toContain('Self-hosted Google Ads MCP Sidecar');
    expect(byId.get('tiktok')?.requirementsSummary).toContain('TikTok Ads Official Remote MCP');
    expect(byId.get('meta')?.requirementsSummary).toContain('Remote MCP');
    expect(byId.get('pancake')?.requirementsSummary).toContain('Official Remote MCP');
    expect(byId.get('hubspot')?.requirementsSummary).toContain('ADR-013');

    const googleMcp = byId.get('google-ads')?.connectors.find((c) => c.connectorId === 'google-ads-mcp');
    expect(googleMcp?.executionMechanisms).toEqual(['local-mcp']);
    expect(JSON.stringify(googleMcp)).not.toContain('mcp.googleads.googleapis.com');
  });

  it('never leaks synthetic fixture rows or foreign-workspace rows into activeConnectionCount in disabled/live modes (EPX-01)', async () => {
    const listConnections = vi.fn().mockResolvedValue([
      { id: 'c-syn-1', workspaceId: 'ws-a', provider: 'pancake', route: 'pancake-synthetic', pageId: 'pk-1', status: 'active' },
      { id: 'c-syn-2', workspaceId: 'ws-a', provider: 'google-ads', route: 'google-ads-reporting', pageId: '1234567890', status: 'active' },
      { id: 'c-foreign', workspaceId: 'ws-other', provider: 'pancake', route: 'pancake-page-api', pageId: 'pk-2', status: 'active' },
      { id: 'c-live-own', workspaceId: 'ws-a', provider: 'meta-ads', route: 'meta-ads-live', pageId: 'act_1', status: 'active' },
    ]);

    const disabledCatalog = await new IntegrationCatalogService(
      { listConnections },
      { deploymentMode: 'development', providerExecutionMode: 'disabled', liveProvidersAuthorized: false },
    ).list(admin);
    expect(disabledCatalog.providers.find((p) => p.id === 'pancake')?.activeConnectionCount).toBe(0);
    expect(disabledCatalog.providers.find((p) => p.id === 'google-ads')?.activeConnectionCount).toBe(0);
    expect(disabledCatalog.providers.find((p) => p.id === 'meta')?.activeConnectionCount).toBe(1);

    const liveCatalog = await new IntegrationCatalogService(
      { listConnections },
      { deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true },
    ).list(admin);
    expect(liveCatalog.providers.find((p) => p.id === 'pancake')?.activeConnectionCount).toBe(0);
    expect(liveCatalog.providers.find((p) => p.id === 'google-ads')?.activeConnectionCount).toBe(0);
    expect(liveCatalog.providers.find((p) => p.id === 'meta')?.activeConnectionCount).toBe(1);
  });
});
