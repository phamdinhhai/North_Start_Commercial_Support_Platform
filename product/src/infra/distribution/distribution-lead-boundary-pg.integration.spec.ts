import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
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

suite('R4.16.4 Distribution PG16 — boundary validation, UUID normalization & oracle hardening', () => {
  let h: DistributionPgHarness;
  let pilotStore: PgPilotStore;
  let dbHelpers: ReturnType<typeof makeLeadToctouDbHelpers>;
  const baseEvalTime = new Date('2026-11-30T11:00:00.000Z');

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_lead_bnd');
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

    const leadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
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

    const leadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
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

    const leadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
    const wrongLeadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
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

    const leadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });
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
    const leadId = await dbHelpers.seedLeadRow({ status: 'New', ownerUserId: null, version: 1 });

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
