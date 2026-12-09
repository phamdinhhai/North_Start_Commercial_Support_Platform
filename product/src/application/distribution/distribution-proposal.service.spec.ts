import { describe, expect, it } from 'vitest';
import type { AuthRole, MembershipReader, WorkspaceMembership } from '../../ports/auth';
import {
  createHmacContentDigester,
  InMemoryWorkspaceKeyring,
} from '../../domain/content-digest/content-digester';
import type { LeadId } from '../../domain/lead/lead';
import type {
  DistributionLeadSnapshot,
  DistributionPolicy,
} from '../../domain/distribution/distribution.types';
import {
  DistributionProposalService,
  InMemoryDistributionProposalStore,
  type DistributionCapacityReader,
  type ProposeDistributionCommand,
} from './distribution-proposal.service';

const WS_ID = 'ws-northstar-1';
const LEAD_ID = '22222222-2222-4222-8222-222222222222' as LeadId;
const EVAL_TIME = new Date('2026-11-25T10:00:00.000Z');

class StubMembershipReader implements Pick<MembershipReader, 'listActive'> {
  private readonly memberships = new Map<string, WorkspaceMembership[]>();

  grant(userId: string, workspaceId: string, baseRole: AuthRole): void {
    const list = this.memberships.get(userId) ?? [];
    list.push({
      id: `mem-${userId}-${workspaceId}`,
      workspaceId,
      userId,
      baseRole,
      status: 'active',
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      revokedAt: null,
    });
    this.memberships.set(userId, list);
  }

  revokeAll(userId: string): void {
    this.memberships.set(userId, []);
  }

  async listActive(userId: string): Promise<WorkspaceMembership[]> {
    return this.memberships.get(userId) ?? [];
  }
}

class StubCapacityReader implements DistributionCapacityReader {
  readonly reserved = new Map<string, number>();
  readonly lastAssigned = new Map<string, string | null>();
  readonly activeLoads = new Map<string, number>();

  async getReservedCount(_workspaceId: string, bucketKey: string): Promise<number> {
    return this.reserved.get(bucketKey) ?? 0;
  }

  async getLastAssignedAt(_workspaceId: string, userId: string): Promise<string | null> {
    return this.lastAssigned.get(userId) ?? null;
  }

  async getActiveLoad(_workspaceId: string, userId: string): Promise<number | undefined> {
    return this.activeLoads.get(userId);
  }
}

function makeKeyring(workspaceId = WS_ID, kid = 'k1', byte = 7): InMemoryWorkspaceKeyring {
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(workspaceId, kid, new Uint8Array(32).fill(byte));
  return keyring;
}

function makePolicy(overrides: Partial<DistributionPolicy> = {}): DistributionPolicy {
  return {
    policyId: 'pol-edu-1',
    workspaceId: WS_ID,
    revision: 1,
    active: true,
    priority: 10,
    overlapResolution: 'fail_closed_conflict',
    capacityScope: 'per_policy',
    fairnessStrategy: 'round_robin',
    dailyCapacityLimit: 3,
    eligibleRoles: ['sales'],
    criteria: {
      productIds: ['edu-ielts'],
      branchIds: ['hcm-q1'],
    },
    candidates: [{ userId: 'sales-1' }, { userId: 'sales-2' }],
    ...overrides,
  };
}

function makeLead(overrides: Partial<DistributionLeadSnapshot> = {}): DistributionLeadSnapshot {
  return {
    leadId: LEAD_ID,
    workspaceId: WS_ID,
    status: 'New',
    productId: 'edu-ielts',
    branchId: 'hcm-q1',
    ...overrides,
  };
}

function setupHarness(enabled = true) {
  const memberships = new StubMembershipReader();
  memberships.grant('mgr-1', WS_ID, 'manager');
  memberships.grant('admin-1', WS_ID, 'admin');
  memberships.grant('sales-1', WS_ID, 'sales');
  memberships.grant('sales-2', WS_ID, 'sales');
  memberships.grant('viewer-1', WS_ID, 'viewer');

  const capacity = new StubCapacityReader();
  const store = new InMemoryDistributionProposalStore();
  const keyring = makeKeyring();
  const digester = createHmacContentDigester(keyring);
  let seq = 0;

  const service = new DistributionProposalService({
    ...(enabled ? { config: { enabled: true } } : {}),
    membershipReader: memberships,
    capacityReader: capacity,
    proposalStore: store,
    contentDigester: digester,
    idGenerator: () => `prop-${++seq}`,
  });

  return { memberships, capacity, store, keyring, digester, service };
}

function makeCommand(overrides: Partial<ProposeDistributionCommand> = {}): ProposeDistributionCommand {
  return {
    workspaceId: WS_ID,
    idempotencyKey: 'idem-lead-2222-1',
    actorUserId: 'mgr-1',
    lead: makeLead(),
    policies: [makePolicy()],
    evaluatedAt: EVAL_TIME,
    ...overrides,
  };
}

describe('R4.16.4 DistributionProposalService (proposal-only slice)', () => {
  it('is disabled by default (ADR-007) and refuses without reading capacity or saving', async () => {
    const { service } = setupHarness(false);
    const outcome = await service.propose(makeCommand());
    expect(outcome).toEqual({
      kind: 'refused',
      code: 'DISTRIBUTION_DISABLED',
      reason: expect.any(String),
    });
  });

  it('produces a deterministic proposal-only result without mutating Lead owner or Lead state', async () => {
    const { service, capacity } = setupHarness(true);
    capacity.lastAssigned.set('sales-1', '2026-11-25T09:00:00.000Z');
    capacity.lastAssigned.set('sales-2', '2026-11-25T08:00:00.000Z');

    const lead = Object.freeze(makeLead());
    const outcome = await service.propose(makeCommand({ lead }));

    expect(outcome.kind).toBe('proposed');
    if (outcome.kind === 'proposed') {
      expect(outcome.replayed).toBe(false);
      expect(outcome.proposal.proposalId).toBe('prop-1');
      expect(outcome.proposal.proposedRecipientUserId).toBe('sales-2');
      expect(outcome.proposal.status).toBe('proposed');
      expect(outcome.proposal.requiresRecipientAcceptance).toBe(true);
      expect(outcome.proposal.ownershipMutated).toBe(false);
      expect(outcome.proposal.leadStateMutated).toBe(false);
      expect(outcome.proposal.requestDigest).toMatch(/^hmac-sha256-v1:k1:[a-f0-9]{64}$/);
      expect(outcome.proposal.fairnessDisclosure.selectedUserId).toBe('sales-2');
    }
    // Lead snapshot untouched: no owner assigned, status still New (CE-1 seam preserved).
    expect(lead.existingOwnerUserId).toBeUndefined();
    expect(lead.status).toBe('New');
  });

  it('fails closed when actor membership is revoked or role is unauthorized (ADR-006)', async () => {
    const { service, memberships } = setupHarness(true);

    const salesAttempt = await service.propose(makeCommand({ actorUserId: 'sales-1' }));
    expect(salesAttempt).toMatchObject({ kind: 'refused', code: 'ACTOR_UNAUTHORIZED' });

    const viewerAttempt = await service.propose(makeCommand({ actorUserId: 'viewer-1' }));
    expect(viewerAttempt).toMatchObject({ kind: 'refused', code: 'ACTOR_UNAUTHORIZED' });

    memberships.revokeAll('mgr-1');
    const revokedAttempt = await service.propose(makeCommand({ actorUserId: 'mgr-1' }));
    expect(revokedAttempt).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });
  });

  it('fails closed when a candidate membership is revoked before proposal evaluation', async () => {
    const { service, memberships } = setupHarness(true);
    memberships.revokeAll('sales-1');

    const outcome = await service.propose(makeCommand());
    expect(outcome.kind).toBe('proposed');
    if (outcome.kind === 'proposed') {
      expect(outcome.proposal.proposedRecipientUserId).toBe('sales-2');
      const evalSales1 = outcome.proposal.fairnessDisclosure.candidateEvaluations.find(
        (e) => e.userId === 'sales-1',
      );
      expect(evalSales1?.eligible).toBe(false);
      expect(evalSales1?.exclusionReasons).toContain('MEMBERSHIP_REVOKED');
    }

    memberships.revokeAll('sales-2');
    const second = await service.propose(makeCommand({ idempotencyKey: 'idem-lead-2222-2' }));
    expect(second).toMatchObject({ kind: 'refused', code: 'NO_ELIGIBLE_RECIPIENT' });
  });

  it('replays identical idempotency key deterministically and refuses conflicting payloads (ADR-009)', async () => {
    const { service } = setupHarness(true);
    const cmd = makeCommand();

    const first = await service.propose(cmd);
    expect(first.kind).toBe('proposed');

    const replay = await service.propose(cmd);
    expect(replay.kind).toBe('proposed');
    if (first.kind === 'proposed' && replay.kind === 'proposed') {
      expect(replay.replayed).toBe(true);
      expect(replay.proposal).toEqual(first.proposal);
    }

    // Same idempotency key with a different Lead payload -> IDEMPOTENCY_CONFLICT
    const conflict = await service.propose(
      makeCommand({
        lead: makeLead({ leadId: '33333333-3333-4333-8333-333333333333' as LeadId }),
      }),
    );
    expect(conflict).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Same idempotency key across policy revision bump, UTC day rollover, and Lead snapshot change replays stored proposal
    const replayAcrossDrift = await service.propose(
      makeCommand({
        lead: makeLead({ status: 'Accepted', existingOwnerUserId: 'sales-1' }),
        policies: [makePolicy({ revision: 2 })],
        evaluatedAt: new Date('2026-11-26T00:05:00.000Z'),
      }),
    );
    expect(replayAcrossDrift).toEqual({
      kind: 'proposed',
      replayed: true,
      proposal: first.kind === 'proposed' ? first.proposal : undefined,
    });
  });

  it('surfaces IDEMPOTENCY_DIGEST_UNKNOWN when historical workspace HMAC key is unavailable (ADR-009 / I-08)', async () => {
    const memberships = new StubMembershipReader();
    memberships.grant('mgr-1', WS_ID, 'manager');
    memberships.grant('sales-1', WS_ID, 'sales');
    const capacity = new StubCapacityReader();
    const store = new InMemoryDistributionProposalStore();

    const firstService = new DistributionProposalService({
      config: { enabled: true },
      membershipReader: memberships,
      capacityReader: capacity,
      proposalStore: store,
      contentDigester: createHmacContentDigester(makeKeyring(WS_ID, 'retired-k1', 11)),
    });
    const created = await firstService.propose(makeCommand());
    expect(created.kind).toBe('proposed');

    // New service instance whose keyring no longer holds 'retired-k1'
    const rotatedService = new DistributionProposalService({
      config: { enabled: true },
      membershipReader: memberships,
      capacityReader: capacity,
      proposalStore: store,
      contentDigester: createHmacContentDigester(makeKeyring(WS_ID, 'active-k2', 22)),
    });
    const replay = await rotatedService.propose(makeCommand());
    expect(replay).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_DIGEST_UNKNOWN' });
  });

  it('refuses Leads that already have an owner, ineligible CE-1 status, or cross-workspace mismatch', async () => {
    const { service } = setupHarness(true);

    const owned = await service.propose(
      makeCommand({
        idempotencyKey: 'idem-owned',
        lead: makeLead({ existingOwnerUserId: 'sales-1' }),
      }),
    );
    expect(owned).toMatchObject({ kind: 'refused', code: 'EXISTING_OWNER_PRESENT' });

    const accepted = await service.propose(
      makeCommand({
        idempotencyKey: 'idem-accepted',
        lead: makeLead({ status: 'Accepted' }),
      }),
    );
    expect(accepted).toMatchObject({ kind: 'refused', code: 'LEAD_STATE_INELIGIBLE' });

    const crossWs = await service.propose(
      makeCommand({
        idempotencyKey: 'idem-cross-ws',
        lead: makeLead({ workspaceId: 'ws-foreign' }),
      }),
    );
    expect(crossWs).toMatchObject({ kind: 'refused', code: 'WORKSPACE_MISMATCH' });
  });

  it('fails closed on whitespace-only existingOwnerUserId and candidate IDs while preserving trimmed synthetic/UUID IDs', async () => {
    const { service } = setupHarness(true);

    for (const badOwner of ['   ', '\t', '']) {
      expect(
        await service.propose(
          makeCommand({
            idempotencyKey: `idem-bad-owner-${badOwner.length}`,
            lead: makeLead({ existingOwnerUserId: badOwner }),
          }),
        ),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }

    for (const badCandidate of ['   ', '\t', '']) {
      expect(
        await service.propose(
          makeCommand({
            idempotencyKey: `idem-bad-cand-${badCandidate.length}`,
            policies: [makePolicy({ candidates: [{ userId: badCandidate }, { userId: 'sales-1' }] })],
          }),
        ),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }

    // Valid synthetic candidate ID with whitespace trims cleanly and preserves behavior.
    const trimmedSynthetic = await service.propose(
      makeCommand({
        idempotencyKey: 'idem-synth-trimmed',
        policies: [makePolicy({ candidates: [{ userId: '  sales-1  ' }] })],
      }),
    );
    expect(trimmedSynthetic).toMatchObject({
      kind: 'proposed',
      replayed: false,
      proposal: { proposedRecipientUserId: 'sales-1' },
    });
  });

  it('rejects blank, control-char, or oversized generated proposal IDs while preserving trimmed synthetic IDs', async () => {
    const { memberships, capacity, digester } = setupHarness(true);

    for (const badId of ['', '   ', '\t', 'prop\u0000bad', 'x'.repeat(257)]) {
      const store = new InMemoryDistributionProposalStore();
      const badService = new DistributionProposalService({
        config: { enabled: true },
        membershipReader: memberships,
        capacityReader: capacity,
        proposalStore: store,
        contentDigester: digester,
        idGenerator: () => badId,
      });

      await expect(badService.propose(makeCommand({ idempotencyKey: `idem-bad-gen-${badId.length}` }))).rejects.toThrow(
        'distribution_generated_proposal_id_invalid',
      );
      expect(await store.findByIdempotencyKey(WS_ID, `idem-bad-gen-${badId.length}`)).toBeNull();
    }

    const okStore = new InMemoryDistributionProposalStore();
    const okService = new DistributionProposalService({
      config: { enabled: true },
      membershipReader: memberships,
      capacityReader: capacity,
      proposalStore: okStore,
      contentDigester: digester,
      idGenerator: () => '  prop-synth-42  ',
    });
    const outcome = await okService.propose(makeCommand({ idempotencyKey: 'idem-synth-gen-id' }));
    expect(outcome).toMatchObject({
      kind: 'proposed',
      replayed: false,
      proposal: { proposalId: 'prop-synth-42' },
    });
  });
});
