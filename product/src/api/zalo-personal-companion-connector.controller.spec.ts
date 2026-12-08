import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import {
  ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
  ZaloPersonalCompanionConnectorError,
  type ZaloPersonalCompanionConnectorService,
} from '../application/integration/zalo-personal-companion-connector.service';
import { ZaloPersonalCompanionConnectorController } from './zalo-personal-companion-connector.controller';

const CONNECTION_ID = 'bbbb1111-1111-4111-8111-111111111112';
const adminAuth: AuthContextResolver = { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false }) };

describe('ZaloPersonalCompanionConnectorController', () => {
  it('enforces admin auth, passes x-companion-secret case-insensitively, validates bodies, and routes all actions', async () => {
    const service = {
      validateAndConnect: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'zalo-personal' as const,
        connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
        authStrategy: 'api-key' as const,
        accountAlias: 'zalo-acct-1',
        companionMode: 'browser-companion' as const,
        ownerApprovalRef: 'APR-1',
        credentialVersion: 1,
        status: 'active' as const,
        executionMode: 'synthetic' as const,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      rotateSecret: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'zalo-personal' as const,
        connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
        authStrategy: 'api-key' as const,
        accountAlias: 'zalo-acct-1',
        companionMode: 'local-mcp' as const,
        ownerApprovalRef: 'APR-2',
        credentialVersion: 2,
        status: 'active' as const,
        executionMode: 'synthetic' as const,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      revoke: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'zalo-personal' as const,
        connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
        authStrategy: 'api-key' as const,
        accountAlias: 'zalo-acct-1',
        companionMode: 'browser-companion' as const,
        ownerApprovalRef: 'revoked',
        credentialVersion: 2,
        status: 'revoked' as const,
        executionMode: 'synthetic' as const,
        validatedAt: '2026-12-08T01:00:00.000Z',
      })),
      companionIntake: vi.fn(async () => ({
        connectionId: CONNECTION_ID,
        provider: 'zalo-personal' as const,
        connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
        accountAlias: 'zalo-acct-1',
        executionMode: 'synthetic' as const,
        receivedMessages: 1,
        acquiredReceipts: 1,
        duplicateReceipts: 0,
        outboundMutationsAttempted: 0 as const,
        completeness: 'UNKNOWN' as const,
        ingestedAt: '2026-12-08T01:00:00.000Z',
        receipts: [],
      })),
    } as unknown as ZaloPersonalCompanionConnectorService;

    const controller = new ZaloPersonalCompanionConnectorController(adminAuth, service);
    expect((await controller.connect({}, {
      accountAlias: 'zalo-acct-1',
      companionMode: 'browser-companion',
      pairingSecret: 'secret_1234567890123456',
      ownerApprovalRef: 'APR-1',
    })).connectionId).toBe(CONNECTION_ID);

    expect((await controller.companionIntake(
      { 'X-Companion-Secret': 'secret_1234567890123456' },
      CONNECTION_ID,
      { messages: [{ conversationId: 'c1', messageId: 'm1', utterance: 'Xin chao' }] },
    )).acquiredReceipts).toBe(1);
    expect(service.companionIntake).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u-1' }),
      CONNECTION_ID,
      'secret_1234567890123456',
      { messages: [{ conversationId: 'c1', messageId: 'm1', utterance: 'Xin chao' }] },
    );

    expect((await controller.rotate({}, CONNECTION_ID, { pairingSecret: 'secret_new_1234567890', expectedVersion: 1 })).credentialVersion).toBe(2);
    expect((await controller.revoke({}, CONNECTION_ID)).status).toBe('revoked');

    await expect(controller.companionIntake({}, CONNECTION_ID, { messages: [] })).rejects.toMatchObject({ status: 400 });

    const salesCtrl = new ZaloPersonalCompanionConnectorController(
      { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-sales', role: 'sales', isDemo: false }) },
      service,
    );
    await expect(
      salesCtrl.companionIntake({}, CONNECTION_ID, { messages: [{ conversationId: 'c1', messageId: 'm1', utterance: 'Hi' }] }),
    ).rejects.toMatchObject({ status: 403 });

    (service.companionIntake as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new ZaloPersonalCompanionConnectorError('TOKEN_VALIDATION_FAILED', 401));
    await expect(
      controller.companionIntake({}, CONNECTION_ID, { messages: [{ conversationId: 'c1', messageId: 'm1', utterance: 'Hi' }] }),
    ).rejects.toMatchObject({ status: 401 });
  });
});
