import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester } from '../../domain/content-digest/content-digester';
import { PersistentDistributionProposalService } from '../../application/distribution/persistent-distribution.service';
import { DistributionProposalCommandService } from '../../application/distribution/distribution-proposal.command';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import {
  makeKeyring,
  makeLead,
  makePolicy,
  setupDistributionPgHarness,
  type DistributionPgHarness,
} from './distribution-pg.test-helpers';
import { makeLeadToctouDbHelpers } from './distribution-lead-toctou-pg.test-helpers';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('R4.16.4 Distribution PG16 — authoritative Lead snapshot consistency (TOCTOU remediation)', () => {
  let h: DistributionPgHarness;
  let pilotStore: PgPilotStore;
  let dbHelpers: ReturnType<typeof makeLeadToctouDbHelpers>;
  const baseEvalTime = new Date('2026-11-30T11:00:00.000Z');

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_lead_toctou');
    pilotStore = new PgPilotStore(h.db);
    dbHelpers = makeLeadToctouDbHelpers(h);
  }, 60_000);

  afterAll(async () => {
    if (h) await h.cleanup();
  }, 30_000);

  function makeServices() {
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    const commandService = new DistributionProposalCommandService({
      proposals: service,
      pilotStore,
      config: { enabled: true },
      clock: () => baseEvalTime,
    });
    return { service, commandService };
  }

  it('rejects stale Lead snapshots on propose when authoritative owner, status, or revision diverged (never mutating lead)', async () => {
    const mgr = await h.grantMember(`mgr-stale-snap-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-stale-snap-${randomUUID()}`, 'sales');
    const product = `prod-stale-snap-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-stale-snap-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const { service } = makeServices();
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    // 1. Authoritative Lead gets an owner while caller submits a stale unassigned v1 snapshot.
    const ownedLeadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    await dbHelpers.updateLeadRow(ownedLeadId, { ownerUserId: sales.userId });
    const ownedRefusal = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `stale-owner-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: ownedLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(ownedRefusal).toMatchObject({ kind: 'refused', code: 'LEAD_SNAPSHOT_STALE' });
    expect(await h.store.listProposals(h.ws, { limit: 10, leadId: ownedLeadId })).toEqual([]);

    // 2. Authoritative Lead transitions status to Accepted while caller submits a stale New snapshot (even without leadVersion).
    const acceptedLeadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    await dbHelpers.updateLeadRow(acceptedLeadId, { status: 'Accepted' });
    const statusRefusal = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `stale-status-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: acceptedLeadId, status: 'New', existingOwnerUserId: null, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(statusRefusal).toMatchObject({ kind: 'refused', code: 'LEAD_SNAPSHOT_STALE' });
    expect(await h.store.listProposals(h.ws, { limit: 10, leadId: acceptedLeadId })).toEqual([]);

    // 3. Authoritative Lead version bumps without status/owner change -> revision fence rejects stale leadVersion: 1.
    const revLeadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    await dbHelpers.updateLeadRow(revLeadId, {});
    const revRefusal = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `stale-rev-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: revLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(revRefusal).toMatchObject({ kind: 'refused', code: 'LEAD_SNAPSHOT_STALE' });

    // 4. Reloaded v2 snapshot succeeds without mutating Lead status, owner, or version.
    const freshSuccess = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `fresh-rev-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: revLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 2, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(freshSuccess).toMatchObject({ kind: 'proposed', replayed: false });
    const leadAfter = await h.db.query<{ status: string; owner_user_id: string | null; version: number }>(
      'SELECT status, owner_user_id, version FROM lead WHERE id = $1',
      [revLeadId],
    );
    expect(leadAfter.rows).toEqual([{ status: 'New', owner_user_id: null, version: 2 }]);
  });

  it('closes concurrent Lead owner/status mutation vs propose() race on real PG16 row locks', async () => {
    const mgr = await h.grantMember(`mgr-race-prop-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-race-prop-${randomUUID()}`, 'sales');
    const product = `prod-race-prop-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-race-prop-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const { commandService } = makeServices();
    const mgrAuth: AuthContext = { workspaceId: h.ws, userId: mgr.userId, role: 'manager', isDemo: false };
    await commandService.recordPolicyRevision({ auth: mgrAuth, policy });

    const leadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });

    // Start a concurrent Lead writer that updates owner_user_id and status to Accepted (v1 -> v2)
    // and holds the row lock before committing.
    const lock = await dbHelpers.holdLeadRowLock(
      `UPDATE lead SET owner_user_id = $2, status = 'Accepted', version = version + 1, updated_at = now()
        WHERE id = $1 AND version = 1`,
      [leadId, sales.userId],
    );

    // Under READ COMMITTED, pilotStore.load() inside generateForLead() reads the pre-commit v1
    // New/unowned Lead row, then enters propose() and blocks on SELECT ... FROM lead FOR SHARE
    // until leadWriter commits.
    const proposePromise = commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: `race-propose-${randomUUID()}`,
      leadId,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: baseEvalTime,
    });

    const early = await Promise.race([
      proposePromise.then(() => 'finished'),
      new Promise<string>((r) => setTimeout(() => r('blocked'), 150)),
    ]);
    expect(early).toBe('blocked');

    // Commit the Lead owner+status mutation; propose() must wake up, observe v2/owned/Accepted,
    // refuse with LEAD_SNAPSHOT_STALE, persist zero proposals, and reserve zero capacity.
    await lock.commit();

    const outcome = await proposePromise;
    expect(outcome).toMatchObject({ kind: 'refused', code: 'LEAD_SNAPSHOT_STALE' });
    expect(await h.store.listProposals(h.ws, { limit: 10, leadId })).toEqual([]);
    const cap = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key LIKE $2',
      [h.ws, `%${policy.policyId}%`],
    );
    expect(cap.rows.every((r) => r.reserved_count === 0)).toBe(true);
    const leadFinal = await h.db.query<{ status: string; owner_user_id: string | null; version: number }>(
      'SELECT status, owner_user_id, version FROM lead WHERE id = $1',
      [leadId],
    );
    expect(leadFinal.rows).toEqual([{ status: 'Accepted', owner_user_id: sales.userId, version: 2 }]);
  });

  it('closes concurrent Lead owner/status mutation vs reevaluateProposal() race (marks stale and blocks stale regeneration)', async () => {
    const mgr = await h.grantMember(`mgr-race-reeval-${randomUUID()}`, 'manager');
    const salesA = await h.grantMember(`sales-race-reeval-a-${randomUUID()}`, 'sales');
    const salesB = await h.grantMember(`sales-race-reeval-b-${randomUUID()}`, 'sales');
    const product = `prod-race-reeval-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-race-reeval-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      fairnessStrategy: 'manager_order',
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [
        { userId: salesA.userId, managerOrder: 1 },
        { userId: salesB.userId, managerOrder: 2 },
      ],
    });
    const { commandService } = makeServices();
    const mgrAuth: AuthContext = { workspaceId: h.ws, userId: mgr.userId, role: 'manager', isDemo: false };
    await commandService.recordPolicyRevision({ auth: mgrAuth, policy });

    const leadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    const initial = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: `reeval-init-${randomUUID()}`,
      leadId,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: baseEvalTime,
    });
    if (initial.kind !== 'proposed') throw new Error('expected initial proposal');
    expect(initial.proposal.proposedRecipientUserId).toBe(salesA.userId);

    // Concurrent Lead writer assigns salesB as owner and transitions status to Contacting (v1 -> v2)
    // while holding the Lead row lock before committing.
    const lock = await dbHelpers.holdLeadRowLock(
      `UPDATE lead SET owner_user_id = $2, status = 'Contacting', version = version + 1, updated_at = now()
        WHERE id = $1 AND version = 1`,
      [leadId, salesB.userId],
    );

    // reevaluateProposal() loads pre-commit v1 New/unowned Lead via pilotStore.load(), then enters
    // detectAndMarkStaleProposal() and blocks on SELECT ... FROM lead FOR SHARE until leadWriter commits.
    const reevalPromise = commandService.reevaluateProposal({
      auth: mgrAuth,
      proposalId: initial.proposal.proposalId,
      leadId,
      productId: product,
      branchId: 'hcm-q1',
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
      regenerateIfInactive: true,
      reproposalIdempotencyKey: `reeval-regen-${randomUUID()}`,
    });

    const early = await Promise.race([
      reevalPromise.then(() => 'finished'),
      new Promise<string>((r) => setTimeout(() => r('blocked'), 150)),
    ]);
    expect(early).toBe('blocked');

    await lock.commit();

    const reeval = await reevalPromise;
    expect(reeval.kind).toBe('evaluated');
    if (reeval.kind !== 'evaluated') throw new Error('expected evaluated');
    // Stale check MUST observe the committed v2 authoritative Lead (not the pre-tx v1 snapshot).
    expect(reeval.staleCheck.stale).toBe(true);
    expect(reeval.staleCheck.reasons).toEqual(expect.arrayContaining(['LEAD_OWNER_PRESENT', 'LEAD_STATE_INELIGIBLE']));
    expect(reeval.staleCheck.proposal.status).toBe('stale');
    // Regeneration reloads the authoritative v2 Lead and MUST refuse because owner/status changed
    // (never creating a replacement proposal for an owned/Contacting Lead).
    expect(reeval.regenerated).toMatchObject({ kind: 'refused', code: 'EXISTING_OWNER_PRESENT' });

    const proposals = await h.store.listProposals(h.ws, { limit: 10, leadId });
    expect(proposals).toHaveLength(1);
    expect(proposals[0].status).toBe('stale');

    // Capacity reserved by initial proposal was released cleanly back to 0.
    const capAfter = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, initial.proposal.bucketKey],
    );
    expect(capAfter.rows).toEqual([{ reserved_count: 0 }]);

    // Lead row remained untouched by Distribution (owned by salesB, status Contacting, version 2).
    const leadFinal = await h.db.query<{ status: string; owner_user_id: string | null; version: number }>(
      'SELECT status, owner_user_id, version FROM lead WHERE id = $1',
      [leadId],
    );
    expect(leadFinal.rows).toEqual([{ status: 'Contacting', owner_user_id: salesB.userId, version: 2 }]);
  });

  it('reloads authoritative Lead snapshot on reevaluateProposal regenerateIfInactive after eligible unrelated version bump on real PG16', async () => {
    const mgr = await h.grantMember(`mgr-regen-bump-${randomUUID()}`, 'manager');
    const salesA = await h.grantMember(`sales-regen-bump-a-${randomUUID()}`, 'sales');
    const salesB = await h.grantMember(`sales-regen-bump-b-${randomUUID()}`, 'sales');
    const product = `prod-regen-bump-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-regen-bump-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      fairnessStrategy: 'manager_order',
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [
        { userId: salesA.userId, managerOrder: 1 },
        { userId: salesB.userId, managerOrder: 2 },
      ],
    });
    const { commandService } = makeServices();
    const mgrAuth: AuthContext = { workspaceId: h.ws, userId: mgr.userId, role: 'manager', isDemo: false };
    await commandService.recordPolicyRevision({ auth: mgrAuth, policy });

    const leadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    const initial = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: `regen-bump-init-${randomUUID()}`,
      leadId,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: baseEvalTime,
    });
    if (initial.kind !== 'proposed') throw new Error('expected initial proposal');
    expect(initial.proposal.proposedRecipientUserId).toBe(salesA.userId);

    // Revoke salesA so the proposal becomes stale, and concurrently bump lead.version (v1 -> v2)
    // via an unrelated display_name edit while keeping status='New' and owner_user_id=NULL.
    await h.revokeMember(salesA);

    const lock = await dbHelpers.holdLeadRowLock(
      `UPDATE lead SET display_name = 'Updated Display Name', version = version + 1, updated_at = now()
        WHERE id = $1 AND version = 1`,
      [leadId],
    );

    const reevalPromise = commandService.reevaluateProposal({
      auth: mgrAuth,
      proposalId: initial.proposal.proposalId,
      leadId,
      productId: product,
      branchId: 'hcm-q1',
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
      regenerateIfInactive: true,
      reproposalIdempotencyKey: `regen-bump-next-${randomUUID()}`,
    });

    const early = await Promise.race([
      reevalPromise.then(() => 'finished'),
      new Promise<string>((r) => setTimeout(() => r('blocked'), 150)),
    ]);
    expect(early).toBe('blocked');

    await lock.commit();

    const reeval = await reevalPromise;
    expect(reeval.kind).toBe('evaluated');
    if (reeval.kind !== 'evaluated') throw new Error('expected evaluated');
    expect(reeval.staleCheck.stale).toBe(true);
    expect(reeval.staleCheck.reasons).toEqual(['RECIPIENT_MEMBERSHIP_REVOKED']);
    expect(reeval.regenerated).toMatchObject({ kind: 'proposed', replayed: false });
    if (reeval.regenerated?.kind !== 'proposed') throw new Error('expected regenerated proposal');
    expect(reeval.regenerated.proposal.proposedRecipientUserId).toBe(salesB.userId);
    expect(reeval.regenerated.proposal.ownershipMutated).toBe(false);
    expect(reeval.regenerated.proposal.leadStateMutated).toBe(false);

    const leadFinal = await h.db.query<{ status: string; owner_user_id: string | null; version: number }>(
      'SELECT status, owner_user_id, version FROM lead WHERE id = $1',
      [leadId],
    );
    expect(leadFinal.rows).toEqual([{ status: 'New', owner_user_id: null, version: 2 }]);
  });
});
