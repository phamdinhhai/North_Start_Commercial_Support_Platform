import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import type { DistributionProposal } from '../../domain/distribution/distribution.types';
import {
  EVAL_AT,
  LEAD_A,
  LEAD_B,
  LEAD_C,
  makeHarness,
  makePolicy,
  TransactionalMemoryDistributionStore,
  WS,
} from './distribution-proposal.command.test-helpers';

const mgrAuth: AuthContext = { workspaceId: WS, userId: 'mgr-1', role: 'manager', isDemo: false };
const adminAuth: AuthContext = { workspaceId: WS, userId: 'admin-1', role: 'admin', isDemo: false };

function makeStoredProposal(input: {
  proposalId: string;
  idempotencyKey: string;
  leadId: LeadId;
  bucketKey: string;
  expiresAt: string;
  dayKey?: string;
}): DistributionProposal {
  return {
    proposalId: input.proposalId,
    idempotencyKey: input.idempotencyKey,
    requestDigest: 'v1:HMAC-SHA256:k1:' + 'a'.repeat(64),
    workspaceId: WS,
    leadId: input.leadId,
    proposedRecipientUserId: 'sales-a',
    proposedByActorId: 'mgr-1',
    policyId: 'pol-default',
    policyRevision: 1,
    bucketKey: input.bucketKey,
    dayKey: input.dayKey ?? '2026-11-29',
    status: 'proposed',
    statusReason: null,
    requiresRecipientAcceptance: true,
    ownershipMutated: false,
    leadStateMutated: false,
    fairnessDisclosure: {
      strategy: 'round_robin',
      policyId: 'pol-default',
      policyRevision: 1,
      capacityScope: 'per_policy',
      bucketKey: input.bucketKey,
      tieBreaker: 'user_id_lexicographical',
      selectedUserId: 'sales-a',
      candidateEvaluations: [],
    },
    createdAt: '2026-11-29T10:00:00.000Z',
    expiresAt: input.expiresAt,
    resolvedAt: null,
  };
}

describe('Distribution capacity follow-ups — sweep limit validation & memory store parity', () => {
  it('validates expireDueProposals command.limit (integer 1..500) before opening a transaction on persistent and command services', async () => {
    const h = makeHarness();
    const txSpy = vi.spyOn(h.store, 'withTransaction');
    const invalidLimits: unknown[] = [0, -5, 501, 2.5, Number.NaN, Number.POSITIVE_INFINITY, '50'];

    for (const limit of invalidLimits) {
      expect(
        await h.proposals.expireDueProposals({
          workspaceId: WS,
          actorUserId: 'mgr-1',
          asOf: EVAL_AT,
          limit: limit as number,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await h.commandService.expireDueProposals({
          auth: mgrAuth,
          asOf: EVAL_AT,
          limit: limit as number,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }
    expect(txSpy).not.toHaveBeenCalled();

    // Valid bounds 1 and 500 succeed.
    expect(
      await h.proposals.expireDueProposals({ workspaceId: WS, actorUserId: 'mgr-1', asOf: EVAL_AT, limit: 1 }),
    ).toMatchObject({ kind: 'completed', result: { expiredProposalIds: [], releasedBuckets: [] } });
    expect(
      await h.commandService.expireDueProposals({ auth: mgrAuth, asOf: EVAL_AT, limit: 500 }),
    ).toMatchObject({ kind: 'completed', result: { expiredProposalIds: [], releasedBuckets: [] } });
    expect(txSpy).toHaveBeenCalledTimes(2);
  });

  it('orders listExpiredActiveProposals by expiresAt ASC, proposalId ASC and bounds limit 1..500 matching PG', async () => {
    const store = new TransactionalMemoryDistributionStore();
    const bucketKey = `${WS}|policy:pol-default|user:sales-a|day:2026-11-29`;

    const pLate = makeStoredProposal({
      proposalId: '11111111-1111-4111-8111-111111111111',
      idempotencyKey: 'k-late',
      leadId: LEAD_A,
      bucketKey,
      expiresAt: '2026-11-29T10:30:00.000Z',
    });
    const pTieHighId = makeStoredProposal({
      proposalId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      idempotencyKey: 'k-tie-high',
      leadId: LEAD_B,
      bucketKey,
      expiresAt: '2026-11-29T10:10:00.000Z',
    });
    const pTieLowId = makeStoredProposal({
      proposalId: '22222222-2222-4222-8222-222222222222',
      idempotencyKey: 'k-tie-low',
      leadId: LEAD_C,
      bucketKey,
      expiresAt: '2026-11-29T10:10:00.000Z',
    });

    await store.withTransaction(async (tx) => {
      await tx.insertProposal({ idempotencyKey: pLate.idempotencyKey, workspaceId: WS, requestDigest: pLate.requestDigest, proposal: pLate });
      await tx.insertProposal({ idempotencyKey: pTieHighId.idempotencyKey, workspaceId: WS, requestDigest: pTieHighId.requestDigest, proposal: pTieHighId });
      await tx.insertProposal({ idempotencyKey: pTieLowId.idempotencyKey, workspaceId: WS, requestDigest: pTieLowId.requestDigest, proposal: pTieLowId });
    });

    const asOf = new Date('2026-11-29T11:00:00.000Z');
    const allDue = await store.withTransaction((tx) => tx.listExpiredActiveProposals(WS, asOf, 10));
    expect(allDue.map((p) => p.proposalId)).toEqual([
      pTieLowId.proposalId,
      pTieHighId.proposalId,
      pLate.proposalId,
    ]);

    const firstTwo = await store.withTransaction((tx) => tx.listExpiredActiveProposals(WS, asOf, 2));
    expect(firstTwo.map((p) => p.proposalId)).toEqual([pTieLowId.proposalId, pTieHighId.proposalId]);

    // Lower clamp matches PG (`Math.max(1, Math.min(limit, 500))`).
    const clampedLow = await store.withTransaction((tx) => tx.listExpiredActiveProposals(WS, asOf, 0));
    expect(clampedLow.map((p) => p.proposalId)).toEqual([pTieLowId.proposalId]);
  });

  it('enforces active lead uniqueness on insertProposal (matching PG partial unique index) and allows re-insert after expiry', async () => {
    const store = new TransactionalMemoryDistributionStore();
    const bucketKey = `${WS}|policy:pol-default|user:sales-a|day:2026-11-29`;
    const p1 = makeStoredProposal({
      proposalId: '11111111-1111-4111-8111-111111111111',
      idempotencyKey: 'k-lead-1',
      leadId: LEAD_A,
      bucketKey,
      expiresAt: '2026-11-29T10:30:00.000Z',
    });
    const p2SameLead = makeStoredProposal({
      proposalId: '22222222-2222-4222-8222-222222222222',
      idempotencyKey: 'k-lead-2',
      leadId: LEAD_A.toUpperCase() as LeadId,
      bucketKey,
      expiresAt: '2026-11-29T10:40:00.000Z',
    });

    await store.withTransaction((tx) =>
      tx.insertProposal({ idempotencyKey: p1.idempotencyKey, workspaceId: WS, requestDigest: p1.requestDigest, proposal: p1 }),
    );

    await expect(
      store.withTransaction((tx) =>
        tx.insertProposal({
          idempotencyKey: p2SameLead.idempotencyKey,
          workspaceId: WS,
          requestDigest: p2SameLead.requestDigest,
          proposal: p2SameLead,
        }),
      ),
    ).rejects.toThrow('duplicate_active_lead_proposal');

    // Once p1 transitions out of 'proposed', a new active proposal for LEAD_A can be inserted.
    await store.withTransaction(async (tx) => {
      await tx.transitionProposalStatus({
        workspaceId: WS,
        proposalId: p1.proposalId,
        nextStatus: 'expired',
        reason: 'PROPOSAL_TTL_EXPIRED',
        resolvedAt: new Date('2026-11-29T10:31:00.000Z'),
      });
      await tx.insertProposal({
        idempotencyKey: p2SameLead.idempotencyKey,
        workspaceId: WS,
        requestDigest: p2SameLead.requestDigest,
        proposal: p2SameLead,
      });
    });

    expect((await store.listProposals(WS)).map((p) => p.status)).toEqual(['expired', 'proposed']);
  });

  it('includes dayKey in CAPACITY_RESERVED and CAPACITY_RELEASED audit details and rolls back policy revisions on tx failure', async () => {
    const h = makeHarness();
    const pol1 = makePolicy({ policyId: 'pol-audit-day', revision: 1 });
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: pol1 });

    // Policy rollback when POLICY_RECORDED audit fails mid-transaction.
    h.store.failNextAppendAuditEvent = 'POLICY_RECORDED';
    await expect(
      h.commandService.recordPolicyRevision({
        auth: adminAuth,
        policy: { ...pol1, revision: 2, dailyCapacityLimit: 9 },
      }),
    ).rejects.toThrow('simulated_audit_failure:POLICY_RECORDED');

    expect(await h.store.getPolicyRevision(WS, pol1.policyId, 2)).toBeNull();
    const activePolicies = await h.store.listActivePolicies(WS);
    expect(activePolicies).toHaveLength(1);
    expect(activePolicies[0].revision).toBe(1);

    // Reserve + expire sweep records dayKey in both CAPACITY_RESERVED and CAPACITY_RELEASED audit details.
    const created = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-daykey-1',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: EVAL_AT,
      ttlSeconds: 60,
    });
    expect(created.kind).toBe('proposed');
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    const swept = await h.commandService.expireDueProposals({
      auth: mgrAuth,
      asOf: new Date(EVAL_AT.getTime() + 120_000),
      limit: 10,
    });
    expect(swept).toMatchObject({
      kind: 'completed',
      result: { expiredProposalIds: [created.proposal.proposalId] },
    });

    const audits = await h.store.listAuditForWorkspace(WS);
    const reservedAudit = audits.find((a) => a.eventType === 'CAPACITY_RESERVED');
    const releasedAudit = audits.find((a) => a.eventType === 'CAPACITY_RELEASED');
    expect(reservedAudit?.details).toMatchObject({
      bucketKey: created.proposal.bucketKey,
      dayKey: '2026-11-29',
      reservedCount: 1,
    });
    expect(releasedAudit?.details).toMatchObject({
      bucketKey: created.proposal.bucketKey,
      dayKey: '2026-11-29',
      reservedCount: 0,
      reason: 'PROPOSAL_TTL_EXPIRED',
    });
  });

  it('preserves fail-closed whole-batch rollback when one proposal in a sweep batch hits a release anomaly', async () => {
    const h = makeHarness();
    const pol = makePolicy({ policyId: 'pol-batch-fc', dailyCapacityLimit: 5 });
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: pol });

    const p1 = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-fc-1',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: EVAL_AT,
      ttlSeconds: 60,
    });
    const p2 = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-fc-2',
      leadId: LEAD_B,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: EVAL_AT,
      ttlSeconds: 60,
    });
    if (p1.kind !== 'proposed' || p2.kind !== 'proposed') throw new Error('expected two proposals');

    // Corrupt second bucket reservation to 0 via direct release so sweep encounters an anomaly mid-batch.
    await h.store.withTransaction((tx) =>
      tx.releaseCapacity({
        workspaceId: WS,
        bucketKey: p2.proposal.bucketKey,
        actorUserId: 'admin-1',
        proposalId: p2.proposal.proposalId,
        leadId: LEAD_B,
        reason: 'SIMULATED_ANOMALY',
      }),
    );
    const auditsBefore = (await h.store.listAuditForWorkspace(WS)).length;

    await expect(
      h.commandService.expireDueProposals({
        auth: mgrAuth,
        asOf: new Date(EVAL_AT.getTime() + 120_000),
        limit: 10,
      }),
    ).rejects.toThrow(/distribution_capacity_release_zero_reservation/);

    // Both proposals remain 'proposed', first bucket reservation is restored, and zero partial audit rows committed.
    expect((await h.store.findProposalById(WS, p1.proposal.proposalId))?.status).toBe('proposed');
    expect((await h.store.findProposalById(WS, p2.proposal.proposalId))?.status).toBe('proposed');
    expect(h.store.getCapacityCount(WS, p1.proposal.bucketKey)).toBe(1);
    expect((await h.store.listAuditForWorkspace(WS)).length).toBe(auditsBefore);
  });
});
