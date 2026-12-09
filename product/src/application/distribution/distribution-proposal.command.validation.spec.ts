import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import {
  EVAL_AT,
  LEAD_A,
  LEAD_B,
  LEAD_C,
  makeHarness,
  makeLeadState,
  makePolicy,
  WS,
} from './distribution-proposal.command.test-helpers';

const mgrAuth: AuthContext = { workspaceId: WS, userId: 'mgr-1', role: 'manager', isDemo: false };
const adminAuth: AuthContext = { workspaceId: WS, userId: 'admin-1', role: 'admin', isDemo: false };

describe('DistributionProposalCommandService — snapshot reload & identifier normalization', () => {
  it('reloads authoritative Lead snapshot on reevaluateProposal regenerateIfInactive: allows eligible version bumps while refusing owner/status changes', async () => {
    const h = makeHarness();
    const policy = makePolicy({
      policyId: 'pol-regen-reload',
      dailyCapacityLimit: 5,
      fairnessStrategy: 'manager_order',
      candidates: [{ userId: 'sales-a', managerOrder: 1 }, { userId: 'sales-b', managerOrder: 2 }],
    });
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy });

    const baseLoad = h.pilotStore.load.getMockImplementation()!;
    const runWithConcurrentLeadUpdate = async (
      leadId: LeadId,
      initKey: string,
      regenKey: string,
      nextState: ReturnType<typeof makeLeadState>,
      beforeReeval?: () => void,
    ) => {
      h.pilotStore.load.mockImplementation(baseLoad);
      const created = await h.commandService.generateForLead({
        auth: mgrAuth, idempotencyKey: initKey, leadId, productId: 'prod-ielts', branchId: 'hcm-q1', evaluatedAt: EVAL_AT,
      });
      if (created.kind !== 'proposed') throw new Error(`expected initial proposal for ${leadId}`);
      beforeReeval?.();
      let loads = 0;
      h.pilotStore.load.mockImplementation(async (id: string) => {
        const state = await baseLoad(id);
        if (id === leadId && ++loads === 1) h.leads.set(leadId, nextState);
        return state;
      });
      const res = await h.commandService.reevaluateProposal({
        auth: mgrAuth, proposalId: created.proposal.proposalId, leadId, productId: 'prod-ielts', branchId: 'hcm-q1',
        checkedAt: new Date(EVAL_AT.getTime() + 60_000), regenerateIfInactive: true, reproposalIdempotencyKey: regenKey,
      });
      return { res, loads };
    };

    // Case 1: Eligible unrelated version bump (v1 -> v2, New/unowned) while sales-a is revoked -> reloads v2 and succeeds.
    const eligible = await runWithConcurrentLeadUpdate(
      LEAD_A, 'idem-regen-bump-1', 'idem-regen-bump-2', makeLeadState(LEAD_A, { status: 'New', version: 2 }),
      () => h.memberships.revoke('sales-a', WS),
    );
    expect(eligible.loads).toBe(2);
    expect(eligible.res.kind).toBe('evaluated');
    if (eligible.res.kind !== 'evaluated') throw new Error('expected evaluated');
    expect(eligible.res.staleCheck.stale).toBe(true);
    expect(eligible.res.regenerated).toMatchObject({ kind: 'proposed', replayed: false });
    if (eligible.res.regenerated?.kind === 'proposed') {
      expect(eligible.res.regenerated.proposal.proposedRecipientUserId).toBe('sales-b');
      expect(eligible.res.regenerated.proposal.ownershipMutated).toBe(false);
      expect(eligible.res.regenerated.proposal.leadStateMutated).toBe(false);
    }

    // Case 2: Concurrent owner/status change -> stale check observes it, reload sees owner/status, regeneration refuses.
    const owned = await runWithConcurrentLeadUpdate(
      LEAD_B, 'idem-regen-owned-1', 'idem-regen-owned-2',
      makeLeadState(LEAD_B, { status: 'Contacting', ownerUserId: 'sales-b', version: 2 }),
    );
    expect(owned.loads).toBe(2);
    expect(owned.res.kind).toBe('evaluated');
    if (owned.res.kind !== 'evaluated') throw new Error('expected evaluated');
    expect(owned.res.staleCheck.reasons).toEqual(expect.arrayContaining(['LEAD_OWNER_PRESENT', 'LEAD_STATE_INELIGIBLE']));
    expect(owned.res.regenerated).toMatchObject({ kind: 'refused', code: 'EXISTING_OWNER_PRESENT' });
  });

  it('rejects invalid leadVersion consistently on propose and detectAndMarkStaleProposal', async () => {
    const h = makeHarness();
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: makePolicy() });
    const created = await h.commandService.generateForLead({
      auth: mgrAuth, idempotencyKey: 'idem-ver-valid', leadId: LEAD_A, productId: 'prod-ielts', branchId: 'hcm-q1',
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    for (const leadVersion of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        await h.proposals.propose({
          workspaceId: WS, idempotencyKey: `idem-bad-ver-${String(leadVersion)}`, actorUserId: 'mgr-1',
          lead: { leadId: LEAD_B, workspaceId: WS, status: 'New', existingOwnerUserId: null, leadVersion },
          evaluatedAt: EVAL_AT,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await h.proposals.detectAndMarkStaleProposal({
          workspaceId: WS, actorUserId: 'mgr-1', proposalId: created.proposal.proposalId,
          currentLead: { leadId: LEAD_A, workspaceId: WS, status: 'New', existingOwnerUserId: null, leadVersion },
          checkedAt: new Date(EVAL_AT.getTime() + 60_000),
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }
  });

  it('normalizes uppercase and whitespace-padded UUIDs consistently across policy candidates, initial propose, audit, and idempotent replay', async () => {
    const h = makeHarness();
    const mgrUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const salesUuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const leadUuid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' as LeadId;
    h.memberships.grant(mgrUuid, WS, 'manager');
    h.memberships.grant(salesUuid, WS, 'sales');
    h.leads.set(leadUuid, makeLeadState(leadUuid, { status: 'New', version: 1 }));

    const recorded = await h.proposals.recordPolicyRevision({
      workspaceId: WS,
      actorUserId: `  ${mgrUuid.toUpperCase()}  `,
      policy: makePolicy({
        policyId: 'pol-uuid-norm',
        candidates: [{ userId: ` ${salesUuid.toUpperCase()} ` }],
      }),
    });
    expect(recorded.kind).toBe('recorded');
    if (recorded.kind !== 'recorded') throw new Error('expected recorded');
    expect(recorded.policy.candidates[0].userId).toBe(salesUuid);

    // Initial propose with uppercase/whitespace-padded actorUserId and leadId.
    const initial = await h.proposals.propose({
      workspaceId: WS,
      idempotencyKey: 'idem-mixed-case-uuid',
      actorUserId: ` ${mgrUuid.toUpperCase()} `,
      lead: {
        leadId: `  ${leadUuid.toUpperCase()}  ` as LeadId,
        workspaceId: WS,
        status: 'New',
        existingOwnerUserId: null,
        leadVersion: 1,
        productId: 'prod-ielts',
        branchId: 'hcm-q1',
      },
      evaluatedAt: EVAL_AT,
    });
    expect(initial).toMatchObject({ kind: 'proposed', replayed: false });
    if (initial.kind !== 'proposed') throw new Error('expected proposed');
    expect(initial.proposal.leadId).toBe(leadUuid);
    expect(initial.proposal.proposedByActorId).toBe(mgrUuid);
    expect(initial.proposal.proposedRecipientUserId).toBe(salesUuid);
    expect(initial.proposal.ownershipMutated).toBe(false);
    expect(initial.proposal.leadStateMutated).toBe(false);

    // Replay with lowercase canonical UUIDs MUST match the canonical request digest (replayed: true, not IDEMPOTENCY_CONFLICT).
    const replayLower = await h.proposals.propose({
      workspaceId: WS,
      idempotencyKey: 'idem-mixed-case-uuid',
      actorUserId: mgrUuid,
      lead: {
        leadId: leadUuid,
        workspaceId: WS,
        status: 'New',
        existingOwnerUserId: null,
        leadVersion: 1,
        productId: 'prod-ielts',
        branchId: 'hcm-q1',
      },
      evaluatedAt: EVAL_AT,
    });
    expect(replayLower).toMatchObject({ kind: 'proposed', replayed: true });
    if (replayLower.kind !== 'proposed') throw new Error('expected replayed');
    expect(replayLower.proposal.proposalId).toBe(initial.proposal.proposalId);

    // Replay with mixed-case / whitespace UUIDs also replays cleanly without double capacity reservation.
    const replayMixed = await h.proposals.propose({
      workspaceId: WS,
      idempotencyKey: 'idem-mixed-case-uuid',
      actorUserId: `  ${mgrUuid.slice(0, 8).toUpperCase()}${mgrUuid.slice(8)} `,
      lead: {
        leadId: ` ${leadUuid.slice(0, 8).toUpperCase()}${leadUuid.slice(8)} ` as LeadId,
        workspaceId: WS,
        status: 'New',
        existingOwnerUserId: null,
        leadVersion: 1,
        productId: 'prod-ielts',
        branchId: 'hcm-q1',
      },
      evaluatedAt: EVAL_AT,
    });
    expect(replayMixed).toMatchObject({ kind: 'proposed', replayed: true });
    expect(h.store.getCapacityCount(WS, initial.proposal.bucketKey)).toBe(1);

    const audits = await h.store.listAuditForWorkspace(WS);
    const createdAudit = audits.find((a) => a.eventType === 'PROPOSAL_CREATED');
    expect(createdAudit?.leadId).toBe(leadUuid);
    expect(createdAudit?.actorUserId).toBe(mgrUuid);
  });

  it('fails closed on whitespace-only existingOwnerUserId/candidate IDs and invalid proposalId/leadId UUIDs across command and persistent boundaries', async () => {
    const h = makeHarness();
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: makePolicy() });

    // 1. Whitespace-only or empty policy candidate userId fails closed with INVALID_INPUT on recordPolicyRevision and inline propose policies.
    for (const badCandidateId of ['   ', '\t', '']) {
      expect(
        await h.proposals.recordPolicyRevision({
          workspaceId: WS,
          actorUserId: 'admin-1',
          policy: makePolicy({ policyId: 'pol-bad-cand', candidates: [{ userId: badCandidateId }] }),
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await h.proposals.propose({
          workspaceId: WS,
          idempotencyKey: `idem-bad-cand-${badCandidateId.length}`,
          actorUserId: 'mgr-1',
          lead: { leadId: LEAD_A, workspaceId: WS, status: 'New', existingOwnerUserId: null },
          policies: [makePolicy({ policyId: 'pol-inline-bad', candidates: [{ userId: badCandidateId }] })],
          evaluatedAt: EVAL_AT,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }

    // 2. Whitespace-only existingOwnerUserId fails closed with INVALID_INPUT (not silently treated as absent/unowned).
    for (const badOwner of ['   ', '\t', '']) {
      expect(
        await h.proposals.propose({
          workspaceId: WS,
          idempotencyKey: `idem-ws-owner-${badOwner.length}`,
          actorUserId: 'mgr-1',
          lead: {
            leadId: LEAD_A,
            workspaceId: WS,
            status: 'New',
            existingOwnerUserId: badOwner,
            productId: 'prod-ielts',
            branchId: 'hcm-q1',
          },
          evaluatedAt: EVAL_AT,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await h.commandService.generateFromSnapshot({
          auth: mgrAuth,
          idempotencyKey: `idem-snap-ws-owner-${badOwner.length}`,
          lead: {
            leadId: LEAD_A,
            workspaceId: WS,
            status: 'New',
            existingOwnerUserId: badOwner,
            productId: 'prod-ielts',
            branchId: 'hcm-q1',
          },
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }

    // 3. Invalid non-UUID leadId / proposalId fail closed BEFORE pilotStore.load / existence-leaking lookups.
    h.pilotStore.load.mockClear();
    expect(
      await h.commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: 'idem-bad-lead-uuid',
        leadId: 'not-a-uuid' as LeadId,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    expect(
      await h.commandService.reevaluateProposal({
        auth: mgrAuth,
        proposalId: 'not-a-uuid',
        leadId: LEAD_A,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    expect(
      await h.commandService.reevaluateProposal({
        auth: mgrAuth,
        proposalId: '44444444-4444-4444-8444-444444444444',
        leadId: 'not-a-uuid' as LeadId,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    expect(h.pilotStore.load).not.toHaveBeenCalled();

    expect(
      await h.proposals.propose({
        workspaceId: WS,
        idempotencyKey: 'idem-direct-bad-lead',
        actorUserId: 'mgr-1',
        lead: { leadId: 'not-a-uuid' as LeadId, workspaceId: WS, status: 'New', existingOwnerUserId: null },
        evaluatedAt: EVAL_AT,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    expect(
      await h.proposals.detectAndMarkStaleProposal({
        workspaceId: WS,
        actorUserId: 'mgr-1',
        proposalId: 'not-a-uuid',
        currentLead: { leadId: LEAD_A, workspaceId: WS, status: 'New', existingOwnerUserId: null },
        checkedAt: EVAL_AT,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    // 4. Synthetic non-UUID candidate IDs with padding still trim and work; valid UUIDs still trim+lowercase.
    const recordedSynthetic = await h.proposals.recordPolicyRevision({
      workspaceId: WS,
      actorUserId: 'admin-1',
      policy: makePolicy({
        policyId: 'pol-synth-trim',
        candidates: [{ userId: '  sales-a  ' }],
      }),
    });
    expect(recordedSynthetic.kind).toBe('recorded');
    if (recordedSynthetic.kind === 'recorded') {
      expect(recordedSynthetic.policy.candidates[0].userId).toBe('sales-a');
    }
  });

  it('normalizes custom generated uppercase/whitespace proposal UUID consistently on creation and replay', async () => {
    const h = makeHarness();
    const customPropUuid = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const customService = new (h.proposals.constructor as typeof import('./persistent-distribution.service').PersistentDistributionProposalService)({
      config: { enabled: true, proposalTtlSeconds: 1800 },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: (h.proposals as unknown as { deps: { contentDigester: import('../../domain/content-digest/content-digester').ContentDigester } }).deps.contentDigester,
      idGenerator: () => `  ${customPropUuid.toUpperCase()}  `,
    });
    await customService.recordPolicyRevision({ workspaceId: WS, actorUserId: 'admin-1', policy: makePolicy() });

    const created = await customService.propose({
      workspaceId: WS,
      idempotencyKey: 'idem-custom-prop-id',
      actorUserId: 'mgr-1',
      lead: { leadId: LEAD_A, workspaceId: WS, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: 'prod-ielts', branchId: 'hcm-q1' },
      evaluatedAt: EVAL_AT,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');
    expect(created.proposal.proposalId).toBe(customPropUuid);

    const replayed = await customService.propose({
      workspaceId: WS,
      idempotencyKey: 'idem-custom-prop-id',
      actorUserId: 'mgr-1',
      lead: { leadId: LEAD_A, workspaceId: WS, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: 'prod-ielts', branchId: 'hcm-q1' },
      evaluatedAt: EVAL_AT,
    });
    expect(replayed).toMatchObject({ kind: 'proposed', replayed: true });
    if (replayed.kind !== 'proposed') throw new Error('expected replayed');
    expect(replayed.proposal.proposalId).toBe(customPropUuid);
  });
});
