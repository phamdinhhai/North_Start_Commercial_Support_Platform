import { describe, expect, it, vi } from 'vitest';
import type { DashboardSummaryReaderQuery } from '../../ports/dashboard-summary';
import type { SqlExecutor } from '../postgres/postgres.service';
import { InMemoryDashboardSummaryReader, PgDashboardSummaryReader } from './pg-dashboard-summary.reader';

const sampleQuery: DashboardSummaryReaderQuery = {
  workspaceId: 'ws-alpha',
  actorId: 'u-sales-1',
  scope: 'user',
  classification: 'real',
  windowStartIso: '2026-12-01T00:00:00.000Z',
  nowIso: '2026-12-08T12:00:00.000Z',
  startOfTodayUtcIso: '2026-12-08T00:00:00.000Z',
  endOfTodayUtcIso: '2026-12-09T00:00:00.000Z',
  recentLeadsLimit: 10,
};

describe('PgDashboardSummaryReader & InMemoryDashboardSummaryReader', () => {
  it('InMemoryDashboardSummaryReader returns safe zero-valued metrics without DB', async () => {
    const reader = new InMemoryDashboardSummaryReader();
    const metrics = await reader.readSummary(sampleQuery);
    expect(metrics.leads.total).toBe(0);
    expect(metrics.leads.byStatus).toEqual({
      New: 0,
      Accepted: 0,
      Contacting: 0,
      'Follow-up': 0,
      Won: 0,
      Lost: 0,
      Unknown: 0,
    });
    expect(metrics.recentLeads).toEqual([]);
  });

  it('PgDashboardSummaryReader passes strictly parameterized scope/workspace arguments and normalizes rows', async () => {
    const queryFn = vi.fn().mockResolvedValue({
      rows: [
        {
          leads_total: 4,
          leads_unassigned: 1,
          leads_by_status: { New: 1, Accepted: 2, Won: 1 },
          work_open: 3,
          work_overdue: 1,
          work_due_today: 2,
          work_pending_acceptance: 1,
          attention_open: 2,
          attention_overdue: 1,
          integrations_active_connections: 0,
          integrations_active_schedules: 0,
          integrations_degraded_schedules: 0,
          recent_leads: [
            {
              leadId: '00000000-0000-4000-8000-000000000010',
              displayName: 'Tran Thi B',
              status: 'Accepted',
              updatedAt: '2026-12-08T11:30:00.000Z',
            },
          ],
        },
      ],
    });
    const reader = new PgDashboardSummaryReader({ query: queryFn } as unknown as SqlExecutor, ws => ws === 'ws-alpha');
    const result = await reader.readSummary(sampleQuery);

    expect(queryFn).toHaveBeenCalledTimes(1);
    const [sql, params] = queryFn.mock.calls[0];
    expect(sql).toContain('scoped_leads');
    expect(params).toEqual([
      'ws-alpha',
      false,
      '2026-12-01T00:00:00.000Z',
      'user',
      'u-sales-1',
      '2026-12-08T12:00:00.000Z',
      '2026-12-08T00:00:00.000Z',
      '2026-12-09T00:00:00.000Z',
      10,
    ]);

    expect(sql).toContain('FROM attention_obligation');
    expect(result).toEqual({
      leads: {
        total: 4,
        unassigned: 1,
        byStatus: {
          New: 1,
          Accepted: 2,
          Contacting: 0,
          'Follow-up': 0,
          Won: 1,
          Lost: 0,
          Unknown: 0,
        },
      },
      workItems: { open: 3, overdue: 1, dueToday: 2, pendingAcceptance: 1 },
      attentionAvailable: true,
      attention: { openObligations: 2, overdueObligations: 1 },
      integrations: { activeConnections: 0, activeSchedules: 0, degradedSchedules: 0 },
      recentLeads: [
        {
          leadId: '00000000-0000-4000-8000-000000000010',
          displayName: 'Tran Thi B',
          status: 'Accepted',
          updatedAt: '2026-12-08T11:30:00.000Z',
        },
      ],
    });
  });

  it('never references Attention tables outside the allowed workspace', async () => {
    const queryFn = vi.fn().mockResolvedValue({ rows: [] });
    const reader = new PgDashboardSummaryReader({ query: queryFn } as unknown as SqlExecutor);
    await reader.readSummary({ ...sampleQuery, scope: 'workspace' });
    expect(queryFn.mock.calls[0][0]).not.toContain('FROM attention_obligation');
  });
});
