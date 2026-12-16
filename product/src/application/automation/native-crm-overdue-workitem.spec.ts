import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import {
  buildLeadScope,
  evaluateEffectiveLifecycleState,
  evaluateLeadAttentionExceptionFlags,
  observeCustomerInbound,
} from '../../domain/attention/attention-obligation';
import { applyComputedDeadline } from '../../domain/attention/working-time';
import {
  buildFindingDedupKey,
  type WorkflowFindingDraft,
} from '../../domain/automation/workflow-automation';
import { buildPilotAttentionPolicySnapshot } from '../../domain/distribution/pilot-starter-policies';
import type { LeadId } from '../../domain/lead/lead';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryWorkflowAutomationStore } from '../../infra/automation/in-memory-workflow-automation.store';
import { InMemoryNativeCrmStore } from '../../infra/crm/in-memory-native-crm.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import { NativeCrmService } from '../crm/native-crm.service';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { PilotWorkItemExecutor } from './pilot-work-item-executor';
import { WorkflowAutomationService } from './workflow-automation.service';

const WS_ID = 'ws-native-crm-auto';
const adminCtx: AuthContext = { workspaceId: WS_ID, userId: 'admin-ops', role: 'admin', isDemo: false };
const managerCtx: AuthContext = { workspaceId: WS_ID, userId: 'mgr-ops', role: 'manager', isDemo: false };
const salesCtx: AuthContext = { workspaceId: WS_ID, userId: 'sales-ops', role: 'sales', isDemo: false };

describe('Native CRM Lead -> Authoritative Automation PilotWorkItem Lifecycle (§11)', () => {
  it('proves all 8 §11 steps for an ordinary Native CRM Lead created via NativeCrmService.intakeLead', async () => {
    let nowMs = Date.parse('2026-12-09T03:00:10.000Z'); // 10:00:10 Asia/Ho_Chi_Minh
    const clock = () => new Date(nowMs);

    const auditStore = new AuditStore();
    const pilotStore = new InMemoryPilotStore(auditStore);
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const crmStore = new InMemoryNativeCrmStore();
    const rbac = new RbacService();
    const crmService = new NativeCrmService(
      crmStore,
      pilotLoop,
      rbac,
      () => ({ dataClassification: 'real' }),
    );
    const executor = new PilotWorkItemExecutor(pilotStore);

    // (1) Ordinary Native CRM Lead created via NativeCrmService.intakeLead (with Deal)
    const intake = await crmService.intakeLead(salesCtx, {
      intakeMode: 'manual_capture',
      displayName: 'Nguyễn Thị Mai Hương',
      sourceChannel: 'hotline',
      phone: '0912888999',
      email: 'maihuong@example.test',
      utterance: 'Chị muốn tư vấn gói CRM nội bộ triển khai trong tuần này.',
      createDeal: true,
      expectedValueMinor: 18_000_000,
    });
    const leadId = intake.leadId as LeadId;

    // Verify ordinary Native CRM Lead is immediately durable in PilotLoopStore (never audit_proposal_only)
    const persistedAfterIntake = await pilotLoop.get(leadId);
    expect(persistedAfterIntake).toBeDefined();
    expect(persistedAfterIntake!.lead.workspaceId).toBe(WS_ID);
    expect(persistedAfterIntake!.ownerUserId).toBe(salesCtx.userId);

    // Seed an overdue internal follow-up WorkItem on this ordinary Native CRM Lead
    const handed = await pilotLoop.handoffToSales(leadId, {
      context: 'Lead gọi hotline yêu cầu gửi báo giá gói tiêu chuẩn',
      proposedAction: 'Gọi tư vấn báo giá gói tiêu chuẩn',
      responsibleParty: 'internal',
      origin: 'explicit-commitment',
      dueAt: '2026-12-09T02:00:00.000Z', // 60 minutes overdue at 03:00Z
      actor: salesCtx.userId,
      recipientUserId: salesCtx.userId,
    });
    const accepted = await pilotLoop.salesAccept(leadId, {
      actor: salesCtx.userId,
      reason: 'Sales nhận xử lý báo giá cho Lead',
      workId: handed.workItems[0].id,
    });
    const overdueFollowUpId = accepted.workItems[0].id;
    const initialWorkCount = accepted.workItems.length;

    // Also attach a breaching Attention obligation on the same Lead to verify §11 step (7) evidence
    const attentionPolicy = buildPilotAttentionPolicySnapshot({ workspaceId: WS_ID, enabled: true });
    const attentionOpened = observeCustomerInbound({
      existing: null,
      obligationId: 'aaaa1111-1111-4111-8111-111111111111',
      cycleId: 'bbbb2222-2222-4222-8222-222222222222',
      evidence: {
        conversationRef: {
          workspaceId: WS_ID,
          sourceSystem: 'pancake',
          connectionId: 'cccc3333-3333-4333-8333-333333333333',
          pageId: 'page-ops-1',
          nativeConversationId: 'conv-ops-1',
        },
        leadScope: buildLeadScope({ effectiveLeadId: leadId, originLeadId: leadId }),
        receiptId: 'rcpt-att-1',
        envelopeId: persistedAfterIntake!.sourceEnvelopeId!,
        speaker: 'customer',
        lifecycle: 'upsert-observed',
        occurredAt: '2026-12-09T02:30:00.000Z', // 30m ago -> past 15m SLA at 03:00Z
        sourceSequence: '1',
        isSynthetic: false,
      },
    });
    const attentionScheduled = applyComputedDeadline({
      obligation: attentionOpened.obligation,
      policy: attentionPolicy,
      asOfIso: '2026-12-09T02:30:00.000Z',
    });
    expect(evaluateEffectiveLifecycleState(attentionScheduled.obligation, clock().toISOString())).toBe('BREACHING');
    expect(
      evaluateLeadAttentionExceptionFlags(leadId, [attentionScheduled.obligation], clock().toISOString())
        .attentionBreaching,
    ).toBe(true);

    // (2) Automation rule evaluation (OVERDUE_WORKITEM_ESCALATION + ATTENTION_SLA_BREACH_ESCALATION)
    const findingsFor = (): WorkflowFindingDraft[] => [
      {
        ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
        targetEntityType: 'work_item',
        targetEntityId: overdueFollowUpId,
        leadId,
        dedupKey: buildFindingDedupKey('OVERDUE_WORKITEM_ESCALATION', 'work_item', overdueFollowUpId),
        severity: 'critical',
        summary: 'Công việc nội bộ trên Native CRM Lead quá hạn 60 phút.',
        recommendedAction: 'Liên hệ khách hàng ngay và cập nhật bằng chứng xử lý.',
      },
      {
        ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION',
        targetEntityType: 'attention_obligation',
        targetEntityId: attentionScheduled.obligation.obligationId,
        leadId,
        dedupKey: buildFindingDedupKey(
          'ATTENTION_SLA_BREACH_ESCALATION',
          'attention_obligation',
          attentionScheduled.obligation.obligationId,
        ),
        severity: 'critical',
        summary: 'Nghĩa vụ phản hồi hội thoại vượt ngưỡng SLA 15 phút.',
        recommendedAction: 'Ưu tiên phản hồi khách hàng ngay qua kênh gốc.',
      },
    ];

    const autoStore = new InMemoryWorkflowAutomationStore(() => findingsFor(), clock);
    const worker1 = new WorkflowAutomationService(autoStore, clock, executor);
    await worker1.updateRules(adminCtx, {
      killSwitchActive: false,
      rules: [
        { ruleKey: 'OVERDUE_WORKITEM_ESCALATION', enabled: true, thresholdMinutes: 30, severity: 'critical' },
        { ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION', enabled: true, thresholdMinutes: 15, severity: 'critical' },
      ],
    });

    const tick1 = await worker1.runScheduledEvaluationTick(undefined, { idempotencyWindowMs: 60_000 });
    expect(tick1).toMatchObject({
      discoveryMode: 'server_authoritative',
      workerTopology: 'single_worker_verified',
      evaluated: 1,
      actionsCreated: 1,
      actionsReplayed: 0,
    });

    // (3) Authoritative PilotWorkItem created exactly once (NEVER audit_proposal_only)
    const openActions = await worker1.listActions(managerCtx, { status: 'open' });
    expect(openActions.items).toHaveLength(1);
    const action = openActions.items[0];
    expect(action).toMatchObject({
      actionType: 'CREATE_INTERNAL_WORK_ITEM',
      ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
      leadId,
      status: 'open',
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemAssignedActor: salesCtx.userId,
      workItemStatus: 'open',
      serviceIdentity: 'system:workflow-automation',
      workerTopology: 'single_worker_verified',
    });
    expect(action.workItemId).toMatch(/^[0-9a-f-]{36}$/i);

    const stateAfterTick = (await pilotLoop.get(leadId))!;
    expect(stateAfterTick.workItems).toHaveLength(initialWorkCount + 1);
    expect(stateAfterTick.lead.status).toBe(accepted.lead.status); // I-03: no commercial state mutation
    expect(stateAfterTick.ownerUserId).toBe(salesCtx.userId);

    // (4) Visible in assigned Sales work queue
    const salesQueue = await pilotLoop.queue({
      workspaceId: WS_ID,
      actorId: salesCtx.userId,
      actorRole: 'sales',
      classification: 'real',
    });
    const queuedItem = salesQueue.items.find((item) => item.id === action.workItemId);
    expect(queuedItem).toBeDefined();
    expect(queuedItem).toMatchObject({
      id: action.workItemId,
      leadId,
      actor: salesCtx.userId,
      responsibleParty: 'internal',
      origin: 'policy-sla',
      status: 'open',
    });

    // (5) Sales completes the authoritative PilotWorkItem with declared evidence
    await pilotLoop.completeWork(leadId, {
      workId: action.workItemId!,
      actor: salesCtx.userId,
      evidence: 'declared',
      declaration: 'Đã gọi điện tư vấn và gửi báo giá chi tiết qua email cho chị Mai Hương.',
      confirmed: true,
    });

    // (6) Automation readback marks governed action resolved with completion evidence
    const synced = await worker1.syncCompletedWorkItems(managerCtx);
    expect(synced).toMatchObject({ syncedCount: 1, workerTopology: 'single_worker_verified' });
    expect(synced.items[0]).toMatchObject({
      findingId: action.findingId,
      workItemId: action.workItemId,
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemStatus: 'completed',
      status: 'resolved',
      resolvedBy: salesCtx.userId,
    });
    expect(synced.items[0].resolutionEvidence).toContain(action.workItemId!);
    expect(synced.items[0].resolutionEvidence).toContain('Đã gọi điện tư vấn');

    const resolvedReadback = await worker1.listActions(managerCtx, { status: 'resolved' });
    expect(resolvedReadback.items).toHaveLength(1);
    expect(resolvedReadback.items[0].status).toBe('resolved');

    // (7) Applicable Attention finding + Pilot & Automation append-only audit evidence recorded
    const runs = await worker1.listRuns(managerCtx, { limit: 5 });
    expect(runs.items[0].findings.map((f) => f.ruleKey)).toEqual(
      expect.arrayContaining(['OVERDUE_WORKITEM_ESCALATION', 'ATTENTION_SLA_BREACH_ESCALATION']),
    );
    const pilotHistory = await pilotLoop.auditHistory(leadId);
    expect(pilotHistory.map((h) => h.eventType)).toEqual(
      expect.arrayContaining(['automation_work_item_created', 'work_completed']),
    );
    expect(autoStore.listAudits(WS_ID).map((a) => a.eventType)).toEqual(
      expect.arrayContaining([
        'workflow_automation_evaluated',
        'workflow_automation_action_created',
        'workflow_automation_action_resolved',
      ]),
    );

    // (8) Replay & simulated restart (fresh executor + fresh service) creates ZERO duplicate WorkItems
    nowMs = Date.parse('2026-12-09T03:00:35.000Z'); // same 60s window bucket
    const freshExecutor = new PilotWorkItemExecutor(pilotStore);
    const restartedService = new WorkflowAutomationService(autoStore, clock, freshExecutor);

    const tickAfterRestart = await restartedService.runScheduledEvaluationTick(undefined, {
      idempotencyWindowMs: 60_000,
    });
    expect(tickAfterRestart).toMatchObject({ skippedIdempotent: 1, actionsCreated: 0 });

    // Even direct manual evaluate replay in the same window creates zero duplicate WorkItems or actions
    await restartedService.evaluate(adminCtx, { dryRun: false });
    const finalLeadState = (await pilotLoop.get(leadId))!;
    expect(finalLeadState.workItems).toHaveLength(initialWorkCount + 1);
    const completedWork = finalLeadState.workItems.find((w) => w.id === action.workItemId)!;
    expect(completedWork.status).toBe('completed');
    expect((await restartedService.listActions(managerCtx)).items).toHaveLength(1);
  });

  it('creates an authoritative PilotWorkItem (never audit_proposal_only) for an unassigned Native CRM Lead via UNASSIGNED_LEAD_ALERT', async () => {
    const clock = () => new Date('2026-12-09T04:00:00.000Z');
    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const crmStore = new InMemoryNativeCrmStore();
    const crmService = new NativeCrmService(
      crmStore,
      pilotLoop,
      new RbacService(),
      () => ({ dataClassification: 'real' }),
    );
    const executor = new PilotWorkItemExecutor(pilotStore);

    const intake = await crmService.intakeLead(managerCtx, {
      intakeMode: 'manual_capture',
      displayName: 'Trần Hữu Nghĩa',
      sourceChannel: 'website',
      phone: '0988777666',
      utterance: 'Đăng ký nhận tư vấn từ landing page.',
      createDeal: false,
    });
    const leadId = intake.leadId as LeadId;

    // Simulate an unassigned lead state (owner cleared while waiting for Distribution/Handoff)
    const state = (await pilotLoop.get(leadId))!;
    await pilotStore.save({ ...state, ownerUserId: undefined }, []);

    const autoStore = new InMemoryWorkflowAutomationStore(
      () => [
        {
          ruleKey: 'UNASSIGNED_LEAD_ALERT',
          targetEntityType: 'lead',
          targetEntityId: leadId,
          leadId,
          dedupKey: buildFindingDedupKey('UNASSIGNED_LEAD_ALERT', 'lead', leadId),
          severity: 'warning',
          summary: 'Lead chưa được phân công Sales quá 30 phút.',
          recommendedAction: 'Phân công Sales tiếp nhận Lead.',
        },
      ],
      clock,
    );
    const service = new WorkflowAutomationService(autoStore, clock, executor);
    await service.evaluate(adminCtx, { dryRun: false });

    const actions = await service.listActions(managerCtx, { status: 'open' });
    expect(actions.items).toHaveLength(1);
    expect(actions.items[0]).toMatchObject({
      ruleKey: 'UNASSIGNED_LEAD_ALERT',
      leadId,
      workItemCreationMode: 'authoritative_pilot_work_item',
      workItemStatus: 'open',
      workItemAssignedActor: 'system:workflow-automation',
    });
    expect(actions.items[0].workItemId).toMatch(/^[0-9a-f-]{36}$/i);

    const managerQueue = await pilotLoop.queue({
      workspaceId: WS_ID,
      actorId: managerCtx.userId,
      actorRole: 'manager',
      classification: 'real',
    });
    expect(managerQueue.items.some((w) => w.id === actions.items[0].workItemId)).toBe(true);
  });

  it('deduplicates >50 open governed actions (60 distinct Leads) and preserves 2 independent overdue WorkItems on the same Lead (§4)', async () => {
    let nowMs = Date.parse('2026-12-10T03:00:00.000Z');
    const clock = () => new Date(nowMs);
    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
    const executor = new PilotWorkItemExecutor(pilotStore);

    const leadIds: LeadId[] = [];
    for (let i = 0; i < 60; i += 1) {
      const created = await pilotLoop.ingestScenario({
        workspaceId: WS_ID,
        displayName: `Scale Lead ${i + 1}`,
        utterance: `Yêu cầu tư vấn #${i + 1}`,
        speaker: 'customer',
        connection: 'manual',
        externalRecordId: `ext-scale-60-${i}`,
        isSynthetic: false,
      });
      leadIds.push(created.lead.id);
    }

    const findings: WorkflowFindingDraft[] = [
      ...leadIds.map((id, idx) => ({
        ruleKey: 'UNASSIGNED_LEAD_ALERT' as const,
        targetEntityType: 'lead' as const,
        targetEntityId: id,
        leadId: id,
        dedupKey: buildFindingDedupKey('UNASSIGNED_LEAD_ALERT', 'lead', id),
        severity: 'warning' as const,
        summary: `Lead #${idx + 1} chưa phân công.`,
        recommendedAction: 'Phân công nhân sự Sales.',
      })),
      // Two independent overdue WorkItems on the SAME Lead (leadIds[0])
      {
        ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
        targetEntityType: 'work_item',
        targetEntityId: 'overdue-item-a',
        leadId: leadIds[0],
        dedupKey: buildFindingDedupKey('OVERDUE_WORKITEM_ESCALATION', 'work_item', 'overdue-item-a'),
        severity: 'critical',
        summary: 'Overdue A',
        recommendedAction: 'Follow up A',
      },
      {
        ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
        targetEntityType: 'work_item',
        targetEntityId: 'overdue-item-b',
        leadId: leadIds[0],
        dedupKey: buildFindingDedupKey('OVERDUE_WORKITEM_ESCALATION', 'work_item', 'overdue-item-b'),
        severity: 'critical',
        summary: 'Overdue B',
        recommendedAction: 'Follow up B',
      },
    ];

    const autoStore = new InMemoryWorkflowAutomationStore(() => findings, clock);
    const service = new WorkflowAutomationService(autoStore, clock, executor);
    await service.updateRules(adminCtx, {
      killSwitchActive: false,
      rules: [
        { ruleKey: 'UNASSIGNED_LEAD_ALERT', enabled: true, thresholdMinutes: 30, severity: 'warning' },
        { ruleKey: 'OVERDUE_WORKITEM_ESCALATION', enabled: true, thresholdMinutes: 30, severity: 'critical' },
      ],
    });

    const tick1 = await service.runScheduledEvaluationTick([WS_ID], { idempotencyWindowMs: 60_000 });
    expect(tick1).toMatchObject({ evaluated: 1, actionsCreated: 62, actionsReplayed: 0 });

    // Rolling window ticks (+60s, +120s): action #55, #60, and both overdue obligations on leadIds[0] deduplicate cleanly
    nowMs += 60_000;
    const tick2 = await service.runScheduledEvaluationTick([WS_ID], { idempotencyWindowMs: 60_000 });
    expect(tick2).toMatchObject({ evaluated: 1, actionsCreated: 0, actionsReplayed: 62 });

    nowMs += 60_000;
    const tick3 = await service.runScheduledEvaluationTick([WS_ID], { idempotencyWindowMs: 60_000 });
    expect(tick3).toMatchObject({ evaluated: 1, actionsCreated: 0, actionsReplayed: 62 });

    expect((await pilotLoop.get(leadIds[0]))!.workItems).toHaveLength(3); // 1 unassigned + 2 distinct overdue
    expect((await pilotLoop.get(leadIds[54]))!.workItems).toHaveLength(1); // action #55
    expect((await pilotLoop.get(leadIds[59]))!.workItems).toHaveLength(1); // action #60
  });
});
