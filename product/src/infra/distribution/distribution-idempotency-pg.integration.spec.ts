import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext, MembershipReader, WorkspaceMembership } from '../../ports/auth';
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

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('R4.16.4 Distribution PG16 — idempotency command identity, drift-safe replay, and inactive replay typing', () => {
  let h: DistributionPgHarness;
  let pilotStore: PgPilotStore;

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_idem');
    pilotStore = new PgPilotStore(h.db);
  }, 60_000);

  afterAll(async () => {
    if (h) await h.cleanup();
  }, 30_000);

  async function seedLead(opts: { workspaceId?: string } = {}): Promise<LeadId> {
    const leadId = randomUUID() as LeadId;
    await h.db.query(
      `INSERT INTO lead (id, workspace_id, status, display_name) VALUES ($1, $2, 'New', 'Idem Lead')`,
      [leadId, opts.workspaceId ?? h.ws],
    );
    return leadId;
  }

  function makeServices(opts: {
    ttlSeconds?: number;
    membershipReader?: Pick<MembershipReader, 'listActive'>;
    keyring?: ReturnType<typeof makeKeyring>;
  } = {}) {
    const service = new PersistentDistributionProposalService({
      config: { enabled: true, proposalTtlSeconds: opts.ttlSeconds ?? 3600 },
      membershipReader: opts.membershipReader ?? h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(opts.keyring ?? makeKeyring(h.ws)),
    });
    const commandService = new DistributionProposalCommandService({
      proposals: service,
      pilotStore,
      config: { enabled: true, proposalTtlSeconds: opts.ttlSeconds ?? 3600 },
    });
    return { service, commandService };
  }

  it('replays version-pinned proposal across unrelated policy revision, UTC day rollover, and Lead snapshot mutations on PG16', async () => {
    const mgr = await h.grantMember(`mgr-idem-drift-${randomUUID()}`, 'manager');
    const salesA = await h.grantMember(`sales-idem-a-${randomUUID()}`, 'sales');
    const salesB = await h.grantMember(`sales-idem-b-${randomUUID()}`, 'sales');
    const product = `prod-drift-${randomUUID().slice(0, 6)}`;
    const policyV1 = makePolicy(h.ws, {
      policyId: `pol-drift-${randomUUID().slice(0, 6)}`,
      revision: 1,
      dailyCapacityLimit: 5,
      fairnessStrategy: 'manager_order',
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [
        { userId: salesA.userId, managerOrder: 1 },
        { userId: salesB.userId, managerOrder: 2 },
      ],
    });
    const { commandService } = makeServices({ ttlSeconds: 7200 });
    const mgrAuth: AuthContext = { workspaceId: h.ws, userId: mgr.userId, role: 'manager', isDemo: false };
    await commandService.recordPolicyRevision({ auth: mgrAuth, policy: policyV1 });

    const leadId = await seedLead();
    const idemKey = `idem-drift-${randomUUID()}`;
    const beforeMidnight = new Date('2026-11-29T23:50:00.000Z');
    const created = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: idemKey,
      leadId,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: beforeMidnight,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');
    expect(created.proposal.policyRevision).toBe(1);
    expect(created.proposal.proposedRecipientUserId).toBe(salesA.userId);
    expect(created.proposal.dayKey).toBe('2026-11-29');

    // 1. Publish policy revision 2 flipping recipient priority + unrelated policy.
    await commandService.recordPolicyRevision({
      auth: mgrAuth,
      policy: {
        ...policyV1,
        revision: 2,
        candidates: [
          { userId: salesB.userId, managerOrder: 1 },
          { userId: salesA.userId, managerOrder: 2 },
        ],
      },
    });

    // 2. Mutate authoritative Lead in PG (status -> Accepted, owner -> salesB, version 1 -> 2).
    await h.db.query(
      `UPDATE lead SET status = 'Accepted', owner_user_id = $2, version = version + 1 WHERE id = $1`,
      [leadId, salesB.userId],
    );

    // 3. Exact retry after UTC midnight rollover (dayKey 2026-11-29 -> 2026-11-30), still before expiresAt.
    const afterMidnight = new Date('2026-11-30T00:15:00.000Z');
    const replayed = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: idemKey,
      leadId,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: afterMidnight,
    });
    expect(replayed).toEqual({
      kind: 'proposed',
      replayed: true,
      proposal: created.proposal,
    });

    // Capacity stayed at 1 and Lead row stayed untouched (still Accepted/salesB/v2).
    const cap = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, created.proposal.bucketKey],
    );
    expect(cap.rows).toEqual([{ reserved_count: 1 }]);
    const leadRow = await h.db.query<{ status: string; owner_user_id: string | null; version: number }>(
      'SELECT status, owner_user_id, version FROM lead WHERE id = $1',
      [leadId],
    );
    expect(leadRow.rows).toEqual([{ status: 'Accepted', owner_user_id: salesB.userId, version: 2 }]);
  });

  it('conflicts on changed TTL override, cross-lead key reuse, or changed actor/routing criteria on PG16', async () => {
    const mgr1 = await h.grantMember(`mgr-conf-1-${randomUUID()}`, 'manager');
    const mgr2 = await h.grantMember(`mgr-conf-2-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-conf-${randomUUID()}`, 'sales');
    const product = `prod-conf-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-conf-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const { commandService } = makeServices({ ttlSeconds: 3600 });
    const auth1: AuthContext = { workspaceId: h.ws, userId: mgr1.userId, role: 'manager', isDemo: false };
    const auth2: AuthContext = { workspaceId: h.ws, userId: mgr2.userId, role: 'manager', isDemo: false };
    await commandService.recordPolicyRevision({ auth: auth1, policy });

    const leadA = await seedLead();
    const leadB = await seedLead();
    const idemKey = `idem-conf-${randomUUID()}`;
    const t0 = new Date('2026-11-30T10:00:00.000Z');

    const created = await commandService.generateForLead({
      auth: auth1,
      idempotencyKey: idemKey,
      leadId: leadA,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: t0,
      ttlSeconds: 900,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    // Different explicit TTL -> IDEMPOTENCY_CONFLICT
    expect(
      await commandService.generateForLead({
        auth: auth1,
        idempotencyKey: idemKey,
        leadId: leadA,
        productId: product,
        branchId: 'hcm-q1',
        evaluatedAt: t0,
        ttlSeconds: 1800,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Omitted TTL vs explicit TTL -> IDEMPOTENCY_CONFLICT
    expect(
      await commandService.generateForLead({
        auth: auth1,
        idempotencyKey: idemKey,
        leadId: leadA,
        productId: product,
        branchId: 'hcm-q1',
        evaluatedAt: t0,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Cross-lead reuse of same idempotencyKey -> IDEMPOTENCY_CONFLICT
    expect(
      await commandService.generateForLead({
        auth: auth1,
        idempotencyKey: idemKey,
        leadId: leadB,
        productId: product,
        branchId: 'hcm-q1',
        evaluatedAt: t0,
        ttlSeconds: 900,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Different actor on same idempotencyKey -> IDEMPOTENCY_CONFLICT
    expect(
      await commandService.generateForLead({
        auth: auth2,
        idempotencyKey: idemKey,
        leadId: leadA,
        productId: product,
        branchId: 'hcm-q1',
        evaluatedAt: t0,
        ttlSeconds: 900,
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    // Confirm no proposal was inserted for leadB and capacity count remained 1.
    expect(await h.store.listProposals(h.ws, { limit: 10, leadId: leadB })).toEqual([]);
    const cap = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, created.proposal.bucketKey],
    );
    expect(cap.rows).toEqual([{ reserved_count: 1 }]);
  });

  it('surfaces clock-elapsed expired, persisted expired, and stale replays as replayed_inactive on PG16', async () => {
    const mgr = await h.grantMember(`mgr-inact-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-inact-${randomUUID()}`, 'sales');
    const product = `prod-inact-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-inact-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const { service, commandService } = makeServices({ ttlSeconds: 600 });
    const mgrAuth: AuthContext = { workspaceId: h.ws, userId: mgr.userId, role: 'manager', isDemo: false };
    await commandService.recordPolicyRevision({ auth: mgrAuth, policy });

    const t0 = new Date('2026-11-30T10:00:00.000Z');
    const leadExp = await seedLead();
    const keyExp = `idem-exp-${randomUUID()}`;
    const createdExp = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: keyExp,
      leadId: leadExp,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: t0,
      ttlSeconds: 600,
    });
    if (createdExp.kind !== 'proposed') throw new Error('expected createdExp proposed');

    // 1. Replay at expiresAt before sweep -> replayed_inactive (expired, expiredByClock: true), no DB mutation.
    const tExpiry = new Date(t0.getTime() + 600_000);
    const clockReplay = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: keyExp,
      leadId: leadExp,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: tExpiry,
      ttlSeconds: 600,
    });
    expect(clockReplay).toEqual({
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'expired',
      expiredByClock: true,
      proposal: createdExp.proposal,
    });
    expect((await h.store.findProposalById(h.ws, createdExp.proposal.proposalId))?.status).toBe('proposed');

    // 2. Sweep marks expired -> replay returns replayed_inactive (expired, expiredByClock: false).
    await service.expireDueProposals({ workspaceId: h.ws, actorUserId: mgr.userId, asOf: tExpiry });
    const persistedExpReplay = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: keyExp,
      leadId: leadExp,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: new Date(tExpiry.getTime() + 60_000),
      ttlSeconds: 600,
    });
    expect(persistedExpReplay).toMatchObject({
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'expired',
      expiredByClock: false,
      proposal: { proposalId: createdExp.proposal.proposalId, status: 'expired' },
    });

    // 3. Stale proposal replay returns replayed_inactive (stale, expiredByClock: false).
    const leadStale = await seedLead();
    const keyStale = `idem-stale-${randomUUID()}`;
    const createdStale = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: keyStale,
      leadId: leadStale,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: t0,
    });
    if (createdStale.kind !== 'proposed') throw new Error('expected createdStale proposed');

    await h.db.query(`UPDATE lead SET owner_user_id = $2, version = version + 1 WHERE id = $1`, [leadStale, sales.userId]);
    const reeval = await commandService.reevaluateProposal({
      auth: mgrAuth,
      proposalId: createdStale.proposal.proposalId,
      leadId: leadStale,
      productId: product,
      branchId: 'hcm-q1',
      checkedAt: new Date(t0.getTime() + 60_000),
    });
    expect(reeval).toMatchObject({ kind: 'evaluated', staleCheck: { stale: true } });

    const staleReplay = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: keyStale,
      leadId: leadStale,
      productId: product,
      branchId: 'hcm-q1',
      evaluatedAt: new Date(t0.getTime() + 120_000),
    });
    expect(staleReplay).toMatchObject({
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'stale',
      expiredByClock: false,
      proposal: { proposalId: createdStale.proposal.proposalId, status: 'stale' },
    });

    const replayAudits = await h.db.query<{ details: Record<string, unknown> }>(
      `SELECT details FROM distribution_audit
        WHERE workspace_id = $1 AND event_type = 'PROPOSAL_REPLAYED' AND idempotency_key IN ($2, $3)
        ORDER BY recorded_at ASC, id ASC`,
      [h.ws, keyExp, keyStale],
    );
    expect(replayAudits.rows.map((r) => r.details)).toEqual([
      { status: 'proposed', outcomeKind: 'replayed_inactive', inactiveStatus: 'expired', expiredByClock: true },
      { status: 'expired', outcomeKind: 'replayed_inactive', inactiveStatus: 'expired', expiredByClock: false },
      { status: 'stale', outcomeKind: 'replayed_inactive', inactiveStatus: 'stale', expiredByClock: false },
    ]);
  });

  it('enforces transaction-local current authorization before replay when actor is revoked even with stale pre-tx reader on PG16', async () => {
    const mgr = await h.grantMember(`mgr-rev-idem-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-rev-idem-${randomUUID()}`, 'sales');
    const product = `prod-rev-idem-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-rev-idem-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const staleSnapshot = new Map<string, WorkspaceMembership[]>([
      [mgr.userId, [mgr]],
      [sales.userId, [sales]],
    ]);
    const staleReader: Pick<MembershipReader, 'listActive'> = {
      async listActive(userId: string) {
        return staleSnapshot.get(userId) ?? [];
      },
    };
    const { service } = makeServices({ membershipReader: staleReader });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const lead = makeLead(h.ws, { leadId: await seedLead(), productId: product });
    const idemKey = `idem-rev-tx-${randomUUID()}`;
    const t0 = new Date('2026-11-30T10:00:00.000Z');
    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead,
      evaluatedAt: t0,
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    // Revoke mgr in PG while staleReader still reports mgr as active.
    await h.revokeMember(mgr);

    // Exact replay after policy drift / day rollover MUST still fail closed with ACTOR_MEMBERSHIP_REVOKED.
    await expect(
      service.propose({
        workspaceId: h.ws,
        idempotencyKey: idemKey,
        actorUserId: mgr.userId,
        lead,
        evaluatedAt: new Date('2026-12-01T00:05:00.000Z'),
      }),
    ).resolves.toMatchObject({ kind: 'refused', code: 'ACTOR_MEMBERSHIP_REVOKED' });

    const replayAudits = await h.db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM distribution_audit
        WHERE workspace_id = $1 AND event_type = 'PROPOSAL_REPLAYED' AND idempotency_key = $2`,
      [h.ws, idemKey],
    );
    expect(replayAudits.rows[0].count).toBe('0');
  });
});
