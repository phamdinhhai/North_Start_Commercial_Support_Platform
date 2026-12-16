import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import { IntegrationEligibilityService } from '../application/integration/integration-eligibility.service';
import { IntegrationEligibilityController } from './integration-eligibility.controller';

describe('IntegrationEligibilityController', () => {
  const service = new IntegrationEligibilityService(
    null,
    null,
    null,
    () => ({ deploymentMode: 'development', providerExecutionMode: 'disabled', liveProvidersAuthorized: false }),
    { DEPLOYMENT_MODE: 'local' },
  );

  it('rejects unauthenticated requests with 401 and demo, sales, and viewer roles with 403', async () => {
    const unauth: AuthContextResolver = { resolve: () => null };
    await expect(new IntegrationEligibilityController(unauth, service).getEligibility({})).rejects.toMatchObject({ status: 401 });

    for (const ctx of [
      { workspaceId: 'demo:a', userId: 'u-demo', role: 'admin' as const, isDemo: true },
      { workspaceId: 'ws-a', userId: 'u-sales', role: 'sales' as const, isDemo: false },
      { workspaceId: 'ws-a', userId: 'u-viewer', role: 'viewer' as const, isDemo: false },
    ]) {
      const resolver: AuthContextResolver = { resolve: () => ctx };
      await expect(new IntegrationEligibilityController(resolver, service).getEligibility({})).rejects.toMatchObject({ status: 403 });
    }
  });

  it('allows admin and manager sessions and scopes strictly to session workspaceId', async () => {
    const spy = vi.spyOn(service, 'project');
    for (const role of ['admin', 'manager'] as const) {
      const ctx = { workspaceId: `ws-${role}`, userId: `u-${role}`, role, isDemo: false };
      const resolver: AuthContextResolver = { resolve: () => ctx };
      const res = await new IntegrationEligibilityController(resolver, service).getEligibility({ authorization: 'Bearer x' });
      expect(spy).toHaveBeenCalledWith(ctx);
      expect(res.workspaceId).toBe(`ws-${role}`);
      expect(res.connectors).toHaveLength(17);
      expect(res.connectors.every((c) => c.liveEvidenceClass === 'NOT_LIVE_VERIFIED')).toBe(true);
    }
  });
});
