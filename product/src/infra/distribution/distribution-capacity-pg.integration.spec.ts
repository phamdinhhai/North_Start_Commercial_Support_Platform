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

suite('R4.16.4 Distribution PG16 — capacity concurrency safety, lock ordering, anomaly detection, and rollback', () => {
  let h: DistributionPgHarness;
  const baseEvalTime = new Date('2026-11-30T10:00:00.000Z');

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_cap_safe');
  }, 60_000);

  afterAll(async () => {
    if (h) await h.cleanup();
  }, 30_000);

  function makeService(proposalTtlSeconds = 600) {
    return new PersistentDistributionProposalService({
      config: { enabled: true, proposalTtlSeconds },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
  }

  async function seedLead(productId: string): Promise<{ leadId: LeadId; productId: string }> {
    const leadId = randomUUID() as LeadId;
    await h.db.query(
      `INSERT INTO lead (id, workspace_id, status, display_name) VALUES ($1, $2, 'New', 'Cap Safety Lead')`,
      [leadId, h.ws],
    );
    return { leadId, productId };
  }

  it('prevents deadlock and preserves exact capacity accounting across concurrent multi-bucket propose vs expiry sweeps', async () => {
    const mgr = await h.grantMember(`mgr-cap-deadlock-${randomUUID()}`, 'manager');
    const u1 = await h.grantMember(`sales-cap-1-${randomUUID()}`, 'sales');
    const u2 = await h.grantMember(`sales-cap-2-${randomUUID()}`, 'sales');
    const [lowUser, highUser] = u1.userId < u2.userId ? [u1, u2] : [u2, u1];

    const product = `prod-cap-dl-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-cap-dl-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 10,
      fairnessStrategy: 'manager_order',
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: highUser.userId, managerOrder: 1 }, { userId: lowUser.userId, managerOrder: 2 }],
    });
    const service = makeService(600);
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    // Seed overdue proposals: earlier expiresAt on highUser's bucket, later expiresAt on lowUser's bucket.
    const seededHighLeads: LeadId[] = [];
    const seededLowLeads: LeadId[] = [];
    for (let i = 0; i < 3; i++) {
      const highLead = await seedLead(product);
      seededHighLeads.push(highLead.leadId);
      const rHigh = await service.propose({
        workspaceId: h.ws,
        idempotencyKey: `dl-high-${i}-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId: highLead.leadId, productId: product }),
        evaluatedAt: new Date(baseEvalTime.getTime() + i * 1000),
        ttlSeconds: 60,
      });
      if (rHigh.kind !== 'proposed') throw new Error('expected high proposal');
      expect(rHigh.proposal.proposedRecipientUserId).toBe(highUser.userId);
    }

    await service.recordPolicyRevision({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      policy: {
        ...policy,
        revision: 2,
        candidates: [{ userId: lowUser.userId, managerOrder: 1 }, { userId: highUser.userId, managerOrder: 2 }],
      },
    });

    for (let i = 0; i < 3; i++) {
      const lowLead = await seedLead(product);
      seededLowLeads.push(lowLead.leadId);
      const rLow = await service.propose({
        workspaceId: h.ws,
        idempotencyKey: `dl-low-${i}-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId: lowLead.leadId, productId: product }),
        evaluatedAt: new Date(baseEvalTime.getTime() + i * 1000),
        ttlSeconds: 120,
      });
      if (rLow.kind !== 'proposed') throw new Error('expected low proposal');
      expect(rLow.proposal.proposedRecipientUserId).toBe(lowUser.userId);
    }

    const sweepTime = new Date(baseEvalTime.getTime() + 10 * 60_000);
    const freshLeads = await Promise.all(Array.from({ length: 4 }, () => seedLead(product)));
    const concurrentOps = await Promise.all([
      service.expireDueProposals({ workspaceId: h.ws, actorUserId: mgr.userId, asOf: sweepTime, limit: 10 }),
      service.expireDueProposals({ workspaceId: h.ws, actorUserId: mgr.userId, asOf: sweepTime, limit: 10 }),
      service.propose({
        workspaceId: h.ws,
        idempotencyKey: `dl-autoexp-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId: seededHighLeads[0], productId: product }),
        evaluatedAt: sweepTime,
        ttlSeconds: 3600,
      }),
      ...freshLeads.map((fl, idx) =>
        service.propose({
          workspaceId: h.ws,
          idempotencyKey: `dl-fresh-${idx}-${randomUUID()}`,
          actorUserId: mgr.userId,
          lead: makeLead(h.ws, { leadId: fl.leadId, productId: product }),
          evaluatedAt: sweepTime,
          ttlSeconds: 3600,
        }),
      ),
    ]);

    for (const s of concurrentOps.slice(0, 2)) expect(s.kind).toBe('completed');
    for (const p of concurrentOps.slice(2)) expect(p).toMatchObject({ kind: 'proposed', replayed: false });

    const activeByBucket = await h.db.query<{ bucket_key: string; active_count: number }>(
      `SELECT bucket_key, count(*)::int AS active_count
         FROM distribution_proposal
        WHERE workspace_id = $1 AND policy_id = $2 AND status = 'proposed'
        GROUP BY bucket_key`,
      [h.ws, policy.policyId],
    );
    const activeMap = new Map(activeByBucket.rows.map((r) => [r.bucket_key, r.active_count]));
    const buckets = await h.db.query<{ bucket_key: string; reserved_count: number }>(
      `SELECT bucket_key, reserved_count FROM distribution_capacity_bucket
        WHERE workspace_id = $1 AND bucket_key LIKE $2`,
      [h.ws, `%policy:${policy.policyId}|%`],
    );
    expect(buckets.rows.length).toBeGreaterThanOrEqual(2);
    for (const row of buckets.rows) {
      expect(row.reserved_count).toBe(activeMap.get(row.bucket_key) ?? 0);
    }

    // Proposal-only invariant: zero Lead rows mutated in status, owner_user_id, or version.
    const allLeadIds = [...seededHighLeads, ...seededLowLeads, ...freshLeads.map((l) => l.leadId)];
    const leadRows = await h.db.query<{ status: string; owner_user_id: string | null; version: number }>(
      'SELECT status, owner_user_id, version FROM lead WHERE id = ANY($1::uuid[])',
      [allLeadIds],
    );
    expect(leadRows.rows).toHaveLength(allLeadIds.length);
    for (const row of leadRows.rows) expect(row).toEqual({ status: 'New', owner_user_id: null, version: 1 });
  });

  it('serializes sweep and propose cleanly under a PG row-lock barrier without 40P01 deadlock when expiry order opposes bucket order', async () => {
    const mgr = await h.grantMember(`mgr-barrier-${randomUUID()}`, 'manager');
    const u1 = await h.grantMember(`sales-bar-1-${randomUUID()}`, 'sales');
    const u2 = await h.grantMember(`sales-bar-2-${randomUUID()}`, 'sales');
    const [lowUser, highUser] = u1.userId < u2.userId ? [u1, u2] : [u2, u1];

    const product = `prod-bar-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-bar-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      fairnessStrategy: 'manager_order',
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: highUser.userId, managerOrder: 1 }, { userId: lowUser.userId, managerOrder: 2 }],
    });
    const service = makeService(60);
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const leadHigh = await seedLead(product);
    const pHigh = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `bar-high-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: leadHigh.leadId, productId: product }),
      evaluatedAt: baseEvalTime,
      ttlSeconds: 30,
    });
    if (pHigh.kind !== 'proposed') throw new Error('expected pHigh');

    await service.recordPolicyRevision({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      policy: {
        ...policy,
        revision: 2,
        candidates: [{ userId: lowUser.userId, managerOrder: 1 }, { userId: highUser.userId, managerOrder: 2 }],
      },
    });
    const leadLow = await seedLead(product);
    const pLow = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `bar-low-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: leadLow.leadId, productId: product }),
      evaluatedAt: baseEvalTime,
      ttlSeconds: 60,
    });
    if (pLow.kind !== 'proposed') throw new Error('expected pLow');

    const lowBucket = pLow.proposal.bucketKey;
    const highBucket = pHigh.proposal.bucketKey;
    expect(lowBucket < highBucket).toBe(true);

    let barrierLocked!: () => void;
    let releaseBarrier!: () => void;
    const isLocked = new Promise<void>((r) => { barrierLocked = r; });
    const gate = new Promise<void>((r) => { releaseBarrier = r; });
    const barrierTx = h.db.withTransaction(async (tx) => {
      await tx.query(
        'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2 FOR UPDATE',
        [h.ws, lowBucket],
      );
      barrierLocked();
      await gate;
    });
    await isLocked;

    const sweepTime = new Date(baseEvalTime.getTime() + 5 * 60_000);
    const freshLead = await seedLead(product);
    const sweepPromise = service.expireDueProposals({ workspaceId: h.ws, actorUserId: mgr.userId, asOf: sweepTime, limit: 50 });
    const proposePromise = service.propose({
      workspaceId: h.ws,
      idempotencyKey: `bar-fresh-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: freshLead.leadId, productId: product }),
      evaluatedAt: sweepTime,
      ttlSeconds: 3600,
    });

    const early = await Promise.race([
      Promise.all([sweepPromise, proposePromise]).then(() => 'finished'),
      new Promise<string>((r) => setTimeout(() => r('blocked'), 150)),
    ]);
    expect(early).toBe('blocked');

    releaseBarrier();
    await barrierTx;

    const [sweepRes, proposeRes] = await Promise.all([sweepPromise, proposePromise]);
    expect(sweepRes.kind).toBe('completed');
    if (sweepRes.kind !== 'completed') throw new Error('expected completed sweep');
    expect(sweepRes.result.expiredProposalIds).toEqual(
      expect.arrayContaining([pLow.proposal.proposalId, pHigh.proposal.proposalId]),
    );
    expect(proposeRes).toMatchObject({ kind: 'proposed', replayed: false });

    const finalCounts = await h.db.query<{ bucket_key: string; reserved_count: number }>(
      `SELECT bucket_key, reserved_count FROM distribution_capacity_bucket
        WHERE workspace_id = $1 AND bucket_key IN ($2, $3) ORDER BY bucket_key ASC`,
      [h.ws, lowBucket, highBucket],
    );
    expect(finalCounts.rows).toEqual([
      { bucket_key: lowBucket, reserved_count: 1 },
      { bucket_key: highBucket, reserved_count: 0 },
    ]);
  });

  it('detects zero-reservation, missing-bucket, and double-release anomalies instead of silent GREATEST(0), rolling back atomically', async () => {
    const mgr = await h.grantMember(`mgr-anom-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-anom-${randomUUID()}`, 'sales');
    const product = `prod-anom-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-anom-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const service = makeService(60);
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const leadZero = await seedLead(product);
    const createdZero = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `anom-zero-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: leadZero.leadId, productId: product }),
      evaluatedAt: baseEvalTime,
      ttlSeconds: 60,
    });
    if (createdZero.kind !== 'proposed') throw new Error('expected proposed');

    // Case 1: Zero-reservation anomaly -> sweep, stale check, and auto-expiry re-propose all throw & roll back.
    await h.db.query(
      'UPDATE distribution_capacity_bucket SET reserved_count = 0 WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, createdZero.proposal.bucketKey],
    );
    const auditsBefore = await h.db.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM distribution_audit WHERE workspace_id = $1 AND proposal_id = $2',
      [h.ws, createdZero.proposal.proposalId],
    );

    await expect(
      service.expireDueProposals({ workspaceId: h.ws, actorUserId: mgr.userId, asOf: new Date(baseEvalTime.getTime() + 120_000) }),
    ).rejects.toThrow(/distribution_capacity_release_zero_reservation/);
    expect((await h.store.findProposalById(h.ws, createdZero.proposal.proposalId))?.status).toBe('proposed');
    const auditsAfterSweep = await h.db.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM distribution_audit WHERE workspace_id = $1 AND proposal_id = $2',
      [h.ws, createdZero.proposal.proposalId],
    );
    expect(auditsAfterSweep.rows[0].count).toBe(auditsBefore.rows[0].count);

    // Trigger an authoritative stale condition (revoke recipient) so detectAndMarkStaleProposal
    // attempts to mark stale and release capacity; must fail closed & roll back.
    await h.revokeMember(sales);
    await expect(
      service.detectAndMarkStaleProposal({
        workspaceId: h.ws,
        actorUserId: mgr.userId,
        proposalId: createdZero.proposal.proposalId,
        currentLead: makeLead(h.ws, { leadId: leadZero.leadId, productId: product }),
        checkedAt: new Date(baseEvalTime.getTime() + 30_000),
      }),
    ).rejects.toThrow(/distribution_capacity_release_zero_reservation/);
    expect((await h.store.findProposalById(h.ws, createdZero.proposal.proposalId))?.status).toBe('proposed');

    await expect(
      service.propose({
        workspaceId: h.ws,
        idempotencyKey: `anom-reprop-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId: leadZero.leadId, productId: product }),
        evaluatedAt: new Date(baseEvalTime.getTime() + 120_000),
      }),
    ).rejects.toThrow(/distribution_capacity_release_zero_reservation/);
    expect((await h.store.findProposalById(h.ws, createdZero.proposal.proposalId))?.status).toBe('proposed');
    expect(await h.store.listProposals(h.ws, { limit: 10, leadId: leadZero.leadId })).toHaveLength(1);

    // Case 2: Missing bucket anomaly -> sweep and auto-expiry re-propose both fail closed without creating a 0 row.
    await h.db.query(
      'DELETE FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, createdZero.proposal.bucketKey],
    );
    await expect(
      service.expireDueProposals({ workspaceId: h.ws, actorUserId: mgr.userId, asOf: new Date(baseEvalTime.getTime() + 120_000) }),
    ).rejects.toThrow(/distribution_capacity_release_bucket_missing/);
    await expect(
      service.propose({
        workspaceId: h.ws,
        idempotencyKey: `anom-missing-reprop-${randomUUID()}`,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId: leadZero.leadId, productId: product }),
        evaluatedAt: new Date(baseEvalTime.getTime() + 120_000),
      }),
    ).rejects.toThrow(/distribution_capacity_release_bucket_missing/);
    expect((await h.store.findProposalById(h.ws, createdZero.proposal.proposalId))?.status).toBe('proposed');
    expect(
      (await h.db.query('SELECT 1 FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2', [
        h.ws, createdZero.proposal.bucketKey,
      ])).rows,
    ).toHaveLength(0);

    // Case 3: Restore count to 1 -> first release succeeds (1 -> 0); second direct double-release fails closed.
    await h.db.query(
      `INSERT INTO distribution_capacity_bucket (workspace_id, bucket_key, day_key, reserved_count) VALUES ($1, $2, $3, 1)`,
      [h.ws, createdZero.proposal.bucketKey, createdZero.proposal.dayKey],
    );
    const cleanSweep = await service.expireDueProposals({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      asOf: new Date(baseEvalTime.getTime() + 120_000),
    });
    expect(cleanSweep.kind).toBe('completed');
    expect((await h.store.findProposalById(h.ws, createdZero.proposal.proposalId))?.status).toBe('expired');

    await expect(
      h.store.withTransaction((tx) =>
        tx.releaseCapacity({
          workspaceId: h.ws,
          bucketKey: createdZero.proposal.bucketKey,
          actorUserId: mgr.userId,
          proposalId: createdZero.proposal.proposalId,
          leadId: createdZero.proposal.leadId,
          reason: 'DOUBLE_RELEASE_PROBE',
        }),
      ),
    ).rejects.toThrow(/distribution_capacity_release_zero_reservation/);

    const releaseAudits = await h.db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM distribution_audit
        WHERE workspace_id = $1 AND proposal_id = $2 AND event_type = 'CAPACITY_RELEASED'`,
      [h.ws, createdZero.proposal.proposalId],
    );
    expect(releaseAudits.rows[0].count).toBe('1');
  });

  it('rolls back proposal creation and capacity reservation atomically on mid-transaction failure on real PG16', async () => {
    const mgr = await h.grantMember(`mgr-rb-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-rb-${randomUUID()}`, 'sales');
    const product = `prod-rb-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-rb-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 1,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const service = makeService(600);
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const lead = await seedLead(product);
    let shouldFailAudit = true;
    const failingStore = new Proxy(h.store, {
      get(target, prop, receiver) {
        if (prop === 'withTransaction') {
          return (fn: Parameters<typeof h.store.withTransaction>[0]) =>
            target.withTransaction((tx) =>
              fn(
                new Proxy(tx, {
                  get(txTarget, txProp, txReceiver) {
                    if (txProp === 'appendAudit') {
                      return async (entry: Parameters<typeof tx.appendAudit>[0]) => {
                        if (shouldFailAudit && entry.eventType === 'PROPOSAL_CREATED') {
                          shouldFailAudit = false;
                          throw new Error('simulated_pg_mid_tx_audit_failure');
                        }
                        return txTarget.appendAudit(entry);
                      };
                    }
                    const val = Reflect.get(txTarget, txProp, txReceiver);
                    return typeof val === 'function' ? val.bind(txTarget) : val;
                  },
                }),
              ),
            );
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });

    const failingService = new PersistentDistributionProposalService({
      config: { enabled: true, proposalTtlSeconds: 600 },
      membershipReader: h.memberships,
      store: failingStore,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });

    const idemKey = `rb-idem-${randomUUID()}`;
    await expect(
      failingService.propose({
        workspaceId: h.ws,
        idempotencyKey: idemKey,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId: lead.leadId, productId: product }),
        evaluatedAt: baseEvalTime,
      }),
    ).rejects.toThrow('simulated_pg_mid_tx_audit_failure');

    expect(await h.store.listProposals(h.ws, { limit: 10, leadId: lead.leadId })).toEqual([]);
    const capAfterRollback = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key LIKE $2',
      [h.ws, `%policy:${policy.policyId}|%`],
    );
    expect(capAfterRollback.rows).toEqual([]);
    const auditsAfterRollback = await h.db.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM distribution_audit WHERE workspace_id = $1 AND lead_id = $2',
      [h.ws, lead.leadId],
    );
    expect(auditsAfterRollback.rows[0].count).toBe('0');

    const retry = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: lead.leadId, productId: product }),
      evaluatedAt: baseEvalTime,
    });
    expect(retry).toMatchObject({ kind: 'proposed', replayed: false });
    if (retry.kind !== 'proposed') throw new Error('expected proposed');
    const capAfterRetry = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, retry.proposal.bucketKey],
    );
    expect(capAfterRetry.rows).toEqual([{ reserved_count: 1 }]);
  });
});
