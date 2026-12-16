import { describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import { IntegrationCatalogController } from './integration-catalog.controller';
import { IntegrationCatalogService } from '../application/integration/integration-catalog.service';
import type { AuthContextResolver } from '../ports/auth';

describe('IntegrationCatalogController', () => {
  const service = new IntegrationCatalogService(null, {
    deploymentMode: 'test',
    providerExecutionMode: 'synthetic',
    liveProvidersAuthorized: false,
  });

  it('rejects unauthenticated requests with 401 and demo sessions with 403', async () => {
    const unauth: AuthContextResolver = { resolve: () => null };
    const controller = new IntegrationCatalogController(unauth, service);
    await expect(controller.list({})).rejects.toMatchObject({ status: 401 });

    const demo: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'demo:a', userId: 'demo-1', role: 'admin', isDemo: true }),
    };
    const demoController = new IntegrationCatalogController(demo, service);
    await expect(demoController.list({})).rejects.toMatchObject({ status: 403 });
  });

  it('returns workspace-scoped catalog for authenticated non-demo users', async () => {
    const listSpy = vi.spyOn(service, 'list');
    const auth: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-1', role: 'manager', isDemo: false }),
    };
    const controller = new IntegrationCatalogController(auth, service);
    const result = await controller.list({ authorization: 'Bearer x' });

    expect(listSpy).toHaveBeenCalledWith({ workspaceId: 'ws-prod', userId: 'u-1', role: 'manager', isDemo: false });
    expect(result.workspaceId).toBe('ws-prod');
    expect(result.providers).toHaveLength(7);
    expect(result.providers.every(p => p.connectors.length >= 1)).toBe(true);
    const pancake = result.providers.find(p => p.id === 'pancake');
    expect(pancake?.connectors.map(c => c.connectorId)).toEqual([
      'pancake-page-token-api',
      'pancake-remote-mcp',
      'pancake-pos-api',
      'pancake-pos-mcp',
    ]);
    expect(pancake?.connectors.every(c => c.liveVerified === false)).toBe(true);
    expect(HttpException).toBeDefined();
  });
});
