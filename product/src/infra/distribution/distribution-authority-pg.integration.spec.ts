import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MembershipReader, WorkspaceMembership } from '../../ports/auth';
import { createHmacContentDigester } from '../../domain/content-digest/content-digester';
import { PersistentDistributionProposalService } from '../../application/distribution/persistent-distribution.service';
import {
  makeKeyring,
  makeLead,
  makePolicy,
  setupDistributionPgHarness,
  type DistributionPgHarness,
} from './distribution-pg.test-helpers';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('R4.16.4 Distribution C2 PG16 — disabled platform_user and transaction-local membership authority', () => {
  let h: DistributionPgHarness;
  const baseEvalTime = new Date('2026-11-30T10:00:00.000Z');

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_auth');
  }, 60_000);

  afterAll(async () => {
    if (h) await h.cleanup();
  }, 30_000);

  it('refuses disabled platform_user actors on propose, policy revision, stale check, and expiration sweep even when memberships.status remains active', async () => {
    const mgr = await h.grantMember(`mgr-disable-${randomUUID()}`, 'manager');
    const admin = await h.grantMember(`admin-disable-${randomUUID()}`, 'admin');
    const sales = await h.grantMember(`sales-disable-${randomUUID()}`, 'sales');

    const product = `prod-dis-actor-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-dis-actor-${randomUUID().slice(0, 6)}`,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true, proposalTtlSeconds: 600 },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });

    expect(await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: admin.userId, policy }))
      .toMatchObject({ kind: 'recorded' });

    const lead = makeLead(h.ws, { productId: product });
    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `dis-actor-init-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead,
      evaluatedAt: baseEvalTime,
    });
    if (created.kind !== 'proposed') throw new Error('expected initial proposal');

    // Disable platform_user WITHOUT revoking memberships row (migration 010 invariant).
    await h.setUserStatus(mgr.userId, 'disabled');
    const rawMem = await h.db.query<{ status: string }>(
      'SELECT status FROM memberships WHERE id = $1',
      [mgr.id],
    );
    expect(rawMem.rows).toEqual([{ status: 'active' }]);
    // PgMembershipStore.listActive also filters disabled platform_user.
    expect(await h.memberships.listActive(mgr.userId)).toEqual([]);

    // Propose with fresh lead is refused fail-closed.
    expect(
      await service.propose({
        workspaceId: h.ws,
        idempotencyKey: `dis-actor-new-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { productId: product }),
        evaluatedAt: baseEvalTime,
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    // Policy revision by disabled actor is refused.
    expect(
      await service.recordPolicyRevision({
        workspaceId: h.ws,
        actorUserId: mgr.userId,
        policy: { ...policy, revision: 2 },
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    // Stale detection by disabled actor is refused without mutating proposal.
    expect(
      await service.detectAndMarkStaleProposal({
        workspaceId: h.ws,
        actorUserId: mgr.userId,
        proposalId: created.proposal.proposalId,
        currentLead: { ...lead, existingOwnerUserId: sales.userId },
        checkedAt: new Date(baseEvalTime.getTime() + 60_000),
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    // Expiration sweep by disabled actor is refused without mutating proposal.
    expect(
      await service.expireDueProposals({
        workspaceId: h.ws,
        actorUserId: mgr.userId,
        asOf: new Date(baseEvalTime.getTime() + 30 * 60_000),
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    // Proposal remains untouched because disabled actor mutations were all refused.
    expect((await h.store.findProposalById(h.ws, created.proposal.proposalId))?.status).toBe('proposed');
  });

  it('excludes disabled platform_user candidates from proposal selection and marks their active proposals stale', async () => {
    const mgr = await h.grantMember(`mgr-cand-${randomUUID()}`, 'manager');
    const salesA = await h.grantMember(`sales-cand-a-${randomUUID()}`, 'sales');
    const salesB = await h.grantMember(`sales-cand-b-${randomUUID()}`, 'sales');

    const product = `prod-dis-cand-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-dis-cand-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      fairnessStrategy: 'manager_order',
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [
        { userId: salesA.userId, managerOrder: 1 },
        { userId: salesB.userId, managerOrder: 2 },
      ],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const lead1 = makeLead(h.ws, { productId: product });
    const p1 = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `cand-p1-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: lead1,
      evaluatedAt: baseEvalTime,
    });
    if (p1.kind !== 'proposed') throw new Error('expected p1 proposed');
    expect(p1.proposal.proposedRecipientUserId).toBe(salesA.userId);

    // Disable salesA (membership row stays active, platform_user becomes disabled).
    await h.setUserStatus(salesA.userId, 'disabled');

    // Existing proposal for disabled salesA is detected as stale and capacity released.
    const stale = await service.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      proposalId: p1.proposal.proposalId,
      currentLead: lead1,
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(stale.kind).toBe('checked');
    if (stale.kind !== 'checked') throw new Error('expected checked');
    expect(stale.result.stale).toBe(true);
    expect(stale.result.reasons).toContain('RECIPIENT_MEMBERSHIP_REVOKED');
    expect(stale.result.proposal.status).toBe('stale');

    // New proposal skips disabled salesA and selects active salesB.
    const lead2 = makeLead(h.ws, { productId: product });
    const p2 = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `cand-p2-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: lead2,
      evaluatedAt: baseEvalTime,
    });
    if (p2.kind !== 'proposed') throw new Error('expected p2 proposed');
    expect(p2.proposal.proposedRecipientUserId).toBe(salesB.userId);
    const salesAEval = p2.proposal.fairnessDisclosure.candidateEvaluations.find((e) => e.userId === salesA.userId);
    expect(salesAEval?.eligible).toBe(false);
    expect(salesAEval?.exclusionReasons).toContain('MEMBERSHIP_REVOKED');

    // Revoke salesB too -> no eligible recipient.
    await h.revokeMember(salesB);
    const p3 = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `cand-p3-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(p3).toMatchObject({ kind: 'refused', code: 'NO_ELIGIBLE_RECIPIENT' });
  });

  it('enforces replay authorization after actor revocation and after actor disable', async () => {
    const mgrRevoke = await h.grantMember(`mgr-replay-rev-${randomUUID()}`, 'manager');
    const mgrDisable = await h.grantMember(`mgr-replay-dis-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-replay-${randomUUID()}`, 'sales');

    const product = `prod-replay-auth-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-replay-auth-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgrRevoke.userId, policy });

    const leadRev = makeLead(h.ws, { productId: product });
    const keyRev = `replay-rev-${randomUUID()}`;
    const firstRev = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: keyRev,
      actorUserId: mgrRevoke.userId,
      lead: leadRev,
      evaluatedAt: baseEvalTime,
    });
    if (firstRev.kind !== 'proposed') throw new Error('expected firstRev proposed');

    // Revoke mgrRevoke -> exact idempotent replay MUST be refused (not return proposal).
    await h.revokeMember(mgrRevoke);
    expect(
      await service.propose({
        workspaceId: h.ws,
        idempotencyKey: keyRev,
        actorUserId: mgrRevoke.userId,
        lead: leadRev,
        evaluatedAt: baseEvalTime,
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    const leadDis = makeLead(h.ws, { productId: product });
    const keyDis = `replay-dis-${randomUUID()}`;
    const firstDis = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: keyDis,
      actorUserId: mgrDisable.userId,
      lead: leadDis,
      evaluatedAt: baseEvalTime,
    });
    if (firstDis.kind !== 'proposed') throw new Error('expected firstDis proposed');

    // Disable mgrDisable -> exact idempotent replay MUST be refused.
    await h.setUserStatus(mgrDisable.userId, 'disabled');
    expect(
      await service.propose({
        workspaceId: h.ws,
        idempotencyKey: keyDis,
        actorUserId: mgrDisable.userId,
        lead: leadDis,
        evaluatedAt: baseEvalTime,
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    // Confirm zero PROPOSAL_REPLAYED audit rows were written for the refused replays.
    const replayAudits = await h.db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM distribution_audit
        WHERE workspace_id = $1 AND event_type = 'PROPOSAL_REPLAYED' AND idempotency_key IN ($2, $3)`,
      [h.ws, keyRev, keyDis],
    );
    expect(replayAudits.rows[0].count).toBe('0');
  });

  it('revalidates actor and candidate membership transaction-locally after locks, closing TOCTOU races even if pre-tx reader was stale', async () => {
    const mgr = await h.grantMember(`mgr-toctou-${randomUUID()}`, 'manager');
    const salesA = await h.grantMember(`sales-toctou-a-${randomUUID()}`, 'sales');
    const salesB = await h.grantMember(`sales-toctou-b-${randomUUID()}`, 'sales');

    const product = `prod-toctou-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-toctou-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      fairnessStrategy: 'manager_order',
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [
        { userId: salesA.userId, managerOrder: 1 },
        { userId: salesB.userId, managerOrder: 2 },
      ],
    });

    // Capture a stale snapshot of active memberships BEFORE revoking/disabling in PG.
    // This simulates a concurrent revocation/disable that committed between the pre-tx read
    // and acquiring the transaction's proposal locks.
    const staleSnapshot = new Map<string, WorkspaceMembership[]>([
      [mgr.userId, [mgr]],
      [salesA.userId, [salesA]],
      [salesB.userId, [salesB]],
    ]);
    const staleReader: Pick<MembershipReader, 'listActive'> = {
      async listActive(userId: string): Promise<WorkspaceMembership[]> {
        return staleSnapshot.get(userId) ?? [];
      },
    };

    const serviceWithStalePreReader = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: staleReader,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await serviceWithStalePreReader.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    // 1. Revoke candidate salesA in PG while staleReader still reports salesA as active.
    //    Transaction-local SQL authority must skip salesA and pick salesB.
    await h.revokeMember(salesA);
    const lead1 = makeLead(h.ws, { productId: product });
    const p1 = await serviceWithStalePreReader.propose({
      workspaceId: h.ws,
      idempotencyKey: `toctou-cand-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: lead1,
      evaluatedAt: baseEvalTime,
    });
    if (p1.kind !== 'proposed') throw new Error('expected p1 proposed for salesB');
    expect(p1.proposal.proposedRecipientUserId).toBe(salesB.userId);

    // 2. Disable salesB in PG while staleReader still reports salesB as active.
    //    Transaction-local stale detection must mark p1 stale.
    await h.setUserStatus(salesB.userId, 'disabled');
    const staleCheck = await serviceWithStalePreReader.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      proposalId: p1.proposal.proposalId,
      currentLead: lead1,
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(staleCheck.kind).toBe('checked');
    if (staleCheck.kind !== 'checked') throw new Error('expected checked');
    expect(staleCheck.result.stale).toBe(true);
    expect(staleCheck.result.reasons).toContain('RECIPIENT_MEMBERSHIP_REVOKED');

    // 3. Revoke actor mgr in PG while staleReader still reports mgr as active.
    //    Transaction-local revalidation after locks must refuse propose, replay, policy revision,
    //    stale check, and expiration sweep with ACTOR_MEMBERSHIP_REVOKED.
    await h.revokeMember(mgr);

    expect(
      await serviceWithStalePreReader.propose({
        workspaceId: h.ws,
        idempotencyKey: `toctou-actor-new-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { productId: product }),
        evaluatedAt: baseEvalTime,
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    expect(
      await serviceWithStalePreReader.propose({
        workspaceId: h.ws,
        idempotencyKey: p1.proposal.idempotencyKey,
        actorUserId: mgr.userId,
        lead: lead1,
        evaluatedAt: baseEvalTime,
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    expect(
      await serviceWithStalePreReader.recordPolicyRevision({
        workspaceId: h.ws,
        actorUserId: mgr.userId,
        policy: { ...policy, revision: 2 },
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    expect(
      await serviceWithStalePreReader.detectAndMarkStaleProposal({
        workspaceId: h.ws,
        actorUserId: mgr.userId,
        proposalId: p1.proposal.proposalId,
        currentLead: lead1,
        checkedAt: new Date(baseEvalTime.getTime() + 120_000),
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    expect(
      await serviceWithStalePreReader.expireDueProposals({
        workspaceId: h.ws,
        actorUserId: mgr.userId,
        asOf: new Date(baseEvalTime.getTime() + 7200_000),
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });
  });

  it('serializes actor revocation against an in-flight proposal waiting on the lead lock (real PG16 concurrent lock race)', async () => {
    const mgr = await h.grantMember(`mgr-race-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-race-${randomUUID()}`, 'sales');

    const product = `prod-race-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-race-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const lead = makeLead(h.ws, { productId: product });
    let lockHeld!: () => void;
    let releaseLock!: () => void;
    const lockAcquired = new Promise<void>((r) => { lockHeld = r; });
    const lockGate = new Promise<void>((r) => { releaseLock = r; });

    // Hold the tier-2 lead advisory lock so the concurrent propose() passes its pre-tx check
    // while mgr is still active, then blocks on lockLeadProposalScope.
    const blocker = h.db.withTransaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
        `dist-lead:${h.ws}`,
        lead.leadId,
      ]);
      lockHeld();
      await lockGate;
    });
    await lockAcquired;

    const proposePromise = service.propose({
      workspaceId: h.ws,
      idempotencyKey: `race-lock-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead,
      evaluatedAt: baseEvalTime,
    });

    // Wait briefly so propose() passes pre-tx verifyRequester and parks on the lead advisory lock.
    const early = await Promise.race([
      proposePromise.then(() => 'finished'),
      new Promise<string>((r) => setTimeout(() => r('blocked'), 150)),
    ]);
    expect(early).toBe('blocked');

    // Revoke mgr while propose() is waiting on the lock, then release the lock.
    await h.revokeMember(mgr);
    releaseLock();
    await blocker;

    const outcome = await proposePromise;
    expect(outcome).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });
    expect(await h.store.listProposals(h.ws, { limit: 10, leadId: lead.leadId })).toEqual([]);
  });
});
