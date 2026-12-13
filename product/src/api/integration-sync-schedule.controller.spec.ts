import { describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import type { AuthContextResolver } from '../ports/auth';
import { InMemoryIntegrationSyncJobStore } from '../ports/integration-sync';
import { InMemoryIntegrationSyncScheduleStore } from '../ports/integration-sync-schedule';
import type { SourceConnection } from '../ports/source-observation';
import { RecurringSyncWorkerService } from '../application/integration/recurring-sync-worker.service';
import { IntegrationSyncScheduleController } from './integration-sync-schedule.controller';

const CONNECTION_ID = '22222222-2222-4222-8222-222222222222';
const activeConnection: SourceConnection = {
  id: CONNECTION_ID,
  workspaceId: 'ws-prod',
  provider: 'pancake',
  route: 'pancake-page-api',
  pageId: 'page-2001',
  status: 'active',
  health: 'LIVE_READ_ONLY',
};

describe('IntegrationSyncScheduleController', () => {
  const makeService = (conn = activeConnection) =>
    new RecurringSyncWorkerService(
      { connection: vi.fn().mockResolvedValue(conn) },
      { resolveConnectorId: async () => 'pancake-page-token-api', dispatch: async () => null },
      new InMemoryIntegrationSyncJobStore(),
      new InMemoryIntegrationSyncScheduleStore(),
      null,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );

  it('enforces admin-only auth (401 unauth, 403 non-admin, 403 demo) across all schedule routes', async () => {
    const service = makeService();
    const unauth: AuthContextResolver = { resolve: () => null };
    const sales: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-s', role: 'sales', isDemo: false }),
    };
    const demo: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'demo:a', userId: 'u-d', role: 'admin', isDemo: true }),
    };

    for (const [resolver, status] of [[unauth, 401], [sales, 403], [demo, 403]] as const) {
      const ctrl = new IntegrationSyncScheduleController(resolver, service);
      await expect(ctrl.listSchedules({})).rejects.toMatchObject({ status });
      await expect(ctrl.getSchedule({}, CONNECTION_ID)).rejects.toMatchObject({ status });
      await expect(ctrl.upsertSchedule({}, CONNECTION_ID, { connectorId: 'pancake-page-token-api', intervalSeconds: 300 })).rejects.toMatchObject({ status });
      await expect(ctrl.pauseSchedule({}, CONNECTION_ID)).rejects.toMatchObject({ status });
      await expect(ctrl.resumeSchedule({}, CONNECTION_ID)).rejects.toMatchObject({ status });
    }
    expect(HttpException).toBeDefined();
  });

  it('rejects unexpected body fields and out-of-range intervalSeconds with 400 INPUT_INVALID', async () => {
    const admin: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false }),
    };
    const ctrl = new IntegrationSyncScheduleController(admin, makeService());

    await expect(ctrl.upsertSchedule({}, CONNECTION_ID, { connectorId: 'pancake-page-token-api', intervalSeconds: 300, extra: true })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.upsertSchedule({}, CONNECTION_ID, { connectorId: 'pancake-page-token-api', intervalSeconds: 10 })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.upsertSchedule({}, CONNECTION_ID, { connectorId: 'pancake-page-token-api', intervalSeconds: 999999 })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.pauseSchedule({}, CONNECTION_ID, { unknown: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(ctrl.getSchedule({}, 'not-a-uuid')).rejects.toMatchObject({ status: 400 });
  });

  it('creates, reads, pauses, resumes, and lists workspace schedules cleanly', async () => {
    const admin: AuthContextResolver = {
      resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-a', role: 'admin', isDemo: false }),
    };
    const ctrl = new IntegrationSyncScheduleController(admin, makeService());

    await expect(ctrl.getSchedule({}, CONNECTION_ID)).rejects.toMatchObject({
      status: 404,
      response: expect.objectContaining({ code: 'SCHEDULE_NOT_FOUND' }),
    });

    const created = await ctrl.upsertSchedule({}, CONNECTION_ID, {
      intervalSeconds: 300,
      enabled: true,
    });
    expect(created.connectionId).toBe(CONNECTION_ID);
    expect(created.intervalSeconds).toBe(300);
    expect(created.paused).toBe(false);

    const fetched = await ctrl.getSchedule({}, CONNECTION_ID);
    expect(fetched.connectorId).toBe('pancake-page-token-api');

    const paused = await ctrl.pauseSchedule({}, CONNECTION_ID, { reason: 'OPS_CHECK' });
    expect(paused.paused).toBe(true);
    expect(paused.pauseReason).toBe('OPS_CHECK');

    const resumed = await ctrl.resumeSchedule({}, CONNECTION_ID);
    expect(resumed.paused).toBe(false);
    expect(resumed.pauseReason).toBeNull();

    const list = await ctrl.listSchedules({});
    expect(list.workspaceId).toBe('ws-prod');
    expect(list.items).toHaveLength(1);
    expect(list.items[0].connectionId).toBe(CONNECTION_ID);
  });
});
