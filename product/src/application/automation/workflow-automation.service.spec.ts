import { describe, expect, it, vi } from 'vitest';
import {
  buildFindingDedupKey,
  type WorkflowFindingDraft,
} from '../../domain/automation/workflow-automation';
import { InMemoryWorkflowAutomationStore } from '../../infra/automation/in-memory-workflow-automation.store';
import type { AuthContext } from '../../ports/auth';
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

  it('completes governed CREATE_INTERNAL_WORK_ITEM lifecycle with idempotency across retries/restarts, kill-switch halt, resolution, and cancellation (§15, GR06-F07)', async () => {
    let nowMs = Date.parse('2026-12-08T10:00:10.000Z');
    const clock = () => new Date(nowMs);
    const overdueFindings = (workspaceId: string): WorkflowFindingDraft[] => [
      {
        ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
        targetEntityType: 'work_item',
        targetEntityId: 'work-overdue-1',
        leadId: `${workspaceId}-lead-overdue-1`,
        dedupKey: buildFindingDedupKey('OVERDUE_WORKITEM_ESCALATION', 'work_item', 'work-overdue-1'),
        severity: 'critical',
        summary: 'Công việc nội bộ quá hạn 45 phút.',
        recommendedAction: 'Liên hệ khách hàng ngay và cập nhật bằng chứng xử lý.',
      },
      {
        ruleKey: 'UNASSIGNED_LEAD_ALERT',
        targetEntityType: 'lead',
        targetEntityId: `${workspaceId}-lead-unassigned-2`,
        dedupKey: buildFindingDedupKey('UNASSIGNED_LEAD_ALERT', 'lead', `${workspaceId}-lead-unassigned-2`),
        severity: 'warning',
        summary: 'Lead quá hạn chưa phân công 40 phút.',
        recommendedAction: 'Phân công nhân sự Sales.',
      },
    ];

    const store = new InMemoryWorkflowAutomationStore((ws) => overdueFindings(ws), clock);
    const worker1 = new WorkflowAutomationService(store, clock);

    await worker1.updateRules(admin, {
      killSwitchActive: false,
      rules: [
        { ruleKey: 'OVERDUE_WORKITEM_ESCALATION', enabled: true, thresholdMinutes: 30, severity: 'critical' },
      ],
    });

    // Dry-run MUST NOT create durable governed actions
    await worker1.evaluate(admin, { dryRun: true });
    expect((await worker1.listActions(admin)).items).toHaveLength(0);

    // 1. Live scheduled tick creates durable internal follow-up WorkItems with full provenance
    const tick1 = await worker1.runScheduledEvaluationTick(undefined, { idempotencyWindowMs: 60_000 });
    expect(tick1.workerTopology).toBe('single_worker_verified');
    expect(tick1.actionsCreated).toBe(2);
    expect(tick1.actionsReplayed).toBe(0);

    const listed1 = await worker1.listActions(manager);
    expect(listed1.workerTopology).toBe('single_worker_verified');
    expect(listed1.items).toHaveLength(2);
    const overdueAction = listed1.items.find((a) => a.ruleKey === 'OVERDUE_WORKITEM_ESCALATION')!;
    const unassignedAction = listed1.items.find((a) => a.ruleKey === 'UNASSIGNED_LEAD_ALERT')!;
    expect(overdueAction).toMatchObject({
      actionType: 'CREATE_INTERNAL_WORK_ITEM',
      status: 'open',
      leadId: 'ws-a-lead-overdue-1',
      serviceIdentity: 'system:workflow-automation',
      workerTopology: 'single_worker_verified',
    });
    expect(overdueAction.ruleVersion).toContain('v1:OVERDUE_WORKITEM_ESCALATION:30m:critical:custom@');
    expect(overdueAction.capabilities).toEqual([
      'workflow_automation:evaluate',
      'workflow_automation:create_internal_work_item',
    ]);

    // 2. Retry & simulated worker restart within SAME windowBucket NEVER creates duplicates
    nowMs = Date.parse('2026-12-08T10:00:25.000Z');
    const restartedWorker = new WorkflowAutomationService(store, clock);
    const tickAfterRestart = await restartedWorker.runScheduledEvaluationTick(undefined, {
      idempotencyWindowMs: 60_000,
    });
    expect(tickAfterRestart.skippedIdempotent).toBe(1);
    expect(tickAfterRestart.actionsCreated).toBe(0);

    // Manual live evaluate in the SAME windowBucket also replays idempotently (zero duplicate WorkItems!)
    await restartedWorker.evaluate(admin, { dryRun: false });
    expect((await restartedWorker.listActions(admin)).items).toHaveLength(2);

    // 3. Operator resolution with evidence + terminal state guard + cross-workspace isolation
    await expect(
      restartedWorker.resolveAction(foreignAdmin, overdueAction.findingId, {
        resolutionEvidence: 'Cross-workspace attempt',
      }),
    ).rejects.toMatchObject({ code: 'ACTION_NOT_FOUND', status: 404 });

    const resolved = await restartedWorker.resolveAction(manager, overdueAction.findingId, {
      resolutionEvidence: 'Đã gọi lại khách hàng và xác nhận lịch học tối thứ 4.',
    });
    expect(resolved).toMatchObject({
      status: 'resolved',
      resolvedBy: manager.userId,
      resolutionEvidence: 'Đã gọi lại khách hàng và xác nhận lịch học tối thứ 4.',
    });
    await expect(
      restartedWorker.cancelAction(admin, overdueAction.findingId, { reason: 'Too late' }),
    ).rejects.toMatchObject({ code: 'ACTION_ALREADY_TERMINAL', status: 409 });

    // 4. Operator cancellation with reason + terminal state guard
    const cancelled = await restartedWorker.cancelAction(admin, unassignedAction.findingId, {
      reason: 'Lead trùng lặp đã được chuyển cho quản lý kiểm tra.',
    });
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      cancelledBy: admin.userId,
      cancellationReason: 'Lead trùng lặp đã được chuyển cho quản lý kiểm tra.',
    });
    await expect(
      restartedWorker.resolveAction(admin, unassignedAction.findingId, {
        resolutionEvidence: 'Should fail',
      }),
    ).rejects.toMatchObject({ code: 'ACTION_ALREADY_TERMINAL', status: 409 });

    // 5. Kill-switch halts evaluation & refuses new action creation in next window
    nowMs = Date.parse('2026-12-08T10:02:00.000Z');
    await restartedWorker.updateRules(admin, { killSwitchActive: true });
    const killedTick = await restartedWorker.runScheduledEvaluationTick(['ws-a'], {
      idempotencyWindowMs: 60_000,
    });
    expect(killedTick.skippedKillSwitch).toBe(1);
    expect(killedTick.actionsCreated).toBe(0);
    expect((await restartedWorker.listActions(admin)).items).toHaveLength(2);
    expect(store.listAudits('ws-a').map((a) => a.eventType)).toEqual(
      expect.arrayContaining([
        'workflow_automation_action_created',
        'workflow_automation_action_resolved',
        'workflow_automation_action_cancelled',
      ]),
    );
  });
});
