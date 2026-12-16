import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { PilotWorkItemExecutor } from '../../application/automation/pilot-work-item-executor';
import { WorkflowAutomationService } from '../../application/automation/workflow-automation.service';
import { NativeCrmService } from '../../application/crm/native-crm.service';
import { PilotLoopService } from '../../application/pilot/pilot-loop.service';
import { buildBusinessOccurrenceKey } from '../../domain/automation/workflow-governed-action';
import type { LeadId } from '../../domain/lead/lead';
import type { AuthContext } from '../../ports/auth';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import { PostgresService } from '../postgres/postgres.service';
import { RbacService } from '../rbac/rbac.service';
import { PgWorkflowAutomationStore } from './pg-workflow-automation.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('Native CRM Lead -> Authoritative Automation PilotWorkItem PG16 integration (§11)', () => {
  const workspaceId = `wf-crm-auto-${randomUUID()}`;
  const adminCtx: AuthContext = { workspaceId, userId: 'admin-pg-ops', role: 'admin', isDemo: false };
  const managerCtx: AuthContext = { workspaceId, userId: 'mgr-pg-ops', role: 'manager', isDemo: false };
  const salesCtx: AuthContext = { workspaceId, userId: 'sales-pg-ops', role: 'sales', isDemo: false };

  let db: PostgresService;
  let pilotStore: PgPilotStore;
  let pilotLoop: PilotLoopService;
  let crmService: NativeCrmService;
  let autoStore: PgWorkflowAutomationStore;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [workspaceId]);

    pilotStore = new PgPilotStore(db);
    pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const crmStore = new PgNativeCrmStore(db);
    crmService = new NativeCrmService(
      crmStore,
      pilotLoop,
      new RbacService(),
      () => ({ dataClassification: 'real' }),
    );
    autoStore = new PgWorkflowAutomationStore(db);
  }, 45_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('proves all 8 §11 steps against real PostgreSQL for ordinary Native CRM Leads (overdue follow-up + unassigned + handoff/attention leadId)', async () => {
    let nowMs = Date.parse('2026-12-09T06:00:10.000Z');
    const clock = () => new Date(nowMs);
    const overdueAt = '2026-12-09T04:30:00.000Z';

    // (1) Create ordinary Native CRM Lead via NativeCrmService.intakeLead
    const intake = await crmService.intakeLead(salesCtx, {
      intakeMode: 'manual_capture',
      displayName: 'Lê Minh Tuấn',
      sourceChannel: 'hotline',
      phone: '0909111222',
      email: 'minhtuan@example.test',
      utterance: 'Anh cần tư vấn triển khai CRM cho đội 15 sales.',
      createDeal: true,
      expectedValueMinor: 35_000_000,
    });
    const leadId = intake.leadId as LeadId;

    // Seed an overdue internal follow-up WorkItem on this ordinary Native CRM Lead
    const handed = await pilotLoop.handoffToSales(leadId, {
      context: 'Lead doanh nghiệp 15 sales cần gọi tư vấn trong sáng nay',
      proposedAction: 'Gọi tư vấn gói CRM 15 người dùng',
      responsibleParty: 'internal',
      origin: 'explicit-commitment',
      dueAt: overdueAt,
      actor: salesCtx.userId,
      recipientUserId: salesCtx.userId,
    });
    const accepted = await pilotLoop.salesAccept(leadId, {
      actor: salesCtx.userId,
      reason: 'Sales tiếp nhận lịch gọi',
      workId: handed.workItems[0].id,
    });
    const initialWorkCount = accepted.workItems.length;

    // Also create a second Native CRM Lead that is unassigned & older than threshold + an Attention breach + unaccepted handoff
    const unassignedIntake = await crmService.intakeLead(managerCtx, {
      intakeMode: 'manual_capture',
      displayName: 'Phạm Ngọc Lan',
      sourceChannel: 'website',
      phone: '0909333444',
      utterance: 'Chị đăng ký nhận demo phần mềm.',
      createDeal: false,
    });
    const unassignedLeadId = unassignedIntake.leadId as LeadId;
    await db.query(
      `UPDATE lead SET owner_user_id = NULL, created_at = $2::timestamptz, updated_at = $2::timestamptz
        WHERE id = $1::uuid AND workspace_id = $3`,
      [unassignedLeadId, overdueAt, workspaceId],
    );

    // Seed an active breaching attention_obligation bound to leadId for §11 step (7)
    const connectionId = randomUUID();
    const obligationId = randomUUID();
    await db.query(
      `INSERT INTO source_connection (id, workspace_id, provider, route, page_id, status)
       VALUES ($1, $2, 'pancake', 'pancake-synthetic', 'page-pg-ops', 'active')`,
      [connectionId, workspaceId],
    );
    await db.query(
      `INSERT INTO attention_obligation (
         id, workspace_id, connection_id, native_system, page_id, conversation_id, conversation_ref_key,
         scope_kind, lead_scope_key, effective_lead_id, cycle_id, cycle_no, lifecycle_state,
         chronology_status, deadline_status, due_at, is_synthetic
       )
       VALUES (
         $1::uuid, $2, $3::uuid, 'pancake', 'page-pg-ops', 'conv-pg-ops-1', 'pancake:page-pg-ops:conv-pg-ops-1',
         'lead', $4, $5::uuid, $6::uuid, 1, 'BREACHING',
         'ORDERED', 'COMPUTED', $7::timestamptz, true
       )`,
      [obligationId, workspaceId, connectionId, `lead:${leadId}`, leadId, randomUUID(), overdueAt],
    );

    // Seed an unaccepted handoff on leadId to verify evaluateUnacceptedHandoffs returns canonical leadId
    const pendingHandoffId = randomUUID();
    const pendingWorkId = randomUUID();
    await db.query(
      `INSERT INTO handoff (id, lead_id, workspace_id, context, recipient_user_id, created_at)
       VALUES ($1::uuid, $2::uuid, $3, 'Pending second handoff', 'sales-pg-2', $4::timestamptz)`,
      [pendingHandoffId, leadId, workspaceId, overdueAt],
    );
    await db.query(
      `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, due_at, actor, created_at)
       VALUES ($1::uuid, $2::uuid, $3, 'Confirm handoff', 'internal', 'explicit-request', 'proposed', 'absent', NULL, 'sales-pg-2', $4::timestamptz)`,
      [pendingWorkId, leadId, workspaceId, overdueAt],
    );

    // (2) Configure rules and execute scheduled worker tick against real PostgreSQL
    const executor1 = new PilotWorkItemExecutor(pilotStore);
    const worker1 = new WorkflowAutomationService(autoStore, clock, executor1);
    await worker1.updateRules(adminCtx, {
      killSwitchActive: false,
      rules: [
        { ruleKey: 'OVERDUE_WORKITEM_ESCALATION', enabled: true, thresholdMinutes: 30, severity: 'critical' },
        { ruleKey: 'UNASSIGNED_LEAD_ALERT', enabled: true, thresholdMinutes: 30, severity: 'warning' },
        { ruleKey: 'UNACCEPTED_HANDOFF_REMINDER', enabled: true, thresholdMinutes: 30, severity: 'warning' },
        { ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION', enabled: true, thresholdMinutes: 15, severity: 'critical' },
      ],
    });

    const collectedFindings = await autoStore.collectFindings(
      workspaceId,
      (await autoStore.getWorkspaceRules(workspaceId)).rules,
      clock().toISOString(),
    );
    expect(collectedFindings.find((f) => f.ruleKey === 'UNACCEPTED_HANDOFF_REMINDER')?.leadId).toBe(leadId);
    expect(collectedFindings.find((f) => f.ruleKey === 'ATTENTION_SLA_BREACH_ESCALATION')?.leadId).toBe(leadId);
    expect(collectedFindings.find((f) => f.ruleKey === 'UNASSIGNED_LEAD_ALERT')?.leadId).toBe(unassignedLeadId);

    const tick1 = await worker1.runScheduledEvaluationTick([workspaceId], { idempotencyWindowMs: 60_000 });
    expect(tick1).toMatchObject({
      workerTopology: 'single_worker_verified',
      evaluated: 1,
      actionsCreated: 2,
      actionsReplayed: 0,
    });

    // (3) Both overdue & unassigned Native CRM Leads produce authoritative PilotWorkItems (NEVER audit_proposal_only)
    const openActions = await worker1.listActions(managerCtx, { status: 'open' });
    expect(openActions.items).toHaveLength(2);
    const overdueAction = openActions.items.find((a) => a.ruleKey === 'OVERDUE_WORKITEM_ESCALATION')!;
    const unassignedAction = openActions.items.find((a) => a.ruleKey === 'UNASSIGNED_LEAD_ALERT')!;

    expect(overdueAction).toMatchObject({
      leadId,
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemAssignedActor: salesCtx.userId,
      workItemStatus: 'open',
      status: 'open',
    });
    expect(overdueAction.workItemId).toMatch(/^[0-9a-f-]{36}$/i);

    expect(unassignedAction).toMatchObject({
      leadId: unassignedLeadId,
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemAssignedActor: 'system:workflow-automation',
      workItemStatus: 'open',
      status: 'open',
    });
    expect(unassignedAction.workItemId).toMatch(/^[0-9a-f-]{36}$/i);

    // (4) Visible in assigned Sales work queue in PostgreSQL
    const salesQueue = await pilotLoop.queue({
      workspaceId,
      actorId: salesCtx.userId,
      actorRole: 'sales',
      classification: 'real',
    });
    expect(salesQueue.items.some((item) => item.id === overdueAction.workItemId)).toBe(true);

    // (5) Sales completes the authoritative PilotWorkItem with declared evidence
    await pilotLoop.completeWork(leadId, {
      workId: overdueAction.workItemId!,
      actor: salesCtx.userId,
      evidence: 'declared',
      declaration: 'Đã gọi anh Tuấn chốt lịch demo CRM tuần này.',
      confirmed: true,
    });

    // (6) Automation readback marks governed action resolved with completion evidence
    const synced = await worker1.syncCompletedWorkItems(managerCtx);
    expect(synced.syncedCount).toBe(1);
    expect(synced.items[0]).toMatchObject({
      findingId: overdueAction.findingId,
      workItemId: overdueAction.workItemId,
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemStatus: 'completed',
      status: 'resolved',
      resolvedBy: salesCtx.userId,
    });
    expect(synced.items[0].resolutionEvidence).toContain(overdueAction.workItemId!);
    expect(synced.items[0].resolutionEvidence).toContain('Đã gọi anh Tuấn');

    // (7) Verify Pilot audit_record + Automation audit_record + Attention finding in PG
    const pilotHistory = await pilotLoop.auditHistory(leadId);
    expect(pilotHistory.map((h) => h.eventType)).toEqual(
      expect.arrayContaining(['automation_work_item_created', 'work_completed']),
    );
    const auditEvents = await db.query<{ event_type: string }>(
      `SELECT event_type FROM audit_record WHERE workspace_id = $1`,
      [workspaceId],
    );
    expect(auditEvents.rows.map((r) => r.event_type)).toEqual(
      expect.arrayContaining([
        'workflow_automation_evaluated',
        'workflow_automation_action_created',
        'workflow_automation_action_resolved',
        'automation_work_item_created',
        'work_completed',
      ]),
    );

    // (8) Replay & simulated restart (fresh store/executor/service instances) create ZERO duplicate WorkItems
    nowMs = Date.parse('2026-12-09T06:00:30.000Z');
    const freshPilotStore = new PgPilotStore(db);
    const freshAutoStore = new PgWorkflowAutomationStore(db);
    const freshExecutor = new PilotWorkItemExecutor(freshPilotStore);
    const restartedWorker = new WorkflowAutomationService(freshAutoStore, clock, freshExecutor);

    const replayTick = await restartedWorker.runScheduledEvaluationTick([workspaceId], {
      idempotencyWindowMs: 60_000,
    });
    expect(replayTick).toMatchObject({ skippedIdempotent: 1, actionsCreated: 0 });
    await restartedWorker.evaluate(adminCtx, { dryRun: false });

    const workRows = await db.query<{ id: string; status: string }>(
      `SELECT id::text AS id, status FROM pilot_work_item WHERE workspace_id = $1 AND lead_id = $2::uuid`,
      [workspaceId, leadId],
    );
    // initialWorkCount (1 accepted) + 1 pending handoff work + 1 authoritative automation work = initialWorkCount + 2
    expect(workRows.rows).toHaveLength(initialWorkCount + 2);
    expect(workRows.rows.find((r) => r.id === overdueAction.workItemId)?.status).toBe('completed');
    expect((await restartedWorker.listActions(managerCtx)).items).toHaveLength(2);
  });

  it('§4 PG16: deduplicates >50 open governed actions (60 Leads), preserves 2 overdue WorkItems on same Lead, recovers crash interruption, and enforces partial unique index', async () => {
    const wsScale = `wf-scale-${randomUUID().slice(0, 8)}`;
    const scaleAdmin: AuthContext = { workspaceId: wsScale, userId: 'admin-scale', role: 'admin', isDemo: false };
    const scaleSales: AuthContext = { workspaceId: wsScale, userId: 'sales-scale', role: 'sales', isDemo: false };
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1)', [wsScale]);

    let nowMs = Date.parse('2026-12-10T06:00:00.000Z');
    const clock = () => new Date(nowMs);
    const oldAt = '2026-12-10T04:00:00.000Z';

    // Seed 60 unassigned Leads (>50 open actions cap) directly in pilot_loop tables
    const leadIds: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      const created = await pilotLoop.ingestScenario({
        workspaceId: wsScale, displayName: `PG Scale Lead ${i + 1}`, utterance: `Inquiry ${i + 1}`,
        speaker: 'customer', connection: 'manual', externalRecordId: `pg-scale-60-${i}`, isSynthetic: false,
      });
      leadIds.push(created.lead.id);
    }
    await db.query(
      `UPDATE lead SET owner_user_id = NULL, created_at = $2::timestamptz, updated_at = $2::timestamptz
        WHERE workspace_id = $1 AND id = ANY($3::uuid[])`,
      [wsScale, oldAt, leadIds],
    );

    // Seed 1 assigned Lead with TWO independent overdue internal WorkItems
    const dualLead = await pilotLoop.ingestScenario({
      workspaceId: wsScale, ownerUserId: scaleSales.userId, displayName: 'Dual Overdue Lead',
      utterance: 'Need two callbacks', speaker: 'customer', connection: 'manual',
      externalRecordId: 'pg-dual-overdue-1', isSynthetic: false,
    });
    const ow1 = randomUUID();
    const ow2 = randomUUID();
    await db.query(
      `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, due_at, actor, created_at)
       VALUES ($1::uuid, $2::uuid, $3, 'Call 1', 'internal', 'explicit-commitment', 'open', 'absent', $4::timestamptz, $5, $4::timestamptz),
              ($6::uuid, $2::uuid, $3, 'Call 2', 'internal', 'explicit-commitment', 'open', 'absent', $4::timestamptz, $5, $4::timestamptz)`,
      [ow1, dualLead.lead.id, wsScale, oldAt, scaleSales.userId, ow2],
    );

    // Simulate interruption on Lead #60: WorkItem persisted with occurrenceKey BEFORE governed action
    const executor = new PilotWorkItemExecutor(pilotStore);
    const lead60Id = leadIds[59];
    const lead60Occ = buildBusinessOccurrenceKey(wsScale, 'UNASSIGNED_LEAD_ALERT', 'lead', lead60Id);
    const preCreated = await executor.createOrGetWorkItem({
      workspaceId: wsScale, leadId: lead60Id, occurrenceKey: lead60Occ,
      idempotencyKey: `${wsScale}|default:UNASSIGNED_LEAD_ALERT|${lead60Occ}|interrupted`,
      ruleId: 'default:UNASSIGNED_LEAD_ALERT', ruleKey: 'UNASSIGNED_LEAD_ALERT',
      ruleVersion: 'v1', findingId: 'f-interrupted', runId: 'r-interrupted',
      title: `Theo dõi Lead quá hạn chưa phân công (${lead60Id})`,
      summary: 'Interrupted prior tick', recommendedAction: 'Assign sales',
      serviceIdentity: 'system:workflow-automation', createdAtIso: '2026-12-10T05:59:00.000Z',
    });
    expect(preCreated.created).toBe(true);

    const worker = new WorkflowAutomationService(autoStore, clock, executor);
    await worker.updateRules(scaleAdmin, {
      killSwitchActive: false,
      rules: [
        { ruleKey: 'UNASSIGNED_LEAD_ALERT', enabled: true, thresholdMinutes: 30, severity: 'warning' },
        { ruleKey: 'OVERDUE_WORKITEM_ESCALATION', enabled: true, thresholdMinutes: 30, severity: 'critical' },
      ],
    });

    // Tick 1: creates 60 unassigned actions (re-attaching lead60's existing WorkItem!) + 2 distinct overdue escalations
    const tick1 = await worker.runScheduledEvaluationTick([wsScale], { idempotencyWindowMs: 60_000 });
    expect(tick1).toMatchObject({ evaluated: 1, actionsCreated: 62, actionsReplayed: 0 });

    // Verify Lead #60 re-attached its existing WorkItem (zero duplicates) & Lead #55/#60 have occurrence keys
    const lead60Action = await autoStore.findOpenGovernedActionByOccurrenceKey(wsScale, lead60Occ);
    expect(lead60Action?.workItemId).toBe(preCreated.workItemId);
    const lead55Occ = buildBusinessOccurrenceKey(wsScale, 'UNASSIGNED_LEAD_ALERT', 'lead', leadIds[54]);
    expect((await autoStore.findOpenGovernedActionByOccurrenceKey(wsScale, lead55Occ))?.leadId).toBe(leadIds[54]);

    // Tick 2 (+60s rolling window): ALL 62 actions replay with ZERO new WorkItems!
    nowMs += 60_000;
    const tick2 = await worker.runScheduledEvaluationTick([wsScale], { idempotencyWindowMs: 60_000 });
    expect(tick2).toMatchObject({ evaluated: 1, actionsCreated: 0, actionsReplayed: 62 });

    const autoItemsRes = await db.query<{ lead_id: string; automation_occurrence_key: string | null }>(
      `SELECT lead_id::text, automation_occurrence_key FROM pilot_work_item
        WHERE workspace_id = $1 AND origin = 'policy-sla'`,
      [wsScale],
    );
    expect(autoItemsRes.rows).toHaveLength(62);
    expect(autoItemsRes.rows.filter((r) => r.lead_id === dualLead.lead.id)).toHaveLength(2);
    expect(autoItemsRes.rows.filter((r) => r.lead_id === lead60Id)).toHaveLength(1);
    expect(autoItemsRes.rows.every((r) => r.automation_occurrence_key?.startsWith(`occ:${wsScale}:`))).toBe(true);

    // Direct concurrent duplicate active insert violates idx_pilot_work_item_active_occurrence (23505)
    await expect(
      db.query(
        `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, actor, automation_occurrence_key)
         VALUES ($1::uuid, $2::uuid, $3, 'Dup', 'internal', 'policy-sla', 'open', 'absent', 'system:workflow-automation', $4)`,
        [randomUUID(), lead60Id, wsScale, lead60Occ],
      ),
    ).rejects.toMatchObject({ code: '23505', constraint: 'idx_pilot_work_item_active_occurrence' });

    // Completing one overdue escalation allows legitimate recurrence in a later window while the other stays deduped
    const occOw1 = buildBusinessOccurrenceKey(wsScale, 'OVERDUE_WORKITEM_ESCALATION', 'work_item', ow1);
    const actOw1 = (await autoStore.findOpenGovernedActionByOccurrenceKey(wsScale, occOw1))!;
    await pilotLoop.completeWork(dualLead.lead.id, {
      workId: actOw1.workItemId!, actor: scaleSales.userId, evidence: 'declared',
      declaration: 'Đã gọi nhưng cần theo dõi lại', confirmed: true,
    });
    nowMs += 60_000;
    const tick3 = await worker.runScheduledEvaluationTick([wsScale], { idempotencyWindowMs: 60_000 });
    expect(tick3).toMatchObject({ evaluated: 1, actionsCreated: 1, actionsReplayed: 61 });

    // AUT-01 (GR02-G-03 / Migration 067): Indexed state table replaces unbounded audit_record scans & blocks DELETE/TRUNCATE
    const stateCount = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM workflow_governed_action_state WHERE workspace_id = $1`,
      [wsScale],
    );
    expect(Number(stateCount.rows[0].count)).toBe(63);
    const foundByFinding = await autoStore.findGovernedActionByFindingId(wsScale, actOw1.findingId);
    expect(foundByFinding?.findingId).toBe(actOw1.findingId);
    expect(foundByFinding?.status).toBe('resolved');
    const explainRes = await db.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN SELECT workspace_id, finding_id FROM workflow_governed_action_state
        WHERE workspace_id = $1 AND status = 'open' ORDER BY created_at DESC, action_id DESC LIMIT 50`,
      [wsScale],
    );
    const planText = explainRes.rows.map((r) => r['QUERY PLAN']).join('\n');
    expect(planText).not.toContain('audit_record');
    await expect(
      db.query('DELETE FROM workflow_governed_action_state WHERE workspace_id = $1', [wsScale]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      db.query('TRUNCATE TABLE workflow_governed_action_state'),
    ).rejects.toMatchObject({ code: '23001' });
  }, 60_000);
});
