import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import {
  emptyDashboardSummaryMetrics,
  type DashboardSummaryReader,
  type DashboardSummaryReaderQuery,
} from '../../ports/dashboard-summary';
import { DashboardSummaryService } from './dashboard-summary.service';

const fixedNow = new Date('2026-12-08T14:30:00.000Z');

function createHarness() {
  const calls: DashboardSummaryReaderQuery[] = [];
  const reader: DashboardSummaryReader = {
    readSummary: vi.fn(async (query: DashboardSummaryReaderQuery) => {
      calls.push(query);
      return {
        ...emptyDashboardSummaryMetrics(),
        leads: {
          total: 3,
          unassigned: 1,
          byStatus: { New: 1, Accepted: 1, Contacting: 1, 'Follow-up': 0, Won: 0, Lost: 0, Unknown: 0 },
        },
        workItems: { open: 2, overdue: 1, dueToday: 1, pendingAcceptance: 1 },
        attention: { openObligations: 1, overdueObligations: 1 },
        integrations: query.scope === 'workspace'
          ? { activeConnections: 2, activeSchedules: 1, degradedSchedules: 1 }
          : { activeConnections: 0, activeSchedules: 0, degradedSchedules: 0 },
        recentLeads: [
          {
            leadId: '00000000-0000-4000-8000-000000000001',
            displayName: 'Nguyen Van A',
            status: 'Accepted' as const,
            updatedAt: '2026-12-08T13:00:00.000Z',
          },
        ],
      };
    }),
  };
  const service = new DashboardSummaryService(reader, () => fixedNow);
  return { service, reader, calls };
}

const adminCtx: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin', role: 'admin', isDemo: false };
const managerCtx: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-mgr', role: 'manager', isDemo: false };
const salesCtx: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-sales-1', role: 'sales', isDemo: false };
const viewerCtx: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-viewer-1', role: 'viewer', isDemo: false };

describe('DashboardSummaryService — RBAC persona scoping, windows, and honest UNKNOWN revenue', () => {
  it('rejects unauthenticated contexts with 401 and forged/demo-escalated contexts with 403', async () => {
    const { service } = createHarness();
    await expect(service.getSummary(null)).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(
      service.getSummary({ workspaceId: 'ws-alpha', userId: 'u-demo-admin', role: 'admin', isDemo: true }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      service.getSummary({ workspaceId: 'ws-alpha', userId: 'u-demo', role: 'viewer', isDemo: true }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      service.getSummary({ workspaceId: '', userId: 'u-admin', role: 'admin', isDemo: false }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('scopes admin/manager workspace-wide and sales/viewer strictly to user scope with correct personaView', async () => {
    const { service, calls } = createHarness();

    const adminSummary = await service.getSummary(adminCtx);
    expect(adminSummary.personaView).toBe('owner_admin');
    expect(adminSummary.classification).toBe('real');
    expect(adminSummary.window).toBe('7d');
    expect(adminSummary.generatedAt).toBe('2026-12-08T14:30:00.000Z');
    expect(adminSummary.revenue).toEqual({
      verifiedRevenue: 'UNKNOWN',
      unknownReason: 'REQUIRES_CORROBORATED_ORDER_PAYMENT_EVIDENCE',
    });
    expect(calls[0]).toMatchObject({
      workspaceId: 'ws-alpha',
      actorId: 'u-admin',
      scope: 'workspace',
      classification: 'real',
      windowStartIso: '2026-12-01T14:30:00.000Z',
      startOfTodayUtcIso: '2026-12-08T00:00:00.000Z',
      endOfTodayUtcIso: '2026-12-09T00:00:00.000Z',
    });

    const mgrSummary = await service.getSummary(managerCtx, { classification: 'synthetic', window: '30d' });
    expect(mgrSummary.personaView).toBe('manager');
    expect(calls[1]).toMatchObject({
      scope: 'workspace',
      classification: 'synthetic',
      windowStartIso: '2026-11-08T14:30:00.000Z',
    });

    const salesSummary = await service.getSummary(salesCtx, { window: 'all' });
    expect(salesSummary.personaView).toBe('sales');
    expect(calls[2]).toMatchObject({
      workspaceId: 'ws-alpha',
      actorId: 'u-sales-1',
      scope: 'user',
      windowStartIso: null,
    });
    expect(salesSummary.integrations).toEqual({ activeConnections: 0, activeSchedules: 0, degradedSchedules: 0 });

    const viewerSummary = await service.getSummary(viewerCtx);
    expect(viewerSummary.personaView).toBe('viewer');
    expect(calls[3]).toMatchObject({ scope: 'user', actorId: 'u-viewer-1' });
  });

  it('allows sandbox demo viewer strictly in user scope on demo: workspace', async () => {
    const { service, calls } = createHarness();
    const demoSummary = await service.getSummary({
      workspaceId: 'demo:sandbox',
      userId: 'demo:viewer',
      role: 'viewer',
      isDemo: true,
    });
    expect(demoSummary.personaView).toBe('viewer');
    expect(calls[0]).toMatchObject({ workspaceId: 'demo:sandbox', scope: 'user' });
  });

  it('rejects invalid classification or window values with 400 INPUT_INVALID', async () => {
    const { service } = createHarness();
    await expect(
      service.getSummary(adminCtx, { classification: 'all' as never }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      service.getSummary(adminCtx, { window: '90d' as never }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });
});
