import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { DashboardSummaryService } from '../../application/dashboard/dashboard-summary.service';
import type { AuthContext } from '../../ports/auth';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgDashboardSummaryReader } from './pg-dashboard-summary.reader';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('DashboardSummary PostgreSQL integration — role-scoped RBAC & classification isolation', () => {
  let db: PostgresService;
  let service: DashboardSummaryService;

  const now = new Date('2026-12-08T12:00:00.000Z');
  const wsA = `dash-a-${randomUUID()}`;
  const wsB = `dash-b-${randomUUID()}`;

  const adminA: AuthContext = { workspaceId: wsA, userId: 'u-admin-a', role: 'admin', isDemo: false };
  const managerA: AuthContext = { workspaceId: wsA, userId: 'u-mgr-a', role: 'manager', isDemo: false };
  const repA: AuthContext = { workspaceId: wsA, userId: 'u-rep-a', role: 'sales', isDemo: false };
  const repB: AuthContext = { workspaceId: wsA, userId: 'u-rep-b', role: 'sales', isDemo: false };
  const viewerA: AuthContext = { workspaceId: wsA, userId: 'u-rep-a', role: 'viewer', isDemo: false };
  const adminB: AuthContext = { workspaceId: wsB, userId: 'u-admin-b', role: 'admin', isDemo: false };

  const leadRepAOwned = randomUUID();
  const leadRepBOwned = randomUUID();
  const leadHandoffToRepA = randomUUID();
  const leadUnassignedOther = randomUUID();
  const leadSynthetic = randomUUID();
  const leadOldReal = randomUUID();
  const leadWsB = randomUUID();

  async function insertLead(params: {
    id: string;
    workspaceId: string;
    displayName: string;
    status: string;
    ownerUserId: string | null;
    isSynthetic: boolean;
    updatedAt: string;
  }) {
    const envId = randomUUID();
    await db.query(
      `INSERT INTO commercial_envelope (
         id, workspace_id, connection, external_record_id, external_event_type,
         source_captured_at, raw_payload, raw_payload_hash, is_synthetic
       ) VALUES ($1, $2, 'manual', $3, 'lead.created', $4::timestamptz, '{}'::jsonb, 'hash', $5)`,
      [envId, params.workspaceId, `ext-${params.id}`, params.updatedAt, params.isSynthetic],
    );
    await db.query(
      `INSERT INTO lead (
         id, workspace_id, display_name, status, owner_user_id, source_envelope_id, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz)`,
      [params.id, params.workspaceId, params.displayName, params.status, params.ownerUserId, envId, params.updatedAt],
    );
  }

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1, $1), ($2, $2)', [wsA, wsB]);

    // Real leads inside 7d window in wsA
    await insertLead({
      id: leadRepAOwned, workspaceId: wsA, displayName: 'Rep A Lead',
      status: 'Contacting', ownerUserId: 'u-rep-a', isSynthetic: false, updatedAt: '2026-12-08T10:00:00.000Z',
    });
    await insertLead({
      id: leadRepBOwned, workspaceId: wsA, displayName: 'Rep B Private Lead',
      status: 'Accepted', ownerUserId: 'u-rep-b', isSynthetic: false, updatedAt: '2026-12-08T09:00:00.000Z',
    });
    await insertLead({
      id: leadHandoffToRepA, workspaceId: wsA, displayName: 'Handoff For Rep A',
      status: 'New', ownerUserId: null, isSynthetic: false, updatedAt: '2026-12-08T11:00:00.000Z',
    });
    await insertLead({
      id: leadUnassignedOther, workspaceId: wsA, displayName: 'Unassigned Pool Lead',
      status: 'New', ownerUserId: null, isSynthetic: false, updatedAt: '2026-12-08T08:00:00.000Z',
    });
    // Old real lead (outside 7d, inside all)
    await insertLead({
      id: leadOldReal, workspaceId: wsA, displayName: 'Old Real Lead',
      status: 'Won', ownerUserId: 'u-rep-a', isSynthetic: false, updatedAt: '2026-10-01T08:00:00.000Z',
    });
    // Synthetic lead in wsA
    await insertLead({
      id: leadSynthetic, workspaceId: wsA, displayName: 'Synthetic Demo Lead',
      status: 'New', ownerUserId: 'u-rep-a', isSynthetic: true, updatedAt: '2026-12-08T11:30:00.000Z',
    });
    // Foreign workspace wsB lead
    await insertLead({
      id: leadWsB, workspaceId: wsB, displayName: 'Foreign Workspace Lead',
      status: 'New', ownerUserId: 'u-rep-a', isSynthetic: false, updatedAt: '2026-12-08T11:45:00.000Z',
    });

    // Handoff + proposed work item for Rep A on leadHandoffToRepA
    await db.query(
      `INSERT INTO handoff (id, lead_id, workspace_id, context, recipient_user_id, created_at)
       VALUES ($1, $2, $3, 'Warm IELTS inquiry', 'u-rep-a', '2026-12-08T11:00:00.000Z')`,
      [randomUUID(), leadHandoffToRepA, wsA],
    );
    await db.query(
      `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, due_at, actor)
       VALUES ($1, $2, $3, 'Accept handoff', 'internal', 'explicit-request', 'proposed', 'absent', '2026-12-08T15:00:00.000Z', 'u-rep-a')`,
      [randomUUID(), leadHandoffToRepA, wsA],
    );

    // Rep A overdue work item + superseded older work item (must NOT double count)
    const oldWorkId = randomUUID();
    await db.query(
      `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, due_at, actor)
       VALUES ($1, $2, $3, 'Initial call', 'internal', 'explicit-commitment', 'rescheduled', 'absent', '2026-12-07T09:00:00.000Z', 'u-rep-a')`,
      [oldWorkId, leadRepAOwned, wsA],
    );
    await db.query(
      `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, due_at, supersedes_work_id, actor)
       VALUES ($1, $2, $3, 'Follow up call', 'internal', 'explicit-commitment', 'open', 'absent', '2026-12-08T09:00:00.000Z', $4, 'u-rep-a')`,
      [randomUUID(), leadRepAOwned, wsA, oldWorkId],
    );

    // Rep B open work item (must be invisible to Rep A)
    await db.query(
      `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, due_at, actor)
       VALUES ($1, $2, $3, 'Rep B call', 'internal', 'explicit-commitment', 'open', 'absent', '2026-12-08T16:00:00.000Z', 'u-rep-b')`,
      [randomUUID(), leadRepBOwned, wsA],
    );

    // Multiple current outcomes on one lead count as one exception.
    await db.query(
      `INSERT INTO outcome (lead_id, workspace_id, value, acquisition_mode, assertion_status, actor)
       VALUES ($1, $2, 'Unknown', 'claimed', 'claimed', 'u-rep-a'),
              ($1, $2, 'Unknown', 'claimed', 'claimed', 'u-rep-a')`,
      [leadRepAOwned, wsA],
    );

    // Live real connection + active schedule & degraded schedule in wsA
    const liveConn1 = randomUUID();
    const liveConn2 = randomUUID();
    const synthConn = randomUUID();
    await db.query(
      `INSERT INTO source_connection (id, workspace_id, provider, route, page_id, status)
       VALUES ($1, $4, 'pancake', 'pancake-page-api', 'p1', 'active'),
              ($2, $4, 'hubspot', 'hubspot-private-app', 'h1', 'active'),
              ($3, $4, 'pancake', 'pancake-synthetic', 'p-syn', 'active')`,
      [liveConn1, liveConn2, synthConn, wsA],
    );
    await db.query(
      `INSERT INTO integration_sync_schedule (workspace_id, connection_id, connector_id, interval_seconds, enabled, paused, consecutive_failures, next_run_at, managed_actor_id)
       VALUES ($1, $2, 'pancake-page-token', 300, true, false, 0, '2026-12-08T12:05:00.000Z', 'u-admin-a'),
              ($1, $3, 'hubspot-private-app', 300, true, true, 3, '2026-12-08T13:00:00.000Z', 'u-admin-a')`,
      [wsA, liveConn1, liveConn2],
    );

    // Attention obligations: one breaching on Rep A's lead, one open on Rep B's lead, one unlinked
    await db.query(
      `INSERT INTO attention_obligation (
         id, workspace_id, connection_id, native_system, page_id, conversation_id, conversation_ref_key,
         scope_kind, lead_scope_key, effective_lead_id, cycle_id, cycle_no, lifecycle_state,
         chronology_status, deadline_status, due_at, is_synthetic, created_at, updated_at
       ) VALUES
         ($1, $4, $5, 'pancake', 'p1', 'c-a', 'pancake:p1:c-a', 'lead', $6, $7, $8, 1, 'BREACHING', 'ORDERED', 'COMPUTED', '2026-12-08T11:00:00.000Z', false, '2026-12-08T10:00:00.000Z', '2026-12-08T11:00:00.000Z'),
         ($2, $4, $5, 'pancake', 'p1', 'c-b', 'pancake:p1:c-b', 'lead', $9, $10, $11, 1, 'OPEN_SCHEDULED', 'ORDERED', 'COMPUTED', '2026-12-08T18:00:00.000Z', false, '2026-12-08T10:00:00.000Z', '2026-12-08T10:00:00.000Z'),
         ($3, $4, $5, 'pancake', 'p1', 'c-u', 'pancake:p1:c-u', 'unlinked_conversation', 'unlinked:conversation', NULL, $12, 1, 'OPEN_UNSCHEDULED', 'ORDERED', 'RECONCILIATION_REQUIRED', NULL, false, '2026-12-08T10:00:00.000Z', '2026-12-08T10:00:00.000Z')`,
      [
        randomUUID(), randomUUID(), randomUUID(), wsA, liveConn1,
        `lead:${leadRepAOwned}`, leadRepAOwned, randomUUID(),
        `lead:${leadRepBOwned}`, leadRepBOwned, randomUUID(),
        randomUUID(),
      ],
    );

    service = new DashboardSummaryService(new PgDashboardSummaryReader(db, workspaceId => workspaceId === wsA), () => now);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('aggregates workspace-wide metrics for admin/manager without cross-workspace or synthetic leakage', async () => {
    const adminRes = await service.getSummary(adminA, { classification: 'real', window: '7d' });
    expect(adminRes.leadTrend?.at(-1)).toEqual({ date: '2026-12-08', count: 4 });
    expect(adminRes.personaView).toBe('owner_admin');
    expect(adminRes.leads).toEqual({
      total: 4,
      unassigned: 2,
      byStatus: { New: 2, Accepted: 1, Contacting: 1, 'Follow-up': 0, Won: 0, Lost: 0, Unknown: 0 },
    });
    expect(adminRes.workItems).toEqual({ open: 3, overdue: 1, dueToday: 3, pendingAcceptance: 1 });
    expect(adminRes.attention).toEqual({ openObligations: 3, overdueObligations: 1 });
    expect(adminRes.managerCockpit).toEqual({
      unassignedLeads: 2,
      pendingAcceptances: 1,
      overdueWork: 1,
      outcomesWithOpenWork: 1,
      incompleteContext: 3,
      overdueAttention: 1,
      attentionReconciliation: 1,
      degradedSchedules: 1,
    });
    expect(adminRes.integrations).toEqual({ activeConnections: 2, activeSchedules: 1, degradedSchedules: 1 });
    expect(adminRes.revenue).toEqual({
      verifiedRevenue: 'UNKNOWN',
      unknownReason: 'REQUIRES_CORROBORATED_ORDER_PAYMENT_EVIDENCE',
    });
    const gatedOut = await service.getSummary(adminB, { classification: 'real', window: '7d' });
    expect(gatedOut.attentionAvailable).toBe(false);
    expect(gatedOut.managerCockpit?.overdueAttention).toBeNull();
    expect(gatedOut.managerCockpit?.attentionReconciliation).toBeNull();
    expect(adminRes.recentLeads.map((l) => l.leadId)).not.toContain(leadWsB);
    expect(adminRes.recentLeads.map((l) => l.leadId)).not.toContain(leadSynthetic);

    // Manager matches workspace-wide totals with personaView='manager'
    const mgrAll = await service.getSummary(managerA, { classification: 'real', window: 'all' });
    expect(mgrAll.personaView).toBe('manager');
    expect(mgrAll.leads.total).toBe(5);
    expect(mgrAll.leads.byStatus.Won).toBe(1);

    // Synthetic classification isolates synthetic leads & connections only
    const synthRes = await service.getSummary(adminA, { classification: 'synthetic', window: '7d' });
    expect(synthRes.leads.total).toBe(1);
    expect(synthRes.integrations.activeConnections).toBe(1);

    // Workspace B sees ONLY its own 1 lead
    const wsBRes = await service.getSummary(adminB, { classification: 'real', window: '7d' });
    expect(wsBRes.leads.total).toBe(1);
    expect(wsBRes.recentLeads[0].leadId).toBe(leadWsB);
  });

  it('enforces strict I-09 rep scoping for sales and viewer with zero cross-rep leakage', async () => {
    const repARes = await service.getSummary(repA, { classification: 'real', window: '7d' });
    expect(repARes.leadTrend?.at(-1)).toEqual({ date: '2026-12-08', count: 2 });
    expect(repARes.personaView).toBe('sales');
    expect(repARes.managerCockpit).toBeUndefined();
    // Rep A sees ONLY owned leadRepAOwned + active handoff/work leadHandoffToRepA (NOT Rep B or Unassigned Pool)
    expect(repARes.leads.total).toBe(2);
    expect(repARes.leads.unassigned).toBe(1);
    expect(repARes.recentLeads.map((l) => l.leadId)).toEqual([leadHandoffToRepA, leadRepAOwned]);
    expect(repARes.workItems).toEqual({ open: 2, overdue: 1, dueToday: 2, pendingAcceptance: 1 });
    // Rep A sees ONLY lead-scoped obligation on Rep A's lead (NOT Rep B's or unlinked conversation)
    expect(repARes.attention).toEqual({ openObligations: 1, overdueObligations: 1 });
    expect(repARes.integrations).toEqual({ activeConnections: 0, activeSchedules: 0, degradedSchedules: 0 });

    // Rep B sees ONLY leadRepBOwned (1 lead, 1 open work, 1 open attention obligation)
    const repBRes = await service.getSummary(repB, { classification: 'real', window: '7d' });
    expect(repBRes.leads.total).toBe(1);
    expect(repBRes.recentLeads.map((l) => l.leadId)).toEqual([leadRepBOwned]);
    expect(repBRes.workItems).toEqual({ open: 1, overdue: 0, dueToday: 1, pendingAcceptance: 0 });
    expect(repBRes.attention).toEqual({ openObligations: 1, overdueObligations: 0 });

    // Viewer matches user-scoped visibility with personaView='viewer'
    const viewerRes = await service.getSummary(viewerA, { classification: 'real', window: '7d' });
    expect(viewerRes.personaView).toBe('viewer');
    expect(viewerRes.leads.total).toBe(2);
  });
});
