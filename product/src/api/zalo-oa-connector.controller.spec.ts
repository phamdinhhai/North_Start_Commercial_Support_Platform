import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import {
  ZALO_OA_CONNECTOR_ID,
  ZaloOaConnectorError,
  type ZaloOaConnectorService,
} from '../application/integration/zalo-oa-connector.service';
import { ZaloOaConnectorController } from './zalo-oa-connector.controller';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999902';
const adminAuth: AuthContextResolver = { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false }) };

describe('ZaloOaConnectorController', () => {
  it('enforces admin-only auth, strict input validation, and proxies connect/rotate/revoke/sync', async () => {
    const service = {
      validateAndConnect: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'zalo-oa' as const, connectorId: ZALO_OA_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const, oaId: '2345678901', oaName: 'Academy OA',
        credentialVersion: 1, status: 'active' as const, executionMode: 'synthetic' as const, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      rotateToken: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'zalo-oa' as const, connectorId: ZALO_OA_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const, oaId: '2345678901', oaName: 'Academy OA',
        credentialVersion: 2, status: 'active' as const, executionMode: 'synthetic' as const, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      revoke: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'zalo-oa' as const, connectorId: ZALO_OA_CONNECTOR_ID,
        authStrategy: 'oauth2-bundle' as const, oaId: '2345678901', oaName: null,
        credentialVersion: 2, status: 'revoked' as const, executionMode: 'synthetic' as const, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      syncConversations: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'zalo-oa' as const, connectorId: ZALO_OA_CONNECTOR_ID,
        oaId: '2345678901', executionMode: 'synthetic' as const,
        fetchedConversations: 2, acquiredReceipts: 2, duplicateReceipts: 0,
        completeness: 'UNKNOWN' as const, syncedAt: '2026-12-08T02:00:00.000Z', receipts: [],
      })),
    } as unknown as ZaloOaConnectorService;

    const controller = new ZaloOaConnectorController(adminAuth, service);
    expect((await controller.connect({}, { oaId: '2345678901', accessToken: 'zalo_tok_12345678' })).connectionId).toBe(CONNECTION_ID);
    expect((await controller.rotate({}, CONNECTION_ID, { accessToken: 'zalo_tok_87654321', expectedVersion: 1 })).credentialVersion).toBe(2);
    expect((await controller.sync({}, CONNECTION_ID, { limit: 10 })).fetchedConversations).toBe(2);
    expect((await controller.revoke({}, CONNECTION_ID)).status).toBe('revoked');

    await expect(controller.connect({}, { oaId: '2345678901', accessToken: 'zalo_tok_12345678', extra: 1 })).rejects.toMatchObject({ status: 400 });

    const salesAuth: AuthContextResolver = { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-2', role: 'sales', isDemo: false }) };
    await expect(new ZaloOaConnectorController(salesAuth, service).connect({}, { oaId: '2345678901', accessToken: 'zalo_tok_12345678' })).rejects.toMatchObject({ status: 403 });

    (service.syncConversations as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new ZaloOaConnectorError('TOKEN_VALIDATION_FAILED', 401));
    await expect(controller.sync({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 401 });
  });
});
