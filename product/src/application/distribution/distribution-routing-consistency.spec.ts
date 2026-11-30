import { describe, expect, it, vi } from 'vitest';
import type { AuthContext, MembershipReader, WorkspaceMembership } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import {
  createHmacContentDigester,
  InMemoryWorkspaceKeyring,
} from '../../domain/content-digest/content-digester';
import type { DistributionPolicy } from '../../domain/distribution/distribution.types';
import type { DistributionPersistenceStore } from '../../ports/distribution';
import {
  DistributionProposalService,
  InMemoryDistributionProposalStore,
} from './distribution-proposal.service';
import { runProposalStaleDetection } from './distribution-lifecycle.helpers';
import {
  EVAL_AT,
  LEAD_A,
  LEAD_B,
  makeHarness,
  makePolicy,
  WS,
} from './distribution-proposal.command.test-helpers';

const mgrAuth: AuthContext = { workspaceId: WS, userId: 'mgr-1', role: 'manager', isDemo: false };
const adminAuth: AuthContext = { workspaceId: WS, userId: 'admin-1', role: 'admin', isDemo: false };

describe('Distribution routing consistency — policy criteria/candidates & stale input validation', () => {
  it('validates and normalizes policy criteria and candidate productIds/branchIds at persistence and inline evaluation', async () => {
    const prodUuid = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
    const branchSynthetic = 'HCM-Q1';
    const h = makeHarness();

    const invalidLists: unknown[] = [
      [''],
      ['   '],
      ['\t'],
      ['prod\u0000bad'],
      ['a\nb'],
      ['p'.repeat(129)],
      [42],
      [null],
      'not-an-array',
      null,
    ];

    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(WS, 'k1', new Uint8Array(32).fill(13));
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

    for (let i = 0; i < invalidLists.length; i++) {
      const badList = invalidLists[i] as readonly string[];
      const badPolicies: DistributionPolicy[] = [
        makePolicy({ policyId: `pol-bad-crit-p-${i}`, criteria: { productIds: badList } }),
        makePolicy({ policyId: `pol-bad-crit-b-${i}`, criteria: { branchIds: badList } }),
        makePolicy({
          policyId: `pol-bad-cand-p-${i}`,
          criteria: {},
          candidates: [{ userId: 'sales-a', productIds: badList }],
        }),
        makePolicy({
          policyId: `pol-bad-cand-b-${i}`,
          criteria: {},
          candidates: [{ userId: 'sales-a', branchIds: badList }],
        }),
      ];

      for (const badPolicy of badPolicies) {
        expect(
          await h.proposals.recordPolicyRevision({
            workspaceId: WS,
            actorUserId: 'admin-1',
            policy: badPolicy,
          }),
        ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

        expect(
          await h.proposals.propose({
            workspaceId: WS,
            idempotencyKey: `idem-pers-inline-${badPolicy.policyId}`,
            actorUserId: 'mgr-1',
            lead: {
              leadId: LEAD_A,
              workspaceId: WS,
              status: 'New',
              existingOwnerUserId: null,
              productId: prodUuid,
              branchId: branchSynthetic,
            },
            policies: [badPolicy],
            evaluatedAt: EVAL_AT,
          }),
        ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

        expect(
          await memService.propose({
            workspaceId: WS,
            idempotencyKey: `idem-mem-inline-${badPolicy.policyId}`,
            actorUserId: 'mgr-1',
            lead: {
              leadId: LEAD_A,
              workspaceId: WS,
              status: 'New',
              existingOwnerUserId: null,
              productId: prodUuid,
              branchId: branchSynthetic,
            },
            policies: [badPolicy],
            evaluatedAt: EVAL_AT,
          }),
        ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
      }
    }

    // Record policy with padded uppercase UUID productIds and padded case-sensitive synthetic branchIds
    // on both policy.criteria and candidate restrictions.
    const recorded = await h.commandService.recordPolicyRevision({
      auth: adminAuth,
      policy: makePolicy({
        policyId: 'pol-routing-match',
        criteria: {
          productIds: [`  ${prodUuid.toUpperCase()}  `],
          branchIds: [`  ${branchSynthetic}  `],
        },
        candidates: [
          {
            userId: 'sales-a',
            productIds: [` ${prodUuid.toUpperCase()} `],
            branchIds: [` ${branchSynthetic} `],
          },
          {
            userId: 'sales-b',
            productIds: [prodUuid],
            branchIds: ['hcm-q1'], // lowercase synthetic ID must stay distinct from HCM-Q1
          },
        ],
      }),
    });
    expect(recorded.kind).toBe('recorded');
    if (recorded.kind !== 'recorded') throw new Error('expected recorded');
    expect(recorded.policy.criteria.productIds).toEqual([prodUuid]);
    expect(recorded.policy.criteria.branchIds).toEqual([branchSynthetic]);
    expect(recorded.policy.candidates[0].productIds).toEqual([prodUuid]);
    expect(recorded.policy.candidates[0].branchIds).toEqual([branchSynthetic]);
    expect(recorded.policy.candidates[1].branchIds).toEqual(['hcm-q1']);

    // Canonical Lead matches persisted normalized policy criteria and selects sales-a while excluding sales-b (BRANCH_MISMATCH).
    const persistedMatch = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-persisted-policy-match',
      leadId: LEAD_A,
      productId: prodUuid,
      branchId: branchSynthetic,
      evaluatedAt: EVAL_AT,
    });
    expect(persistedMatch).toMatchObject({
      kind: 'proposed',
      replayed: false,
      proposal: {
        proposedRecipientUserId: 'sales-a',
        ownershipMutated: false,
        leadStateMutated: false,
      },
    });
    if (persistedMatch.kind !== 'proposed') throw new Error('expected proposed');
    const salesBEval = persistedMatch.proposal.fairnessDisclosure.candidateEvaluations.find(
      (e) => e.userId === 'sales-b',
    );
    expect(salesBEval?.eligible).toBe(false);
    expect(salesBEval?.exclusionReasons).toContain('BRANCH_MISMATCH');

    // Synthetic branch casing remains distinct at policy criteria level (hcm-q1 !== HCM-Q1).
    expect(
      await h.commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: 'idem-persisted-policy-case-mismatch',
        leadId: LEAD_B,
        productId: prodUuid,
        branchId: 'hcm-q1',
        evaluatedAt: EVAL_AT,
      }),
    ).toMatchObject({ kind: 'refused', code: 'NO_MATCHING_POLICY' });

    // Inline policy evaluation on both PersistentDistributionProposalService and pure DistributionProposalService
    // normalizes padded uppercase UUID + padded synthetic criteria/candidate IDs consistently with Lead IDs.
    const inlinePolicy = makePolicy({
      policyId: 'pol-inline-routing-match',
      criteria: {
        productIds: [`  ${prodUuid.toUpperCase()}  `],
        branchIds: [`  ${branchSynthetic}  `],
      },
      candidates: [
        {
          userId: 'sales-b',
          productIds: [`  ${prodUuid.toUpperCase()}  `],
          branchIds: [`  ${branchSynthetic}  `],
        },
      ],
    });

    const inlinePersistent = await h.proposals.propose({
      workspaceId: WS,
      idempotencyKey: 'idem-inline-pers-match',
      actorUserId: 'mgr-1',
      lead: {
        leadId: LEAD_B,
        workspaceId: WS,
        status: 'New',
        existingOwnerUserId: null,
        leadVersion: 1,
        productId: prodUuid,
        branchId: branchSynthetic,
      },
      policies: [inlinePolicy],
      evaluatedAt: EVAL_AT,
    });
    expect(inlinePersistent).toMatchObject({
      kind: 'proposed',
      replayed: false,
      proposal: { proposedRecipientUserId: 'sales-b' },
    });

    const inlinePure = await memService.propose({
      workspaceId: WS,
      idempotencyKey: 'idem-inline-pure-match',
      actorUserId: 'mgr-1',
      lead: {
        leadId: LEAD_A,
        workspaceId: WS,
        status: 'New',
        existingOwnerUserId: null,
        productId: prodUuid,
        branchId: branchSynthetic,
      },
      policies: [inlinePolicy],
      evaluatedAt: EVAL_AT,
    });
    expect(inlinePure).toMatchObject({
      kind: 'proposed',
      replayed: false,
      proposal: { proposedRecipientUserId: 'sales-b' },
    });
  });

  it('validates currentLead.productId/branchId in detectAndMarkStaleProposal and runProposalStaleDetection before normalize (returns INVALID_INPUT, never throws TypeError)', async () => {
    const h = makeHarness();
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: makePolicy() });
    const created = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-stale-routing-seed',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: EVAL_AT,
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    const checkedAt = new Date(EVAL_AT.getTime() + 60_000);
    const invalidRoutingValues: unknown[] = [
      '',
      '   ',
      '\t',
      'prod\u0000bad',
      'a\nb',
      'x'.repeat(129),
      42,
      null,
      {},
    ];

    const withTransactionSpy = vi.fn();
    const untouchedStore = {
      withTransaction: withTransactionSpy,
    } as unknown as DistributionPersistenceStore;
    const activeMgr: WorkspaceMembership = {
      id: 'mem-mgr-1',
      workspaceId: WS,
      userId: 'mgr-1',
      baseRole: 'manager',
      status: 'active',
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      revokedAt: null,
    };
    const memberships: Pick<MembershipReader, 'listActive'> = {
      listActive: vi.fn(async () => [activeMgr]),
    };

    for (const bad of invalidRoutingValues) {
      // PersistentDistributionProposalService.detectAndMarkStaleProposal — bad productId / bad branchId
      expect(
        await h.proposals.detectAndMarkStaleProposal({
          workspaceId: WS,
          actorUserId: 'mgr-1',
          proposalId: created.proposal.proposalId,
          currentLead: {
            leadId: LEAD_A,
            workspaceId: WS,
            status: 'New',
            existingOwnerUserId: null,
            productId: bad as string,
            branchId: 'hcm-q1',
          },
          checkedAt,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await h.proposals.detectAndMarkStaleProposal({
          workspaceId: WS,
          actorUserId: 'mgr-1',
          proposalId: created.proposal.proposalId,
          currentLead: {
            leadId: LEAD_A,
            workspaceId: WS,
            status: 'New',
            existingOwnerUserId: null,
            productId: 'prod-ielts',
            branchId: bad as string,
          },
          checkedAt,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      // Direct runProposalStaleDetection — bad productId / bad branchId fail closed BEFORE transaction/normalize
      expect(
        await runProposalStaleDetection(untouchedStore, memberships, {
          workspaceId: WS,
          actorUserId: 'mgr-1',
          proposalId: created.proposal.proposalId,
          currentLead: {
            leadId: LEAD_A,
            workspaceId: WS,
            status: 'New',
            existingOwnerUserId: null,
            productId: bad as string,
            branchId: 'hcm-q1',
          },
          checkedAt,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await runProposalStaleDetection(untouchedStore, memberships, {
          workspaceId: WS,
          actorUserId: 'mgr-1',
          proposalId: created.proposal.proposalId,
          currentLead: {
            leadId: LEAD_A,
            workspaceId: WS,
            status: 'New',
            existingOwnerUserId: null,
            productId: 'prod-ielts',
            branchId: bad as string,
          },
          checkedAt,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }

    expect(withTransactionSpy).not.toHaveBeenCalled();

    // Valid optional (omitted) or padded routing IDs still pass stale detection cleanly.
    const validChecked = await h.proposals.detectAndMarkStaleProposal({
      workspaceId: WS,
      actorUserId: 'mgr-1',
      proposalId: created.proposal.proposalId,
      currentLead: {
        leadId: LEAD_A,
        workspaceId: WS,
        status: 'New',
        existingOwnerUserId: null,
        productId: '  prod-ielts  ',
        branchId: '  hcm-q1  ',
      },
      checkedAt,
    });
    expect(validChecked).toMatchObject({
      kind: 'checked',
      result: { proposalId: created.proposal.proposalId, stale: false, reasons: [] },
    });

    // Direct runProposalStaleDetection enforces leadVersion parity (positive integer when supplied).
    for (const badVersion of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1' as unknown as number]) {
      expect(
        await runProposalStaleDetection(untouchedStore, memberships, {
          workspaceId: WS,
          actorUserId: 'mgr-1',
          proposalId: created.proposal.proposalId,
          currentLead: {
            leadId: LEAD_A,
            workspaceId: WS,
            status: 'New',
            existingOwnerUserId: null,
            leadVersion: badVersion,
          },
          checkedAt,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }
    expect(withTransactionSpy).not.toHaveBeenCalled();

    // Array-as-object criteria, malformed allowedDaysOfWeek/timeWindowUtc, and null/array candidate entries fail closed.
    const malformedPolicies: DistributionPolicy[] = [
      makePolicy({ policyId: 'pol-arr-crit', criteria: [] as unknown as DistributionPolicy['criteria'] }),
      makePolicy({ policyId: 'pol-bad-dow', criteria: { allowedDaysOfWeek: ['1' as unknown as number] } }),
      makePolicy({ policyId: 'pol-bad-tw', criteria: { timeWindowUtc: { startMinuteOfDay: 1000, endMinuteOfDay: 500 } } }),
      makePolicy({ policyId: 'pol-null-cand', criteria: {}, candidates: [null as unknown as { userId: string }] }),
      makePolicy({ policyId: 'pol-arr-cand', criteria: {}, candidates: [[] as unknown as { userId: string }] }),
    ];
    for (const badPolicy of malformedPolicies) {
      expect(
        await h.proposals.recordPolicyRevision({ workspaceId: WS, actorUserId: 'admin-1', policy: badPolicy }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }
  });
});
