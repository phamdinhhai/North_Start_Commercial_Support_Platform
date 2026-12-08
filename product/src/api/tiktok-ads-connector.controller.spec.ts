import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import {
  TIKTOK_ADS_CONNECTOR_ID,
  TikTokAdsConnectorError,
  type TikTokAdsConnectorService,
} from '../application/integration/tiktok-ads-connector.service';
import { TikTokAdsConnectorController } from './tiktok-ads-connector.controller';

const CONNECTION_ID = 'aaaa1111-1111-4111-8111-111111111112';
const adminAuth: AuthContextResolver = { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false }) };

describe('TikTokAdsConnectorController', () => {
  it('enforces admin auth, strict key validation, and routes connect/rotate/revoke/sync', async () => {
    const service = {
      validateAndConnect: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'tiktok-ads' as const,
        connectorId: TIKTOK_ADS_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const,
        advertiserId: '7000000001',
        credentialVersion: 1,
        status: 'active' as const,
        executionMode: 'synthetic' as const,
        liveBindingRecorded: false,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      rotateToken: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'tiktok-ads' as const,
        connectorId: TIKTOK_ADS_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const,
        advertiserId: '7000000001',
        credentialVersion: 2,
        status: 'active' as const,
        executionMode: 'synthetic' as const,
        liveBindingRecorded: false,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      revoke: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'tiktok-ads' as const,
        connectorId: TIKTOK_ADS_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const,
        advertiserId: '7000000001',
        credentialVersion: 2,
        status: 'revoked' as const,
        executionMode: 'synthetic' as const,
        liveBindingRecorded: false,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      syncCampaigns: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'tiktok-ads' as const,
        connectorId: TIKTOK_ADS_CONNECTOR_ID,
        advertiserId: '7000000001',
        executionMode: 'synthetic' as const,
        campaignsCount: 4,
        attributionState: 'UNKNOWN' as const,
        adMutationsAttempted: 0 as const,
        completeness: 'UNKNOWN' as const,
        syncedAt: '2026-12-08T01:00:00.000Z',
      })),
    } as unknown as TikTokAdsConnectorService;

    const controller = new TikTokAdsConnectorController(adminAuth, service);
    expect((await controller.connect({}, { advertiserId: '7000000001', accessToken: 'tok_12345678' })).connectionId).toBe(CONNECTION_ID);
    expect((await controller.rotate({}, CONNECTION_ID, { accessToken: 'tok_87654321', expectedVersion: 1 })).credentialVersion).toBe(2);
    expect((await controller.sync({}, CONNECTION_ID, { limit: 10 })).campaignsCount).toBe(4);
    expect((await controller.revoke({}, CONNECTION_ID)).status).toBe('revoked');

    await expect(controller.connect({}, { advertiserId: '7000000001', accessToken: 'tok_12345678', bad: true })).rejects.toMatchObject({ status: 400 });

    const unauth = new TikTokAdsConnectorController({ resolve: () => null }, service);
    await expect(unauth.connect({}, { advertiserId: '7000000001', accessToken: 'tok_12345678' })).rejects.toMatchObject({ status: 401 });

    (service.syncCampaigns as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new TikTokAdsConnectorError('TOKEN_VALIDATION_FAILED', 401));
    await expect(controller.sync({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 401 });
  });
});
