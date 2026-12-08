import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { DashboardSummaryService } from '../application/dashboard/dashboard-summary.service';
import { OidcAuthModule } from '../infra/auth/oidc-auth.module';
import { InMemoryDashboardSummaryReader } from '../infra/dashboard/pg-dashboard-summary.reader';
import type { AuthContext } from '../ports/auth';
import { DashboardSummaryModule } from '../scripts/dashboard-summary.module';
import { DashboardSummaryController } from './dashboard-summary.controller';

const admin: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin', role: 'admin', isDemo: false };
const sales: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-sales', role: 'sales', isDemo: false };

function createController(ctx: AuthContext | null) {
  const reader = new InMemoryDashboardSummaryReader();
  const service = new DashboardSummaryService(reader, () => new Date('2026-12-08T10:00:00.000Z'));
  return new DashboardSummaryController({ resolve: () => ctx }, service);
}

describe('DashboardSummaryController HTTP boundary', () => {
  it('returns 401 when unauthenticated', async () => {
    const controller = createController(null);
    await expect(controller.summary({}, {})).rejects.toMatchObject({
      status: 401,
      response: { code: 'UNAUTHORIZED' },
    });
  });

  it('rejects forged workspaceId, userId, role, or invalid classification/window params with 400', async () => {
    const controller = createController(sales);
    await expect(controller.summary({}, { workspaceId: 'ws-foreign' })).rejects.toMatchObject({
      status: 400,
      response: { code: 'INPUT_INVALID' },
    });
    await expect(controller.summary({}, { role: 'admin' })).rejects.toMatchObject({
      status: 400,
      response: { code: 'INPUT_INVALID' },
    });
    await expect(controller.summary({}, { classification: 'unknown' })).rejects.toMatchObject({
      status: 400,
      response: { code: 'INPUT_INVALID' },
    });
    await expect(controller.summary({}, { window: '1d' })).rejects.toMatchObject({
      status: 400,
      response: { code: 'INPUT_INVALID' },
    });
  });

  it('masks unexpected internal errors as 503 DASHBOARD_UNAVAILABLE', async () => {
    const failingService = {
      getSummary: vi.fn().mockRejectedValue(new Error('pg connection refused with secret')),
    } as unknown as DashboardSummaryService;
    const controller = new DashboardSummaryController({ resolve: () => admin }, failingService);
    await expect(controller.summary({}, {})).rejects.toMatchObject({
      status: 503,
      response: { code: 'DASHBOARD_UNAVAILABLE' },
    });
  });

  it('returns full dashboard summary shape with DB-less in-memory fallback', async () => {
    const controller = createController(admin);
    const res = await controller.summary({}, { classification: 'real', window: '30d' });
    expect(res).toEqual({
      classification: 'real',
      window: '30d',
      personaView: 'owner_admin',
      generatedAt: '2026-12-08T10:00:00.000Z',
      leads: {
        total: 0,
        unassigned: 0,
        byStatus: {
          New: 0,
          Accepted: 0,
          Contacting: 0,
          'Follow-up': 0,
          Won: 0,
          Lost: 0,
          Unknown: 0,
        },
      },
      workItems: { open: 0, overdue: 0, dueToday: 0, pendingAcceptance: 0 },
      attention: { openObligations: 0, overdueObligations: 0 },
      integrations: { activeConnections: 0, activeSchedules: 0, degradedSchedules: 0 },
      revenue: {
        verifiedRevenue: 'UNKNOWN',
        unknownReason: 'REQUIRES_CORROBORATED_ORDER_PAYMENT_EVIDENCE',
      },
      recentLeads: [],
    });
  });

  it('boots self-contained DashboardSummaryModule in DB-less mode without crashing', async () => {
    const prevStoreMode = process.env.PILOT_STORE_MODE;
    process.env.PILOT_STORE_MODE = 'memory';
    try {
      const moduleRef = await Test.createTestingModule({
        imports: [OidcAuthModule, DashboardSummaryModule],
      }).compile();
      const ctrl = moduleRef.get(DashboardSummaryController);
      expect(ctrl).toBeInstanceOf(DashboardSummaryController);
      await moduleRef.close();
    } finally {
      if (prevStoreMode === undefined) delete process.env.PILOT_STORE_MODE;
      else process.env.PILOT_STORE_MODE = prevStoreMode;
    }
  });
});
