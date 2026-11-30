import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import {
  buildCanonicalProposalPayload,
  DISTRIBUTION_COMMAND_IDENTITY_SCHEMA,
} from './distribution-idempotency.helpers';
import {
  EVAL_AT,
  LEAD_A,
  LEAD_B,
  makeHarness,
  makeLeadState,
  makePolicy,
  WS,
} from './distribution-proposal.command.test-helpers';

const mgrAuth: AuthContext = { workspaceId: WS, userId: 'mgr-1', role: 'manager', isDemo: false };
const adminAuth: AuthContext = { workspaceId: WS, userId: 'admin-1', role: 'admin', isDemo: false };

describe('Distribution idempotency remediation — immutable command identity vs mutable execution facts', () => {
  it('canonical payload binds immutable command identity and excludes mutable policy revisions, dayKey, and Lead snapshot state', () => {
    const base = buildCanonicalProposalPayload({
      workspaceId: WS,
      actorUserId: '  mgr-1 ',
      leadId: LEAD_A.toUpperCase() as LeadId,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      ttlSeconds: 1800,
    });
    const parsed = JSON.parse(base) as Record<string, unknown>;
    expect(parsed).toEqual({
      actorUserId: 'mgr-1',
      branchId: 'hcm-q1',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      schema: DISTRIBUTION_COMMAND_IDENTITY_SCHEMA,
      ttlSeconds: 1800,
      workspaceId: WS,
    });

    // Omitted ttlSeconds normalizes to null and differs from an explicit ttlSeconds override.
    const defaultTtl = buildCanonicalProposalPayload({
      workspaceId: WS,
      actorUserId: 'mgr-1',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
    });
    expect(defaultTtl).not.toBe(base);
    expect(JSON.parse(defaultTtl)).toMatchObject({ ttlSeconds: null });
  });

  it('replays stored version-pinned proposal across unrelated policy revisions, UTC day rollover, and Lead snapshot changes', async () => {
    const h = makeHarness({ ttlSeconds: 7200 });
    const policyV1 = makePolicy({
      policyId: 'pol-idem-v',
      revision: 1,
      dailyCapacityLimit: 5,
      fairnessStrategy: 'manager_order',
      candidates: [
        { userId: 'sales-a', managerOrder: 1 },
        { userId: 'sales-b', managerOrder: 2 },
      ],
    });
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: policyV1 });

    // Create near UTC midnight so a retry 15 minutes later crosses UTC day boundary while still unexpired.
    const lateUtc = new Date('2026-11-29T23:55:00.000Z');
    const created = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-stable-retry',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: lateUtc,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');
    expect(created.proposal.policyRevision).toBe(1);
    expect(created.proposal.proposedRecipientUserId).toBe('sales-a');
    expect(created.proposal.dayKey).toBe('2026-11-29');
    expect(h.store.getCapacityCount(WS, created.proposal.bucketKey)).toBe(1);

    // 1. Publish unrelated policy revision 2 (changes candidate order) AND another unrelated policy.
    await h.commandService.recordPolicyRevision({
      auth: adminAuth,
      policy: {
        ...policyV1,
        revision: 2,
        candidates: [
          { userId: 'sales-b', managerOrder: 1 },
          { userId: 'sales-a', managerOrder: 2 },
        ],
      },
    });
    await h.commandService.recordPolicyRevision({
      auth: adminAuth,
      policy: makePolicy({
        policyId: 'pol-unrelated',
        revision: 1,
        criteria: { productIds: ['prod-other'], branchIds: ['hn-1'] },
      }),
    });

    // 2. Advance authoritative Lead state (owner assigned + status Accepted + version bumped).
    h.leads.set(LEAD_A, makeLeadState(LEAD_A, { status: 'Accepted', ownerUserId: 'sales-b', version: 4 }));

    // 3. Retry exact command AFTER UTC midnight rollover (dayKey changes 2026-11-29 -> 2026-11-30),
    //    still within 7200s TTL -> MUST replay version-pinned revision-1 proposal without false conflict.
    const afterMidnightUtc = new Date('2026-11-30T00:10:00.000Z');
    const replay = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-stable-retry',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: afterMidnightUtc,
    });
    expect(replay).toEqual({
      kind: 'proposed',
      replayed: true,
      proposal: created.proposal,
    });
    expect(h.store.getCapacityCount(WS, created.proposal.bucketKey)).toBe(1);
    // Lead state was never mutated by replay.
    expect(h.leads.get(LEAD_A)?.ownerUserId).toBe('sales-b');
    expect(h.leads.get(LEAD_A)?.lead.status).toBe('Accepted');
  });

  it('conflicts when immutable command inputs change (TTL override, lead, actor, productId, or branchId)', async () => {
    const h = makeHarness({ ttlSeconds: 1800 });
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: makePolicy() });

    const created = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-immutable-check',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: EVAL_AT,
      ttlSeconds: 900,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    // Different explicit ttlSeconds -> IDEMPOTENCY_CONFLICT
    expect(
      await h.commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: 'idem-immutable-check',
        leadId: LEAD_A,
        productId: 'prod-ielts',
        branchId: 'hcm-q1',
        evaluatedAt: EVAL_AT,
        ttlSeconds: 1800,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Omitted ttlSeconds vs explicit ttlSeconds -> IDEMPOTENCY_CONFLICT
    expect(
      await h.commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: 'idem-immutable-check',
        leadId: LEAD_A,
        productId: 'prod-ielts',
        branchId: 'hcm-q1',
        evaluatedAt: EVAL_AT,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Different leadId -> IDEMPOTENCY_CONFLICT
    expect(
      await h.commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: 'idem-immutable-check',
        leadId: LEAD_B,
        productId: 'prod-ielts',
        branchId: 'hcm-q1',
        evaluatedAt: EVAL_AT,
        ttlSeconds: 900,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Different actorUserId -> IDEMPOTENCY_CONFLICT
    expect(
      await h.commandService.generateForLead({
        auth: adminAuth,
        idempotencyKey: 'idem-immutable-check',
        leadId: LEAD_A,
        productId: 'prod-ielts',
        branchId: 'hcm-q1',
        evaluatedAt: EVAL_AT,
        ttlSeconds: 900,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Different productId or branchId -> IDEMPOTENCY_CONFLICT
    expect(
      await h.commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: 'idem-immutable-check',
        leadId: LEAD_A,
        productId: 'prod-toeic',
        branchId: 'hcm-q1',
        evaluatedAt: EVAL_AT,
        ttlSeconds: 900,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    expect(
      await h.commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: 'idem-immutable-check',
        leadId: LEAD_A,
        productId: 'prod-ielts',
        branchId: 'hcm-q3',
        evaluatedAt: EVAL_AT,
        ttlSeconds: 900,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Exact TTL retry still replays cleanly.
    expect(
      await h.commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: 'idem-immutable-check',
        leadId: LEAD_A,
        productId: 'prod-ielts',
        branchId: 'hcm-q1',
        evaluatedAt: new Date(EVAL_AT.getTime() + 60_000),
        ttlSeconds: 900,
      }),
    ).toMatchObject({
      kind: 'proposed',
      replayed: true,
      proposal: { proposalId: created.proposal.proposalId },
    });
  });

  it('surfaces expired (clock-elapsed and persisted) and stale replays via explicit replayed_inactive variant (never active proposed)', async () => {
    const h = makeHarness({ ttlSeconds: 600 });
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: makePolicy() });

    // Case 1: Clock-elapsed expiry before sweep, then persisted expiry after sweep.
    const createdExp = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-exp-replay',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: EVAL_AT,
      ttlSeconds: 600,
    });
    if (createdExp.kind !== 'proposed') throw new Error('expected proposed');

    const atExpiry = new Date(EVAL_AT.getTime() + 600_000);
    const clockExpiredReplay = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-exp-replay',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: atExpiry,
      ttlSeconds: 600,
    });
    expect(clockExpiredReplay).toEqual({
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'expired',
      expiredByClock: true,
      proposal: createdExp.proposal,
    });
    // Clock-elapsed replay does not mutate persisted proposal status or capacity.
    expect((await h.store.findProposalById(WS, createdExp.proposal.proposalId))?.status).toBe('proposed');
    expect(h.store.getCapacityCount(WS, createdExp.proposal.bucketKey)).toBe(1);

    // Sweep expires persisted proposal and releases capacity.
    await h.commandService.expireDueProposals({ auth: mgrAuth, asOf: atExpiry });
    const persistedExpiredReplay = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-exp-replay',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: new Date(atExpiry.getTime() + 60_000),
      ttlSeconds: 600,
    });
    expect(persistedExpiredReplay).toMatchObject({
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'expired',
      expiredByClock: false,
      proposal: {
        proposalId: createdExp.proposal.proposalId,
        status: 'expired',
        statusReason: 'PROPOSAL_TTL_EXPIRED',
      },
    });
    expect(h.store.getCapacityCount(WS, createdExp.proposal.bucketKey)).toBe(0);

    // Case 2: Persisted stale proposal replay surfaces replayed_inactive with inactiveStatus: 'stale'.
    const createdStale = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-stale-replay',
      leadId: LEAD_B,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: EVAL_AT,
    });
    if (createdStale.kind !== 'proposed') throw new Error('expected proposed');

    h.leads.set(LEAD_B, makeLeadState(LEAD_B, { status: 'Accepted', ownerUserId: 'sales-a', version: 2 }));
    const reeval = await h.commandService.reevaluateProposal({
      auth: mgrAuth,
      proposalId: createdStale.proposal.proposalId,
      leadId: LEAD_B,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      checkedAt: new Date(EVAL_AT.getTime() + 60_000),
    });
    expect(reeval).toMatchObject({ kind: 'evaluated', staleCheck: { stale: true } });

    const staleReplay = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-stale-replay',
      leadId: LEAD_B,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: new Date(EVAL_AT.getTime() + 120_000),
    });
    expect(staleReplay).toMatchObject({
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'stale',
      expiredByClock: false,
      proposal: {
        proposalId: createdStale.proposal.proposalId,
        status: 'stale',
      },
    });

    const replayAudits = (await h.store.listAuditForWorkspace(WS)).filter((a) => a.eventType === 'PROPOSAL_REPLAYED');
    expect(replayAudits).toHaveLength(3);
    expect(replayAudits.map((a) => a.details)).toEqual([
      { status: 'proposed', outcomeKind: 'replayed_inactive', inactiveStatus: 'expired', expiredByClock: true },
      { status: 'expired', outcomeKind: 'replayed_inactive', inactiveStatus: 'expired', expiredByClock: false },
      { status: 'stale', outcomeKind: 'replayed_inactive', inactiveStatus: 'stale', expiredByClock: false },
    ]);
  });

  it('refuses revoked actor before replaying active, expired, or stale proposals and appends zero replay audits', async () => {
    const h = makeHarness({ ttlSeconds: 600 });
    await h.commandService.recordPolicyRevision({ auth: adminAuth, policy: makePolicy() });

    const created = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-revoked-replay',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: EVAL_AT,
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    h.memberships.revoke('mgr-1', WS);
    const revokedReplay = await h.commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: 'idem-revoked-replay',
      leadId: LEAD_A,
      productId: 'prod-ielts',
      branchId: 'hcm-q1',
      evaluatedAt: new Date(EVAL_AT.getTime() + 1000),
    });
    expect(revokedReplay).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    const replayAudits = (await h.store.listAuditForWorkspace(WS)).filter((a) => a.eventType === 'PROPOSAL_REPLAYED');
    expect(replayAudits).toHaveLength(0);
  });
});
