import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
  ZaloPersonalCompanionConnectorService,
  ZaloPersonalCompanionSyncHandler,
  constantTimeSecretMatch,
} from './zalo-personal-companion-connector.service';

const CONNECTION_ID = 'bbbb1111-1111-4111-8111-111111111111';
const SECRET_V1 = 'zalo_companion_pair_secret_v1_abcdef';
const SECRET_V2 = 'zalo_companion_pair_secret_v2_987654';
const adminCtx: AuthContext = { workspaceId: 'ws-zalo-cmp', userId: 'u-admin', role: 'admin', isDemo: false };

function makeSource() {
  const connections = new Map<string, SourceConnection>();
  const observations: SourceObservation[] = [];
  const receipts = new Set<string>();
  const service = new SourceIntegrationService(
    {
      async createConnection(ctx, input) {
        const conn: SourceConnection = {
          id: CONNECTION_ID,
          workspaceId: ctx.workspaceId,
          provider: input.provider,
          route: input.route,
          pageId: input.pageId,
          status: 'active',
          health: input.route === 'zalo-personal-companion' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
        };
        connections.set(conn.id, conn);
        return conn;
      },
      async revokeConnection(ctx, id) {
        const c = connections.get(id)!;
        const revoked = { ...c, status: 'revoked' as const };
        connections.set(id, revoked);
        return revoked;
      },
      async listConnections(ws) { return [...connections.values()].filter((c) => c.workspaceId === ws); },
      async getConnection(ws, id) { const c = connections.get(id); return c && c.workspaceId === ws ? c : null; },
      async intake(_ctx, connectionId, obs) {
        const dup = receipts.has(obs.receiptId);
        receipts.add(obs.receiptId);
        if (!dup) observations.push(obs);
        const receipt: SourceReceipt = {
          receiptId: obs.receiptId,
          connectionId,
          leadId: 'lead-zalo-1',
          envelopeId: `env-${observations.length}`,
          disposition: dup ? 'receipt_duplicate' : 'stored',
          quarantineReason: null,
          verification: 'UNVERIFIED',
          completeness: 'UNKNOWN',
        };
        return receipt;
      },
      async evidence() { return []; },
    },
    async () => ({}),
    true,
  );
  return { service, connections, observations };
}

describe('ZaloPersonalCompanionConnectorService', () => {
  it('compares secrets in constant time and enforces pairingSecret >= 16 chars', async () => {
    expect(constantTimeSecretMatch(SECRET_V1, SECRET_V1)).toBe(true);
    expect(constantTimeSecretMatch(SECRET_V1, SECRET_V2)).toBe(false);
    expect(constantTimeSecretMatch('short', SECRET_V1)).toBe(false);

    const { service: source } = makeSource();
    const connector = new ZaloPersonalCompanionConnectorService(
      source,
      new AesGcmCredentialBroker(randomBytes(32)),
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    await expect(
      connector.validateAndConnect(adminCtx, {
        accountAlias: 'zalo-acct-1',
        companionMode: 'browser-companion',
        pairingSecret: 'too_short_15chr',
        ownerApprovalRef: 'APR-2026-01',
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });

  it('connects in live mode, verifies x-companion-secret on push intake, deduplicates, runs honest zero-pull sync, rotates, and revokes', async () => {
    const { service: source, connections, observations } = makeSource();
    const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T01:00:00.000Z'));
    const connector = new ZaloPersonalCompanionConnectorService(
      source,
      broker,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => new Date('2026-12-08T01:00:00.000Z'),
    );
    const handler = new ZaloPersonalCompanionSyncHandler(connector, broker);

    const connected = await connector.validateAndConnect(adminCtx, {
      accountAlias: 'zalo-acct-pilot',
      companionMode: 'browser-companion',
      pairingSecret: SECRET_V1,
      ownerApprovalRef: 'RISK-APPROVAL-2026-09',
    });
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID,
      provider: 'zalo-personal',
      connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
      authStrategy: 'api-key',
      accountAlias: 'zalo-acct-pilot',
      companionMode: 'browser-companion',
      ownerApprovalRef: 'RISK-APPROVAL-2026-09',
      credentialVersion: 1,
      status: 'active',
      executionMode: 'live',
    });
    expect(JSON.stringify(connected)).not.toContain(SECRET_V1);
    expect(connections.get(CONNECTION_ID)?.route).toBe('zalo-personal-companion');

    // Wrong or missing secret fails closed with 401 without echoing secret
    const wrongErr = await connector.companionIntake(adminCtx, CONNECTION_ID, 'wrong_secret_value_0000', {
      messages: [{ conversationId: 'z-conv-1', messageId: 'z-m-1', utterance: 'Hi' }],
    }).catch((e) => e);
    expect(wrongErr).toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
    expect(wrongErr.message).not.toContain(SECRET_V1);

    // Valid secret admits read-only messages via SourceIntegrationService
    const intakeRes = await connector.companionIntake(adminCtx, CONNECTION_ID, SECRET_V1, {
      messages: [
        {
          conversationId: 'z-conv-1',
          messageId: 'z-m-1',
          utterance: 'Minh quan tam goi CRM',
          speaker: 'customer',
          displayName: 'Tran Van Z',
          occurredAt: '2026-12-08T00:55:00Z',
        },
      ],
    });
    expect(intakeRes).toMatchObject({
      receivedMessages: 1,
      acquiredReceipts: 1,
      duplicateReceipts: 0,
      outboundMutationsAttempted: 0,
      completeness: 'UNKNOWN',
    });
    expect(observations[0]).toMatchObject({
      provider: 'zalo-personal',
      route: 'zalo-personal-companion',
      synthetic: false,
      sourceAuthority: 'authorized_live_api',
      native: { system: 'zalo-personal', pageId: 'zalo-acct-pilot', conversationId: 'z-conv-1', messageId: 'z-m-1' },
    });

    // Honest push-driven zero-pull sync handler
    const conn = connections.get(CONNECTION_ID)!;
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    const syncOutcome = await handler.execute(adminCtx, conn);
    expect(syncOutcome).toMatchObject({
      connectorId: ZALO_PERSONAL_COMPANION_CONNECTOR_ID,
      state: 'COMPLETED',
      recordsAcquired: 0,
      completeness: 'UNKNOWN',
      credentialVersion: 1,
    });

    // Rotate secret invalidates old secret and admits with new secret
    const rotated = await connector.rotateSecret(adminCtx, CONNECTION_ID, { pairingSecret: SECRET_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);
    await expect(
      connector.companionIntake(adminCtx, CONNECTION_ID, SECRET_V1, {
        messages: [{ conversationId: 'z-conv-1', messageId: 'z-m-1', utterance: 'Minh quan tam goi CRM' }],
      }),
    ).rejects.toMatchObject({ code: 'TOKEN_VALIDATION_FAILED', status: 401 });
    const dupIntake = await connector.companionIntake(adminCtx, CONNECTION_ID, SECRET_V2, {
      messages: [{ conversationId: 'z-conv-1', messageId: 'z-m-1', utterance: 'Minh quan tam goi CRM' }],
    });
    expect(dupIntake.duplicateReceipts).toBe(1);

    // Revoke blocks further intake and sync
    const revoked = await connector.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    await expect(
      connector.companionIntake(adminCtx, CONNECTION_ID, SECRET_V2, {
        messages: [{ conversationId: 'z-conv-1', messageId: 'z-m-2', utterance: 'After revoke' }],
      }),
    ).rejects.toMatchObject({ code: 'CONNECTION_REVOKED', status: 409 });
  });
});
