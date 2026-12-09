import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import {
  createHmacContentDigester,
  InMemoryWorkspaceKeyring,
} from '../../domain/content-digest/content-digester';
import { encodeDigest, versionedDigest } from '../../domain/content-digest/versioned-content-digest';
import type { DistributionProposal } from '../../domain/distribution/distribution.types';
import type { DistributionTransaction } from '../../ports/distribution';
import {
  buildCanonicalProposalPayload,
  buildProposalReplayOutcome,
  checkProposalIdempotencyReplay,
} from './distribution-idempotency.helpers';
import {
  DistributionProposalService,
  InMemoryDistributionProposalStore,
} from './distribution-proposal.service';
import {
  EVAL_AT,
  LEAD_A,
  makeHarness,
  makePolicy,
  WS,
} from './distribution-proposal.command.test-helpers';

const mgrAuth: AuthContext = { workspaceId: WS, userId: 'mgr-1', role: 'manager', isDemo: false };
const adminAuth: AuthContext = { workspaceId: WS, userId: 'admin-1', role: 'admin', isDemo: false };

function makeBaseProposal(overrides: Partial<DistributionProposal> = {}): DistributionProposal {
  return {
    proposalId: '44444444-4444-4444-8444-444444444444',
    idempotencyKey: 'idem-edge-replay',
    requestDigest: 'hmac-sha256-v1:k1:' + 'a'.repeat(64),
    workspaceId: WS,
    leadId: LEAD_A,
    proposedRecipientUserId: 'sales-a',
    proposedByActorId: 'mgr-1',
    policyId: 'pol-default',
    policyRevision: 1,
    bucketKey: `${WS}|policy:pol-default|user:sales-a|day:2026-11-29`,
    dayKey: '2026-11-29',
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
      bucketKey: `${WS}|policy:pol-default|user:sales-a|day:2026-11-29`,
      tieBreaker: 'user_id_lexicographical',
      selectedUserId: 'sales-a',
      candidateEvaluations: [],
    },
    createdAt: '2026-11-29T10:00:00.000Z',
    expiresAt: '2026-11-29T10:30:00.000Z',
    resolvedAt: null,
    ...overrides,
  };
}

describe('Distribution idempotency edge fixes — routing normalization & fail-closed UNKNOWN replay', () => {
  it('validates optional bounded productId/branchId consistently across direct proposal boundaries', async () => {
    const h = makeHarness();
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: makePolicy() });

    const invalidValues: unknown[] = ['', '   ', '\t', 'prod\u0000bad', 'a\nb', 'p'.repeat(129), 42, null];

    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(WS, 'k1', new Uint8Array(32).fill(5));
    const memService = new DistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      capacityReader: {
        getReservedCount: async () => 0,
        getLastAssignedAt: async () => null,
      },
      proposalStore: new InMemoryDistributionProposalStore(),
      contentDigester: createHmacContentDigester(keyring),
    });

    for (let i = 0; i < invalidValues.length; i++) {
      const bad = invalidValues[i] as string;
      const baseLead = { leadId: LEAD_A, workspaceId: WS, status: 'New' as const, existingOwnerUserId: null };

      // PersistentDistributionProposalService.propose
      expect(
        await h.proposals.propose({
          workspaceId: WS,
          idempotencyKey: `idem-pers-prod-${i}`,
          actorUserId: 'mgr-1',
          lead: { ...baseLead, productId: bad, branchId: 'hcm-q1' },
          evaluatedAt: EVAL_AT,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await h.proposals.propose({
          workspaceId: WS,
          idempotencyKey: `idem-pers-br-${i}`,
          actorUserId: 'mgr-1',
          lead: { ...baseLead, productId: 'prod-ielts', branchId: bad },
          evaluatedAt: EVAL_AT,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      // DistributionProposalCommandService.generateFromSnapshot
      expect(
        await h.commandService.generateFromSnapshot({
          auth: mgrAuth,
          idempotencyKey: `idem-snap-prod-${i}`,
          lead: { ...baseLead, productId: bad, branchId: 'hcm-q1' },
          evaluatedAt: EVAL_AT,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await h.commandService.generateFromSnapshot({
          auth: mgrAuth,
          idempotencyKey: `idem-snap-br-${i}`,
          lead: { ...baseLead, productId: 'prod-ielts', branchId: bad },
          evaluatedAt: EVAL_AT,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      // Pure DistributionProposalService.propose
      expect(
        await memService.propose({
          workspaceId: WS,
          idempotencyKey: `idem-mem-prod-${i}`,
          actorUserId: 'mgr-1',
          lead: { ...baseLead, productId: bad, branchId: 'hcm-q1' },
          policies: [makePolicy()],
          evaluatedAt: EVAL_AT,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await memService.propose({
          workspaceId: WS,
          idempotencyKey: `idem-mem-br-${i}`,
          actorUserId: 'mgr-1',
          lead: { ...baseLead, productId: 'prod-ielts', branchId: bad },
          policies: [makePolicy()],
          evaluatedAt: EVAL_AT,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }
  });

  it('normalizes trimmed synthetic and UUID productId/branchId consistently across canonical payload, creation, and replay', async () => {
    const prodUuid = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
    const branchSynthetic = 'HCM-Q1';

    // Synthetic values trim without lowercasing; UUID values trim and lowercase.
    expect(
      buildCanonicalProposalPayload({
        workspaceId: WS,
        actorUserId: 'mgr-1',
        leadId: LEAD_A,
        productId: `  ${prodUuid.toUpperCase()}  `,
        branchId: `  ${branchSynthetic}  `,
      }),
    ).toBe(
      buildCanonicalProposalPayload({
        workspaceId: WS,
        actorUserId: 'mgr-1',
        leadId: LEAD_A,
        productId: prodUuid,
        branchId: branchSynthetic,
      }),
    );

    const h = makeHarness();
    await h.commandService.recordPolicyRevision({
      auth: adminAuth,
      policy: makePolicy({
        policyId: 'pol-routing-norm',
        criteria: { productIds: [prodUuid], branchIds: [branchSynthetic] },
      }),
    });

    // Initial create via generateForLead with padded uppercase UUID productId & padded synthetic branchId.
    const created = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-routing-norm-1',
      leadId: LEAD_A,
      productId: `  ${prodUuid.toUpperCase()}  `,
      branchId: `  ${branchSynthetic}  `,
      evaluatedAt: EVAL_AT,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    // Replay via direct PersistentDistributionProposalService with canonical values -> replays cleanly.
    const replayDirect = await h.proposals.propose({
      workspaceId: WS,
      idempotencyKey: 'idem-routing-norm-1',
      actorUserId: 'mgr-1',
      lead: {
        leadId: LEAD_A,
        workspaceId: WS,
        status: 'New',
        existingOwnerUserId: null,
        leadVersion: 1,
        productId: prodUuid,
        branchId: branchSynthetic,
      },
      evaluatedAt: EVAL_AT,
    });
    expect(replayDirect).toEqual({
      kind: 'proposed',
      replayed: true,
      proposal: created.proposal,
    });

    // Replay via generateFromSnapshot with padded values -> also replays cleanly.
    const replaySnapshot = await h.commandService.generateFromSnapshot({
      auth: mgrAuth,
      idempotencyKey: 'idem-routing-norm-1',
      lead: {
        leadId: LEAD_A,
        workspaceId: WS,
        status: 'New',
        existingOwnerUserId: null,
        leadVersion: 1,
        productId: ` ${prodUuid} `,
        branchId: ` ${branchSynthetic} `,
      },
      evaluatedAt: EVAL_AT,
    });
    expect(replaySnapshot).toEqual({
      kind: 'proposed',
      replayed: true,
      proposal: created.proposal,
    });

    // Synthetic branch casing remains distinct (HCM-Q1 !== hcm-q1).
    expect(
      await h.proposals.propose({
        workspaceId: WS,
        idempotencyKey: 'idem-routing-norm-1',
        actorUserId: 'mgr-1',
        lead: {
          leadId: LEAD_A,
          workspaceId: WS,
          status: 'New',
          existingOwnerUserId: null,
          leadVersion: 1,
          productId: prodUuid,
          branchId: 'hcm-q1',
        },
        evaluatedAt: EVAL_AT,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('preserves optional routing semantics (omitted productId/branchId) across direct boundaries', async () => {
    const h = makeHarness();
    await h.commandService.recordPolicyRevision({
      auth: adminAuth,
      policy: makePolicy({
        policyId: 'pol-any-routing',
        criteria: {},
      }),
    });

    const created = await h.proposals.propose({
      workspaceId: WS,
      idempotencyKey: 'idem-optional-routing',
      actorUserId: 'mgr-1',
      lead: { leadId: LEAD_A, workspaceId: WS, status: 'New', existingOwnerUserId: null, leadVersion: 1 },
      evaluatedAt: EVAL_AT,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    const replay = await h.commandService.generateFromSnapshot({
      auth: mgrAuth,
      idempotencyKey: 'idem-optional-routing',
      lead: { leadId: LEAD_A, workspaceId: WS, status: 'New', existingOwnerUserId: null, leadVersion: 1 },
      evaluatedAt: EVAL_AT,
    });
    expect(replay).toEqual({ kind: 'proposed', replayed: true, proposal: created.proposal });
  });

  it('fails closed with explicit UNKNOWN replayed_inactive on malformed expiresAt or unexpected persisted status (I-08)', () => {
    const malformedExpiryValues: unknown[] = ['', '   ', 'not-a-date', '2026-99-99T99:99:99Z', null];
    for (const badExpiry of malformedExpiryValues) {
      const proposal = makeBaseProposal({ expiresAt: badExpiry as string });
      expect(buildProposalReplayOutcome(proposal, EVAL_AT)).toEqual({
        kind: 'replayed_inactive',
        replayed: true,
        inactiveStatus: 'UNKNOWN',
        expiredByClock: false,
        proposal,
      });
    }

    const unexpectedStatuses: unknown[] = ['accepted', 'cancelled', 'corrupted', '', null, undefined];
    for (const badStatus of unexpectedStatuses) {
      const proposal = makeBaseProposal({ status: badStatus as DistributionProposal['status'] });
      expect(buildProposalReplayOutcome(proposal, EVAL_AT)).toEqual({
        kind: 'replayed_inactive',
        replayed: true,
        inactiveStatus: 'UNKNOWN',
        expiredByClock: false,
        proposal,
      });
    }

    // Pure in-memory slice without TTL (`expiresAt: undefined`) remains active 'proposed'.
    const noTtlProposal = makeBaseProposal({ expiresAt: undefined });
    expect(buildProposalReplayOutcome(noTtlProposal, EVAL_AT)).toEqual({
      kind: 'proposed',
      replayed: true,
      proposal: noTtlProposal,
    });
  });

  it('audits UNKNOWN inactiveStatus on checkProposalIdempotencyReplay when persisted proposal has malformed expiresAt or unexpected status', async () => {
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(WS, 'k1', new Uint8Array(32).fill(9));
    const digester = createHmacContentDigester(keyring);
    const canonicalPayload = buildCanonicalProposalPayload({
      workspaceId: WS,
      actorUserId: 'mgr-1',
      leadId: LEAD_A as LeadId,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
    });
    const requestDigest = encodeDigest(versionedDigest(digester, WS, 'command', canonicalPayload));

    for (const corrupted of [
      makeBaseProposal({ requestDigest, expiresAt: 'not-a-valid-timestamp' }),
      makeBaseProposal({ requestDigest, status: 'unexpected_future_status' as DistributionProposal['status'] }),
    ]) {
      const appendAudit = vi.fn(async () => undefined);
      const tx = {
        findProposalByIdempotencyKey: vi.fn(async () => ({
          idempotencyKey: corrupted.idempotencyKey,
          workspaceId: WS,
          requestDigest,
          proposal: corrupted,
        })),
        appendAudit,
      } as unknown as DistributionTransaction;

      const outcome = await checkProposalIdempotencyReplay(tx, digester, {
        workspaceId: WS,
        idempotencyKey: corrupted.idempotencyKey,
        actorUserId: 'mgr-1',
        leadId: LEAD_A,
        canonicalPayload,
        evaluatedAt: EVAL_AT,
      });

      expect(outcome).toEqual({
        kind: 'replayed_inactive',
        replayed: true,
        inactiveStatus: 'UNKNOWN',
        expiredByClock: false,
        proposal: corrupted,
      });
      expect(appendAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'PROPOSAL_REPLAYED',
          details: {
            status: corrupted.status,
            outcomeKind: 'replayed_inactive',
            inactiveStatus: 'UNKNOWN',
            expiredByClock: false,
          },
        }),
      );
    }
  });
});
