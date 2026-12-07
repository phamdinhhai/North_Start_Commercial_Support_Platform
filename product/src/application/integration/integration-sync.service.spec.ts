import { describe, expect, it, vi } from 'vitest';
import { IntegrationSyncService } from './integration-sync.service';
import type { AuthContext } from '../../ports/auth';
import { SourceIntegrationError, type SourceConnection } from '../../ports/source-observation';

const CONNECTION_ID = '11111111-1111-4111-8111-111111111111';
const admin: AuthContext = { workspaceId: 'ws-a', userId: 'u-admin', role: 'admin', isDemo: false };

function makeConnection(overrides: Partial<SourceConnection> = {}): SourceConnection {
  return {
    id: CONNECTION_ID,
    workspaceId: 'ws-a',
    provider: 'google-ads',
    route: 'google-ads-reporting',
    pageId: '1234567890',
    status: 'active',
    health: 'SYNTHETIC_ONLY',
    delivery: { receiptCount: 4, quarantineCount: 0, lastReceiptAt: '2026-12-07T00:00:00.000Z' },
    ...overrides,
  };
}

describe('IntegrationSyncService', () => {
  it('fails closed with 403 PROVIDER_EXECUTION_DISABLED when providerExecutionMode is disabled', async () => {
    const connection = vi.fn().mockResolvedValue(makeConnection());
    const service = new IntegrationSyncService(
      { connection },
      null,
      () => ({ deploymentMode: 'production', providerExecutionMode: 'disabled', liveProvidersAuthorized: false }),
    );

    await expect(service.triggerSync(admin, CONNECTION_ID, { mode: 'initial' })).rejects.toMatchObject({
      code: 'PROVIDER_EXECUTION_DISABLED',
      status: 403,
    });
    expect(connection).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated, non-admin, demo, and malformed connectionId requests', async () => {
    const service = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection()) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );

    await expect(service.triggerSync(null, CONNECTION_ID)).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(service.triggerSync({ ...admin, role: 'manager' }, CONNECTION_ID)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.triggerSync({ ...admin, isDemo: true }, CONNECTION_ID)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.triggerSync(admin, 'not-a-uuid')).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(service.triggerSync(admin, CONNECTION_ID, { idempotencyKey: 'bad key with spaces' })).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });

  it('returns 409 REAUTHORIZATION_REQUIRED for revoked connections and 404 for missing or cross-workspace connections', async () => {
    const revokedService = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection({ status: 'revoked' })) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    await expect(revokedService.triggerSync(admin, CONNECTION_ID)).rejects.toMatchObject({
      code: 'REAUTHORIZATION_REQUIRED',
      status: 409,
    });

    const missingService = new IntegrationSyncService(
      { connection: vi.fn().mockRejectedValue(new SourceIntegrationError('CONNECTION_NOT_FOUND', 404)) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    await expect(missingService.triggerSync(admin, CONNECTION_ID)).rejects.toMatchObject({
      code: 'CONNECTION_NOT_FOUND',
      status: 404,
    });

    const foreignService = new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(makeConnection({ workspaceId: 'ws-other' })) },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    await expect(foreignService.triggerSync(admin, CONNECTION_ID)).rejects.toMatchObject({
      code: 'CONNECTION_NOT_FOUND',
      status: 404,
    });
  });

  it('returns honest QUEUED state with UNKNOWN completeness and supports idempotent replay', async () => {
    const fixedDate = new Date('2026-12-07T10:00:00.000Z');
    const connection = vi.fn().mockResolvedValue(makeConnection());
    const service = new IntegrationSyncService(
      { connection },
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
      () => fixedDate,
    );

    const first = await service.triggerSync(admin, CONNECTION_ID, {
      idempotencyKey: 'sync-key-1',
      mode: 'initial',
    });
    expect(first.connectionId).toBe(CONNECTION_ID);
    expect(first.workspaceId).toBe('ws-a');
    expect(first.provider).toBe('google-ads');
    expect(first.mode).toBe('initial');
    expect(first.state).toBe('QUEUED');
    expect(first.executionMode).toBe('synthetic');
    expect(first.completeness).toBe('UNKNOWN');
    expect(first.recordsAcquired).toBe(4);
    expect(first.idempotentReplay).toBe(false);
    expect(first.requestedAt).toBe('2026-12-07T10:00:00.000Z');
    expect(first.nextAction.length).toBeGreaterThan(0);

    const replay = await service.triggerSync(admin, CONNECTION_ID, {
      idempotencyKey: 'sync-key-1',
      mode: 'initial',
    });
    expect(replay.syncJobId).toBe(first.syncJobId);
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.completeness).toBe('UNKNOWN');
  });

  it('reflects observed sync health states honestly (RUNNING, FAILED, REAUTHORIZATION_REQUIRED)', async () => {
    const connection = vi.fn().mockResolvedValue(makeConnection({ provider: 'pancake', route: 'pancake-synthetic', delivery: undefined }));

    const runningService = new IntegrationSyncService(
      { connection },
      { report: vi.fn().mockResolvedValue({ items: [{ connectionId: CONNECTION_ID, state: 'SYNCING', localReceiptCount: 12 }] }) },
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
    );
    const running = await runningService.triggerSync(admin, CONNECTION_ID, { mode: 'manual' });
    expect(running.state).toBe('RUNNING');
    expect(running.executionMode).toBe('live');
    expect(running.recordsAcquired).toBe(12);
    expect(running.completeness).toBe('UNKNOWN');

    const degradedService = new IntegrationSyncService(
      { connection },
      { report: vi.fn().mockResolvedValue({ items: [{ connectionId: CONNECTION_ID, state: 'DEGRADED', localReceiptCount: 3 }] }) },
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    const failed = await degradedService.triggerSync(admin, CONNECTION_ID);
    expect(failed.state).toBe('FAILED');
    expect(failed.recordsAcquired).toBe(3);

    const pendingAuthService = new IntegrationSyncService(
      { connection },
      { report: vi.fn().mockResolvedValue({ items: [{ connectionId: CONNECTION_ID, state: 'AUTHORIZATION_PENDING', localReceiptCount: null }] }) },
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    const reauth = await pendingAuthService.triggerSync(admin, CONNECTION_ID);
    expect(reauth.state).toBe('REAUTHORIZATION_REQUIRED');
    expect(reauth.recordsAcquired).toBeNull();
  });
});
