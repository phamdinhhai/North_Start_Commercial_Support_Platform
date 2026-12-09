import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import {
  META_LEAD_ADS_CONNECTOR_ID,
  MetaLeadAdsConnectorError,
  type MetaLeadAdsConnectorService,
} from '../application/integration/meta-lead-ads-connector.service';
import { MetaLeadAdsConnectorController } from './meta-lead-ads-connector.controller';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999992';
const adminAuth: AuthContextResolver = { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false }) };

describe('MetaLeadAdsConnectorController', () => {
  it('enforces admin auth, strict key validation, and routes connect/rotate/revoke/sync', async () => {
    const service = {
      validateAndConnect: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'meta-page' as const,
        connectorId: META_LEAD_ADS_CONNECTOR_ID,
        authStrategy: 'page-access-token' as const,
        pageId: '109876543210987',
        credentialVersion: 1,
        status: 'active' as const,
        executionMode: 'synthetic' as const,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      rotateToken: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'meta-page' as const,
        connectorId: META_LEAD_ADS_CONNECTOR_ID,
        authStrategy: 'page-access-token' as const,
        pageId: '109876543210987',
        credentialVersion: 2,
        status: 'active' as const,
        executionMode: 'synthetic' as const,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      revoke: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'meta-page' as const,
        connectorId: META_LEAD_ADS_CONNECTOR_ID,
        authStrategy: 'page-access-token' as const,
        pageId: '109876543210987',
        credentialVersion: 2,
        status: 'revoked' as const,
        executionMode: 'synthetic' as const,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      syncConversations: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'meta-page' as const,
        connectorId: META_LEAD_ADS_CONNECTOR_ID,
        pageId: '109876543210987',
        executionMode: 'synthetic' as const,
        fetchedConversations: 1,
        acquiredReceipts: 1,
        duplicateReceipts: 0,
        completeness: 'UNKNOWN' as const,
        syncedAt: '2026-12-08T01:00:00.000Z',
        receipts: [],
      })),
    } as unknown as MetaLeadAdsConnectorService;

    const controller = new MetaLeadAdsConnectorController(adminAuth, service);
    expect((await controller.connect({}, { pageId: '109876543210987', pageAccessToken: 'tok_12345678' })).connectionId).toBe(CONNECTION_ID);
    expect((await controller.rotate({}, CONNECTION_ID, { pageAccessToken: 'tok_87654321', expectedVersion: 1 })).credentialVersion).toBe(2);
    expect((await controller.sync({}, CONNECTION_ID, { limit: 10 })).acquiredReceipts).toBe(1);
    expect((await controller.revoke({}, CONNECTION_ID)).status).toBe('revoked');

    await expect(controller.connect({}, { pageId: '109876543210987', pageAccessToken: 'tok_12345678', extra: true })).rejects.toMatchObject({ status: 400 });

    const salesCtrl = new MetaLeadAdsConnectorController(
      { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-sales', role: 'sales', isDemo: false }) },
      service,
    );
    await expect(salesCtrl.connect({}, { pageId: '109876543210987', pageAccessToken: 'tok_12345678' })).rejects.toMatchObject({ status: 403 });

    (service.syncConversations as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new MetaLeadAdsConnectorError('TOKEN_VALIDATION_FAILED', 401));
    await expect(controller.sync({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 401 });
  });
});
