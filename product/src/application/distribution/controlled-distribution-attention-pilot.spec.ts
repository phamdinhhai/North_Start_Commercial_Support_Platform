import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import {
  archiveAttentionObligation,
  buildLeadScope,
  evaluateEffectiveLifecycleState,
  evaluateLeadAttentionExceptionFlags,
  observeBotResponse,
  observeCustomerInbound,
  observeHumanResponse,
  type VerifiedReceiptEvidence,
} from '../../domain/attention/attention-obligation';
import { applyComputedDeadline } from '../../domain/attention/working-time';
import { buildFindingDedupKey } from '../../domain/automation/workflow-automation';
import {
  createHmacContentDigester,
  InMemoryWorkspaceKeyring,
} from '../../domain/content-digest/content-digester';
import {
  PILOT_ATTENTION_STARTER_POLICY,
  PILOT_DISTRIBUTION_STARTER_POLICY,
  buildPilotAttentionPolicySnapshot,
  buildPilotDistributionFeatureConfig,
  buildPilotDistributionPolicy,
} from '../../domain/distribution/pilot-starter-policies';
import type { LeadId } from '../../domain/lead/lead';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryWorkflowAutomationStore } from '../../infra/automation/in-memory-workflow-automation.store';
import { resolveDistributionFeatureConfig } from '../../infra/distribution/distribution-feature-config';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import type { AuthContext } from '../../ports/auth';
import type { AttentionStore } from '../../ports/conversation-attention';
import { ConversationAttentionService } from '../attention/conversation-attention.service';
import { WorkflowAutomationService } from '../automation/workflow-automation.service';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import {
  LiveMembershipStub,
  TransactionalMemoryDistributionStore,
} from './distribution-proposal.command.test-helpers';
import { PersistentDistributionProposalService } from './persistent-distribution.service';

const WS = 'ws-controlled-pilot-s10';
const CONN_ID = '11111111-1111-4111-8111-111111111111';
const OB_ID = '33333333-3333-4333-8333-333333333333';
const CYCLE_ID = '44444444-4444-4444-8444-444444444444';

const adminCtx: AuthContext = { workspaceId: WS, userId: 'admin-1', role: 'admin', isDemo: false };
const managerCtx: AuthContext = { workspaceId: WS, userId: 'mgr-1', role: 'manager', isDemo: false };
const sales1Ctx: AuthContext = { workspaceId: WS, userId: 'sales-1', role: 'sales', isDemo: false };
const sales2Ctx: AuthContext = { workspaceId: WS, userId: 'sales-2', role: 'sales', isDemo: false };

function makeDigester() {
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(WS, 'k1', randomBytes(32));
  return createHmacContentDigester(keyring);
}

describe('§10 Controlled Distribution & Attention End-to-End Pilot Verification', () => {
  it('preserves DISTRIBUTION_ENABLED=false, ATTENTION_ENABLED=false, and Owner ratification gate defaults', async () => {
    // 1. Default runtime feature flags stay OFF (ADR-007)
    expect(resolveDistributionFeatureConfig({}).enabled).toBe(false);
    expect(buildPilotDistributionFeatureConfig().enabled).toBe(false);
    expect(buildPilotDistributionFeatureConfig().proposalTtlSeconds).toBe(86_400);

    const disabledAttention = new ConversationAttentionService(
      {} as AttentionStore,
      vi.fn().mockResolvedValue(true),
      makeDigester(),
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      false,
    );
    await expect(disabledAttention.listObligations(adminCtx)).rejects.toMatchObject({
      code: 'ATTENTION_DISABLED',
      status: 404,
    });

    // 2. Owner ratification gate & Starter Policy defaults remain explicit
    expect(PILOT_DISTRIBUTION_STARTER_POLICY).toMatchObject({
      recommendedPilotDefaultsOnly: true,
      ownerRatificationRequired: true,
      isCanonicalInvariant: false,
      blanketActivationApproved: false,
      fairnessStrategy: 'round_robin',
      overlapResolution: 'fail_closed_conflict',
      capacityScope: 'per_recipient',
      dailyCapPerRecipient: 30,
      proposalTtlHours: 24,
      proposalTtlSeconds: 86_400,
      explicitRecipientAcceptance: true,
    });
    expect(PILOT_ATTENTION_STARTER_POLICY).toMatchObject({
      recommendedPilotDefaultsOnly: true,
      ownerRatificationRequired: true,
      isCanonicalInvariant: false,
      blanketActivationApproved: false,
      timezone: 'Asia/Ho_Chi_Minh',
      workingDaysIso: [1, 2, 3, 4, 5, 6],
      workingHoursLocal: { start: '08:30', end: '18:00' },
      firstResponseSlaMinutes: 15,
      firstResponseTargetSeconds: 900,
      warningMinutes: 10,
      breachWarningElapsedSeconds: 600,
      archivePolicy: 'lifecycle_only',
    });
  });

  it('verifies bulk proposal, eligibility, pending reservation capacity cap, concurrency locking, and 24h TTL expiry capacity release', async () => {
    const store = new TransactionalMemoryDistributionStore();
    const memberships = new LiveMembershipStub();
    memberships.grant('mgr-1', WS, 'manager');
    memberships.grant('sales-1', WS, 'sales');
    memberships.grant('sales-2', WS, 'sales');
    memberships.grant('viewer-1', WS, 'viewer');

    const service = new PersistentDistributionProposalService({
      config: buildPilotDistributionFeatureConfig({ enabled: true }),
      membershipReader: memberships,
      store,
      contentDigester: makeDigester(),
    });

    // Record starter-derived policy with cap=2 per recipient so we can exercise exact capacity exhaustion & release
    const starterPolicy = buildPilotDistributionPolicy({
      workspaceId: WS,
      dailyCapPerRecipient: 2,
      candidates: [{ userId: 'sales-1' }, { userId: 'sales-2' }, { userId: 'viewer-1' }],
    });
    const recorded = await service.recordPolicyRevision({
      workspaceId: WS,
      actorUserId: 'mgr-1',
      policy: starterPolicy,
    });
    expect(recorded.kind).toBe('recorded');

    const t0 = new Date('2026-12-09T02:00:00.000Z'); // 09:00 Asia/Ho_Chi_Minh
    const leadIds = [
      randomUUID() as LeadId,
      randomUUID() as LeadId,
      randomUUID() as LeadId,
      randomUUID() as LeadId,
      randomUUID() as LeadId,
    ];

    // 1. Bulk proposal across 4 eligible Leads -> strict Round Robin (sales-1, sales-2, sales-1, sales-2) & viewer excluded
    const recipients: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await service.propose({
        workspaceId: WS,
        idempotencyKey: `bulk-idem-${i}`,
        actorUserId: 'mgr-1',
        lead: { leadId: leadIds[i], workspaceId: WS, status: 'New' },
        evaluatedAt: new Date(t0.getTime() + i * 1000),
      });
      expect(res.kind).toBe('proposed');
      if (res.kind !== 'proposed') throw new Error('expected proposed');
      recipients.push(res.proposal.proposedRecipientUserId);
      const viewerEval = res.proposal.fairnessDisclosure.candidateEvaluations.find(
        (c) => c.userId === 'viewer-1',
      );
      expect(viewerEval?.eligible).toBe(false);
      expect(viewerEval?.exclusionReasons).toContain('ROLE_INELIGIBLE');
    }
    expect(recipients).toEqual(['sales-1', 'sales-2', 'sales-1', 'sales-2']);

    // 2. Both reps are now at 2/2 pending reservations -> 5th Lead refused NO_ELIGIBLE_RECIPIENT
    const capBlocked = await service.propose({
      workspaceId: WS,
      idempotencyKey: 'bulk-idem-cap-blocked',
      actorUserId: 'mgr-1',
      lead: { leadId: leadIds[4], workspaceId: WS, status: 'New' },
      evaluatedAt: new Date(t0.getTime() + 5000),
    });
    expect(capBlocked).toMatchObject({ kind: 'refused', code: 'NO_ELIGIBLE_RECIPIENT' });

    // 3. Concurrency on the same Lead & last slot after 24h TTL expiry releases capacity
    const after24h = new Date(t0.getTime() + 86_400_000 + 10_000);
    const sweep = await service.expireDueProposals({
      workspaceId: WS,
      actorUserId: 'mgr-1',
      asOf: after24h,
      limit: 50,
    });
    expect(sweep.kind).toBe('completed');
    if (sweep.kind !== 'completed') throw new Error('expected completed');
    expect(sweep.result.expiredProposalIds).toHaveLength(4);
    expect(sweep.result.releasedBuckets).toHaveLength(4);

    // Concurrent race for the SAME Lead with two distinct idempotency keys -> exactly ONE proposed, ONE ACTIVE_PROPOSAL_EXISTS
    const raceLead = leadIds[4];
    const [race1, race2] = await Promise.all([
      service.propose({
        workspaceId: WS,
        idempotencyKey: 'race-key-1',
        actorUserId: 'mgr-1',
        lead: { leadId: raceLead, workspaceId: WS, status: 'New' },
        evaluatedAt: after24h,
      }),
      service.propose({
        workspaceId: WS,
        idempotencyKey: 'race-key-2',
        actorUserId: 'mgr-1',
        lead: { leadId: raceLead, workspaceId: WS, status: 'New' },
        evaluatedAt: after24h,
      }),
    ]);
    const outcomes = [race1, race2];
    expect(outcomes.filter((o) => o.kind === 'proposed')).toHaveLength(1);
    expect(
      outcomes.filter((o) => o.kind === 'refused' && o.code === 'ACTIVE_PROPOSAL_EXISTS'),
    ).toHaveLength(1);
  });

  it('proves combined lifecycle: Distribution Proposal -> Recipient Acceptance & Responsibility Transfer -> Attention 600s Warning -> 15m Breach & Escalation -> Owner-Only Human Closure', async () => {
    const digester = makeDigester();
    const distStore = new TransactionalMemoryDistributionStore();
    const memberships = new LiveMembershipStub();
    memberships.grant('mgr-1', WS, 'manager');
    memberships.grant('sales-1', WS, 'sales');
    memberships.grant('sales-2', WS, 'sales');

    const pilotStore = new InMemoryPilotStore(new AuditStore());
    const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);

    // 1. Ingest Lead initially owned by Manager (or unassigned before handoff)
    const ingested = await pilotLoop.ingestScenario({
      workspaceId: WS,
      ownerUserId: managerCtx.userId,
      displayName: 'Đặng Gia Huy',
      utterance: 'Mình muốn đăng ký lớp luyện thi cuối tuần này.',
      speaker: 'customer',
      connection: 'pancake-live',
      externalRecordId: 'ext-s10-lead-1',
      isSynthetic: false,
    });
    const leadId = ingested.lead.id;
    const inboundEnvelopeId = ingested.sourceEnvelopeId!;

    // 2. Distribution proposes sales-1 (proposal-only: NEVER mutates Lead owner or CE-1 state)
    const distService = new PersistentDistributionProposalService({
      config: buildPilotDistributionFeatureConfig({ enabled: true }),
      membershipReader: memberships,
      store: distStore,
      contentDigester: digester,
    });
    const starterPolicy = buildPilotDistributionPolicy({
      workspaceId: WS,
      candidates: [{ userId: 'sales-1' }, { userId: 'sales-2' }],
    });
    await distService.recordPolicyRevision({
      workspaceId: WS,
      actorUserId: managerCtx.userId,
      policy: starterPolicy,
    });

    const evalAt = new Date('2026-12-09T02:00:00.000Z'); // Tue/Wed 09:00 Asia/Ho_Chi_Minh
    const proposed = await distService.propose({
      workspaceId: WS,
      idempotencyKey: 's10-lifecycle-propose-1',
      actorUserId: managerCtx.userId,
      lead: { leadId, workspaceId: WS, status: 'New', existingOwnerUserId: null },
      evaluatedAt: evalAt,
    });
    expect(proposed.kind).toBe('proposed');
    if (proposed.kind !== 'proposed') throw new Error('expected proposed');
    expect(proposed.proposal).toMatchObject({
      proposedRecipientUserId: 'sales-1',
      requiresRecipientAcceptance: true,
      ownershipMutated: false,
      leadStateMutated: false,
    });
    expect((await pilotLoop.get(leadId))!.ownerUserId).toBe(managerCtx.userId);
    expect((await pilotLoop.get(leadId))!.lead.status).toBe('New');

    // 3. Explicit handoff & Recipient Acceptance transfers responsibility to sales-1 (New -> Accepted)
    const handed = await pilotLoop.handoffToSales(leadId, {
      context: `Distribution proposal ${proposed.proposal.proposalId} -> sales-1`,
      proposedAction: 'Phản hồi tin nhắn khách hàng trong 15 phút',
      responsibleParty: 'internal',
      origin: 'explicit-request',
      actor: managerCtx.userId,
      recipientUserId: proposed.proposal.proposedRecipientUserId,
    });
    const accepted = await pilotLoop.salesAccept(leadId, {
      actor: sales1Ctx.userId,
      reason: 'Sales 1 xác nhận tiếp nhận Lead từ đề xuất phân phối',
      workId: handed.workItems[0].id,
    });
    expect(accepted.ownerUserId).toBe(sales1Ctx.userId);
    expect(accepted.lead.status).toBe('Accepted');

    // 4. Attention Detection under Starter Policy (Asia/Ho_Chi_Minh 08:30-18:00 Mon-Sat, 600s warning, 15m SLA)
    const attentionPolicy = buildPilotAttentionPolicySnapshot({ workspaceId: WS, enabled: true });
    const convRef = {
      workspaceId: WS,
      sourceSystem: 'pancake' as const,
      connectionId: CONN_ID,
      pageId: 'page-s10',
      nativeConversationId: 'conv-s10-1',
    };
    const leadScope = buildLeadScope({ effectiveLeadId: leadId, originLeadId: leadId });
    const inboundIso = '2026-12-09T02:00:00.000Z'; // 09:00 ICT
    const inboundEvidence: VerifiedReceiptEvidence = {
      conversationRef: convRef,
      leadScope,
      receiptId: 'rcpt-in-s10',
      envelopeId: inboundEnvelopeId,
      speaker: 'customer',
      lifecycle: 'upsert-observed',
      occurredAt: inboundIso,
      sourceSequence: '1',
      isSynthetic: false,
    };

    const opened = observeCustomerInbound({
      existing: null,
      obligationId: OB_ID,
      cycleId: CYCLE_ID,
      evidence: inboundEvidence,
    });
    const scheduled = applyComputedDeadline({
      obligation: opened.obligation,
      policy: attentionPolicy,
      asOfIso: inboundIso,
    });
    expect(scheduled.obligation).toMatchObject({
      lifecycleState: 'OPEN_SCHEDULED',
      deadlineStatus: 'COMPUTED',
      breachWarningAt: '2026-12-09T02:10:00.000Z', // exact +600s
      dueAt: '2026-12-09T02:15:00.000Z', // exact +900s (15m)
    });

    // 5. 600s SLA Warning checkpoint (at +10m00s: warning reached, still OPEN_SCHEDULED)
    const at600sIso = '2026-12-09T02:10:00.000Z';
    expect(Date.parse(at600sIso)).toBe(Date.parse(scheduled.obligation.breachWarningAt!));
    expect(evaluateEffectiveLifecycleState(scheduled.obligation, at600sIso)).toBe('OPEN_SCHEDULED');
    expect(
      evaluateLeadAttentionExceptionFlags(leadId, [scheduled.obligation], at600sIso).attentionBreaching,
    ).toBe(false);

    // 6. 15m Breach & Escalation (at +15m00s: BREACHING + Manager exception flag + Automation escalation finding)
    const at900sIso = '2026-12-09T02:15:00.000Z';
    expect(evaluateEffectiveLifecycleState(scheduled.obligation, at900sIso)).toBe('BREACHING');
    expect(
      evaluateLeadAttentionExceptionFlags(leadId, [scheduled.obligation], at900sIso).attentionBreaching,
    ).toBe(true);

    const autoStore = new InMemoryWorkflowAutomationStore(
      () => [
        {
          ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION',
          targetEntityType: 'attention_obligation',
          targetEntityId: OB_ID,
          leadId,
          dedupKey: buildFindingDedupKey('ATTENTION_SLA_BREACH_ESCALATION', 'attention_obligation', OB_ID),
          severity: 'critical',
          summary: 'Nghĩa vụ phản hồi vượt ngưỡng SLA 15 phút.',
          recommendedAction: 'Ưu tiên phản hồi khách hàng ngay.',
        },
      ],
      () => new Date(at900sIso),
    );
    const autoSvc = new WorkflowAutomationService(autoStore, () => new Date(at900sIso));
    const escRun = await autoSvc.evaluate(managerCtx, { dryRun: false });
    expect(escRun.findings).toHaveLength(1);
    expect(escRun.findings[0]).toMatchObject({
      ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION',
      leadId,
      severity: 'critical',
    });

    // Bot reply & Archive NEVER close SLA or advance lastHumanCloseAt (I-03 / ATT-POL-04)
    const afterBot = observeBotResponse({
      obligation: scheduled.obligation,
      evidence: {
        ...inboundEvidence,
        receiptId: 'rcpt-bot-s10',
        envelopeId: randomUUID(),
        speaker: 'bot',
        occurredAt: '2026-12-09T02:16:00.000Z',
        sourceSequence: '2',
      },
    });
    expect(afterBot.obligation.lastHumanCloseAt).toBeNull();
    const archived = archiveAttentionObligation({
      obligation: afterBot.obligation,
      actorId: managerCtx.userId,
      reason: 'Archive test only',
    });
    expect(archived.obligation.lifecycleState).toBe('CLOSED_ARCHIVED');
    expect(archived.obligation.lastHumanCloseAt).toBeNull();

    // 7. Human Closure enforced strictly for accepted Lead owner (sales-1); non-owner sales-2 & manager denied
    let currentObligation = afterBot.obligation;
    const mockAttentionStore = {
      closeWithHumanReply: vi.fn().mockImplementation(async (ctx, input, _p, _d, authorize) => {
        const locked = [
          { workspaceId: WS, leadId, ownerUserId: (await pilotLoop.get(leadId))!.ownerUserId ?? null },
        ];
        await authorize(ctx, leadScope, locked, 'close');
        const closed = observeHumanResponse({
          obligation: currentObligation,
          actorId: ctx.userId,
          requireClosure: true,
          evidence: {
            ...inboundEvidence,
            receiptId: input.receiptId,
            envelopeId: input.envelopeId,
            speaker: 'staff',
            occurredAt: '2026-12-09T02:17:00.000Z',
            sourceSequence: '3',
          },
        });
        currentObligation = closed.obligation;
        return {
          obligation: {
            ...closed.obligation,
            effectiveLifecycleState: closed.obligation.lifecycleState,
            completeness: 'UNKNOWN' as const,
            verification: 'UNVERIFIED' as const,
          },
          events: closed.events,
          idempotentReplay: false,
        };
      }),
    } as unknown as AttentionStore;

    const attentionService = new ConversationAttentionService(
      mockAttentionStore,
      vi.fn().mockResolvedValue(true),
      digester,
      { hasTimezone: vi.fn().mockResolvedValue(true) },
      true,
    );
    const closePayload = {
      connectionId: CONN_ID,
      receiptId: 'rcpt-staff-s10',
      envelopeId: randomUUID(),
      expectedRevision: currentObligation.revision,
      idempotencyKey: 'close-s10-1',
      reason: 'replied_to_customer',
    };

    // Non-owner sales-2 and manager cannot close
    await expect(
      attentionService.closeWithHumanReply(sales2Ctx, OB_ID, closePayload),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });
    await expect(
      attentionService.closeWithHumanReply(managerCtx, OB_ID, closePayload),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });

    // Accepted owner sales-1 closes cleanly -> CLOSED_HUMAN & clears exception flag
    const closedResult = await attentionService.closeWithHumanReply(sales1Ctx, OB_ID, closePayload);
    expect(closedResult.obligation.lifecycleState).toBe('CLOSED_HUMAN');
    expect(closedResult.obligation.lastHumanCloseAt).toBe('2026-12-09T02:17:00.000Z');
    expect(
      evaluateLeadAttentionExceptionFlags(leadId, [currentObligation], at900sIso).attentionBreaching,
    ).toBe(false);
  });
});
