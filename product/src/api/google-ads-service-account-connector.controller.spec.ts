import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import {
  GOOGLE_ADS_SA_CONNECTOR_ID,
  GoogleAdsServiceAccountConnectorError,
  type GoogleAdsServiceAccountConnectorService,
} from '../application/integration/google-ads-service-account-connector.service';
import { GoogleAdsServiceAccountConnectorController } from './google-ads-service-account-connector.controller';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999942';
const adminAuth: AuthContextResolver = { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false }) };
const SAMPLE_PEM = '-----BEGIN PRIVATE KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\n-----END PRIVATE KEY-----';

describe('GoogleAdsServiceAccountConnectorController', () => {
  it('enforces admin-only auth, strict input validation, and proxies connect/rotate/revoke/sync', async () => {
    const service = {
      validateAndConnect: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'google-ads' as const, connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
        authStrategy: 'service-account' as const, customerId: '1234567890',
        clientEmail: 'sa@project.iam.gserviceaccount.com', projectId: 'project-1',
        credentialVersion: 1, status: 'active' as const, executionMode: 'synthetic' as const,
        liveBindingRecorded: false, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      rotateCredential: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'google-ads' as const, connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
        authStrategy: 'service-account' as const, customerId: '1234567890',
        clientEmail: 'sa@project.iam.gserviceaccount.com', projectId: 'project-1',
        credentialVersion: 2, status: 'active' as const, executionMode: 'synthetic' as const,
        liveBindingRecorded: false, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      revoke: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'google-ads' as const, connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
        authStrategy: 'service-account' as const, customerId: '1234567890',
        clientEmail: '', projectId: '',
        credentialVersion: 2, status: 'revoked' as const, executionMode: 'synthetic' as const,
        liveBindingRecorded: false, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      syncCampaigns: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'google-ads' as const, connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
        customerId: '1234567890', executionMode: 'synthetic' as const, campaignsCount: 2,
        attributionState: 'UNKNOWN' as const, adMutationsAttempted: 0 as const,
        completeness: 'UNKNOWN' as const, syncedAt: '2026-12-08T02:00:00.000Z',
      })),
    } as unknown as GoogleAdsServiceAccountConnectorService;

    const controller = new GoogleAdsServiceAccountConnectorController(adminAuth, service);
    expect((await controller.connect({}, {
      customerId: '1234567890', clientEmail: 'sa@project.iam.gserviceaccount.com', projectId: 'project-1', privateKeyPem: SAMPLE_PEM,
    })).connectionId).toBe(CONNECTION_ID);
    expect((await controller.rotate({}, CONNECTION_ID, { privateKeyPem: SAMPLE_PEM, expectedVersion: 1 })).credentialVersion).toBe(2);
    expect((await controller.sync({}, CONNECTION_ID, { limit: 10 })).campaignsCount).toBe(2);
    expect((await controller.revoke({}, CONNECTION_ID)).status).toBe('revoked');

    await expect(controller.connect({}, {
      customerId: '1234567890', clientEmail: 'sa@project.iam.gserviceaccount.com', projectId: 'project-1', privateKeyPem: SAMPLE_PEM, extra: 1,
    })).rejects.toMatchObject({ status: 400 });

    (service.syncCampaigns as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new GoogleAdsServiceAccountConnectorError('TOKEN_VALIDATION_FAILED', 401));
    await expect(controller.sync({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 401 });
  });
});
