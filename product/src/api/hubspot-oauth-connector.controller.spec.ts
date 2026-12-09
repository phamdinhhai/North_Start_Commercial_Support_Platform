import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import {
  HUBSPOT_OAUTH_CONNECTOR_ID,
  HubSpotOAuthConnectorError,
  type HubSpotOAuthConnectorService,
} from '../application/integration/hubspot-oauth-connector.service';
import { HubSpotOAuthConnectorController } from './hubspot-oauth-connector.controller';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999912';
const adminAuth: AuthContextResolver = { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false }) };

describe('HubSpotOAuthConnectorController', () => {
  it('enforces admin-only auth, strict input validation, and proxies connect/rotate/revoke/sync', async () => {
    const service = {
      validateAndConnect: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'hubspot' as const, connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const, portalId: '45678901',
        credentialVersion: 1, status: 'active' as const, executionMode: 'synthetic' as const, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      rotateToken: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'hubspot' as const, connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const, portalId: '45678901',
        credentialVersion: 2, status: 'active' as const, executionMode: 'synthetic' as const, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      revoke: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'hubspot' as const, connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const, portalId: '45678901',
        credentialVersion: 2, status: 'revoked' as const, executionMode: 'synthetic' as const, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      syncCrmContext: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'hubspot' as const, connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
        portalId: '45678901', executionMode: 'synthetic' as const,
        contactsCount: 2, companiesCount: 1, dealsCount: 3, totalRecordsAcquired: 6,
        fieldAuthority: 'external_observed' as const, contactLeadEquivalent: false as const,
        canonicalMergeApplied: false as const, crmWritesAttempted: 0 as const,
        completeness: 'UNKNOWN' as const, syncedAt: '2026-12-08T02:00:00.000Z',
      })),
    } as unknown as HubSpotOAuthConnectorService;

    const controller = new HubSpotOAuthConnectorController(adminAuth, service);
    expect((await controller.connect({}, { portalId: '45678901', accessToken: 'hs_tok_12345678' })).connectionId).toBe(CONNECTION_ID);
    expect((await controller.rotate({}, CONNECTION_ID, { accessToken: 'hs_tok_87654321', expectedVersion: 1 })).credentialVersion).toBe(2);
    expect((await controller.sync({}, CONNECTION_ID, { limit: 10 })).fieldAuthority).toBe('external_observed');
    expect((await controller.revoke({}, CONNECTION_ID)).status).toBe('revoked');

    await expect(controller.connect({}, { portalId: '45678901', accessToken: 'hs_tok_12345678', extra: 1 })).rejects.toMatchObject({ status: 400 });

    const unauth = new HubSpotOAuthConnectorController({ resolve: () => null }, service);
    await expect(unauth.connect({}, { portalId: '45678901', accessToken: 'hs_tok_12345678' })).rejects.toMatchObject({ status: 401 });

    (service.syncCrmContext as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new HubSpotOAuthConnectorError('TOKEN_VALIDATION_FAILED', 401));
    await expect(controller.sync({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 401 });
  });
});
