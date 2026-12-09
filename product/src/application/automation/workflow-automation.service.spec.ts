import { describe, expect, it, vi } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import {
  buildFindingDedupKey,
  type WorkflowFindingDraft,
} from '../../domain/automation/workflow-automation';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryWorkflowAutomationStore } from '../../infra/automation/in-memory-workflow-automation.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import type { AuthContext } from '../../ports/auth';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { PilotWorkItemExecutor } from './pilot-work-item-executor';
import {
  WORKFLOW_AUTOMATION_SERVICE_USER_ID,
  WorkflowAutomationService,
} from './workflow-automation.service';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'admin-a', role: 'admin', isDemo: false };
const manager: AuthContext = { workspaceId: 'ws-a', userId: 'mgr-a', role: 'manager', isDemo: false };
const sales: AuthContext = { workspaceId: 'ws-a', userId: 'sales-a', role: 'sales', isDemo: false };
const viewer: AuthContext = { workspaceId: 'ws-a', userId: 'viewer-a', role: 'viewer', isDemo: false };
const demoAdmin: AuthContext = { workspaceId: 'ws-a', userId: 'demo-a', role: 'admin', isDemo: true };
const foreignAdmin: AuthContext = { workspaceId: 'ws-b', userId: 'admin-b', role: 'admin', isDemo: false };

function makeSampleFindings(workspaceId: string): WorkflowFindingDraft[] {
  return [
    {
      ruleKey: 'UNASSIGNED_LEAD_ALERT',
      targetEntityType: 'lead',
      targetEntityId: `${workspaceId}-lead-1`,
      dedupKey: buildFindingDedupKey('UNASSIGNED_LEAD_ALERT', 'lead', `${workspaceId}-lead-1`),
      severity: 'warning',
      summary: 'Lead chưa phân công quá 30 phút.',
      recommendedAction: 'Tạo đề xuất phân công Sales.',
    },
  ];
}

describe('WorkflowAutomationService (NCB-WF-01)', () => {
  it('enforces admin/manager RBAC and denies sales, viewer, demo, and unauthenticated callers', async () => {
    const store = new InMemoryWorkflowAutomationStore();
    const service = new WorkflowAutomationService(store);

    await expect(service.getRules(null)).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(service.getRules(sales)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.getRules(viewer)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.getRules(demoAdmin)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.evaluate(sales, { dryRun: true })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    const rules = await service.getRules(manager);
    expect(rules.workspaceId).toBe('ws-a');
    expect(rules.killSwitchActive).toBe(false);
    expect(rules.rules).toHaveLength(5);
  });

  it('validates rule updates strictly and records audit trail', async () => {
    const clock = () => new Date('2026-12-08T03:00:00.000Z');
    const store = new InMemoryWorkflowAutomationStore(() => [], clock);
    const service = new WorkflowAutomationService(store, clock);

    await expect(service.updateRules(admin, {})).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      service.updateRules(admin, { workspaceId: 'ws-b', killSwitchActive: true }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      service.updateRules(admin, {
        rules: [{ ruleKey: 'CUSTOM_DSL_RULE', enabled: true, thresholdMinutes: 10, severity: 'warning' }],
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      service.updateRules(admin, {
        rules: [{ ruleKey: 'UNASSIGNED_LEAD_ALERT', enabled: true, thresholdMinutes: 0, severity: 'warning' }],
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });

    const updated = await service.updateRules(manager, {
      killSwitchActive: false,
      rules: [
        {
          ruleKey: 'UNASSIGNED_LEAD_ALERT',
          enabled: true,
          thresholdMinutes: 15,
          severity: 'critical',
        },
      ],
    });

    expect(updated.updatedBy).toBe('mgr-a');
    const rule = updated.rules.find((r) => r.ruleKey === 'UNASSIGNED_LEAD_ALERT');
    expect(rule).toMatchObject({ enabled: true, thresholdMinutes: 15, severity: 'critical', isCustomized: true });
    expect(store.listAudits('ws-a')).toHaveLength(1);
    expect(store.listAudits('ws-a')[0].eventType).toBe('workflow_automation_rules_updated');
    expect(store.listAudits('ws-b')).toHaveLength(0);
  });

  it('supports dryRun preview without persistence, live persistence, and workspace isolation', async () => {
    const evaluator = vi.fn((workspaceId: string) => makeSampleFindings(workspaceId));
    const store = new InMemoryWorkflowAutomationStore(evaluator);
    const service = new WorkflowAutomationService(store, () => new Date('2026-12-08T04:00:00.000Z'));

    const dryResult = await service.evaluate(admin, { dryRun: true });
    expect(dryResult.dryRun).toBe(true);
    expect(dryResult.killSwitchActive).toBe(false);
    expect(dryResult.evaluatedRules).toBe(5);
    expect(dryResult.findings).toHaveLength(1);
    expect((await service.listRuns(admin)).items).toHaveLength(0);

    const liveResult = await service.evaluate(manager, { dryRun: false });
    expect(liveResult.dryRun).toBe(false);
    expect(liveResult.findingsCount).toBe(1);
    expect(liveResult.findings[0].targetEntityId).toBe('ws-a-lead-1');

    const runsA = await service.listRuns(admin, { limit: 10 });
    expect(runsA.items).toHaveLength(1);
    expect(runsA.items[0].runId).toBe(liveResult.runId);

    const runsB = await service.listRuns(foreignAdmin, { limit: 10 });
    expect(runsB.items).toHaveLength(0);
  });

  it('halts evaluation immediately when killSwitchActive is true', async () => {
    const evaluator = vi.fn((workspaceId: string) => makeSampleFindings(workspaceId));
    const store = new InMemoryWorkflowAutomationStore(evaluator);
    const service = new WorkflowAutomationService(store);

    await service.updateRules(admin, { killSwitchActive: true });

    const dry = await service.evaluate(admin, { dryRun: true });
    expect(dry).toMatchObject({
      dryRun: true,
      killSwitchActive: true,
      evaluatedRules: 0,
      findingsCount: 0,
      findings: [],
    });

    const live = await service.evaluate(admin, { dryRun: false });
    expect(live).toMatchObject({
      dryRun: false,
      killSwitchActive: true,
      evaluatedRules: 0,
      findingsCount: 0,
      findings: [],
    });
    expect(evaluator).not.toHaveBeenCalled();

    const runs = await service.listRuns(admin);
    expect(runs.items).toHaveLength(1);
    expect(runs.items[0].killSwitchActive).toBe(true);
  });

  it('runs scheduled worker tick across workspaces with kill-switch skip and per-workspace error isolation (GR06-F07)', async () => {
    const evaluator = vi.fn((workspaceId: string) => {
      if (workspaceId === 'ws-broken') {
        throw new Error('DB timeout');
      }
      return makeSampleFindings(workspaceId);
    });
    const store = new InMemoryWorkflowAutomationStore(evaluator);
    const service = new WorkflowAutomationService(store, () => new Date('2026-12-08T06:00:00.000Z'));

    // Activate kill switch on ws-paused
    await service.updateRules(
      { workspaceId: 'ws-paused', userId: 'admin-paused', role: 'admin', isDemo: false },
      { killSwitchActive: true },
    );

    const summary = await service.runScheduledEvaluationTick(
      ['ws-a', 'ws-paused', 'ws-broken', 'ws-a', '   '],
      'system:sync-worker:w1',
    );

    expect(summary.totalWorkspaces).toBe(3);
    expect(summary.evaluated).toBe(1);
    expect(summary.skippedKillSwitch).toBe(1);
    expect(summary.failed).toBe(1);

    const byWs = Object.fromEntries(summary.results.map((r) => [r.workspaceId, r]));
    expect(byWs['ws-a']).toMatchObject({
      status: 'evaluated',
      evaluatedRules: 5,
      findingsCount: 1,
      errorCode: null,
    });
    expect(byWs['ws-paused']).toMatchObject({
      status: 'skipped_kill_switch',
      evaluatedRules: 0,
      findingsCount: 0,
      errorCode: null,
    });
    expect(byWs['ws-broken']).toMatchObject({
      status: 'failed',
      runId: null,
      errorCode: 'AUTOMATION_UNAVAILABLE',
    });

    const runsA = await service.listRuns(admin);
    expect(runsA.items).toHaveLength(1);
    expect(runsA.items[0].triggeredBy).toBe('system:sync-worker:w1');
    expect(runsA.items[0].dryRun).toBe(false);
  });

  it('discovers active workspaces server-authoritatively when workspaceIds is unset and uses capability-scoped service identity (W8-F2)', async () => {
    const clock = () => new Date('2026-12-08T07:00:00.000Z');
    const evaluator = vi.fn((workspaceId: string) => makeSampleFindings(workspaceId));
    const store = new InMemoryWorkflowAutomationStore(evaluator, clock);
    const service = new WorkflowAutomationService(store, clock);

    // ws-a: active (customized rule enabled)
    await service.updateRules(admin, {
      killSwitchActive: false,
      rules: [{ ruleKey: 'UNASSIGNED_LEAD_ALERT', enabled: true, thresholdMinutes: 20, severity: 'warning' }],
    });
    // ws-b: killSwitchActive -> must NOT be discovered as active
    await service.updateRules(foreignAdmin, { killSwitchActive: true });
    // ws-c: all 5 rules explicitly disabled -> must NOT be discovered as active
    await service.updateRules(
      { workspaceId: 'ws-c', userId: 'admin-c', role: 'admin', isDemo: false },
      {
        killSwitchActive: false,
        rules: [
          { ruleKey: 'UNASSIGNED_LEAD_ALERT', enabled: false, thresholdMinutes: 30, severity: 'warning' },
          { ruleKey: 'UNACCEPTED_HANDOFF_REMINDER', enabled: false, thresholdMinutes: 30, severity: 'warning' },
          { ruleKey: 'OVERDUE_WORKITEM_ESCALATION', enabled: false, thresholdMinutes: 30, severity: 'warning' },
          { ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION', enabled: false, thresholdMinutes: 30, severity: 'warning' },
          { ruleKey: 'SYNC_SCHEDULE_DEGRADED_ALERT', enabled: false, thresholdMinutes: 30, severity: 'warning' },
        ],
      },
    );

    const discovered = await store.listWorkspacesWithActiveRules();
    expect(discovered).toEqual(['ws-a']);

    // Omit workspaceIds & actor -> server-authoritative discovery + default system:workflow-automation identity
    const summary = await service.runScheduledEvaluationTick();
    expect(summary.discoveryMode).toBe('server_authoritative');
    expect(summary.actorId).toBe(WORKFLOW_AUTOMATION_SERVICE_USER_ID);
    expect(summary.totalWorkspaces).toBe(1);
    expect(summary.evaluated).toBe(1);
    expect(summary.skippedKillSwitch).toBe(0);
    expect(summary.skippedIdempotent).toBe(0);
    expect(summary.failed).toBe(0);

    const runsA = await service.listRuns(admin);
    expect(runsA.items).toHaveLength(1);
    expect(runsA.items[0].triggeredBy).toBe('system:workflow-automation');
    expect(runsA.items[0].findingsCount).toBe(1);

    // Non-system actor spoof attempt must fall back to capability-scoped service identity
    const nextClock = () => new Date('2026-12-08T07:05:00.000Z');
    const svc2 = new WorkflowAutomationService(store, nextClock);
    const spoofed = await svc2.runScheduledEvaluationTick(undefined, 'human-admin-spoof');
    expect(spoofed.actorId).toBe(WORKFLOW_AUTOMATION_SERVICE_USER_ID);
  });

  it('protects against kill-switch activation mid-tick without persisting collected findings (W8-F2)', async () => {
    const clock = () => new Date('2026-12-08T08:00:00.000Z');
    let serviceRef: WorkflowAutomationService | null = null;

    const store = new InMemoryWorkflowAutomationStore(async (workspaceId) => {
      // Simulate operator flipping killSwitchActive=true while rule evaluation is in flight!
      if (workspaceId === 'ws-a' && serviceRef) {
        await serviceRef.updateRules(admin, { killSwitchActive: true });
      }
      return makeSampleFindings(workspaceId);
    }, clock);
    const service = new WorkflowAutomationService(store, clock);
    serviceRef = service;

    await service.updateRules(admin, { killSwitchActive: false });
    const summary = await service.runScheduledEvaluationTick();

    expect(summary.evaluated).toBe(0);
    expect(summary.skippedKillSwitch).toBe(1);
    expect(summary.results[0]).toMatchObject({
      workspaceId: 'ws-a',
      status: 'skipped_kill_switch',
      evaluatedRules: 0,
      findingsCount: 0,
      errorCode: null,
    });

    const runs = await service.listRuns(admin);
    expect(runs.items).toHaveLength(1);
    expect(runs.items[0].killSwitchActive).toBe(true);
    expect(runs.items[0].findingsCount).toBe(0);
    expect(runs.items[0].findings).toEqual([]);
  });

  it('enforces per-window duplicate-tick idempotency across repeated and concurrent ticks (W8-F2)', async () => {
    let nowMs = Date.parse('2026-12-08T09:00:10.000Z');
    const clock = () => new Date(nowMs);
    const evaluator = vi.fn(async (workspaceId: string) => {
      await Promise.resolve();
      return makeSampleFindings(workspaceId);
    });
    const store = new InMemoryWorkflowAutomationStore(evaluator, clock);
    const service = new WorkflowAutomationService(store, clock);

    await service.updateRules(admin, { killSwitchActive: false });

    // 1. Concurrent duplicate ticks in the same 60s window: only ONE evaluates
    const [concurrent1, concurrent2] = await Promise.all([
      service.runScheduledEvaluationTick(undefined, { idempotencyWindowMs: 60_000 }),
      service.runScheduledEvaluationTick(undefined, { idempotencyWindowMs: 60_000 }),
    ]);
    expect(concurrent1.evaluated + concurrent2.evaluated).toBe(1);
    expect(concurrent1.skippedIdempotent + concurrent2.skippedIdempotent).toBe(1);
    expect(evaluator).toHaveBeenCalledTimes(1);

    // 2. Sequential duplicate tick 20s later (still inside same 09:00 window): skipped idempotently
    nowMs = Date.parse('2026-12-08T09:00:30.000Z');
    const dup = await service.runScheduledEvaluationTick(undefined, { idempotencyWindowMs: 60_000 });
    expect(dup.evaluated).toBe(0);
    expect(dup.skippedIdempotent).toBe(1);
    expect(dup.results[0].status).toBe('skipped_idempotent');
    expect(evaluator).toHaveBeenCalledTimes(1);
    expect((await service.listRuns(admin)).items).toHaveLength(1);

    // 3. Advance clock into next 60s window (09:01:05): evaluates cleanly again
    nowMs = Date.parse('2026-12-08T09:01:05.000Z');
    const nextWindow = await service.runScheduledEvaluationTick(undefined, { idempotencyWindowMs: 60_000 });
    expect(nextWindow.evaluated).toBe(1);
    expect(nextWindow.skippedIdempotent).toBe(0);
    expect(nextWindow.workerTopology).toBe('single_worker_verified');
    expect(evaluator).toHaveBeenCalledTimes(2);
    expect((await service.listRuns(admin)).items).toHaveLength(2);
  });

  it('executes real PilotWorkItem business effect end-to-end with replay/restart idempotency, Sales completion reconciliation, kill-switch halt, and honest fallback (§14)', async () => {
    let nowMs = Date.parse('2026-12-08T10:00:10.000Z');
    const clock = () => new Date(nowMs);
    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const executor = new PilotWorkItemExecutor(pilotStore);

    // 1. Seed a real Lead owned by sales-a with an overdue internal follow-up WorkItem
    const ingested = await pilotLoop.ingestScenario({
      workspaceId: 'ws-a',
      ownerUserId: sales.userId,
      displayName: 'Nguyễn Minh Quân',
      utterance: 'Em muốn tư vấn khóa IELTS mục tiêu 6.5',
      speaker: 'customer',
      connection: 'pancake-live',
      externalRecordId: 'ext-overdue-lead-1',
      isSynthetic: false,
    });
    const handed = await pilotLoop.handoffToSales(ingested.lead.id, {
      context: 'Lead hỏi lịch học IELTS tối 2-4-6',
      proposedAction: 'Gọi tư vấn lộ trình IELTS',
      responsibleParty: 'internal',
      origin: 'explicit-request',
      dueAt: '2026-12-08T09:00:00.000Z',
      actor: sales.userId,
      recipientUserId: sales.userId,
    });
    const accepted = await pilotLoop.salesAccept(ingested.lead.id, {
      actor: sales.userId,
      reason: 'Sales nhận chăm sóc Lead',
      workId: handed.workItems[0].id,
    });
    const overdueWorkId = accepted.workItems[0].id;
    const initialWorkCount = accepted.workItems.length;

    const findingsFor = (workspaceId: string): WorkflowFindingDraft[] => [
      {
        ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
        targetEntityType: 'work_item',
        targetEntityId: overdueWorkId,
        leadId: ingested.lead.id,
        dedupKey: buildFindingDedupKey('OVERDUE_WORKITEM_ESCALATION', 'work_item', overdueWorkId),
        severity: 'critical',
        summary: 'Công việc nội bộ quá hạn 60 phút.',
        recommendedAction: 'Liên hệ khách hàng ngay và cập nhật bằng chứng xử lý.',
      },
      {
        ruleKey: 'UNASSIGNED_LEAD_ALERT',
        targetEntityType: 'lead',
        targetEntityId: `${workspaceId}-non-pilot-lead`,
        dedupKey: buildFindingDedupKey('UNASSIGNED_LEAD_ALERT', 'lead', `${workspaceId}-non-pilot-lead`),
        severity: 'warning',
        summary: 'Lead ngoài PilotStore quá hạn phân công.',
        recommendedAction: 'Phân công nhân sự Sales.',
      },
    ];

    const store = new InMemoryWorkflowAutomationStore((ws) => findingsFor(ws), clock);
    const worker1 = new WorkflowAutomationService(store, clock, executor);
    await worker1.updateRules(admin, {
      killSwitchActive: false,
      rules: [{ ruleKey: 'OVERDUE_WORKITEM_ESCALATION', enabled: true, thresholdMinutes: 30, severity: 'critical' }],
    });

    // Dry-run creates ZERO actions and ZERO PilotWorkItems
    await worker1.evaluate(admin, { dryRun: true });
    expect((await worker1.listActions(admin)).items).toHaveLength(0);
    expect((await pilotLoop.get(ingested.lead.id))!.workItems).toHaveLength(initialWorkCount);

    // 2. Live scheduled tick creates governed action + ONE authoritative PilotWorkItem on the Lead
    const tick1 = await worker1.runScheduledEvaluationTick(undefined, { idempotencyWindowMs: 60_000 });
    expect(tick1).toMatchObject({ workerTopology: 'single_worker_verified', actionsCreated: 2, actionsReplayed: 0 });

    const listed1 = await worker1.listActions(manager);
    expect(listed1.workerTopology).toBe('single_worker_verified');
    const overdueAction = listed1.items.find((a) => a.ruleKey === 'OVERDUE_WORKITEM_ESCALATION')!;
    const fallbackAction = listed1.items.find((a) => a.ruleKey === 'UNASSIGNED_LEAD_ALERT')!;

    // 3. Honest workItemId + workItemCreationMode stored on action records
    expect(overdueAction).toMatchObject({
      actionType: 'CREATE_INTERNAL_WORK_ITEM',
      status: 'open',
      leadId: ingested.lead.id,
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemAssignedActor: sales.userId,
      workItemStatus: 'open',
      serviceIdentity: 'system:workflow-automation',
      workerTopology: 'single_worker_verified',
    });
    expect(overdueAction.workItemId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(fallbackAction).toMatchObject({ workItemId: null, workItemCreationMode: 'audit_proposal_only' });

    // 4. Real PilotWorkItem visible in Lead.workItems & Sales queue without mutating Lead state (I-03)
    const leadAfterTick = (await pilotLoop.get(ingested.lead.id))!;
    expect(leadAfterTick.lead.status).toBe(accepted.lead.status);
    expect(leadAfterTick.ownerUserId).toBe(sales.userId);
    expect(leadAfterTick.workItems).toHaveLength(initialWorkCount + 1);
    const createdWork = leadAfterTick.workItems.find((w) => w.id === overdueAction.workItemId)!;
    expect(createdWork).toMatchObject({
      id: overdueAction.workItemId,
      leadId: ingested.lead.id,
      actor: sales.userId,
      responsibleParty: 'internal',
      origin: 'policy-sla',
      status: 'open',
    });
    const salesQueue = await pilotLoop.queue({ workspaceId: 'ws-a', actorId: sales.userId, actorRole: 'sales' });
    expect(salesQueue.items.some((item) => item.id === overdueAction.workItemId)).toBe(true);

    // 5. Replay & simulated worker restart create ZERO duplicate PilotWorkItems and ZERO duplicate actions
    nowMs = Date.parse('2026-12-08T10:00:25.000Z');
    const restartedWorker = new WorkflowAutomationService(store, clock, executor);
    const tickAfterRestart = await restartedWorker.runScheduledEvaluationTick(undefined, { idempotencyWindowMs: 60_000 });
    expect(tickAfterRestart).toMatchObject({ skippedIdempotent: 1, actionsCreated: 0 });
    await restartedWorker.evaluate(admin, { dryRun: false });
    expect((await pilotLoop.get(ingested.lead.id))!.workItems).toHaveLength(initialWorkCount + 1);
    expect((await restartedWorker.listActions(admin)).items).toHaveLength(2);

    // 6. Sales completes the authoritative PilotWorkItem -> Automation reconciles & reflects evidence
    await pilotLoop.completeWork(ingested.lead.id, {
      workId: overdueAction.workItemId!,
      actor: sales.userId,
      evidence: 'declared',
      declaration: 'Đã gọi lại khách hàng và xác nhận lịch học tối thứ 4.',
      confirmed: true,
    });
    const syncRes = await restartedWorker.syncCompletedWorkItems(manager);
    expect(syncRes).toMatchObject({ syncedCount: 1, workerTopology: 'single_worker_verified' });
    expect(syncRes.items[0]).toMatchObject({
      findingId: overdueAction.findingId,
      workItemId: overdueAction.workItemId,
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemStatus: 'completed',
      status: 'resolved',
      resolvedBy: sales.userId,
    });
    expect(syncRes.items[0].resolutionEvidence).toContain(overdueAction.workItemId!);
    expect(syncRes.items[0].resolutionEvidence).toContain('Đã gọi lại khách hàng');
    expect((await restartedWorker.syncCompletedWorkItems(manager)).syncedCount).toBe(0);

    // Cross-workspace isolation & operator cancel + terminal guard
    await expect(
      restartedWorker.resolveAction(foreignAdmin, fallbackAction.findingId, { resolutionEvidence: 'Cross-ws' }),
    ).rejects.toMatchObject({ code: 'ACTION_NOT_FOUND', status: 404 });
    const cancelled = await restartedWorker.cancelAction(admin, fallbackAction.findingId, { reason: 'Lead trùng lặp.' });
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelledBy: admin.userId });
    await expect(
      restartedWorker.cancelAction(admin, overdueAction.findingId, { reason: 'Already resolved' }),
    ).rejects.toMatchObject({ code: 'ACTION_ALREADY_TERMINAL', status: 409 });

    // 7. Kill-switch halts BEFORE creating any PilotWorkItem or action in next window
    nowMs = Date.parse('2026-12-08T10:02:00.000Z');
    await restartedWorker.updateRules(admin, { killSwitchActive: true });
    const killedTick = await restartedWorker.runScheduledEvaluationTick(['ws-a'], { idempotencyWindowMs: 60_000 });
    expect(killedTick).toMatchObject({ skippedKillSwitch: 1, actionsCreated: 0, workerTopology: 'single_worker_verified' });
    expect((await pilotLoop.get(ingested.lead.id))!.workItems).toHaveLength(initialWorkCount + 1);
    expect((await restartedWorker.listActions(admin)).items).toHaveLength(2);
    expect(store.listAudits('ws-a').map((a) => a.eventType)).toEqual(
      expect.arrayContaining(['workflow_automation_action_created', 'workflow_automation_action_resolved', 'workflow_automation_action_cancelled']),
    );
  });
});
