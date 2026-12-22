import { describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import { IntegrationSyncController } from './integration-sync.controller';
import { IntegrationSyncService } from '../application/integration/integration-sync.service';
import type { AuthContextResolver } from '../ports/auth';
import {
  InMemoryIntegrationSyncJobStore,
  type ConnectorSyncDispatcherPort,
} from '../ports/integration-sync';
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
        counts: {
          pagesProcessed: 1,
          recordsAcquired: 2,
          recordsPersisted: 2,
          newlyAdmitted: 2,
          duplicates: 0,
          failedRecords: 0,
        },
        completeness: 'UNKNOWN',
        nextAction: 'Đã đồng bộ 2 bản ghi hội thoại mới từ Pancake.',
      }),
    },
    store = new InMemoryIntegrationSyncJobStore(),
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
      store,
    );

  it('rejects unauthenticated (401), non-admin (403), and demo (403) callers across trigger, listJobs, and getJob', async () => {
    const service = makeService();
    const unauth: AuthContextResolver = { resolve: () => null };
    const manager: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-m', role: 'manager', isDemo: false }),
    };
    const demo: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'demo:a', userId: 'u-d', role: 'admin', isDemo: true }),
    };
    const jobId = '33333333-3333-4333-8333-333333333333';

    await expect(new IntegrationSyncController(unauth, service).trigger({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 401 });
    await expect(new IntegrationSyncController(unauth, service).listJobs({}, CONNECTION_ID)).rejects.toMatchObject({ status: 401 });
    await expect(new IntegrationSyncController(unauth, service).getJob({}, jobId)).rejects.toMatchObject({ status: 401 });

    await expect(new IntegrationSyncController(manager, service).trigger({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 403 });
    await expect(new IntegrationSyncController(manager, service).listJobs({}, CONNECTION_ID)).rejects.toMatchObject({ status: 403 });
    await expect(new IntegrationSyncController(manager, service).getJob({}, jobId)).rejects.toMatchObject({ status: 403 });

    await expect(new IntegrationSyncController(demo, service).trigger({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 403 });
    await expect(new IntegrationSyncController(demo, service).listJobs({}, CONNECTION_ID)).rejects.toMatchObject({ status: 403 });
    await expect(new IntegrationSyncController(demo, service).getJob({}, jobId)).rejects.toMatchObject({ status: 403 });
  });

  it('rejects unexpected body fields, invalid mode, or invalid limit with 400 INPUT_INVALID', async () => {
    const auth: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false }),
    };
    const controller = new IntegrationSyncController(auth, makeService());

    await expect(controller.trigger({}, CONNECTION_ID, { extra: true })).rejects.toMatchObject({ status: 400 });
    await expect(controller.trigger({}, CONNECTION_ID, { mode: 'backfill' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.trigger({}, CONNECTION_ID, { syncWindowDays: 0 })).rejects.toMatchObject({ status: 400 });
    await expect(controller.trigger({}, CONNECTION_ID, { syncWindowDays: 366 })).rejects.toMatchObject({ status: 400 });
    await expect(controller.trigger({}, CONNECTION_ID, { syncWindowDays: 7.5 })).rejects.toMatchObject({ status: 400 });
    await expect(controller.trigger({}, CONNECTION_ID, { syncWindowDays: '30' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.trigger({}, CONNECTION_ID, ['not-an-object'])).rejects.toMatchObject({ status: 400 });
    await expect(controller.listJobs({}, CONNECTION_ID, '0')).rejects.toMatchObject({ status: 400 });
    await expect(controller.listJobs({}, CONNECTION_ID, 'abc')).rejects.toMatchObject({ status: 400 });
    await expect(controller.getJob({}, 'not-a-uuid')).rejects.toMatchObject({ status: 400 });
  });

  it('maps 403 PROVIDER_EXECUTION_DISABLED, 409 REAUTHORIZATION_REQUIRED, 409 IDEMPOTENCY_CONFLICT, and 501 SYNC_NOT_SUPPORTED', async () => {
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

    const conflictController = new IntegrationSyncController(auth, makeService('synthetic'));
    await conflictController.trigger({}, CONNECTION_ID, { idempotencyKey: 'same-key', mode: 'initial' });
    await expect(
      conflictController.trigger({}, CONNECTION_ID, { idempotencyKey: 'same-key', mode: 'manual' }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'IDEMPOTENCY_CONFLICT' }),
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

  it('triggers dispatched idempotent sync and exposes durable job readback (listJobs & getJob) with cross-workspace 404', async () => {
    const store = new InMemoryIntegrationSyncJobStore();
    const service = makeService('synthetic', activeConnection, undefined, store);
    const spy = vi.spyOn(service, 'triggerSync');
    const auth: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false }),
    };
    const foreignAuth: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-foreign', userId: 'u-f', role: 'admin', isDemo: false }),
    };
    const controller = new IntegrationSyncController(auth, service);
    const foreignController = new IntegrationSyncController(foreignAuth, service);

    const first = await controller.trigger(
      { authorization: 'Bearer x' },
      CONNECTION_ID,
      { idempotencyKey: 'wizard-1', mode: 'initial', syncWindowDays: 30 },
    );
    expect(spy).toHaveBeenCalledWith(
      { workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false },
      CONNECTION_ID,
      { idempotencyKey: 'wizard-1', mode: 'initial', syncWindowDays: 30 },
    );
    expect(first.state).toBe('COMPLETED');
    expect(first.connectorId).toBe('pancake-page-token-api');
    expect(first.executionMode).toBe('synthetic');
    expect(first.completeness).toBe('UNKNOWN');
    expect(first.recordsAcquired).toBe(2);
    expect(first.counts?.newlyAdmitted).toBe(2);
    expect(first.idempotentReplay).toBe(false);

    const second = await controller.trigger(
      { authorization: 'Bearer x' },
      CONNECTION_ID,
      { idempotencyKey: 'wizard-1', mode: 'initial', syncWindowDays: 30 },
    );
    expect(second.syncJobId).toBe(first.syncJobId);
    expect(second.idempotentReplay).toBe(true);

    const listed = await controller.listJobs({ authorization: 'Bearer x' }, CONNECTION_ID, '10');
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0].syncJobId).toBe(first.syncJobId);
    expect(listed.latestSuccessful?.syncJobId).toBe(first.syncJobId);
    expect(listed.latestFailed).toBeNull();

    const single = await controller.getJob({ authorization: 'Bearer x' }, first.syncJobId);
    expect(single.syncJobId).toBe(first.syncJobId);
    expect(single.state).toBe('COMPLETED');
    expect(single.counts.pagesProcessed).toBe(1);

    await expect(foreignController.getJob({}, first.syncJobId)).rejects.toMatchObject({
      status: 404,
      response: expect.objectContaining({ code: 'SYNC_JOB_NOT_FOUND' }),
    });
    await expect(foreignController.listJobs({}, CONNECTION_ID)).rejects.toMatchObject({
      status: 404,
      response: expect.objectContaining({ code: 'CONNECTION_NOT_FOUND' }),
    });
  });

  it('accepts resumeFromCheckpoint with continuationCursor & custom_range and returns truncationReason on trigger and replay', async () => {
    const dispatchMock = vi.fn().mockResolvedValue({
      connectorId: 'pancake-page-token-api',
      state: 'PARTIAL',
      recordsAcquired: 150,
      completeness: 'PARTIAL',
      truncated: true,
      truncationReason: 'ACQUISITION_CAP',
      continuationCursor: 'cursor-page-3',
      nextAction: 'Tiếp tục đồng bộ lịch sử từ cursor-page-3.',
    });
    const store = new InMemoryIntegrationSyncJobStore();
    const service = makeService('synthetic', activeConnection, { dispatch: dispatchMock }, store);
    const auth: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false }),
    };
    const controller = new IntegrationSyncController(auth, service);

    await expect(controller.trigger({}, CONNECTION_ID, { resumeFromCheckpoint: 'yes' })).rejects.toMatchObject({ status: 400 });

    const res = await controller.trigger({}, CONNECTION_ID, {
      idempotencyKey: 'resume-1',
      mode: 'manual',
      resumeFromCheckpoint: true,
      continuationCursor: 'cursor-page-2',
      historyMode: 'custom_range',
      sinceDate: '2026-11-01',
      untilDate: '2026-12-20',
    });
    expect(dispatchMock).toHaveBeenCalledWith(
      expect.anything(),
      activeConnection,
      expect.objectContaining({ resumeFromCheckpoint: true, continuationCursor: 'cursor-page-2', sinceDate: '2026-11-01', untilDate: '2026-12-20' }),
    );
    expect(res.state).toBe('PARTIAL');
    expect(res.continuationCursor).toBe('cursor-page-3');
    expect(res.truncationReason).toBe('ACQUISITION_CAP');

    const replay = await controller.trigger({}, CONNECTION_ID, {
      idempotencyKey: 'resume-1',
      mode: 'manual',
      resumeFromCheckpoint: true,
      continuationCursor: 'cursor-page-2',
      historyMode: 'custom_range',
      sinceDate: '2026-11-01',
      untilDate: '2026-12-20',
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.continuationCursor).toBe('cursor-page-3');
    expect(replay.truncationReason).toBe('ACQUISITION_CAP');
  });
});
