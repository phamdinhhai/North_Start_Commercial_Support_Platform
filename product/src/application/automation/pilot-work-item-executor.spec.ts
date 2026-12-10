import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { buildFindingDedupKey, type WorkflowFindingDraft } from '../../domain/automation/workflow-automation';
import { buildBusinessOccurrenceKey } from '../../domain/automation/workflow-governed-action';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryWorkflowAutomationStore } from '../../infra/automation/in-memory-workflow-automation.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import type { AuthContext } from '../../ports/auth';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { PilotWorkItemExecutor, deriveDeterministicWorkItemId } from './pilot-work-item-executor';
import { WorkflowAutomationService } from './workflow-automation.service';

const admin: AuthContext = { workspaceId: 'ws-a', userId: 'admin-a', role: 'admin', isDemo: false };
const manager: AuthContext = { workspaceId: 'ws-a', userId: 'mgr-a', role: 'manager', isDemo: false };
const salesA: AuthContext = { workspaceId: 'ws-a', userId: 'sales-a', role: 'sales', isDemo: false };

describe('PilotWorkItemExecutor & Live Reconciliation (§14)', () => {
  it('auto-reconciles completed PilotWorkItem during listActions and references workItemId on manual resolveAction', async () => {
    const clock = () => new Date('2026-12-08T11:00:00.000Z');
    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const executor = new PilotWorkItemExecutor(pilotStore);

    const lead1 = await pilotLoop.ingestScenario({
      workspaceId: 'ws-a',
      ownerUserId: salesA.userId,
      displayName: 'Trần Lan Anh',
      utterance: 'Hỏi học phí N3',
      speaker: 'customer',
      connection: 'pancake-live',
      externalRecordId: 'ext-exec-1',
      isSynthetic: false,
    });
    const lead2 = await pilotLoop.ingestScenario({
      workspaceId: 'ws-a',
      ownerUserId: salesA.userId,
      displayName: 'Lê Hoàng Nam',
      utterance: 'Hỏi lịch học N4',
      speaker: 'customer',
      connection: 'pancake-live',
      externalRecordId: 'ext-exec-2',
      isSynthetic: false,
    });

    const findings: WorkflowFindingDraft[] = [
      {
        ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
        targetEntityType: 'work_item',
        targetEntityId: 'work-ref-1',
        leadId: lead1.lead.id,
        dedupKey: buildFindingDedupKey('OVERDUE_WORKITEM_ESCALATION', 'work_item', 'work-ref-1'),
        severity: 'critical',
        summary: 'Quá hạn xử lý Lead 1.',
        recommendedAction: 'Gọi lại Lead 1.',
      },
      {
        ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
        targetEntityType: 'work_item',
        targetEntityId: 'work-ref-2',
        leadId: lead2.lead.id,
        dedupKey: buildFindingDedupKey('OVERDUE_WORKITEM_ESCALATION', 'work_item', 'work-ref-2'),
        severity: 'critical',
        summary: 'Quá hạn xử lý Lead 2.',
        recommendedAction: 'Gọi lại Lead 2.',
      },
    ];

    const store = new InMemoryWorkflowAutomationStore(() => findings, clock);
    const service = new WorkflowAutomationService(store, clock, executor);
    await service.evaluate(admin, { dryRun: false });

    const before = await service.listActions(manager, { status: 'open' });
    expect(before.items).toHaveLength(2);
    const action1 = before.items.find((a) => a.leadId === lead1.lead.id)!;
    const action2 = before.items.find((a) => a.leadId === lead2.lead.id)!;

    // Complete lead1's PilotWorkItem -> listActions(status='resolved') auto-reconciles immediately
    await pilotLoop.completeWork(lead1.lead.id, {
      workId: action1.workItemId!,
      actor: salesA.userId,
      evidence: 'declared',
      declaration: 'Đã gọi tư vấn xong.',
      confirmed: true,
    });

    const resolvedList = await service.listActions(manager, { status: 'resolved' });
    expect(resolvedList.items).toHaveLength(1);
    expect(resolvedList.items[0]).toMatchObject({
      findingId: action1.findingId,
      workItemId: action1.workItemId,
      workItemStatus: 'completed',
      status: 'resolved',
      resolvedBy: salesA.userId,
    });

    // Manual resolveAction on lead2 appends workItemId reference and preserves workItemId in audit
    const manualResolved = await service.resolveAction(manager, action2.findingId, {
      resolutionEvidence: 'Quản lý đã xác nhận xử lý thủ công.',
    });
    expect(manualResolved.workItemId).toBe(action2.workItemId);
    expect(manualResolved.resolutionEvidence).toContain(action2.workItemId!);
  });

  it('enforces workspace isolation, skips closed leads, and preserves completed WorkItem on replay', async () => {
    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const executor = new PilotWorkItemExecutor(pilotStore);

    const lead = await pilotLoop.ingestScenario({
      workspaceId: 'ws-a',
      ownerUserId: salesA.userId,
      displayName: 'Phạm Quốc Bảo',
      utterance: 'Đăng ký học',
      speaker: 'customer',
      connection: 'pancake-live',
      externalRecordId: 'ext-exec-3',
      isSynthetic: false,
    });

    const occurrenceKey = buildBusinessOccurrenceKey('ws-a', 'OVERDUE_WORKITEM_ESCALATION', 'work_item', 'w-ref-3');
    const idempotencyKey = 'ws-a|default:OVERDUE_WORKITEM_ESCALATION|' + occurrenceKey + '|12345';
    expect(deriveDeterministicWorkItemId(idempotencyKey)).toBe(deriveDeterministicWorkItemId(idempotencyKey));

    // Cross-workspace attempt degrades safely without mutating ws-a Lead
    const crossWs = await executor.createOrGetWorkItem({
      workspaceId: 'ws-foreign',
      leadId: lead.lead.id,
      occurrenceKey: buildBusinessOccurrenceKey('ws-foreign', 'OVERDUE_WORKITEM_ESCALATION', 'work_item', 'w-ref-3'),
      idempotencyKey,
      ruleId: 'default:OVERDUE_WORKITEM_ESCALATION',
      ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
      ruleVersion: 'v1',
      findingId: 'f-1',
      runId: 'r-1',
      title: 'Follow-up',
      summary: 'Summary',
      recommendedAction: 'Call',
      serviceIdentity: 'system:workflow-automation',
      createdAtIso: '2026-12-08T11:00:00.000Z',
    });
    expect(crossWs).toMatchObject({ workItemId: null, workItemCreationMode: 'audit_proposal_only', created: false });
    expect((await pilotLoop.get(lead.lead.id))!.workItems).toHaveLength(0);

    // Same-workspace creates once, Sales completes, replay does NOT overwrite completed status
    const first = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a',
      leadId: lead.lead.id,
      occurrenceKey,
      idempotencyKey,
      ruleId: 'default:OVERDUE_WORKITEM_ESCALATION',
      ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
      ruleVersion: 'v1',
      findingId: 'f-1',
      runId: 'r-1',
      title: 'Follow-up',
      summary: 'Summary',
      recommendedAction: 'Call',
      serviceIdentity: 'system:workflow-automation',
      createdAtIso: '2026-12-08T11:00:00.000Z',
    });
    expect(first).toMatchObject({ created: true, workItemCreationMode: 'authoritative_pilot_work_item', workItemStatus: 'open' });

    await pilotLoop.completeWork(lead.lead.id, {
      workId: first.workItemId!,
      actor: salesA.userId,
      evidence: 'declared',
      declaration: 'Đã xử lý xong',
      confirmed: true,
    });

    const replay = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a',
      leadId: lead.lead.id,
      occurrenceKey,
      idempotencyKey,
      ruleId: 'default:OVERDUE_WORKITEM_ESCALATION',
      ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
      ruleVersion: 'v1',
      findingId: 'f-2',
      runId: 'r-2',
      title: 'Follow-up',
      summary: 'Summary',
      recommendedAction: 'Call',
      serviceIdentity: 'system:workflow-automation',
      createdAtIso: '2026-12-08T11:00:30.000Z',
    });
    expect(replay).toMatchObject({
      created: false,
      workItemId: first.workItemId,
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemStatus: 'completed',
    });
    expect((await pilotLoop.get(lead.lead.id))!.workItems).toHaveLength(1);
    expect((await pilotLoop.get(lead.lead.id))!.workItems[0].status).toBe('completed');
  });

  it('reuses an active unresolved policy-sla WorkItem across rolling window buckets (§19, §24)', async () => {
    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const executor = new PilotWorkItemExecutor(pilotStore);
    const lead = await pilotLoop.ingestScenario({
      workspaceId: 'ws-a',
      displayName: 'Unassigned Rolling Window Lead',
      utterance: 'Đăng ký tư vấn khóa học',
      speaker: 'customer',
      connection: 'manual',
      externalRecordId: 'ext-roll-1',
      isSynthetic: false,
    });
    const occurrenceKey = buildBusinessOccurrenceKey('ws-a', 'UNASSIGNED_LEAD_ALERT', 'lead', lead.lead.id);
    const first = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a',
      leadId: lead.lead.id,
      occurrenceKey,
      idempotencyKey: 'auto:ws:UNASSIGNED_LEAD_ALERT:bucket-1',
      ruleId: 'default:UNASSIGNED_LEAD_ALERT',
      ruleKey: 'UNASSIGNED_LEAD_ALERT',
      ruleVersion: 'v1',
      findingId: 'f-roll-1',
      runId: 'r-roll-1',
      title: 'Theo dõi Lead quá hạn chưa phân công',
      summary: 'Chưa phân công',
      recommendedAction: 'Phân công nhân sự',
      serviceIdentity: 'system:workflow-automation',
      createdAtIso: '2026-12-09T10:00:00.000Z',
    });
    const nextBucket = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a',
      leadId: lead.lead.id,
      occurrenceKey,
      idempotencyKey: 'auto:ws:UNASSIGNED_LEAD_ALERT:bucket-2',
      ruleId: 'default:UNASSIGNED_LEAD_ALERT',
      ruleKey: 'UNASSIGNED_LEAD_ALERT',
      ruleVersion: 'v1',
      findingId: 'f-roll-2',
      runId: 'r-roll-2',
      title: 'Theo dõi Lead quá hạn chưa phân công',
      summary: 'Chưa phân công',
      recommendedAction: 'Phân công nhân sự',
      serviceIdentity: 'system:workflow-automation',
      createdAtIso: '2026-12-09T10:01:00.000Z',
    });
    expect(first.created).toBe(true);
    expect(nextBucket).toMatchObject({
      created: false,
      workItemId: first.workItemId,
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemStatus: 'open',
    });
    const leadState = (await pilotLoop.get(lead.lead.id))!;
    expect(leadState.workItems).toHaveLength(1);
    expect(leadState.workItems[0].automationOccurrenceKey).toBe(occurrenceKey);
  });

  it('preserves two independent OVERDUE_WORKITEM_ESCALATION obligations on the SAME Lead and allows recurrence after completion (§4)', async () => {
    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const executor = new PilotWorkItemExecutor(pilotStore);
    const lead = await pilotLoop.ingestScenario({
      workspaceId: 'ws-a',
      ownerUserId: salesA.userId,
      displayName: 'Multi-Obligation Lead',
      utterance: 'Hỏi 2 chương trình học',
      speaker: 'customer',
      connection: 'manual',
      externalRecordId: 'ext-multi-occ-1',
      isSynthetic: false,
    });

    const occ1 = buildBusinessOccurrenceKey('ws-a', 'OVERDUE_WORKITEM_ESCALATION', 'work_item', 'overdue-w1');
    const occ2 = buildBusinessOccurrenceKey('ws-a', 'OVERDUE_WORKITEM_ESCALATION', 'work_item', 'overdue-w2');
    expect(occ1).not.toBe(occ2);

    const w1 = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a', leadId: lead.lead.id, occurrenceKey: occ1,
      idempotencyKey: `ws-a|default:OVERDUE_WORKITEM_ESCALATION|${occ1}|100`,
      ruleId: 'default:OVERDUE_WORKITEM_ESCALATION', ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
      ruleVersion: 'v1', findingId: 'f-w1', runId: 'r-1', title: 'Escalate 1', summary: 'S1',
      recommendedAction: 'Call 1', serviceIdentity: 'system:workflow-automation', createdAtIso: '2026-12-10T01:00:00.000Z',
    });
    const w2 = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a', leadId: lead.lead.id, occurrenceKey: occ2,
      idempotencyKey: `ws-a|default:OVERDUE_WORKITEM_ESCALATION|${occ2}|100`,
      ruleId: 'default:OVERDUE_WORKITEM_ESCALATION', ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
      ruleVersion: 'v1', findingId: 'f-w2', runId: 'r-1', title: 'Escalate 2', summary: 'S2',
      recommendedAction: 'Call 2', serviceIdentity: 'system:workflow-automation', createdAtIso: '2026-12-10T01:00:00.000Z',
    });
    expect(w1.created).toBe(true);
    expect(w2.created).toBe(true);
    expect(w1.workItemId).not.toBe(w2.workItemId);
    expect((await pilotLoop.get(lead.lead.id))!.workItems).toHaveLength(2);

    // Complete w1 -> next rolling window allows legitimate recurrence while w2 still deduplicates
    await pilotLoop.completeWork(lead.lead.id, {
      workId: w1.workItemId!, actor: salesA.userId, evidence: 'declared',
      declaration: 'Đã gọi lần 1 nhưng khách hẹn lại', confirmed: true,
    });
    const w1Recurred = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a', leadId: lead.lead.id, occurrenceKey: occ1,
      idempotencyKey: `ws-a|default:OVERDUE_WORKITEM_ESCALATION|${occ1}|101`,
      ruleId: 'default:OVERDUE_WORKITEM_ESCALATION', ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
      ruleVersion: 'v1', findingId: 'f-w1-r2', runId: 'r-2', title: 'Escalate 1', summary: 'S1',
      recommendedAction: 'Call 1', serviceIdentity: 'system:workflow-automation', createdAtIso: '2026-12-10T01:01:00.000Z',
    });
    const w2Deduped = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a', leadId: lead.lead.id, occurrenceKey: occ2,
      idempotencyKey: `ws-a|default:OVERDUE_WORKITEM_ESCALATION|${occ2}|101`,
      ruleId: 'default:OVERDUE_WORKITEM_ESCALATION', ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
      ruleVersion: 'v1', findingId: 'f-w2-r2', runId: 'r-2', title: 'Escalate 2', summary: 'S2',
      recommendedAction: 'Call 2', serviceIdentity: 'system:workflow-automation', createdAtIso: '2026-12-10T01:01:00.000Z',
    });
    expect(w1Recurred.created).toBe(true);
    expect(w1Recurred.workItemId).not.toBe(w1.workItemId);
    expect(w2Deduped.created).toBe(false);
    expect(w2Deduped.workItemId).toBe(w2.workItemId);
  });

  it('recovers cleanly when interrupted between WorkItem creation and governed action persistence (§4)', async () => {
    let nowMs = Date.parse('2026-12-10T02:00:00.000Z');
    const clock = () => new Date(nowMs);
    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const executor = new PilotWorkItemExecutor(pilotStore);
    const lead = await pilotLoop.ingestScenario({
      workspaceId: 'ws-a', displayName: 'Crash Recovery Lead', utterance: 'Cần báo giá',
      speaker: 'customer', connection: 'manual', externalRecordId: 'ext-crash-rec-1', isSynthetic: false,
    });
    const occKey = buildBusinessOccurrenceKey('ws-a', 'UNASSIGNED_LEAD_ALERT', 'lead', lead.lead.id);

    // Simulate interruption: WorkItem persisted in PilotLoopStore, crash before governed action written
    const orphaned = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a', leadId: lead.lead.id, occurrenceKey: occKey,
      idempotencyKey: `ws-a|default:UNASSIGNED_LEAD_ALERT|${occKey}|crashed-bucket`,
      ruleId: 'default:UNASSIGNED_LEAD_ALERT', ruleKey: 'UNASSIGNED_LEAD_ALERT',
      ruleVersion: 'v1', findingId: 'f-crashed', runId: 'r-crashed',
      title: 'Follow up', summary: 'Unassigned', recommendedAction: 'Assign sales',
      serviceIdentity: 'system:workflow-automation', createdAtIso: '2026-12-10T01:59:00.000Z',
    });
    expect(orphaned.created).toBe(true);

    const store = new InMemoryWorkflowAutomationStore(
      () => [{
        ruleKey: 'UNASSIGNED_LEAD_ALERT', targetEntityType: 'lead', targetEntityId: lead.lead.id,
        leadId: lead.lead.id, dedupKey: buildFindingDedupKey('UNASSIGNED_LEAD_ALERT', 'lead', lead.lead.id),
        severity: 'warning', summary: 'Unassigned', recommendedAction: 'Assign sales',
      }],
      clock,
    );
    const service = new WorkflowAutomationService(store, clock, executor);
    await service.evaluate(admin, { dryRun: false });

    const open = await service.listActions(manager, { status: 'open' });
    expect(open.items).toHaveLength(1);
    expect(open.items[0].workItemId).toBe(orphaned.workItemId);
    expect(open.items[0].occurrenceKey).toBe(occKey);
    expect((await pilotLoop.get(lead.lead.id))!.workItems).toHaveLength(1);

    // Subsequent rolling window tick replays cleanly with zero new WorkItems
    nowMs += 60_000;
    const tick = await service.runScheduledEvaluationTick(['ws-a'], { idempotencyWindowMs: 60_000 });
    expect(tick).toMatchObject({ actionsCreated: 0, actionsReplayed: 1 });
    expect((await pilotLoop.get(lead.lead.id))!.workItems).toHaveLength(1);
  });
});
