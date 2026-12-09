import { describe, expect, it } from 'vitest';
import {
  DistributionProposalService,
  InMemoryDistributionProposalStore,
  type DistributionCapacityReader,
} from '../../application/distribution/distribution-proposal.service';
import type { AuthRole, MembershipReader, WorkspaceMembership } from '../../ports/auth';
import {
  archiveAttentionObligation,
  buildLeadScope,
  evaluateEffectiveLifecycleState,
  evaluateLeadAttentionExceptionFlags,
  observeBotResponse,
  observeCustomerInbound,
  observeHumanResponse,
  type VerifiedReceiptEvidence,
} from '../attention/attention-obligation';
import { applyComputedDeadline } from '../attention/working-time';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../content-digest/content-digester';
import type { LeadId } from '../lead/lead';
import { buildCapacityBucketKey, utcDayKey } from './distribution.evaluator';
import type { DistributionLeadSnapshot } from './distribution.types';
import {
  PILOT_ATTENTION_STARTER_POLICY,
  PILOT_DISTRIBUTION_STARTER_POLICY,
  buildPilotAttentionPolicySnapshot,
  buildPilotDistributionFeatureConfig,
  buildPilotDistributionPolicy,
} from './pilot-starter-policies';

const WS_ID = 'ws-pilot-activation';
const LEAD_1 = '11111111-1111-4111-8111-111111111111' as LeadId;
const LEAD_2 = '22222222-2222-4222-8222-222222222222' as LeadId;
const LEAD_3 = '33333333-3333-4333-8333-333333333333' as LeadId;

class StubMembershipReader implements Pick<MembershipReader, 'listActive'> {
  private readonly map = new Map<string, WorkspaceMembership[]>();

  grant(userId: string, baseRole: AuthRole, workspaceId = WS_ID): void {
    this.map.set(userId, [
      {
        id: `mem-${userId}`,
        workspaceId,
        userId,
        baseRole,
        status: 'active',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        revokedAt: null,
      },
    ]);
  }

  revoke(userId: string): void {
    this.map.set(userId, []);
  }

  async listActive(userId: string): Promise<WorkspaceMembership[]> {
    return this.map.get(userId) ?? [];
  }
}

class StubCapacityReader implements DistributionCapacityReader {
  readonly reserved = new Map<string, number>();
  readonly lastAssigned = new Map<string, string | null>();

  async getReservedCount(_ws: string, bucketKey: string): Promise<number> {
    return this.reserved.get(bucketKey) ?? 0;
  }

  async getLastAssignedAt(_ws: string, userId: string): Promise<string | null> {
    return this.lastAssigned.get(userId) ?? null;
  }
}

describe('Pilot Starter Policies & Synthetic Operational Acceptance (§11)', () => {
  it('marks starter presets as recommendedPilotDefaultsOnly and keeps activation disabled by default', () => {
    expect(PILOT_DISTRIBUTION_STARTER_POLICY).toMatchObject({
      recommendedPilotDefaultsOnly: true,
      ownerRatificationRequired: true,
      isCanonicalInvariant: false,
      blanketActivationApproved: false,
      fairnessStrategy: 'round_robin',
      dailyCapPerRecipient: 30,
      proposalTtlHours: 24,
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
      warningMinutes: 10,
      archivePolicy: 'lifecycle_only',
    });

    // Fail-closed disabled by default unless explicitly opted in
    expect(buildPilotDistributionFeatureConfig().enabled).toBe(false);
    expect(buildPilotDistributionFeatureConfig().proposalTtlSeconds).toBe(86_400);
    expect(buildPilotAttentionPolicySnapshot({ workspaceId: WS_ID }).enabled).toBe(false);
  });

  it('exercises Distribution starter preset end-to-end: round_robin selection, 30/day cap, acceptance boundary, 24h expiry, and no-eligible-recipient refusal', async () => {
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(WS_ID, 'k1', new Uint8Array(32).fill(5));
    const digester = createHmacContentDigester(keyring);
    const membership = new StubMembershipReader();
    membership.grant('mgr-1', 'manager');
    membership.grant('sales-1', 'sales');
    membership.grant('sales-2', 'sales');
    membership.grant('viewer-1', 'viewer');

    const capacity = new StubCapacityReader();
    const proposalStore = new InMemoryDistributionProposalStore();
    const service = new DistributionProposalService({
      config: buildPilotDistributionFeatureConfig({ enabled: true }),
      membershipReader: membership,
      capacityReader: capacity,
      proposalStore,
      contentDigester: digester,
    });

    const policy = buildPilotDistributionPolicy({
      workspaceId: WS_ID,
      candidates: [{ userId: 'sales-1' }, { userId: 'sales-2' }, { userId: 'viewer-1' }],
    });
    const evalTime = new Date('2026-12-08T02:00:00.000Z'); // 09:00 Asia/Ho_Chi_Minh (Tue)
    const dayKey = utcDayKey(evalTime);
    const bucketS1 = buildCapacityBucketKey({
      workspaceId: WS_ID,
      policyId: policy.policyId,
      scope: policy.capacityScope,
      userId: 'sales-1',
      dayKey,
    });
    const bucketS2 = buildCapacityBucketKey({
      workspaceId: WS_ID,
      policyId: policy.policyId,
      scope: policy.capacityScope,
      userId: 'sales-2',
      dayKey,
    });

    // 1. Eligible recipient selection (round_robin picks sales-1; viewer-1 excluded)
    const lead1: DistributionLeadSnapshot = { leadId: LEAD_1, workspaceId: WS_ID, status: 'New' };
    const first = await service.propose({
      workspaceId: WS_ID,
      idempotencyKey: 'idem-pilot-1',
      actorUserId: 'mgr-1',
      lead: lead1,
      policies: [policy],
      evaluatedAt: evalTime,
    });
    expect(first.kind).toBe('proposed');
    if (first.kind !== 'proposed') throw new Error('expected proposed');
    expect(first.proposal.proposedRecipientUserId).toBe('sales-1');
    expect(first.proposal.requiresRecipientAcceptance).toBe(true);
    expect(first.proposal.ownershipMutated).toBe(false);
    expect(first.proposal.leadStateMutated).toBe(false);
    expect(first.proposal.fairnessDisclosure.strategy).toBe('round_robin');
    const viewerEval = first.proposal.fairnessDisclosure.candidateEvaluations.find((c) => c.userId === 'viewer-1');
    expect(viewerEval?.eligible).toBe(false);
    expect(viewerEval?.exclusionReasons).toContain('ROLE_INELIGIBLE');

    // 2. Capacity cap at 30/day for sales-1 -> routes next Lead to sales-2 (at 29/30)
    capacity.reserved.set(bucketS1, 30);
    capacity.lastAssigned.set('sales-1', evalTime.toISOString());
    capacity.reserved.set(bucketS2, 29);
    const lead2: DistributionLeadSnapshot = { leadId: LEAD_2, workspaceId: WS_ID, status: 'New' };
    const second = await service.propose({
      workspaceId: WS_ID,
      idempotencyKey: 'idem-pilot-2',
      actorUserId: 'mgr-1',
      lead: lead2,
      policies: [policy],
      evaluatedAt: new Date(evalTime.getTime() + 60_000),
    });
    expect(second.kind).toBe('proposed');
    if (second.kind !== 'proposed') throw new Error('expected proposed');
    expect(second.proposal.proposedRecipientUserId).toBe('sales-2');
    const s1Eval = second.proposal.fairnessDisclosure.candidateEvaluations.find((c) => c.userId === 'sales-1');
    expect(s1Eval?.exclusionReasons).toContain('CAPACITY_EXHAUSTED');

    // 3. Expiry at 24h TTL: save a proposal with 24h expiresAt and verify clock-elapsed expiry replay
    const expStore = new InMemoryDistributionProposalStore();
    const ttlMs = PILOT_DISTRIBUTION_STARTER_POLICY.proposalTtlSeconds * 1_000;
    const expProposal = {
      ...first.proposal,
      expiresAt: new Date(evalTime.getTime() + ttlMs).toISOString(),
    };
    await expStore.save({
      idempotencyKey: 'idem-pilot-1',
      workspaceId: WS_ID,
      requestDigest: first.proposal.requestDigest,
      proposal: expProposal,
    });
    const expService = new DistributionProposalService({
      config: buildPilotDistributionFeatureConfig({ enabled: true }),
      membershipReader: membership,
      capacityReader: capacity,
      proposalStore: expStore,
      contentDigester: digester,
    });
    const expiredReplay = await expService.propose({
      workspaceId: WS_ID,
      idempotencyKey: 'idem-pilot-1',
      actorUserId: 'mgr-1',
      lead: lead1,
      policies: [policy],
      evaluatedAt: new Date(evalTime.getTime() + ttlMs + 1_000),
    });
    expect(expiredReplay.kind).toBe('replayed_inactive');
    if (expiredReplay.kind !== 'replayed_inactive') throw new Error('expected replayed_inactive');
    expect(expiredReplay.inactiveStatus).toBe('expired');
    expect(expiredReplay.expiredByClock).toBe(true);

    // 4. All eligible recipients exhausted (30/30) -> NO_ELIGIBLE_RECIPIENT refusal
    capacity.reserved.set(bucketS2, 30);
    const lead3: DistributionLeadSnapshot = { leadId: LEAD_3, workspaceId: WS_ID, status: 'New' };
    const refused = await service.propose({
      workspaceId: WS_ID,
      idempotencyKey: 'idem-pilot-3',
      actorUserId: 'mgr-1',
      lead: lead3,
      policies: [policy],
      evaluatedAt: new Date(evalTime.getTime() + 120_000),
    });
    expect(refused).toMatchObject({ kind: 'refused', code: 'NO_ELIGIBLE_RECIPIENT' });
  });

  it('exercises Attention starter preset end-to-end: Asia/Ho_Chi_Minh 08:30-18:00 Mon-Sat, 10m warning, 15m breach, bot/archive non-closure, and human-reply closure', () => {
    const policy = buildPilotAttentionPolicySnapshot({ workspaceId: WS_ID, enabled: true });
    const convRef = {
      workspaceId: WS_ID,
      sourceSystem: 'pancake' as const,
      connectionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      pageId: 'page-pilot-1',
      nativeConversationId: 'conv-pilot-1',
    };
    const leadScope = buildLeadScope({ effectiveLeadId: LEAD_1, originLeadId: LEAD_1 });

    // Inbound Tuesday 09:00 Asia/Ho_Chi_Minh = 2026-12-08T02:00:00.000Z
    const inboundIso = '2026-12-08T02:00:00.000Z';
    const inboundEvidence: VerifiedReceiptEvidence = {
      conversationRef: convRef,
      leadScope,
      receiptId: 'rcpt-in-1',
      envelopeId: 'env-in-1',
      speaker: 'customer',
      lifecycle: 'upsert-observed',
      occurredAt: inboundIso,
      sourceSequence: '1',
      isSynthetic: true,
    };

    const opened = observeCustomerInbound({
      existing: null,
      obligationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      cycleId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      evidence: inboundEvidence,
    });
    const scheduled = applyComputedDeadline({
      obligation: opened.obligation,
      policy,
      asOfIso: inboundIso,
    });

    expect(scheduled.obligation.lifecycleState).toBe('OPEN_SCHEDULED');
    expect(scheduled.obligation.dueAt).toBe('2026-12-08T02:15:00.000Z'); // +15m exact (900s)
    expect(scheduled.obligation.breachWarningAt).toBe('2026-12-08T02:10:00.000Z'); // +10m exact (600s, zero 6s drift)

    // At +9m59s: warning NOT yet reached; at +10m00s: exact warning threshold reached, NOT yet breaching
    const at9m59sIso = '2026-12-08T02:09:59.000Z';
    const at10mIso = '2026-12-08T02:10:00.000Z';
    expect(Date.parse(at9m59sIso)).toBeLessThan(Date.parse(scheduled.obligation.breachWarningAt!));
    expect(Date.parse(at10mIso)).toBe(Date.parse(scheduled.obligation.breachWarningAt!));
    expect(Date.parse(at10mIso)).toBeLessThan(Date.parse(scheduled.obligation.dueAt!));
    expect(evaluateEffectiveLifecycleState(scheduled.obligation, at10mIso)).toBe('OPEN_SCHEDULED');

    // At +15m: escalation / BREACHING + manager exception flag active
    const at15mIso = '2026-12-08T02:15:00.000Z';
    expect(evaluateEffectiveLifecycleState(scheduled.obligation, at15mIso)).toBe('BREACHING');
    expect(
      evaluateLeadAttentionExceptionFlags(LEAD_1, [scheduled.obligation], at15mIso).attentionBreaching,
    ).toBe(true);

    // Bot reply does NOT close obligation or advance lastHumanCloseAt (I-03)
    const afterBot = observeBotResponse({
      obligation: scheduled.obligation,
      evidence: {
        ...inboundEvidence,
        receiptId: 'rcpt-bot-1',
        envelopeId: 'env-bot-1',
        speaker: 'bot',
        occurredAt: '2026-12-08T02:16:00.000Z',
        sourceSequence: '2',
      },
    });
    expect(afterBot.obligation.lifecycleState).toBe('OPEN_SCHEDULED');
    expect(afterBot.obligation.lastHumanCloseAt).toBeNull();

    // Archive is lifecycle_only: never advances lastHumanCloseAt (ATT-POL-04)
    const archived = archiveAttentionObligation({
      obligation: afterBot.obligation,
      actorId: 'mgr-1',
      reason: 'Temporary triage',
    });
    expect(archived.obligation.lifecycleState).toBe('CLOSED_ARCHIVED');
    expect(archived.obligation.lastHumanCloseAt).toBeNull();

    // Verified human staff reply closes obligation cleanly & advances monotonic watermark
    const closed = observeHumanResponse({
      obligation: afterBot.obligation,
      actorId: 'sales-1',
      requireClosure: true,
      evidence: {
        ...inboundEvidence,
        receiptId: 'rcpt-staff-1',
        envelopeId: 'env-staff-1',
        speaker: 'staff',
        occurredAt: '2026-12-08T02:17:00.000Z',
        sourceSequence: '3',
      },
    });
    expect(closed.obligation.lifecycleState).toBe('CLOSED_HUMAN');
    expect(closed.obligation.lastHumanCloseAt).toBe('2026-12-08T02:17:00.000Z');
    expect(closed.obligation.dueAt).toBeNull();
    expect(
      evaluateLeadAttentionExceptionFlags(LEAD_1, [closed.obligation], at15mIso).attentionBreaching,
    ).toBe(false);

    // Outside working hours (Sunday 10:00 Asia/Ho_Chi_Minh = 2026-12-13T03:00:00.000Z) -> clock starts Mon 08:30 (+7) = 01:30Z -> due 01:45Z
    const sundayInbound = observeCustomerInbound({
      existing: null,
      obligationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      cycleId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      evidence: {
        ...inboundEvidence,
        receiptId: 'rcpt-sun-1',
        envelopeId: 'env-sun-1',
        occurredAt: '2026-12-13T03:00:00.000Z',
      },
    });
    const sundayScheduled = applyComputedDeadline({
      obligation: sundayInbound.obligation,
      policy,
      asOfIso: '2026-12-13T03:00:00.000Z',
    });
    expect(sundayScheduled.obligation.lifecycleState).toBe('OPEN_SCHEDULED');
    expect(sundayScheduled.obligation.dueAt).toBe('2026-12-14T01:45:00.000Z'); // Mon 08:45 ICT
    expect(sundayScheduled.obligation.breachWarningAt).toBe('2026-12-14T01:40:00.000Z'); // Mon 08:40 ICT (exact 600s)
  });

  it('strictly separates deployment-level feature flags from per-workspace enablement (§13)', async () => {
    const wsPilot = 'ws-pilot-opted-in';
    const wsOther = 'ws-other-not-opted-in';

    // Attention: enabling one pilot workspace snapshot NEVER enables another workspace's snapshot
    const enabledPolicy = buildPilotAttentionPolicySnapshot({ workspaceId: wsPilot, enabled: true });
    const otherDefaultPolicy = buildPilotAttentionPolicySnapshot({ workspaceId: wsOther });
    expect(enabledPolicy.enabled).toBe(true);
    expect(otherDefaultPolicy.enabled).toBe(false);

    const otherInbound = observeCustomerInbound({
      existing: null,
      obligationId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      cycleId: '12121212-1212-4121-8121-121212121212',
      evidence: {
        conversationRef: {
          workspaceId: wsOther,
          sourceSystem: 'pancake',
          connectionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          pageId: 'page-other-1',
          nativeConversationId: 'conv-other-1',
        },
        leadScope: buildLeadScope({ effectiveLeadId: LEAD_2, originLeadId: LEAD_2 }),
        receiptId: 'rcpt-other-1',
        envelopeId: 'env-other-1',
        speaker: 'customer',
        lifecycle: 'upsert-observed',
        occurredAt: '2026-12-08T02:00:00.000Z',
        sourceSequence: '1',
        isSynthetic: true,
      },
    });
    const otherScheduled = applyComputedDeadline({
      obligation: otherInbound.obligation,
      policy: otherDefaultPolicy,
      asOfIso: '2026-12-08T02:00:00.000Z',
    });
    expect(otherScheduled.obligation.deadlineStatus).toBe('UNKNOWN');
    expect(otherScheduled.obligation.deadlineUnknownReason).toBe('POLICY_DISABLED');
    expect(otherScheduled.obligation.dueAt).toBeNull();

    // Distribution: even with deployment-level feature flag ON, an active policy for wsPilot NEVER activates wsOther
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(wsPilot, 'k1', new Uint8Array(32).fill(7));
    keyring.rotate(wsOther, 'k1', new Uint8Array(32).fill(8));
    const digester = createHmacContentDigester(keyring);
    const membership = new StubMembershipReader();
    membership.grant('mgr-pilot', 'manager', wsPilot);
    membership.grant('mgr-other', 'manager', wsOther);
    membership.grant('sales-pilot', 'sales', wsPilot);
    membership.grant('sales-other', 'sales', wsOther);

    const service = new DistributionProposalService({
      config: buildPilotDistributionFeatureConfig({ enabled: true }),
      membershipReader: membership,
      capacityReader: new StubCapacityReader(),
      proposalStore: new InMemoryDistributionProposalStore(),
      contentDigester: digester,
    });
    const pilotActivePolicy = buildPilotDistributionPolicy({
      workspaceId: wsPilot,
      active: true,
      candidates: [{ userId: 'sales-pilot' }],
    });
    const otherInactivePolicy = buildPilotDistributionPolicy({
      workspaceId: wsOther,
      active: false,
      candidates: [{ userId: 'sales-other' }],
    });

    const evalTime = new Date('2026-12-08T02:00:00.000Z');
    const pilotResult = await service.propose({
      workspaceId: wsPilot,
      idempotencyKey: 'idem-sep-pilot',
      actorUserId: 'mgr-pilot',
      lead: { leadId: LEAD_1, workspaceId: wsPilot, status: 'New' },
      policies: [pilotActivePolicy, otherInactivePolicy],
      evaluatedAt: evalTime,
    });
    expect(pilotResult.kind).toBe('proposed');

    const otherResult = await service.propose({
      workspaceId: wsOther,
      idempotencyKey: 'idem-sep-other',
      actorUserId: 'mgr-other',
      lead: { leadId: LEAD_2, workspaceId: wsOther, status: 'New' },
      policies: [pilotActivePolicy, otherInactivePolicy],
      evaluatedAt: evalTime,
    });
    expect(otherResult).toMatchObject({ kind: 'refused', code: 'NO_MATCHING_POLICY' });
  });
});
