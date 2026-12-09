import { describe, expect, it, vi } from 'vitest';
import type { LeadId } from '../../domain/lead/lead';
import type { DistributionPolicy, DistributionProposal } from '../../domain/distribution/distribution.types';
import type { DistributionPersistenceStore, DistributionTransaction } from '../../ports/distribution';
import type { MembershipReader, WorkspaceMembership } from '../../ports/auth';
import {
  loadLockedCandidateRuntime,
  runProposalExpirationSweep,
} from './distribution-capacity.helpers';

const WS_ID = 'ws-cap-unit';
const EVAL_AT = new Date('2026-11-30T10:00:00.000Z');
const AS_OF = new Date('2026-11-30T11:00:00.000Z');
const DAY_KEY = '2026-11-30';

const ACTIVE_MANAGER: WorkspaceMembership = {
  id: 'mem-mgr-cap',
  workspaceId: WS_ID,
  userId: 'mgr-1',
  baseRole: 'manager',
  status: 'active',
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  revokedAt: null,
};

function makeSalesMembership(userId: string): WorkspaceMembership {
  return {
    id: `mem-${userId}`,
    workspaceId: WS_ID,
    userId,
    baseRole: 'sales',
    status: 'active',
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    revokedAt: null,
  };
}

function makeProposal(input: {
  proposalId: string;
  leadId: LeadId;
  bucketKey: string;
  expiresAt: string;
}): DistributionProposal {
  return {
    proposalId: input.proposalId,
    idempotencyKey: `idem-${input.proposalId}`,
    requestDigest: 'v1:HMAC-SHA256:k1:' + 'a'.repeat(64),
    workspaceId: WS_ID,
    leadId: input.leadId,
    proposedRecipientUserId: 'sales-z',
    proposedByActorId: 'mgr-1',
    policyId: 'pol-1',
    policyRevision: 1,
    bucketKey: input.bucketKey,
    dayKey: DAY_KEY,
    status: 'proposed',
    statusReason: null,
    requiresRecipientAcceptance: true,
    ownershipMutated: false,
    leadStateMutated: false,
    fairnessDisclosure: {
      strategy: 'round_robin',
      policyId: 'pol-1',
      policyRevision: 1,
      capacityScope: 'per_policy',
      bucketKey: input.bucketKey,
      tieBreaker: 'user_id_lexicographical',
      selectedUserId: 'sales-z',
      candidateEvaluations: [],
    },
    createdAt: '2026-11-30T09:00:00.000Z',
    expiresAt: input.expiresAt,
    resolvedAt: null,
  };
}

function makePolicy(overrides: Partial<DistributionPolicy> = {}): DistributionPolicy {
  return {
    policyId: 'pol-1',
    workspaceId: WS_ID,
    revision: 1,
    active: true,
    priority: 10,
    overlapResolution: 'fail_closed_conflict',
    capacityScope: 'per_policy',
    fairnessStrategy: 'round_robin',
    dailyCapacityLimit: 2,
    eligibleRoles: ['sales'],
    criteria: {},
    candidates: [{ userId: 'sales-z' }, { userId: 'sales-a' }, { userId: 'sales-m' }],
    ...overrides,
  };
}

describe('distribution capacity safety — deterministic bucket lock ordering & release anomaly rollback', () => {
  it('runProposalExpirationSweep transitions due proposals first, then releases capacity buckets in canonical sorted bucketKey order (never proposal expiry order)', async () => {
    // Proposal P1 expires earlier with bucket Z; P2 expires later with bucket A; P3 expires middle with bucket M.
    const pZ = makeProposal({
      proposalId: '11111111-1111-4111-8111-111111111111',
      leadId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' as LeadId,
      bucketKey: `${WS_ID}|policy:pol-1|user:sales-z|day:${DAY_KEY}`,
      expiresAt: '2026-11-30T10:01:00.000Z',
    });
    const pM = makeProposal({
      proposalId: '22222222-2222-4222-8222-222222222222',
      leadId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2' as LeadId,
      bucketKey: `${WS_ID}|policy:pol-1|user:sales-m|day:${DAY_KEY}`,
      expiresAt: '2026-11-30T10:02:00.000Z',
    });
    const pA = makeProposal({
      proposalId: '33333333-3333-4333-8333-333333333333',
      leadId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3' as LeadId,
      bucketKey: `${WS_ID}|policy:pol-1|user:sales-a|day:${DAY_KEY}`,
      expiresAt: '2026-11-30T10:03:00.000Z',
    });

    const events: string[] = [];
    const tx: DistributionTransaction = {
      lockIdempotencyScope: vi.fn(async () => undefined),
      lockLeadProposalScope: vi.fn(async () => undefined),
      findProposalById: vi.fn(async () => null),
      findProposalByIdempotencyKey: vi.fn(async () => null),
      findActiveProposalByLead: vi.fn(async () => null),
      listActivePolicies: vi.fn(async () => []),
      getCapacityForUpdate: vi.fn(async () => ({ bucketKey: '', dayKey: DAY_KEY, reservedCount: 0 })),
      tryReserveCapacity: vi.fn(async () => ({ reserved: true, reservedCount: 1 })),
      releaseCapacity: vi.fn(async (input) => {
        events.push(`release:${input.bucketKey}`);
        return 0;
      }),
      getLastAssignedAt: vi.fn(async () => null),
      getActiveProposalCount: vi.fn(async () => 0),
      insertProposal: vi.fn(async () => undefined),
      transitionProposalStatus: vi.fn(async (input) => {
        events.push(`transition:${input.proposalId}`);
        const found = [pZ, pM, pA].find((p) => p.proposalId === input.proposalId)!;
        return {
          ...found,
          status: input.nextStatus,
          statusReason: input.reason,
          resolvedAt: input.resolvedAt.toISOString(),
        };
      }),
      appendAudit: vi.fn(async (entry) => {
        events.push(`audit:${entry.eventType}:${entry.proposalId}`);
      }),
      listExpiredActiveProposals: vi.fn(async () => [pZ, pM, pA]),
    };

    const store: DistributionPersistenceStore = {
      recordPolicyRevision: vi.fn(),
      listActivePolicies: vi.fn(async () => []),
      getPolicyRevision: vi.fn(async () => null),
      withTransaction: vi.fn(async (fn) => fn(tx)),
      findProposalById: vi.fn(async () => null),
      listProposals: vi.fn(async () => []),
      listAuditForWorkspace: vi.fn(async () => []),
    };

    const membershipReader: Pick<MembershipReader, 'listActive'> = {
      listActive: vi.fn(async () => [ACTIVE_MANAGER]),
    };

    const res = await runProposalExpirationSweep(store, membershipReader, {
      workspaceId: WS_ID,
      actorUserId: 'mgr-1',
      asOf: AS_OF,
    });

    expect(res.kind).toBe('completed');
    if (res.kind !== 'completed') throw new Error('expected completed');

    // All status transitions happen in expiry order first, then capacity releases happen in sorted bucket order (A, M, Z).
    expect(events).toEqual([
      `transition:${pZ.proposalId}`,
      `transition:${pM.proposalId}`,
      `transition:${pA.proposalId}`,
      `release:${pA.bucketKey}`,
      `audit:PROPOSAL_EXPIRED:${pA.proposalId}`,
      `release:${pM.bucketKey}`,
      `audit:PROPOSAL_EXPIRED:${pM.proposalId}`,
      `release:${pZ.bucketKey}`,
      `audit:PROPOSAL_EXPIRED:${pZ.proposalId}`,
    ]);
    expect(res.result.releasedBuckets).toEqual([pA.bucketKey, pM.bucketKey, pZ.bucketKey]);
    expect(res.result.expiredProposalIds).toEqual([pA.proposalId, pM.proposalId, pZ.proposalId]);
  });

  it('loadLockedCandidateRuntime interleaves pending auto-expiry release in canonical sorted bucketKey order with candidate locks', async () => {
    const policy = makePolicy({
      candidates: [{ userId: 'sales-z' }, { userId: 'sales-a' }],
    });
    const bucketA = `${WS_ID}|policy:pol-1|user:sales-a|day:${DAY_KEY}`;
    const bucketZ = `${WS_ID}|policy:pol-1|user:sales-z|day:${DAY_KEY}`;

    // Case 1: Expired proposal holds bucket Z (higher than candidate bucket A) -> must lock A BEFORE releasing Z.
    const expiredOnZ = makeProposal({
      proposalId: '44444444-4444-4444-8444-444444444444',
      leadId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1' as LeadId,
      bucketKey: bucketZ,
      expiresAt: '2026-11-30T09:30:00.000Z',
    });

    const lockSequence: string[] = [];
    const tx: DistributionTransaction = {
      lockIdempotencyScope: vi.fn(async () => undefined),
      lockLeadProposalScope: vi.fn(async () => undefined),
      findProposalById: vi.fn(async () => null),
      findProposalByIdempotencyKey: vi.fn(async () => null),
      findActiveProposalByLead: vi.fn(async () => null),
      listActivePolicies: vi.fn(async () => [policy]),
      getCapacityForUpdate: vi.fn(async (_ws, bucketKey, dayKey) => {
        lockSequence.push(`lock:${bucketKey}`);
        return { bucketKey, dayKey, reservedCount: 1 };
      }),
      tryReserveCapacity: vi.fn(async () => ({ reserved: true, reservedCount: 1 })),
      releaseCapacity: vi.fn(async (input) => {
        lockSequence.push(`release:${input.bucketKey}`);
        return 0;
      }),
      getLastAssignedAt: vi.fn(async () => null),
      getActiveProposalCount: vi.fn(async () => 0),
      insertProposal: vi.fn(async () => undefined),
      transitionProposalStatus: vi.fn(async () => null),
      appendAudit: vi.fn(async () => undefined),
      listExpiredActiveProposals: vi.fn(async () => []),
    };

    const membershipReader: Pick<MembershipReader, 'listActive'> = {
      listActive: vi.fn(async (userId: string) => [makeSalesMembership(userId)]),
    };

    const runtime = await loadLockedCandidateRuntime(tx, membershipReader, policy, DAY_KEY, {
      proposal: expiredOnZ,
      actorUserId: 'mgr-1',
      evaluatedAt: EVAL_AT,
    });

    expect(lockSequence).toEqual([`lock:${bucketA}`, `release:${bucketZ}`]);
    // Candidate Z sees the post-release reservedCount (0), while candidate A sees its locked count (1).
    expect(runtime.get('sales-a')?.reservedCount).toBe(1);
    expect(runtime.get('sales-z')?.reservedCount).toBe(0);

    // Case 2: Expired proposal holds a previous-day or foreign-policy bucket strictly between A and Z ->
    // still locked/released in sorted order without calling getCapacityForUpdate on the foreign bucket
    // (avoiding phantom row creation if the bucket is missing).
    const foreignBucket = `${WS_ID}|policy:pol-1|user:sales-m|day:2026-11-29`;
    const expiredForeign = makeProposal({
      proposalId: '55555555-5555-4555-8555-555555555555',
      leadId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2' as LeadId,
      bucketKey: foreignBucket,
      expiresAt: '2026-11-29T23:00:00.000Z',
    });
    lockSequence.length = 0;

    await loadLockedCandidateRuntime(tx, membershipReader, policy, DAY_KEY, {
      proposal: expiredForeign,
      actorUserId: 'mgr-1',
      evaluatedAt: EVAL_AT,
    });

    expect(lockSequence).toEqual([`lock:${bucketA}`, `release:${foreignBucket}`, `lock:${bucketZ}`]);
  });

  it('propagates releaseCapacity anomaly errors during expiration sweep so the transaction rolls back', async () => {
    const p1 = makeProposal({
      proposalId: '66666666-6666-4666-8666-666666666666',
      leadId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1' as LeadId,
      bucketKey: `${WS_ID}|policy:pol-1|user:sales-a|day:${DAY_KEY}`,
      expiresAt: '2026-11-30T10:00:00.000Z',
    });
    const tx: DistributionTransaction = {
      lockIdempotencyScope: vi.fn(async () => undefined),
      lockLeadProposalScope: vi.fn(async () => undefined),
      findProposalById: vi.fn(async () => null),
      findProposalByIdempotencyKey: vi.fn(async () => null),
      findActiveProposalByLead: vi.fn(async () => null),
      listActivePolicies: vi.fn(async () => []),
      getCapacityForUpdate: vi.fn(async () => ({ bucketKey: '', dayKey: DAY_KEY, reservedCount: 0 })),
      tryReserveCapacity: vi.fn(async () => ({ reserved: true, reservedCount: 1 })),
      releaseCapacity: vi.fn(async () => {
        throw new Error(`distribution_capacity_release_zero_reservation:${p1.bucketKey}:0`);
      }),
      getLastAssignedAt: vi.fn(async () => null),
      getActiveProposalCount: vi.fn(async () => 0),
      insertProposal: vi.fn(async () => undefined),
      transitionProposalStatus: vi.fn(async () => ({
        ...p1,
        status: 'expired' as const,
        statusReason: 'PROPOSAL_TTL_EXPIRED',
        resolvedAt: AS_OF.toISOString(),
      })),
      appendAudit: vi.fn(async () => undefined),
      listExpiredActiveProposals: vi.fn(async () => [p1]),
    };

    const store: DistributionPersistenceStore = {
      recordPolicyRevision: vi.fn(),
      listActivePolicies: vi.fn(async () => []),
      getPolicyRevision: vi.fn(async () => null),
      withTransaction: vi.fn(async (fn) => fn(tx)),
      findProposalById: vi.fn(async () => null),
      listProposals: vi.fn(async () => []),
      listAuditForWorkspace: vi.fn(async () => []),
    };
    const membershipReader: Pick<MembershipReader, 'listActive'> = {
      listActive: vi.fn(async () => [ACTIVE_MANAGER]),
    };

    await expect(
      runProposalExpirationSweep(store, membershipReader, {
        workspaceId: WS_ID,
        actorUserId: 'mgr-1',
        asOf: AS_OF,
      }),
    ).rejects.toThrow(/distribution_capacity_release_zero_reservation/);
  });

  it('rejects invalid expireDueProposals command.limit outside integer 1..500 before opening a transaction', async () => {
    const withTransaction = vi.fn(async () => {
      throw new Error('should_not_open_transaction');
    });
    const store: DistributionPersistenceStore = {
      recordPolicyRevision: vi.fn(),
      listActivePolicies: vi.fn(async () => []),
      getPolicyRevision: vi.fn(async () => null),
      withTransaction,
      findProposalById: vi.fn(async () => null),
      listProposals: vi.fn(async () => []),
      listAuditForWorkspace: vi.fn(async () => []),
    };
    const membershipReader: Pick<MembershipReader, 'listActive'> = {
      listActive: vi.fn(async () => [ACTIVE_MANAGER]),
    };

    const invalidLimits: unknown[] = [0, -1, 501, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '10'];
    for (const limit of invalidLimits) {
      const res = await runProposalExpirationSweep(store, membershipReader, {
        workspaceId: WS_ID,
        actorUserId: 'mgr-1',
        asOf: AS_OF,
        limit: limit as number,
      });
      expect(res).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }
    expect(withTransaction).not.toHaveBeenCalled();

    // Boundary values 1 and 500 are accepted and passed through to listExpiredActiveProposals.
    const listExpiredActiveProposals = vi.fn(async () => []);
    const validTx = {
      listExpiredActiveProposals,
    } as unknown as DistributionTransaction;
    const validStore: DistributionPersistenceStore = {
      ...store,
      withTransaction: vi.fn(async (fn) => fn(validTx)),
    };
    for (const validLimit of [1, 500]) {
      const res = await runProposalExpirationSweep(validStore, membershipReader, {
        workspaceId: WS_ID,
        actorUserId: 'mgr-1',
        asOf: AS_OF,
        limit: validLimit,
      });
      expect(res).toEqual({ kind: 'completed', result: { expiredProposalIds: [], releasedBuckets: [] } });
    }
    expect(listExpiredActiveProposals).toHaveBeenNthCalledWith(1, WS_ID, AS_OF, 1);
    expect(listExpiredActiveProposals).toHaveBeenNthCalledWith(2, WS_ID, AS_OF, 500);
  });
});
