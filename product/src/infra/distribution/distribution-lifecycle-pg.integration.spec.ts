import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHmacContentDigester } from '../../domain/content-digest/content-digester';
import { PersistentDistributionProposalService } from '../../application/distribution/persistent-distribution.service';
import { loadMigrations } from '../postgres/migrator';
import {
  makeKeyring,
  makeLead,
  makePolicy,
  setupDistributionPgHarness,
  type DistributionPgHarness,
} from './distribution-pg.test-helpers';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('R4.16.4 Distribution PG16 — expiration, stale detection, and DB immutability guards', () => {
  let h: DistributionPgHarness;
  const baseEvalTime = new Date('2026-11-28T10:00:00.000Z');

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_life');
  }, 60_000);

  afterAll(async () => {
    if (h) await h.cleanup();
  }, 30_000);

  it('expires overdue proposals via sweep and auto-expiry on re-propose, releasing capacity', async () => {
    const mgr = await h.grantMember(`mgr-exp-${randomUUID()}`, 'manager');
    const salesExp = await h.grantMember(`sales-exp-${randomUUID()}`, 'sales');

    const expProduct = `prod-exp-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-exp-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 1,
      criteria: { productIds: [expProduct], branchIds: ['hcm-q1'] },
      candidates: [{ userId: salesExp.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true, proposalTtlSeconds: 600 },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const lead = makeLead(h.ws, { productId: expProduct });
    const first = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `exp-1-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead,
      evaluatedAt: baseEvalTime,
    });
    if (first.kind !== 'proposed') throw new Error('expected proposed');

    const afterExpiry = new Date(baseEvalTime.getTime() + 15 * 60 * 1000);
    const sweep = await service.expireDueProposals({ workspaceId: h.ws, actorUserId: mgr.userId, asOf: afterExpiry });
    expect(sweep.kind).toBe('completed');
    if (sweep.kind !== 'completed') throw new Error('expected completed');
    expect(sweep.result.expiredProposalIds).toContain(first.proposal.proposalId);

    const refreshed = await h.store.findProposalById(h.ws, first.proposal.proposalId);
    expect(refreshed?.status).toBe('expired');
    expect(refreshed?.statusReason).toBe('PROPOSAL_TTL_EXPIRED');

    const capAfterSweep = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, first.proposal.bucketKey],
    );
    expect(capAfterSweep.rows).toEqual([{ reserved_count: 0 }]);

    const second = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `exp-2-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead,
      evaluatedAt: afterExpiry,
    });
    if (second.kind !== 'proposed') throw new Error('expected second proposed');

    const thirdTime = new Date(afterExpiry.getTime() + 15 * 60 * 1000);
    const third = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `exp-3-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead,
      evaluatedAt: thirdTime,
    });
    if (third.kind !== 'proposed') throw new Error('expected third proposed');
    expect(third.proposal.proposalId).not.toBe(second.proposal.proposalId);
    expect((await h.store.findProposalById(h.ws, second.proposal.proposalId))?.status).toBe('expired');
  });

  it('detects stale proposals when recipient membership is revoked, policy superseded, or lead changes', async () => {
    const mgr = await h.grantMember(`mgr-stale-${randomUUID()}`, 'manager');
    const salesStale = await h.grantMember(`sales-stale-${randomUUID()}`, 'sales');

    const staleProduct = `prod-stale-${randomUUID().slice(0, 6)}`;
    const policyV1 = makePolicy(h.ws, {
      policyId: `pol-stale-${randomUUID().slice(0, 6)}`,
      revision: 1,
      dailyCapacityLimit: 1,
      criteria: { productIds: [staleProduct], branchIds: ['hcm-q1'] },
      candidates: [{ userId: salesStale.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy: policyV1 });

    const lead = makeLead(h.ws, { productId: staleProduct });
    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `stale-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead,
      evaluatedAt: baseEvalTime,
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    await h.revokeMember(salesStale);
    await service.recordPolicyRevision({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      policy: { ...policyV1, revision: 2, active: false },
    });

    const staleCheck = await service.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      proposalId: created.proposal.proposalId,
      currentLead: { ...lead, existingOwnerUserId: 'other-owner', status: 'Accepted' },
      checkedAt: new Date(baseEvalTime.getTime() + 60_000),
    });
    expect(staleCheck.kind).toBe('checked');
    if (staleCheck.kind !== 'checked') throw new Error('expected checked');
    expect(staleCheck.result.stale).toBe(true);
    expect(staleCheck.result.reasons).toEqual(
      expect.arrayContaining([
        'RECIPIENT_MEMBERSHIP_REVOKED',
        'LEAD_OWNER_PRESENT',
        'LEAD_STATE_INELIGIBLE',
        'POLICY_INACTIVE_OR_SUPERSEDED',
      ]),
    );
    expect(staleCheck.result.proposal.status).toBe('stale');

    const capAfter = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, created.proposal.bucketKey],
    );
    expect(capAfter.rows).toEqual([{ reserved_count: 0 }]);
  });

  it('gives expiry precedence over stale detection when a proposed proposal is past expiresAt', async () => {
    const mgr = await h.grantMember(`mgr-exp-prec-${randomUUID()}`, 'manager');
    const salesExpPrec = await h.grantMember(`sales-exp-prec-${randomUUID()}`, 'sales');

    const product = `prod-exp-prec-${randomUUID().slice(0, 6)}`;
    const policyV1 = makePolicy(h.ws, {
      policyId: `pol-exp-prec-${randomUUID().slice(0, 6)}`,
      revision: 1,
      dailyCapacityLimit: 1,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: salesExpPrec.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true, proposalTtlSeconds: 600 },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy: policyV1 });

    const lead = makeLead(h.ws, { productId: product });
    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `exp-prec-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead,
      evaluatedAt: baseEvalTime,
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    // Trigger stale conditions simultaneously (revoked recipient, superseded policy, lead owner/status changed)
    // AND advance checkedAt past expiresAt (baseEvalTime + 10 min).
    await h.revokeMember(salesExpPrec);
    await service.recordPolicyRevision({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      policy: { ...policyV1, revision: 2, active: false },
    });

    const atOrAfterExpiry = new Date(baseEvalTime.getTime() + 10 * 60 * 1000);
    const check = await service.detectAndMarkStaleProposal({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      proposalId: created.proposal.proposalId,
      currentLead: { ...lead, existingOwnerUserId: 'other-owner', status: 'Accepted' },
      checkedAt: atOrAfterExpiry,
    });
    expect(check.kind).toBe('checked');
    if (check.kind !== 'checked') throw new Error('expected checked');
    expect(check.result.stale).toBe(false);
    expect(check.result.reasons).toEqual([]);
    expect(check.result.proposal.status).toBe('expired');
    expect(check.result.proposal.statusReason).toBe('PROPOSAL_TTL_EXPIRED');
    expect(check.result.proposal.resolvedAt).toBe(atOrAfterExpiry.toISOString());

    const persisted = await h.store.findProposalById(h.ws, created.proposal.proposalId);
    expect(persisted?.status).toBe('expired');
    expect(persisted?.statusReason).toBe('PROPOSAL_TTL_EXPIRED');

    const capAfter = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, created.proposal.bucketKey],
    );
    expect(capAfter.rows).toEqual([{ reserved_count: 0 }]);

    const audits = await h.db.query<{ event_type: string; details: Record<string, unknown> }>(
      `SELECT event_type, details FROM distribution_audit
        WHERE workspace_id = $1 AND proposal_id = $2
        ORDER BY recorded_at ASC, id ASC`,
      [h.ws, created.proposal.proposalId],
    );
    const eventTypes = audits.rows.map((r) => r.event_type);
    expect(eventTypes).toContain('PROPOSAL_EXPIRED');
    expect(eventTypes).toContain('CAPACITY_RELEASED');
    expect(eventTypes).not.toContain('PROPOSAL_MARKED_STALE');
    const releaseAudit = audits.rows.find((r) => r.event_type === 'CAPACITY_RELEASED');
    expect(releaseAudit?.details?.reason).toBe('PROPOSAL_TTL_EXPIRED');
    expect(releaseAudit?.details?.dayKey).toBe(created.proposal.dayKey);
  });

  it('enforces DB-level I-05 append-only/immutability guards, ADR-006 viewer/revoked refusals, and non-empty rollback guard', async () => {
    const mgr = await h.grantMember(`mgr-guard-${randomUUID()}`, 'manager');
    const salesGuard = await h.grantMember(`sales-guard-${randomUUID()}`, 'sales');
    const viewer = await h.grantMember(`viewer-guard-${randomUUID()}`, 'viewer');

    const guardProduct = `prod-guard-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-guard-${randomUUID().slice(0, 6)}`,
      criteria: { productIds: [guardProduct], branchIds: ['hcm-q1'] },
      candidates: [{ userId: salesGuard.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });
    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `guard-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { productId: guardProduct }),
      evaluatedAt: baseEvalTime,
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    expect(
      await service.propose({
        workspaceId: h.ws,
        idempotencyKey: `viewer-${randomUUID()}`,
        actorUserId: viewer.userId,
        lead: makeLead(h.ws, { productId: guardProduct }),
        evaluatedAt: baseEvalTime,
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_UNAUTHORIZED' });

    expect(
      await service.propose({
        workspaceId: h.ws,
        idempotencyKey: `revoked-${randomUUID()}`,
        actorUserId: randomUUID(),
        lead: makeLead(h.ws, { productId: guardProduct }),
        evaluatedAt: baseEvalTime,
      }),
    ).toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    await expect(
      h.db.query(`UPDATE distribution_audit SET actor_user_id = 'tampered' WHERE workspace_id = $1`, [h.ws]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(h.db.query('DELETE FROM distribution_audit WHERE workspace_id = $1', [h.ws])).rejects.toMatchObject({
      code: '23001',
    });
    await expect(
      h.db.query('UPDATE distribution_policy_revision SET priority = 999 WHERE policy_id = $1', [policy.policyId]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      h.db.query('DELETE FROM distribution_policy_revision WHERE policy_id = $1', [policy.policyId]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      h.db.query('DELETE FROM distribution_policy_active WHERE workspace_id = $1 AND policy_id = $2', [h.ws, policy.policyId]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      h.db.query('DELETE FROM distribution_proposal WHERE proposal_id = $1', [created.proposal.proposalId]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      h.db.query('TRUNCATE TABLE distribution_audit'),
    ).rejects.toMatchObject({ code: '23001', message: expect.stringMatching(/distribution_audit is forbidden: table is append-only/) });
    await expect(
      h.db.query('TRUNCATE TABLE distribution_policy_revision CASCADE'),
    ).rejects.toMatchObject({ code: '23001', message: expect.stringMatching(/distribution_policy_revision is forbidden: table is append-only/) });
    await expect(
      h.db.query('TRUNCATE TABLE distribution_policy_active'),
    ).rejects.toMatchObject({ code: '23001', message: expect.stringMatching(/TRUNCATE on distribution_policy_active is forbidden/) });
    await expect(
      h.db.query('TRUNCATE TABLE distribution_proposal CASCADE'),
    ).rejects.toMatchObject({ code: '23001', message: expect.stringMatching(/TRUNCATE on distribution_proposal is forbidden/) });
    await expect(
      h.db.query(`UPDATE distribution_proposal SET proposed_recipient_user_id = 'hijacked' WHERE proposal_id = $1`, [
        created.proposal.proposalId,
      ]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      h.db.query(
        `INSERT INTO distribution_policy_revision (
           workspace_id, policy_id, revision, active, priority,
           overlap_resolution, capacity_scope, fairness_strategy,
           daily_capacity_limit, eligible_roles, criteria, candidates, created_by
         ) VALUES ($1, 'pol-bad-viewer', 1, true, 1, 'fail_closed_conflict', 'per_policy', 'round_robin', 1, ARRAY['viewer']::text[], '{}'::jsonb, '[]'::jsonb, 'mgr-1')`,
        [h.ws],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    const migrations = loadMigrations();
    const distributionMigration = migrations.find((m) => m.version === '027_distribution_proposals');
    if (!distributionMigration) throw new Error('expected 027_distribution_proposals migration');
    await expect(h.db.query(distributionMigration.down)).rejects.toThrow(
      /cannot roll back nonempty distribution history/i,
    );
  });

  it('lists proposals with cursor pagination, status/lead/recipient filters, and workspace isolation', async () => {
    const mgr = await h.grantMember(`mgr-list-${randomUUID()}`, 'manager');
    const salesA = await h.grantMember(`sales-list-a-${randomUUID()}`, 'sales');
    const salesB = await h.grantMember(`sales-list-b-${randomUUID()}`, 'sales');

    const prod = `prod-list-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-list-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 10,
      criteria: { productIds: [prod], branchIds: ['hcm-q1'] },
      candidates: [{ userId: salesA.userId }, { userId: salesB.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const lead1 = makeLead(h.ws, { productId: prod });
    const lead2 = makeLead(h.ws, { productId: prod });
    const p1 = await service.propose({ workspaceId: h.ws, idempotencyKey: `l1-${randomUUID()}`, actorUserId: mgr.userId, lead: lead1, evaluatedAt: baseEvalTime });
    const p2 = await service.propose({ workspaceId: h.ws, idempotencyKey: `l2-${randomUUID()}`, actorUserId: mgr.userId, lead: lead2, evaluatedAt: baseEvalTime });
    if (p1.kind !== 'proposed' || p2.kind !== 'proposed') throw new Error('expected proposed');

    const byLead = await h.store.listProposals(h.ws, { limit: 10, leadId: lead1.leadId });
    expect(byLead.map((p) => p.proposalId)).toEqual([p1.proposal.proposalId]);

    const byRecipient = await h.store.listProposals(h.ws, {
      limit: 10,
      proposedRecipientUserId: p1.proposal.proposedRecipientUserId,
    });
    expect(byRecipient.some((p) => p.proposalId === p1.proposal.proposalId)).toBe(true);
    expect(byRecipient.every((p) => p.proposedRecipientUserId === p1.proposal.proposedRecipientUserId)).toBe(true);

    const firstPage = await h.store.listProposals(h.ws, { limit: 1, status: 'proposed' });
    expect(firstPage).toHaveLength(1);
    const secondPage = await h.store.listProposals(h.ws, { limit: 10, status: 'proposed', after: firstPage[0].proposalId });
    expect(secondPage.every((p) => p.proposalId > firstPage[0].proposalId)).toBe(true);

    const otherWs = await h.store.listProposals('ws-foreign-nonexistent', { limit: 10 });
    expect(otherWs).toEqual([]);
  });
});
