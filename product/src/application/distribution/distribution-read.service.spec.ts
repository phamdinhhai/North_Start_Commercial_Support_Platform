import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import type { DistributionProposal } from '../../domain/distribution/distribution.types';
import type { DistributionPersistenceStore } from '../../ports/distribution';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { PilotLoopState } from '../../ports/pilot-loop.types';
import { DistributionReadError, DistributionReadService } from './distribution-read.service';

const WS = 'ws-1';
const LEAD_A = '11111111-1111-4111-8111-111111111111' as LeadId;
const LEAD_B = '22222222-2222-4222-8222-222222222222' as LeadId;
const PROP_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROP_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeProposal(overrides: Partial<DistributionProposal> = {}): DistributionProposal {
  return {
    proposalId: PROP_1,
    idempotencyKey: 'secret-idem-key',
    requestDigest: 'hmac-sha256-v1:k1:0123456789abcdef',
    workspaceId: WS,
    leadId: LEAD_A,
    proposedRecipientUserId: 'sales-1',
    proposedByActorId: 'mgr-1',
    policyId: 'pol-1',
    policyRevision: 1,
    bucketKey: 'per_recipient:ws-1:pol-1:sales-1:2026-11-28',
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
      capacityScope: 'per_recipient',
      bucketKey: 'per_recipient:ws-1:pol-1:sales-1:2026-11-28',
      tieBreaker: 'user_id_lexicographical',
      selectedUserId: 'sales-1',
      candidateEvaluations: [
        {
          userId: 'sales-1',
          eligible: true,
          exclusionReasons: [],
          bucketKey: 'per_recipient:ws-1:pol-1:sales-1:2026-11-28',
          reservedCount: 2,
          capacityLimit: 5,
          remainingCapacity: 3,
        },
        {
          userId: 'sales-2',
          eligible: false,
          exclusionReasons: ['CAPACITY_EXHAUSTED'],
          bucketKey: 'per_recipient:ws-1:pol-1:sales-2:2026-11-28',
          reservedCount: 5,
          capacityLimit: 5,
          remainingCapacity: 0,
        },
      ],
    },
    createdAt: '2026-11-28T10:00:00.000Z',
    expiresAt: '2026-11-28T11:00:00.000Z',
    resolvedAt: null,
    ...overrides,
  };
}

function makeStore(overrides: Partial<DistributionPersistenceStore> = {}): DistributionPersistenceStore {
  return {
    withTransaction: vi.fn(),
    recordPolicyRevision: vi.fn(),
    listActivePolicies: vi.fn(),
    getPolicyRevision: vi.fn(),
    findProposalById: vi.fn().mockResolvedValue(null),
    listProposals: vi.fn().mockResolvedValue([]),
    listAuditForWorkspace: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

const mgrCtx: AuthContext = { workspaceId: WS, userId: 'mgr-1', role: 'manager', isDemo: false };
const sales1Ctx: AuthContext = { workspaceId: WS, userId: 'sales-1', role: 'sales', isDemo: false };
const sales2Ctx: AuthContext = { workspaceId: WS, userId: 'sales-2', role: 'sales', isDemo: false };
const demoCtx: AuthContext = { workspaceId: 'demo:ws', userId: 'demo-1', role: 'viewer', isDemo: true };

describe('DistributionReadService', () => {
  it('stays disabled by default (ADR-007) and rejects demo contexts', async () => {
    const store = makeStore();
    const disabledService = new DistributionReadService({ store });
    await expect(disabledService.list(mgrCtx, { limit: 10 })).rejects.toMatchObject({
      code: 'DISTRIBUTION_DISABLED',
      status: 404,
    });
    expect(store.listProposals).not.toHaveBeenCalled();

    const enabledService = new DistributionReadService({ store, config: { enabled: true } });
    await expect(enabledService.list(demoCtx, { limit: 10 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
  });

  it('projects active, clock-expired, stale, and UNKNOWN disclosure/capacity states without leaking digests or idempotency keys', async () => {
    const active = makeProposal({ proposalId: PROP_1, expiresAt: '2026-11-28T11:00:00.000Z' });
    const clockExpired = makeProposal({ proposalId: PROP_2, expiresAt: '2026-11-28T10:15:00.000Z' });
    const stale = makeProposal({
      proposalId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      status: 'stale',
      statusReason: 'RECIPIENT_MEMBERSHIP_REVOKED,LEAD_OWNER_PRESENT',
      resolvedAt: '2026-11-28T10:20:00.000Z',
    });
    const unknownMeta = makeProposal({
      proposalId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      expiresAt: undefined,
      fairnessDisclosure: {} as DistributionProposal['fairnessDisclosure'],
    });

    const store = makeStore({
      listProposals: vi.fn().mockResolvedValue([active, clockExpired, stale, unknownMeta]),
    });
    const service = new DistributionReadService({
      store,
      config: { enabled: true },
      clock: () => new Date('2026-11-28T10:30:00.000Z'),
    });

    const page = await service.list(mgrCtx, { limit: 10 });
    expect(page.scope).toBe('workspace');
    expect(page.hasMore).toBe(false);
    expect(page.items).toHaveLength(4);

    // Ensure internal idempotencyKey and requestDigest are never exposed
    for (const item of page.items) {
      expect('idempotencyKey' in item).toBe(false);
      expect('requestDigest' in item).toBe(false);
      expect(item.ownershipMutated).toBe(false);
      expect(item.leadStateMutated).toBe(false);
      expect(item.requiresRecipientAcceptance).toBe(true);
    }

    expect(page.items[0]).toMatchObject({
      visibilityState: 'active',
      isExpiredAsOfRead: false,
      isStale: false,
      capacity: { status: 'known', reservedCount: 2, capacityLimit: 5, remainingCapacity: 3 },
      fairnessDisclosure: { disclosureStatus: 'known', strategy: 'round_robin', tieBreaker: 'user_id_lexicographical' },
    });
    expect(page.items[0].fairnessDisclosure.candidateEvaluations).toHaveLength(2);

    expect(page.items[1]).toMatchObject({
      status: 'proposed',
      visibilityState: 'expired',
      isExpiredAsOfRead: true,
      isStale: false,
    });

    expect(page.items[2]).toMatchObject({
      status: 'stale',
      visibilityState: 'stale',
      isStale: true,
      staleReasons: ['RECIPIENT_MEMBERSHIP_REVOKED', 'LEAD_OWNER_PRESENT'],
    });

    expect(page.items[3]).toMatchObject({
      visibilityState: 'unknown',
      expiresAt: 'UNKNOWN',
      capacity: { status: 'UNKNOWN', reservedCount: null, capacityLimit: null, remainingCapacity: null },
      fairnessDisclosure: { disclosureStatus: 'UNKNOWN', strategy: 'UNKNOWN', tieBreaker: 'UNKNOWN' },
    });
  });

  it('enforces recipient and LeadAccessPolicy scoping (I-09) for sales/viewer and hides cross-workspace proposals as 404', async () => {
    const p1 = makeProposal({ proposalId: PROP_1, leadId: LEAD_A, proposedRecipientUserId: 'sales-1' });
    const pOtherWs = makeProposal({ proposalId: PROP_2, workspaceId: 'ws-other', proposedRecipientUserId: 'sales-1' });

    const store = makeStore({
      findProposalById: vi.fn().mockImplementation(async (ws, id) => {
        if (id === PROP_1 && ws === WS) return p1;
        if (id === PROP_2) return pOtherWs;
        return null;
      }),
      listProposals: vi.fn().mockResolvedValue([p1]),
    });

    const leadAccessPolicy: LeadAccessPolicy = {
      canAccessLead: vi.fn().mockImplementation((ctx, lead) => lead.assignedTo === ctx.userId),
    };
    const pilotStore = {
      load: vi.fn().mockImplementation(async (leadId: string) => {
        if (leadId === LEAD_B) {
          return { lead: { id: LEAD_B, workspaceId: WS }, ownerUserId: 'sales-2' } as unknown as PilotLoopState;
        }
        return { lead: { id: LEAD_A, workspaceId: WS }, ownerUserId: 'sales-1' } as unknown as PilotLoopState;
      }),
    };

    const service = new DistributionReadService({
      store,
      config: { enabled: true },
      leadAccessPolicy,
      pilotStore,
    });

    // Recipient can view their own proposal
    const own = await service.get(sales1Ctx, PROP_1);
    expect(own.proposalId).toBe(PROP_1);

    // Other sales user without LeadAccessPolicy access receives 404
    await expect(service.get(sales2Ctx, PROP_1)).rejects.toBeInstanceOf(DistributionReadError);
    await expect(service.get(sales2Ctx, PROP_1)).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });

    // Cross-workspace proposal is hidden as 404
    await expect(service.get(sales1Ctx, PROP_2)).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });

    // Scoped list without leadId passes proposedRecipientUserId to store
    const scopedList = await service.list(sales1Ctx, { limit: 10 });
    expect(scopedList.scope).toBe('recipient');
    expect(store.listProposals).toHaveBeenCalledWith(WS, expect.objectContaining({ proposedRecipientUserId: 'sales-1' }));
  });

  it('rejects non-UUID proposalId, leadId, and after cursor with INPUT_INVALID before querying store', async () => {
    const store = makeStore();
    const service = new DistributionReadService({ store, config: { enabled: true } });

    await expect(service.get(mgrCtx, 'not-a-uuid')).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(service.list(mgrCtx, { limit: 10, leadId: 'not-a-uuid' as LeadId })).rejects.toMatchObject({
      code: 'INPUT_INVALID',
      status: 400,
    });
    await expect(service.list(mgrCtx, { limit: 10, after: 'not-a-uuid' })).rejects.toMatchObject({
      code: 'INPUT_INVALID',
      status: 400,
    });

    expect(store.findProposalById).not.toHaveBeenCalled();
    expect(store.listProposals).not.toHaveBeenCalled();
  });

  it('normalizes uppercase and padded recipient ctx.userId against stored recipient in get and lead-filtered list', async () => {
    const recipientUuid = '55555555-5555-4555-8555-555555555555';
    const uuidProposal = makeProposal({
      proposalId: PROP_1,
      leadId: LEAD_A,
      proposedRecipientUserId: recipientUuid,
    });
    const syntheticProposal = makeProposal({
      proposalId: PROP_2,
      leadId: LEAD_B,
      proposedRecipientUserId: 'sales-1',
    });

    const store = makeStore({
      findProposalById: vi.fn().mockImplementation(async (_ws, id) => {
        if (id === PROP_1) return uuidProposal;
        if (id === PROP_2) return syntheticProposal;
        return null;
      }),
      listProposals: vi.fn().mockImplementation(async (_ws, query) => {
        if (query.leadId === LEAD_A) return [uuidProposal];
        if (query.leadId === LEAD_B) return [syntheticProposal];
        return [];
      }),
    });

    const service = new DistributionReadService({ store, config: { enabled: true } });

    const upperPaddedUuidCtx: AuthContext = {
      workspaceId: WS,
      userId: `  ${recipientUuid.toUpperCase()}  `,
      role: 'sales',
      isDemo: false,
    };
    const paddedSyntheticCtx: AuthContext = {
      workspaceId: WS,
      userId: '  sales-1  ',
      role: 'viewer',
      isDemo: false,
    };

    const gotUuid = await service.get(upperPaddedUuidCtx, PROP_1);
    expect(gotUuid.proposalId).toBe(PROP_1);

    const listedUuid = await service.list(upperPaddedUuidCtx, { limit: 10, leadId: LEAD_A });
    expect(listedUuid.items.map((i) => i.proposalId)).toEqual([PROP_1]);

    const gotSynth = await service.get(paddedSyntheticCtx, PROP_2);
    expect(gotSynth.proposalId).toBe(PROP_2);

    const listedSynth = await service.list(paddedSyntheticCtx, { limit: 10, leadId: LEAD_B });
    expect(listedSynth.items.map((i) => i.proposalId)).toEqual([PROP_2]);
  });

  it('validates direct service list limit and status before querying store', async () => {
    const store = makeStore();
    const service = new DistributionReadService({ store, config: { enabled: true } });

    for (const badLimit of [0, -1, 101, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(service.list(mgrCtx, { limit: badLimit })).rejects.toMatchObject({
        code: 'INPUT_INVALID',
        status: 400,
      });
    }

    for (const badStatus of ['accepted', '', 'PROPOSED', '   '] as unknown as DistributionProposal['status'][]) {
      await expect(service.list(mgrCtx, { limit: 10, status: badStatus })).rejects.toMatchObject({
        code: 'INPUT_INVALID',
        status: 400,
      });
    }

    expect(store.listProposals).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only workspaceId or userId auth contexts with FORBIDDEN before querying store', async () => {
    const store = makeStore();
    const service = new DistributionReadService({ store, config: { enabled: true } });

    const whitespaceContexts: AuthContext[] = [
      { workspaceId: '   ', userId: 'mgr-1', role: 'manager', isDemo: false },
      { workspaceId: '\t\n', userId: 'mgr-1', role: 'admin', isDemo: false },
      { workspaceId: WS, userId: '   ', role: 'sales', isDemo: false },
      { workspaceId: WS, userId: '\t', role: 'viewer', isDemo: false },
    ];

    for (const ctx of whitespaceContexts) {
      await expect(service.list(ctx, { limit: 10 })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
      await expect(service.get(ctx, PROP_1)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    }

    expect(store.listProposals).not.toHaveBeenCalled();
    expect(store.findProposalById).not.toHaveBeenCalled();
  });
});
