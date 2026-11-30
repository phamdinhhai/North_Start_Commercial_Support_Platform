import { describe, expect, it, vi } from 'vitest';
import type { LeadId } from '../../domain/lead/lead';
import type { DistributionPolicy, DistributionProposal } from '../../domain/distribution/distribution.types';
import type { DistributionPersistenceStore, DistributionTransaction } from '../../ports/distribution';
import type { MembershipReader, WorkspaceMembership } from '../../ports/auth';
import { resolveAuthoritativeLeadSnapshot, runProposalStaleDetection } from './distribution-lifecycle.helpers';

const WS_ID = 'ws-stale-unit';
const LEAD_ID = '33333333-3333-4333-8333-333333333333' as LeadId;
const PROPOSAL_ID = '44444444-4444-4444-8444-444444444444';

function makeProposal(overrides: Partial<DistributionProposal> = {}): DistributionProposal {
  return {
    proposalId: PROPOSAL_ID,
    idempotencyKey: 'idem-unit-1',
    requestDigest: 'v1:HMAC-SHA256:k1:' + 'a'.repeat(64),
    workspaceId: WS_ID,
    leadId: LEAD_ID,
    proposedRecipientUserId: 'sales-1',
    proposedByActorId: 'mgr-1',
    policyId: 'pol-1',
    policyRevision: 1,
    bucketKey: `${WS_ID}:policy:pol-1:2026-11-28`,
    dayKey: '2026-11-28',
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
      bucketKey: `${WS_ID}:policy:pol-1:2026-11-28`,
      tieBreaker: 'user_id_lexicographical',
      selectedUserId: 'sales-1',
      candidateEvaluations: [],
    },
    createdAt: '2026-11-28T10:00:00.000Z',
    expiresAt: '2026-11-28T10:10:00.000Z',
    resolvedAt: null,
    ...overrides,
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
    dailyCapacityLimit: 1,
    eligibleRoles: ['sales'],
    criteria: {},
    candidates: [{ userId: 'sales-1' }],
    ...overrides,
  };
}

const ACTIVE_MANAGER: WorkspaceMembership = {
  id: 'mem-mgr-1',
  workspaceId: WS_ID,
  userId: 'mgr-1',
  baseRole: 'manager',
  status: 'active',
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  revokedAt: null,
};

function makeHarness(
  proposal: DistributionProposal,
  policies: readonly DistributionPolicy[],
  recipientMemberships: WorkspaceMembership[],
  actorMembership: WorkspaceMembership | null = ACTIVE_MANAGER,
) {
  const transitionProposalStatus = vi.fn(async (input: { nextStatus: 'expired' | 'stale'; reason: string; resolvedAt: Date }) => ({
    ...proposal,
    status: input.nextStatus,
    statusReason: input.reason,
    resolvedAt: input.resolvedAt.toISOString(),
  }));
  const releaseCapacity = vi.fn(async () => 0);
  const appendAudit = vi.fn(async () => undefined);

  const tx: DistributionTransaction = {
    lockIdempotencyScope: vi.fn(async () => undefined),
    lockLeadProposalScope: vi.fn(async () => undefined),
    findProposalById: vi.fn(async () => proposal),
    findProposalByIdempotencyKey: vi.fn(async () => null),
    findActiveProposalByLead: vi.fn(async () => proposal),
    listActivePolicies: vi.fn(async () => policies),
    getCapacityForUpdate: vi.fn(async () => ({ bucketKey: proposal.bucketKey, dayKey: proposal.dayKey, reservedCount: 1 })),
    tryReserveCapacity: vi.fn(async () => ({ reserved: true, reservedCount: 1 })),
    releaseCapacity,
    getLastAssignedAt: vi.fn(async () => null),
    getActiveProposalCount: vi.fn(async () => 1),
    insertProposal: vi.fn(async () => undefined),
    transitionProposalStatus,
    appendAudit,
    listExpiredActiveProposals: vi.fn(async () => []),
  };

  const store: DistributionPersistenceStore = {
    recordPolicyRevision: vi.fn(),
    listActivePolicies: vi.fn(async () => policies),
    getPolicyRevision: vi.fn(async () => null),
    withTransaction: vi.fn(async (fn) => fn(tx)),
    findProposalById: vi.fn(async () => proposal),
    listProposals: vi.fn(async () => [proposal]),
    listAuditForWorkspace: vi.fn(async () => []),
  };

  const membershipReader: Pick<MembershipReader, 'listActive'> = {
    listActive: vi.fn(async (userId: string) => {
      if (userId === 'mgr-1') return actorMembership ? [actorMembership] : [];
      return recipientMemberships;
    }),
  };

  return { store, membershipReader, transitionProposalStatus, releaseCapacity, appendAudit };
}

describe('runProposalStaleDetection — expiry precedence', () => {
  it('transitions a proposed proposal past expiresAt to expired (not stale) even when stale reasons exist', async () => {
    const proposal = makeProposal();
    const { store, membershipReader, transitionProposalStatus, releaseCapacity, appendAudit } = makeHarness(
      proposal,
      [], // policy inactive/superseded
      [], // recipient membership revoked
    );

    const checkedAt = new Date('2026-11-28T10:10:00.000Z'); // exact expiresAt boundary
    const outcome = await runProposalStaleDetection(store, membershipReader, {
      workspaceId: WS_ID,
      actorUserId: 'mgr-1',
      proposalId: PROPOSAL_ID,
      currentLead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'Accepted', existingOwnerUserId: 'other-sales' },
      checkedAt,
    });

    expect(outcome.kind).toBe('checked');
    if (outcome.kind !== 'checked') throw new Error('expected checked');
    expect(outcome.result.stale).toBe(false);
    expect(outcome.result.reasons).toEqual([]);
    expect(outcome.result.proposal.status).toBe('expired');
    expect(outcome.result.proposal.statusReason).toBe('PROPOSAL_TTL_EXPIRED');

    expect(transitionProposalStatus).toHaveBeenCalledWith({
      workspaceId: WS_ID,
      proposalId: PROPOSAL_ID,
      nextStatus: 'expired',
      reason: 'PROPOSAL_TTL_EXPIRED',
      resolvedAt: checkedAt,
    });
    expect(releaseCapacity).toHaveBeenCalledWith({
      workspaceId: WS_ID,
      bucketKey: proposal.bucketKey,
      actorUserId: 'mgr-1',
      proposalId: PROPOSAL_ID,
      leadId: LEAD_ID,
      reason: 'PROPOSAL_TTL_EXPIRED',
    });
    expect(appendAudit).toHaveBeenCalledWith({
      workspaceId: WS_ID,
      proposalId: PROPOSAL_ID,
      leadId: LEAD_ID,
      policyId: proposal.policyId,
      policyRevision: proposal.policyRevision,
      eventType: 'PROPOSAL_EXPIRED',
      actorUserId: 'mgr-1',
      details: { expiresAt: proposal.expiresAt, checkedAt: checkedAt.toISOString() },
    });
  });

  it('transitions a proposed proposal past expiresAt to expired even when no stale reasons exist', async () => {
    const proposal = makeProposal();
    const activeMembership: WorkspaceMembership = {
      id: 'mem-1',
      workspaceId: WS_ID,
      userId: 'sales-1',
      baseRole: 'sales',
      status: 'active',
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      revokedAt: null,
    };
    const { store, membershipReader, transitionProposalStatus, releaseCapacity, appendAudit } = makeHarness(
      proposal,
      [makePolicy()],
      [activeMembership],
    );

    const checkedAt = new Date('2026-11-28T10:15:00.000Z');
    const outcome = await runProposalStaleDetection(store, membershipReader, {
      workspaceId: WS_ID,
      actorUserId: 'mgr-1',
      proposalId: PROPOSAL_ID,
      currentLead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New' },
      checkedAt,
    });

    expect(outcome.kind).toBe('checked');
    if (outcome.kind !== 'checked') throw new Error('expected checked');
    expect(outcome.result.stale).toBe(false);
    expect(outcome.result.reasons).toEqual([]);
    expect(outcome.result.proposal.status).toBe('expired');
    expect(transitionProposalStatus).toHaveBeenCalledWith(expect.objectContaining({ nextStatus: 'expired' }));
    expect(releaseCapacity).toHaveBeenCalledWith(expect.objectContaining({ reason: 'PROPOSAL_TTL_EXPIRED' }));
    expect(appendAudit).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'PROPOSAL_EXPIRED' }));
  });

  it('still marks an unexpired proposed proposal as stale when stale conditions apply', async () => {
    const proposal = makeProposal();
    const { store, membershipReader, transitionProposalStatus, releaseCapacity, appendAudit } = makeHarness(
      proposal,
      [makePolicy()],
      [], // recipient membership revoked
    );

    const checkedAt = new Date('2026-11-28T10:09:59.999Z'); // 1ms before expiresAt
    const outcome = await runProposalStaleDetection(store, membershipReader, {
      workspaceId: WS_ID,
      actorUserId: 'mgr-1',
      proposalId: PROPOSAL_ID,
      currentLead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New' },
      checkedAt,
    });

    expect(outcome.kind).toBe('checked');
    if (outcome.kind !== 'checked') throw new Error('expected checked');
    expect(outcome.result.stale).toBe(true);
    expect(outcome.result.reasons).toEqual(['RECIPIENT_MEMBERSHIP_REVOKED']);
    expect(outcome.result.proposal.status).toBe('stale');
    expect(transitionProposalStatus).toHaveBeenCalledWith(expect.objectContaining({ nextStatus: 'stale' }));
    expect(releaseCapacity).toHaveBeenCalledWith(expect.objectContaining({ reason: 'RECIPIENT_MEMBERSHIP_REVOKED' }));
    expect(appendAudit).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'PROPOSAL_MARKED_STALE' }));
  });

  it('refuses a revoked or unauthorized actor before revealing leadId mismatch (no existence/lead oracle) while preserving authorized mismatch and not_found behavior', async () => {
    const proposal = makeProposal();
    const otherLeadId = '55555555-5555-4555-8555-555555555555' as LeadId;
    const checkedAt = new Date('2026-11-28T10:05:00.000Z');

    // 1. Revoked actor with mismatched leadId -> ACTOR_MEMBERSHIP_REVOKED (not INVALID_INPUT), and no lead lock taken.
    const revokedHarness = makeHarness(proposal, [makePolicy()], [], null);
    const revokedRes = await runProposalStaleDetection(revokedHarness.store, revokedHarness.membershipReader, {
      workspaceId: WS_ID,
      actorUserId: 'mgr-1',
      proposalId: PROPOSAL_ID,
      currentLead: { leadId: otherLeadId, workspaceId: WS_ID, status: 'New' },
      checkedAt,
    });
    expect(revokedRes).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });
    expect(revokedHarness.transitionProposalStatus).not.toHaveBeenCalled();

    // 2. Unauthorized actor (viewer) with mismatched leadId -> ACTOR_UNAUTHORIZED (not INVALID_INPUT).
    const viewerMembership: WorkspaceMembership = {
      ...ACTIVE_MANAGER,
      id: 'mem-viewer',
      baseRole: 'viewer',
    };
    const viewerHarness = makeHarness(proposal, [makePolicy()], [], viewerMembership);
    const viewerRes = await runProposalStaleDetection(viewerHarness.store, viewerHarness.membershipReader, {
      workspaceId: WS_ID,
      actorUserId: 'mgr-1',
      proposalId: PROPOSAL_ID,
      currentLead: { leadId: otherLeadId, workspaceId: WS_ID, status: 'New' },
      checkedAt,
    });
    expect(viewerRes).toMatchObject({ kind: 'refused', code: 'ACTOR_UNAUTHORIZED' });

    // 3. Authorized manager with mismatched leadId still receives INVALID_INPUT.
    const authorizedHarness = makeHarness(proposal, [makePolicy()], [], ACTIVE_MANAGER);
    const mismatchRes = await runProposalStaleDetection(authorizedHarness.store, authorizedHarness.membershipReader, {
      workspaceId: WS_ID,
      actorUserId: 'mgr-1',
      proposalId: PROPOSAL_ID,
      currentLead: { leadId: otherLeadId, workspaceId: WS_ID, status: 'New' },
      checkedAt,
    });
    expect(mismatchRes).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    // 4. Authorized manager with missing proposal still receives not_found; revoked actor receives ACTOR_MEMBERSHIP_REVOKED.
    const missingStoreAuth: DistributionPersistenceStore = {
      ...authorizedHarness.store,
      withTransaction: vi.fn(async (fn) =>
        fn({
          lockIdempotencyScope: vi.fn(async () => undefined),
          lockLeadProposalScope: vi.fn(async () => undefined),
          findProposalById: vi.fn(async () => null),
          findProposalByIdempotencyKey: vi.fn(async () => null),
          findActiveProposalByLead: vi.fn(async () => null),
          listActivePolicies: vi.fn(async () => []),
          getCapacityForUpdate: vi.fn(async () => ({ bucketKey: '', dayKey: '', reservedCount: 0 })),
          tryReserveCapacity: vi.fn(async () => ({ reserved: false, reservedCount: 0 })),
          releaseCapacity: vi.fn(async () => 0),
          getLastAssignedAt: vi.fn(async () => null),
          getActiveProposalCount: vi.fn(async () => 0),
          insertProposal: vi.fn(async () => undefined),
          transitionProposalStatus: vi.fn(async () => null),
          appendAudit: vi.fn(async () => undefined),
          listExpiredActiveProposals: vi.fn(async () => []),
        }),
      ),
    };
    const notFoundAuth = await runProposalStaleDetection(missingStoreAuth, authorizedHarness.membershipReader, {
      workspaceId: WS_ID,
      actorUserId: 'mgr-1',
      proposalId: PROPOSAL_ID,
      currentLead: { leadId: otherLeadId, workspaceId: WS_ID, status: 'New' },
      checkedAt,
    });
    expect(notFoundAuth).toEqual({ kind: 'not_found' });

    const notFoundRevoked = await runProposalStaleDetection(missingStoreAuth, revokedHarness.membershipReader, {
      workspaceId: WS_ID,
      actorUserId: 'mgr-1',
      proposalId: PROPOSAL_ID,
      currentLead: { leadId: otherLeadId, workspaceId: WS_ID, status: 'New' },
      checkedAt,
    });
    expect(notFoundRevoked).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });
  });

  it('validates proposalId/leadId UUIDs before findProposalById and preserves actor authorization precedence (no 22P02 or oracle)', async () => {
    const proposal = makeProposal();
    const checkedAt = new Date('2026-11-28T10:05:00.000Z');
    const findProposalById = vi.fn(async () => {
      throw new Error('should_not_query_invalid_uuid');
    });

    const makeCheckingStore = (): DistributionPersistenceStore => ({
      recordPolicyRevision: vi.fn(),
      listActivePolicies: vi.fn(async () => []),
      getPolicyRevision: vi.fn(async () => null),
      withTransaction: vi.fn(async (fn) =>
        fn({
          lockIdempotencyScope: vi.fn(async () => undefined),
          lockLeadProposalScope: vi.fn(async () => undefined),
          findProposalById,
          findProposalByIdempotencyKey: vi.fn(async () => null),
          findActiveProposalByLead: vi.fn(async () => null),
          listActivePolicies: vi.fn(async () => []),
          getCapacityForUpdate: vi.fn(async () => ({ bucketKey: '', dayKey: '', reservedCount: 0 })),
          tryReserveCapacity: vi.fn(async () => ({ reserved: false, reservedCount: 0 })),
          releaseCapacity: vi.fn(async () => 0),
          getLastAssignedAt: vi.fn(async () => null),
          getActiveProposalCount: vi.fn(async () => 0),
          insertProposal: vi.fn(async () => undefined),
          transitionProposalStatus: vi.fn(async () => null),
          appendAudit: vi.fn(async () => undefined),
          listExpiredActiveProposals: vi.fn(async () => []),
        }),
      ),
      findProposalById,
      listProposals: vi.fn(async () => []),
      listAuditForWorkspace: vi.fn(async () => []),
    });

    const authHarness = makeHarness(proposal, [makePolicy()], [], ACTIVE_MANAGER);
    const revokedHarness = makeHarness(proposal, [makePolicy()], [], null);
    const viewerHarness = makeHarness(proposal, [makePolicy()], [], {
      ...ACTIVE_MANAGER,
      id: 'mem-viewer-invalid',
      baseRole: 'viewer',
    });

    // Authorized actor with non-UUID proposalId -> INVALID_INPUT without calling findProposalById.
    expect(
      await runProposalStaleDetection(makeCheckingStore(), authHarness.membershipReader, {
        workspaceId: WS_ID,
        actorUserId: 'mgr-1',
        proposalId: 'not-a-uuid',
        currentLead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New' },
        checkedAt,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    // Revoked / unauthorized actor with non-UUID proposalId or leadId -> authorization refusal without hitting findProposalById.
    expect(
      await runProposalStaleDetection(makeCheckingStore(), revokedHarness.membershipReader, {
        workspaceId: WS_ID,
        actorUserId: 'mgr-1',
        proposalId: 'not-a-uuid',
        currentLead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New' },
        checkedAt,
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    expect(
      await runProposalStaleDetection(makeCheckingStore(), viewerHarness.membershipReader, {
        workspaceId: WS_ID,
        actorUserId: 'mgr-1',
        proposalId: PROPOSAL_ID,
        currentLead: { leadId: 'bad-lead-id' as LeadId, workspaceId: WS_ID, status: 'New' },
        checkedAt,
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_UNAUTHORIZED' });

    // Whitespace-only existingOwnerUserId fails closed as INVALID_INPUT.
    expect(
      await runProposalStaleDetection(makeCheckingStore(), authHarness.membershipReader, {
        workspaceId: WS_ID,
        actorUserId: 'mgr-1',
        proposalId: PROPOSAL_ID,
        currentLead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: '   ' },
        checkedAt,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    expect(findProposalById).not.toHaveBeenCalled();
  });
});

describe('resolveAuthoritativeLeadSnapshot — transaction-local Lead fence', () => {
  it('rejects cross-workspace authoritative Lead row fail-closed (I-09)', async () => {
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => ({
        leadId: LEAD_ID,
        workspaceId: 'ws-foreign',
        status: 'New' as const,
        ownerUserId: null,
        version: 1,
      })),
    } as unknown as DistributionTransaction;

    const res = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', leadVersion: 1 },
      'propose_fence',
    );
    expect(res).toMatchObject({ ok: false, code: 'WORKSPACE_MISMATCH' });
  });

  it('rejects missing authoritative row when leadVersion was supplied, and preserves synthetic snapshot when no lead row exists and leadVersion is omitted', async () => {
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => null),
    } as unknown as DistributionTransaction;

    const withVersion = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', leadVersion: 1 },
      'propose_fence',
    );
    expect(withVersion).toMatchObject({ ok: false, code: 'LEAD_SNAPSHOT_STALE' });

    const withoutVersion = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', productId: 'prod-1', branchId: 'br-1' },
      'propose_fence',
    );
    expect(withoutVersion).toEqual({
      ok: true,
      lead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', productId: 'prod-1', branchId: 'br-1' },
    });
  });

  it('rejects stale revision/owner/status in propose_fence mode while preserving productId/branchId when aligned', async () => {
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => ({
        leadId: LEAD_ID,
        workspaceId: WS_ID,
        status: 'New' as const,
        ownerUserId: null,
        version: 2,
      })),
    } as unknown as DistributionTransaction;

    const okRes = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null, leadVersion: 2, productId: 'p1', branchId: 'b1' },
      'propose_fence',
    );
    expect(okRes).toEqual({
      ok: true,
      lead: { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null, leadVersion: 2, productId: 'p1', branchId: 'b1' },
    });

    const staleRev = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: 'p1', branchId: 'b1' },
      'propose_fence',
    );
    expect(staleRev).toMatchObject({ ok: false, code: 'LEAD_SNAPSHOT_STALE' });
  });

  it('fails closed on unrecognized persisted Lead status rather than falling back to synthetic snapshot', async () => {
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => ({
        leadId: LEAD_ID,
        workspaceId: WS_ID,
        status: 'CorruptedFutureStatus',
        ownerUserId: null,
        version: 4,
      })),
    } as unknown as DistributionTransaction;

    // Even when caller omitted leadVersion and supplied status: 'New', persisted invalid status MUST fail closed.
    const proposeRes = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null },
      'propose_fence',
    );
    expect(proposeRes).toMatchObject({ ok: false, code: 'LEAD_STATE_INELIGIBLE' });

    const staleRes = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: null },
      'stale_evaluate',
    );
    expect(staleRes).toMatchObject({ ok: false, code: 'LEAD_STATE_INELIGIBLE' });
  });

  it('normalizes authoritative returned leadId and ownerUserId consistently', async () => {
    const ownerUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const tx = {
      findAuthoritativeLeadForShare: vi.fn(async () => ({
        leadId: ` ${LEAD_ID.toUpperCase()} ` as LeadId,
        workspaceId: WS_ID,
        status: 'New' as const,
        ownerUserId: `  ${ownerUuid.toUpperCase()}  `,
        version: 2,
      })),
    } as unknown as DistributionTransaction;

    const res = await resolveAuthoritativeLeadSnapshot(
      tx,
      WS_ID,
      { leadId: LEAD_ID, workspaceId: WS_ID, status: 'New', existingOwnerUserId: ownerUuid, leadVersion: 2 },
      'propose_fence',
    );
    expect(res).toEqual({
      ok: true,
      lead: {
        leadId: LEAD_ID,
        workspaceId: WS_ID,
        status: 'New',
        existingOwnerUserId: ownerUuid,
        leadVersion: 2,
      },
    });
  });
});
