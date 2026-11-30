import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHmacContentDigester } from '../../domain/content-digest/content-digester';
import type { LeadId } from '../../domain/lead/lead';
import { PersistentDistributionProposalService } from '../../application/distribution/persistent-distribution.service';
import {
  makeKeyring,
  makeLead,
  makePolicy,
  setupDistributionPgHarness,
  type DistributionPgHarness,
} from './distribution-pg.test-helpers';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('R4.16.4 Distribution PG16 — proposal persistence, idempotency, and concurrency', () => {
  let h: DistributionPgHarness;
  const baseEvalTime = new Date('2026-11-28T10:00:00.000Z');

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_core');
  }, 60_000);

  afterAll(async () => {
    if (h) await h.cleanup();
  }, 30_000);

  it('stays disabled by default (ADR-007) and writes zero rows when disabled', async () => {
    const mgr = await h.grantMember(`mgr-disabled-${randomUUID()}`, 'manager');
    const service = new PersistentDistributionProposalService({
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });

    const outcome = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `disabled-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws),
      evaluatedAt: baseEvalTime,
    });
    expect(outcome).toEqual({ kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: expect.any(String) });

    const policyOutcome = await service.recordPolicyRevision({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      policy: makePolicy(h.ws),
    });
    expect(policyOutcome).toMatchObject({ kind: 'refused', code: 'DISTRIBUTION_DISABLED' });
  });

  it('persists policy revisions, creates proposal with capacity and audit, and never mutates lead ownership/status', async () => {
    const leadId = randomUUID() as LeadId;
    await h.db.query(
      `INSERT INTO lead (id, workspace_id, status, display_name) VALUES ($1, $2, 'New', 'Lead Unmutated')`,
      [leadId, h.ws],
    );

    const mgr = await h.grantMember(`mgr-basic-${randomUUID()}`, 'manager');
    const salesA = await h.grantMember(`sales-a-${randomUUID()}`, 'sales');
    const salesB = await h.grantMember(`sales-b-${randomUUID()}`, 'sales');

    const service = new PersistentDistributionProposalService({
      config: { enabled: true, proposalTtlSeconds: 1800 },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });

    const policy = makePolicy(h.ws, {
      policyId: `pol-basic-${randomUUID().slice(0, 6)}`,
      candidates: [{ userId: salesA.userId }, { userId: salesB.userId }],
    });
    const rec = await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });
    expect(rec.kind).toBe('recorded');

    const outcome = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `idem-basic-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId }),
      policies: [policy],
      evaluatedAt: baseEvalTime,
    });
    expect(outcome.kind).toBe('proposed');
    if (outcome.kind !== 'proposed') throw new Error('expected proposed');
    expect(outcome.replayed).toBe(false);
    expect(outcome.proposal.status).toBe('proposed');
    expect(outcome.proposal.ownershipMutated).toBe(false);
    expect(outcome.proposal.leadStateMutated).toBe(false);
    expect(outcome.proposal.requiresRecipientAcceptance).toBe(true);
    expect(outcome.proposal.expiresAt).toBe('2026-11-28T10:30:00.000Z');

    const leadRow = await h.db.query<{ status: string; version: number }>(
      'SELECT status, version FROM lead WHERE id = $1',
      [leadId],
    );
    expect(leadRow.rows).toEqual([{ status: 'New', version: 1 }]);

    const capRow = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, outcome.proposal.bucketKey],
    );
    expect(capRow.rows).toEqual([{ reserved_count: 1 }]);

    const audits = await h.db.query<{ event_type: string }>(
      `SELECT event_type FROM distribution_audit
        WHERE workspace_id = $1 AND (proposal_id = $2 OR policy_id = $3)
        ORDER BY recorded_at ASC, id ASC`,
      [h.ws, outcome.proposal.proposalId, policy.policyId],
    );
    expect(audits.rows.map((r) => r.event_type)).toEqual(
      expect.arrayContaining(['POLICY_RECORDED', 'CAPACITY_RESERVED', 'PROPOSAL_CREATED']),
    );
  });

  it('enforces transactional ADR-009 idempotency replay, payload conflict, and UNKNOWN retired-key handling', async () => {
    const mgr = await h.grantMember(`mgr-idem-${randomUUID()}`, 'manager');
    const salesA = await h.grantMember(`sales-idem-${randomUUID()}`, 'sales');

    const policy = makePolicy(h.ws, {
      policyId: `pol-idem-${randomUUID().slice(0, 6)}`,
      candidates: [{ userId: salesA.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws, 'k-v1')),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const lead = makeLead(h.ws);
    const idemKey = `idem-replay-${randomUUID()}`;
    const first = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead,
      policies: [policy],
      evaluatedAt: baseEvalTime,
    });
    if (first.kind !== 'proposed') throw new Error('expected proposed');

    const replay = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead,
      policies: [policy],
      evaluatedAt: baseEvalTime,
    });
    expect(replay).toMatchObject({ kind: 'proposed', replayed: true });
    if (replay.kind === 'proposed') expect(replay.proposal.proposalId).toBe(first.proposal.proposalId);

    const capRow = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, first.proposal.bucketKey],
    );
    expect(capRow.rows).toEqual([{ reserved_count: 1 }]);

    const conflict = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws),
      policies: [policy],
      evaluatedAt: baseEvalTime,
    });
    expect(conflict).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    const rotatedService = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws, 'k-v2')),
    });
    const unknown = await rotatedService.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead,
      policies: [policy],
      evaluatedAt: baseEvalTime,
    });
    expect(unknown).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_DIGEST_UNKNOWN' });
  });

  it('serializes concurrent proposals: at most one active proposal per lead, clean idempotency race, and no capacity oversubscription', async () => {
    const mgr = await h.grantMember(`mgr-conc-${randomUUID()}`, 'manager');
    const salesCap = await h.grantMember(`sales-cap-${randomUUID()}`, 'sales');

    const policy = makePolicy(h.ws, {
      policyId: `pol-conc-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 1,
      candidates: [{ userId: salesCap.userId }],
    });
    const service = new PersistentDistributionProposalService({
      config: { enabled: true },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const sharedLead = makeLead(h.ws);
    const [leadResA, leadResB] = await Promise.all([
      service.propose({
        workspaceId: h.ws,
        idempotencyKey: `conc-lead-a-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: sharedLead,
        policies: [policy],
        evaluatedAt: baseEvalTime,
      }),
      service.propose({
        workspaceId: h.ws,
        idempotencyKey: `conc-lead-b-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: sharedLead,
        policies: [policy],
        evaluatedAt: baseEvalTime,
      }),
    ]);
    expect([leadResA, leadResB].filter((r) => r.kind === 'proposed')).toHaveLength(1);
    expect([leadResA, leadResB].find((r) => r.kind === 'refused')).toMatchObject({
      kind: 'refused',
      code: 'ACTIVE_PROPOSAL_EXISTS',
    });

    const policyCap = makePolicy(h.ws, {
      policyId: `pol-cap-race-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 1,
      candidates: [{ userId: salesCap.userId }],
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy: policyCap });

    const capOutcomes = await Promise.all(
      [1, 2, 3].map((idx) =>
        service.propose({
          workspaceId: h.ws,
          idempotencyKey: `conc-cap-${idx}-${randomUUID()}`,
          actorUserId: mgr.userId,
          lead: makeLead(h.ws),
          policies: [policyCap],
          evaluatedAt: baseEvalTime,
        }),
      ),
    );
    expect(capOutcomes.filter((r) => r.kind === 'proposed')).toHaveLength(1);
    expect(capOutcomes.filter((r) => r.kind === 'refused' && r.code === 'NO_ELIGIBLE_RECIPIENT')).toHaveLength(2);

    const idemPolicy = makePolicy(h.ws, {
      policyId: `pol-idem-race-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 1,
      candidates: [{ userId: salesCap.userId }],
    });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy: idemPolicy });

    const raceLead = makeLead(h.ws);
    const sharedKey = `idem-race-${randomUUID()}`;
    const [r1, r2] = await Promise.all([
      service.propose({ workspaceId: h.ws, idempotencyKey: sharedKey, actorUserId: mgr.userId, lead: raceLead, policies: [idemPolicy], evaluatedAt: baseEvalTime }),
      service.propose({ workspaceId: h.ws, idempotencyKey: sharedKey, actorUserId: mgr.userId, lead: raceLead, policies: [idemPolicy], evaluatedAt: baseEvalTime }),
    ]);
    if (r1.kind !== 'proposed' || r2.kind !== 'proposed') throw new Error('expected proposed');
    expect(r1.proposal.proposalId).toBe(r2.proposal.proposalId);
    expect([r1.replayed, r2.replayed].sort()).toEqual([false, true]);
  });
});
