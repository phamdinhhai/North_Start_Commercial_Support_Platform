import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import {
  META_ADS_OAUTH_CONNECTOR_ID,
  MetaAdsOAuthConnectorError,
  type MetaAdsOAuthConnectorService,
} from '../application/integration/meta-ads-oauth-connector.service';
import { MetaAdsOAuthConnectorController } from './meta-ads-oauth-connector.controller';

const CONNECTION_ID = '88888888-8888-4888-8888-888888888882';
const adminAuth: AuthContextResolver = { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false }) };

describe('MetaAdsOAuthConnectorController', () => {
  it('enforces admin-only auth, strict input validation, and proxies connect/rotate/revoke/sync', async () => {
    const service = {
      validateAndConnect: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'meta-ads' as const,
        connectorId: META_ADS_OAUTH_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const,
        adAccountId: 'act_2000001',
        credentialVersion: 1,
        status: 'active' as const,
        executionMode: 'synthetic' as const,
        liveBindingRecorded: false,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      rotateToken: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'meta-ads' as const,
        connectorId: META_ADS_OAUTH_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const,
        adAccountId: 'act_2000001',
        credentialVersion: 2,
        status: 'active' as const,
        executionMode: 'synthetic' as const,
        liveBindingRecorded: false,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      revoke: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'meta-ads' as const,
        connectorId: META_ADS_OAUTH_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const,
        adAccountId: 'act_2000001',
        credentialVersion: 2,
        status: 'revoked' as const,
        executionMode: 'synthetic' as const,
        liveBindingRecorded: false,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      syncCampaigns: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'meta-ads' as const,
        connectorId: META_ADS_OAUTH_CONNECTOR_ID,
        adAccountId: 'act_2000001',
        executionMode: 'synthetic' as const,
        campaignsCount: 3,
        attributionState: 'UNKNOWN' as const,
        adMutationsAttempted: 0 as const,
        completeness: 'UNKNOWN' as const,
        syncedAt: '2026-12-08T01:00:00.000Z',
      })),
    } as unknown as MetaAdsOAuthConnectorService;

    const controller = new MetaAdsOAuthConnectorController(adminAuth, service);
    expect((await controller.connect({}, { adAccountId: '2000001', accessToken: 'tok_12345678' })).connectionId).toBe(CONNECTION_ID);
    expect((await controller.rotate({}, CONNECTION_ID, { accessToken: 'tok_87654321', expectedVersion: 1 })).credentialVersion).toBe(2);
    expect((await controller.sync({}, CONNECTION_ID, { limit: 10 })).campaignsCount).toBe(3);
    expect((await controller.revoke({}, CONNECTION_ID)).status).toBe('revoked');

    await expect(controller.connect({}, { adAccountId: '2000001', accessToken: 'tok_12345678', extra: 1 })).rejects.toMatchObject({ status: 400 });

    const unauth = new MetaAdsOAuthConnectorController({ resolve: () => null }, service);
    await expect(unauth.connect({}, { adAccountId: '2000001', accessToken: 'tok_12345678' })).rejects.toMatchObject({ status: 401 });

    (service.syncCampaigns as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new MetaAdsOAuthConnectorError('TOKEN_VALIDATION_FAILED', 401));
    await expect(controller.sync({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 401 });
  });
});
