import { describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import { IntegrationSyncController } from './integration-sync.controller';
import { IntegrationSyncService } from '../application/integration/integration-sync.service';
import type { AuthContextResolver } from '../ports/auth';
import type { ConnectorSyncDispatcherPort } from '../ports/integration-sync';
import type { SourceConnection } from '../ports/source-observation';

const CONNECTION_ID = '22222222-2222-4222-8222-222222222222';
const activeConnection: SourceConnection = {
  id: CONNECTION_ID,
  workspaceId: 'ws-prod',
  provider: 'pancake',
  route: 'pancake-synthetic',
  pageId: 'page-1001',
  status: 'active',
  health: 'SYNTHETIC_ONLY',
  delivery: { receiptCount: 2, quarantineCount: 0, lastReceiptAt: null },
};

describe('IntegrationSyncController', () => {
  const makeService = (
    providerExecutionMode: 'disabled' | 'synthetic' | 'live' = 'synthetic',
    conn = activeConnection,
    dispatcher: ConnectorSyncDispatcherPort | null = {
      dispatch: vi.fn().mockResolvedValue({
        connectorId: 'pancake-page-token-api',
        state: 'COMPLETED',
        recordsAcquired: 2,
        nextAction: 'Đã đồng bộ 2 bản ghi hội thoại mới từ Pancake.',
      }),
    },
  ) =>
    new IntegrationSyncService(
      { connection: vi.fn().mockResolvedValue(conn) },
      null,
      () => ({
        deploymentMode: providerExecutionMode === 'live' ? 'pilot' : 'test',
        providerExecutionMode,
        liveProvidersAuthorized: providerExecutionMode === 'live',
      }),
      undefined,
      dispatcher,
    );

  it('rejects unauthenticated (401), non-admin (403), and demo (403) callers', async () => {
    const service = makeService();
    const unauth: AuthContextResolver = { resolve: () => null };
    await expect(new IntegrationSyncController(unauth, service).trigger({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 401 });

    const manager: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-m', role: 'manager', isDemo: false }),
    };
    await expect(new IntegrationSyncController(manager, service).trigger({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 403 });

    const demo: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'demo:a', userId: 'u-d', role: 'admin', isDemo: true }),
    };
    await expect(new IntegrationSyncController(demo, service).trigger({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 403 });
  });

  it('rejects unexpected body fields or invalid mode with 400 INPUT_INVALID', async () => {
    const auth: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false }),
    };
    const controller = new IntegrationSyncController(auth, makeService());

    await expect(controller.trigger({}, CONNECTION_ID, { extra: true })).rejects.toMatchObject({ status: 400 });
    await expect(controller.trigger({}, CONNECTION_ID, { mode: 'backfill' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.trigger({}, CONNECTION_ID, ['not-an-object'])).rejects.toMatchObject({ status: 400 });
  });

  it('maps 403 PROVIDER_EXECUTION_DISABLED, 409 REAUTHORIZATION_REQUIRED, and 501 SYNC_NOT_SUPPORTED to HttpException', async () => {
    const auth: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false }),
    };

    const disabledController = new IntegrationSyncController(auth, makeService('disabled'));
    await expect(disabledController.trigger({}, CONNECTION_ID, { mode: 'initial' })).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'PROVIDER_EXECUTION_DISABLED' }),
    });

    const revokedController = new IntegrationSyncController(
      auth,
      makeService('synthetic', { ...activeConnection, status: 'revoked' }),
    );
    await expect(revokedController.trigger({}, CONNECTION_ID, { mode: 'manual' })).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'REAUTHORIZATION_REQUIRED' }),
    });

    const unsupportedController = new IntegrationSyncController(
      auth,
      makeService('synthetic', { ...activeConnection, provider: 'meta-ads', route: 'meta-ads-reporting' }, {
        dispatch: vi.fn().mockResolvedValue(null),
      }),
    );
    await expect(unsupportedController.trigger({}, CONNECTION_ID, { mode: 'initial' })).rejects.toMatchObject({
      status: 501,
      response: expect.objectContaining({ code: 'SYNC_NOT_SUPPORTED' }),
    });
    expect(HttpException).toBeDefined();
  });

  it('triggers dispatched idempotent sync for authorized admin caller', async () => {
    const service = makeService('synthetic');
    const spy = vi.spyOn(service, 'triggerSync');
    const auth: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false }),
    };
    const controller = new IntegrationSyncController(auth, service);

    const first = await controller.trigger(
      { authorization: 'Bearer x' },
      CONNECTION_ID,
      { idempotencyKey: 'wizard-1', mode: 'initial' },
    );
    expect(spy).toHaveBeenCalledWith(
      { workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false },
      CONNECTION_ID,
      { idempotencyKey: 'wizard-1', mode: 'initial' },
    );
    expect(first.state).toBe('COMPLETED');
    expect(first.connectorId).toBe('pancake-page-token-api');
    expect(first.executionMode).toBe('synthetic');
    expect(first.completeness).toBe('UNKNOWN');
    expect(first.recordsAcquired).toBe(2);
    expect(first.idempotentReplay).toBe(false);

    const second = await controller.trigger(
      { authorization: 'Bearer x' },
      CONNECTION_ID,
      { idempotencyKey: 'wizard-1', mode: 'initial' },
    );
    expect(second.syncJobId).toBe(first.syncJobId);
    expect(second.idempotentReplay).toBe(true);
  });
});
