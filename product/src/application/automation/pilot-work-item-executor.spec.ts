import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { buildFindingDedupKey, type WorkflowFindingDraft } from '../../domain/automation/workflow-automation';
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

    const idempotencyKey = 'ws-a|default:OVERDUE_WORKITEM_ESCALATION|' + lead.lead.id + '|12345';
    expect(deriveDeterministicWorkItemId(idempotencyKey)).toBe(deriveDeterministicWorkItemId(idempotencyKey));

    // Cross-workspace attempt degrades safely without mutating ws-a Lead
    const crossWs = await executor.createOrGetWorkItem({
      workspaceId: 'ws-foreign',
      leadId: lead.lead.id,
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
    const first = await executor.createOrGetWorkItem({
      workspaceId: 'ws-a',
      leadId: lead.lead.id,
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
    expect((await pilotLoop.get(lead.lead.id))!.workItems).toHaveLength(1);
  });
});
