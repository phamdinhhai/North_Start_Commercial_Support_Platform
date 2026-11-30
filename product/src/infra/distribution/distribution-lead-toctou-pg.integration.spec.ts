import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { LeadId, LeadStatus } from '../../domain/lead/lead';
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

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('R4.16.4 Distribution PG16 — authoritative Lead snapshot consistency (TOCTOU remediation)', () => {
  let h: DistributionPgHarness;
  let pilotStore: PgPilotStore;
  const baseEvalTime = new Date('2026-11-30T11:00:00.000Z');

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_lead_toctou');
    pilotStore = new PgPilotStore(h.db);
  }, 60_000);

  afterAll(async () => {
    if (h) await h.cleanup();
  }, 30_000);

  async function seedLeadRow(opts: {
    workspaceId?: string;
    status?: LeadStatus;
    ownerUserId?: string | null;
    version?: number;
  } = {}): Promise<LeadId> {
    const leadId = randomUUID() as LeadId;
    await h.db.query(
      `INSERT INTO lead (id, workspace_id, status, display_name, owner_user_id, version)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        leadId,
        opts.workspaceId ?? h.ws,
        opts.status ?? 'New',
        'TOCTOU Lead',
        opts.ownerUserId ?? null,
        opts.version ?? 1,
      ],
    );
    return leadId;
  }

  async function updateLeadRow(
    leadId: LeadId,
    next: { status?: LeadStatus; ownerUserId?: string | null },
  ): Promise<{ status: string; owner_user_id: string | null; version: number }> {
    const res = await h.db.query<{ status: string; owner_user_id: string | null; version: number }>(
      `UPDATE lead
          SET status = COALESCE($2, status),
              owner_user_id = CASE WHEN $3::boolean THEN $4 ELSE owner_user_id END,
              version = version + 1,
              updated_at = now()
        WHERE id = $1
        RETURNING status, owner_user_id, version`,
      [leadId, next.status ?? null, next.ownerUserId !== undefined, next.ownerUserId ?? null],
    );
    return res.rows[0];
  }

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

  async function holdLeadRowLock(sql: string, params: unknown[]) {
    let locked!: () => void;
    let release!: () => void;
    const isLocked = new Promise<void>((r) => { locked = r; });
    const commitGate = new Promise<void>((r) => { release = r; });
    const writer = h.db.withTransaction(async (tx) => {
      await tx.query(sql, params);
      locked();
      await commitGate;
    });
    await isLocked;
    return { commit: async () => { release(); await writer; } };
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
    const ownedLeadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    await updateLeadRow(ownedLeadId, { ownerUserId: sales.userId });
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
    const acceptedLeadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    await updateLeadRow(acceptedLeadId, { status: 'Accepted' });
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
    const revLeadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    await updateLeadRow(revLeadId, {});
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

    const leadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });

    // Start a concurrent Lead writer that updates owner_user_id and status to Accepted (v1 -> v2)
    // and holds the row lock before committing.
    const lock = await holdLeadRowLock(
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

    const leadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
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
    const lock = await holdLeadRowLock(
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

    const leadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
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

    const lock = await holdLeadRowLock(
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

  it('rejects invalid leadVersion on detectAndMarkStaleProposal and normalizes uppercase UUIDs consistently on PG16', async () => {
    const mgr = await h.grantMember(`mgr-val-uuid-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-val-uuid-${randomUUID()}`, 'sales');
    const product = `prod-val-uuid-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-val-uuid-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const { service } = makeServices();
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const leadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    const upperLeadId = leadId.toUpperCase() as LeadId;
    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `uuid-upper-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: upperLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    // Invalid leadVersion is rejected fail-closed with INVALID_INPUT on stale detection.
    const invalidVer = await service.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      proposalId: created.proposal.proposalId,
      currentLead: makeLead(h.ws, { leadId: upperLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 0 }),
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(invalidVer).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    // Valid uppercase UUID matches persisted lowercase proposal leadId on stale detection.
    const validCheck = await service.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      proposalId: created.proposal.proposalId,
      currentLead: makeLead(h.ws, { leadId: upperLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 1 }),
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(validCheck).toMatchObject({ kind: 'checked', result: { stale: false } });
  });

  it('replays mixed-case and whitespace-equivalent UUIDs consistently on PG16 across actor, lead, and candidate persistence', async () => {
    const mgr = await h.grantMember(`mgr-mixed-uuid-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-mixed-uuid-${randomUUID()}`, 'sales');
    const product = `prod-mixed-uuid-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-mixed-uuid-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: `  ${sales.userId.toUpperCase()}  ` }],
    });
    const { service } = makeServices();

    const recorded = await service.recordPolicyRevision({
      workspaceId: h.ws,
      actorUserId: ` ${mgr.userId.toUpperCase()} `,
      policy,
    });
    expect(recorded.kind).toBe('recorded');
    if (recorded.kind !== 'recorded') throw new Error('expected recorded');
    expect(recorded.policy.candidates[0].userId).toBe(sales.userId);

    const leadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    const idemKey = `uuid-mixed-replay-${randomUUID()}`;
    const upperPaddedLead = `  ${leadId.toUpperCase()}  ` as LeadId;
    const upperPaddedMgr = ` ${mgr.userId.toUpperCase()} `;

    const initial = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: upperPaddedMgr,
      lead: makeLead(h.ws, { leadId: upperPaddedLead, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(initial).toMatchObject({ kind: 'proposed', replayed: false });
    if (initial.kind !== 'proposed') throw new Error('expected initial proposed');
    expect(initial.proposal.leadId).toBe(leadId);
    expect(initial.proposal.proposedByActorId).toBe(mgr.userId);
    expect(initial.proposal.proposedRecipientUserId).toBe(sales.userId);

    // Lowercase canonical replay matches stored canonical digest cleanly.
    const replayLower = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(replayLower).toMatchObject({ kind: 'proposed', replayed: true });
    if (replayLower.kind !== 'proposed') throw new Error('expected replayed');
    expect(replayLower.proposal.proposalId).toBe(initial.proposal.proposalId);

    // Uppercase/whitespace proposalId & actorUserId also work consistently on stale detection.
    const staleCheck = await service.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: upperPaddedMgr,
      proposalId: ` ${initial.proposal.proposalId.toUpperCase()} `,
      currentLead: makeLead(h.ws, { leadId: upperPaddedLead, status: 'New', existingOwnerUserId: null, leadVersion: 1 }),
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(staleCheck).toMatchObject({ kind: 'checked', result: { stale: false } });

    // Persisted capacity count stayed at 1 and audit rows carry canonical lowercase UUIDs.
    const capRow = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, initial.proposal.bucketKey],
    );
    expect(capRow.rows).toEqual([{ reserved_count: 1 }]);
    const auditRow = await h.db.query<{ lead_id: string; actor_user_id: string }>(
      `SELECT lead_id::text AS lead_id, actor_user_id FROM distribution_audit
        WHERE workspace_id = $1 AND proposal_id = $2 AND event_type = 'PROPOSAL_CREATED'`,
      [h.ws, initial.proposal.proposalId],
    );
    expect(auditRow.rows).toEqual([{ lead_id: leadId, actor_user_id: mgr.userId }]);
  });

  it('prevents proposal/lead existence oracle in runProposalStaleDetection when actor was revoked between pre-tx read and tx auth on PG16', async () => {
    const mgr = await h.grantMember(`mgr-oracle-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-oracle-${randomUUID()}`, 'sales');
    const product = `prod-oracle-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-oracle-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });

    // Simulate a stale pre-tx membership reader so the call reaches runProposalStaleDetection's tx.
    const staleReader = {
      async listActive(userId: string) {
        return userId === mgr.userId ? [mgr] : [sales];
      },
    };
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: staleReader,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const leadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    const wrongLeadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `oracle-init-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    // Revoke mgr in PG while staleReader still reports mgr as active.
    await h.revokeMember(mgr);

    // Revoked actor probing an existing proposalId with a mismatched leadId MUST get ACTOR_MEMBERSHIP_REVOKED,
    // identical to probing a nonexistent proposalId — never INVALID_INPUT leaking proposal existence.
    const mismatchProbe = await service.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      proposalId: created.proposal.proposalId,
      currentLead: makeLead(h.ws, { leadId: wrongLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 1 }),
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(mismatchProbe).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    const missingProbe = await service.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      proposalId: randomUUID(),
      currentLead: makeLead(h.ws, { leadId: wrongLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 1 }),
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(missingProbe).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    // An active authorized manager still gets INVALID_INPUT for lead mismatch and not_found for absent proposal.
    const activeMgr = await h.grantMember(`mgr-oracle-ok-${randomUUID()}`, 'manager');
    const authService = makeServices().service;
    const authMismatch = await authService.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: activeMgr.userId,
      proposalId: created.proposal.proposalId,
      currentLead: makeLead(h.ws, { leadId: wrongLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 1 }),
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(authMismatch).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    const authNotFound = await authService.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: activeMgr.userId,
      proposalId: randomUUID(),
      currentLead: makeLead(h.ws, { leadId: wrongLeadId, status: 'New', existingOwnerUserId: null, leadVersion: 1 }),
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(authNotFound).toEqual({ kind: 'not_found' });
  });

  it('fails closed on invalid/unrecognized persisted lead.status on PG16 rather than falling back to caller snapshot', async () => {
    const mgr = await h.grantMember(`mgr-bad-status-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-bad-status-${randomUUID()}`, 'sales');
    const product = `prod-bad-status-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-bad-status-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const { service } = makeServices();
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const leadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    // Simulate a persisted unrecognized status (e.g., schema drift / relaxed CHECK constraint in
    // this isolated test schema) and verify propose() fails closed even when leadVersion is omitted.
    await h.db.query('ALTER TABLE lead DROP CONSTRAINT lead_status_check');
    try {
      await h.db.query(`UPDATE lead SET status = 'ArchivedLegacy', version = version + 1 WHERE id = $1`, [leadId]);
      const outcome = await service.propose({
        workspaceId: h.ws,
        idempotencyKey: `bad-status-propose-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId, status: 'New', existingOwnerUserId: null, productId: product }),
        evaluatedAt: baseEvalTime,
      });
      expect(outcome).toMatchObject({ kind: 'refused', code: 'LEAD_STATE_INELIGIBLE' });
      expect(await h.store.listProposals(h.ws, { limit: 10, leadId })).toEqual([]);
    } finally {
      await h.db.query(`UPDATE lead SET status = 'New' WHERE id = $1`, [leadId]);
      await h.db.query(
        `ALTER TABLE lead ADD CONSTRAINT lead_status_check CHECK (status IN ('New','Accepted','Contacting','Follow-up','Won','Lost','Unknown'))`,
      );
    }
  });

  it('rejects whitespace owner/candidate IDs, validates proposalId/leadId UUIDs without PG 22P02, and normalizes custom generated proposal UUIDs on PG16', async () => {
    const mgr = await h.grantMember(`mgr-bnd-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-bnd-${randomUUID()}`, 'sales');
    const product = `prod-bnd-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-bnd-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const { service, commandService } = makeServices();
    const mgrAuth: AuthContext = { workspaceId: h.ws, userId: mgr.userId, role: 'manager', isDemo: false };

    // 1. Whitespace-only candidate userId fails closed on recordPolicyRevision (no silent filter).
    expect(
      await service.recordPolicyRevision({
        workspaceId: h.ws,
        actorUserId: mgr.userId,
        policy: { ...policy, policyId: `pol-ws-cand-${randomUUID().slice(0, 6)}`, candidates: [{ userId: '   ' }] },
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });
    const leadId = await seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });

    // 2. Whitespace-only existingOwnerUserId fails closed on propose (does not become absent/null).
    expect(
      await service.propose({
        workspaceId: h.ws,
        idempotencyKey: `ws-owner-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId, status: 'New', existingOwnerUserId: '   ', leadVersion: 1, productId: product }),
        evaluatedAt: baseEvalTime,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    // 3. Invalid non-UUID leadId/proposalId return sanitized INVALID_INPUT (never PG 22P02 error).
    expect(
      await service.propose({
        workspaceId: h.ws,
        idempotencyKey: `bad-lead-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId: 'not-a-uuid' as LeadId, status: 'New', existingOwnerUserId: null, productId: product }),
        evaluatedAt: baseEvalTime,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    expect(
      await commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: `cmd-bad-lead-${randomUUID()}`,
        leadId: 'not-a-uuid' as LeadId,
        productId: product,
        branchId: 'hcm-q1',
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    expect(
      await commandService.reevaluateProposal({
        auth: mgrAuth,
        proposalId: 'not-a-uuid',
        leadId,
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    expect(
      await service.detectAndMarkStaleProposal({
        workspaceId: h.ws,
        actorUserId: mgr.userId,
        proposalId: 'not-a-uuid',
        currentLead: makeLead(h.ws, { leadId, status: 'New', existingOwnerUserId: null, leadVersion: 1 }),
        checkedAt: new Date(baseEvalTime.getTime() + 60_000),
      }),
    ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

    // 4. Unauthorized/revoked actor passing non-UUID proposalId on stale detection gets authorization refusal (not 22P02).
    const revokedMgr = await h.grantMember(`mgr-bnd-rev-${randomUUID()}`, 'manager');
    const staleReader = {
      async listActive(userId: string) {
        return userId === revokedMgr.userId ? [revokedMgr] : [];
      },
    };
    const staleAuthService = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: staleReader,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await h.revokeMember(revokedMgr);
    expect(
      await staleAuthService.detectAndMarkStaleProposal({
        workspaceId: h.ws,
        actorUserId: revokedMgr.userId,
        proposalId: 'not-a-uuid',
        currentLead: makeLead(h.ws, { leadId, status: 'New', existingOwnerUserId: null, leadVersion: 1 }),
        checkedAt: new Date(baseEvalTime.getTime() + 60_000),
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    // 5. Custom generated uppercase/whitespace UUID proposalId is normalized consistently on initial creation and replay.
    const generatedUuid = randomUUID();
    const customIdService = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
      idGenerator: () => `  ${generatedUuid.toUpperCase()}  `,
    });
    const idemKey = `custom-gen-uuid-${randomUUID()}`;
    const created = await customIdService.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');
    expect(created.proposal.proposalId).toBe(generatedUuid);

    const replayed = await customIdService.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId, status: 'New', existingOwnerUserId: null, leadVersion: 1, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(replayed).toMatchObject({ kind: 'proposed', replayed: true });
    if (replayed.kind !== 'proposed') throw new Error('expected replayed');
    expect(replayed.proposal.proposalId).toBe(generatedUuid);
    expect(replayed.proposal).toEqual(created.proposal);
  });
});
