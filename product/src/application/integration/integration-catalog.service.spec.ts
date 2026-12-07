import { describe, expect, it, vi } from 'vitest';
import { IntegrationCatalogService } from './integration-catalog.service';
import type { AuthContext } from '../../ports/auth';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false };

describe('IntegrationCatalogService', () => {
  it('returns all seven provider families with honest non-live status and counts active workspace connections', async () => {
    const listConnections = vi.fn().mockResolvedValue([
      { id: 'c-1', workspaceId: 'ws-a', provider: 'google-ads', route: 'google-ads-reporting', pageId: '1234567890', status: 'active' },
      { id: 'c-2', workspaceId: 'ws-a', provider: 'meta-ads', route: 'meta-ads-reporting', pageId: 'act_1', status: 'active' },
      { id: 'c-3', workspaceId: 'ws-a', provider: 'meta-page', route: 'meta-page-synthetic', pageId: 'p-1', status: 'revoked' },
      { id: 'c-4', workspaceId: 'ws-a', provider: 'pancake', route: 'pancake-synthetic', pageId: 'pk-1', status: 'active' },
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
});
