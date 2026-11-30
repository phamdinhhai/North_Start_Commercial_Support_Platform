import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import { createHmacContentDigester } from '../../domain/content-digest/content-digester';
import type { DistributionProposal } from '../../domain/distribution/distribution.types';
import type { DistributionPersistenceStore, DistributionTransaction } from '../../ports/distribution';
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

suite('R4.16.4 Distribution PG16 — idempotency edge fixes (routing normalization & UNKNOWN replay fail-closed)', () => {
  let h: DistributionPgHarness;
  let pilotStore: PgPilotStore;

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_idem_edge');
    pilotStore = new PgPilotStore(h.db);
  }, 60_000);

  afterAll(async () => {
    if (h) await h.cleanup();
  }, 30_000);

  async function seedLead(opts: { workspaceId?: string } = {}): Promise<LeadId> {
    const leadId = randomUUID() as LeadId;
    await h.db.query(
      `INSERT INTO lead (id, workspace_id, status, display_name) VALUES ($1, $2, 'New', 'Idem Edge Lead')`,
      [leadId, opts.workspaceId ?? h.ws],
    );
    return leadId;
  }

  function makeServices(opts: {
    store?: DistributionPersistenceStore;
    keyring?: ReturnType<typeof makeKeyring>;
  } = {}) {
    const service = new PersistentDistributionProposalService({
      config: { enabled: true, proposalTtlSeconds: 3600 },
      membershipReader: h.memberships,
      store: opts.store ?? h.store,
      contentDigester: createHmacContentDigester(opts.keyring ?? makeKeyring(h.ws)),
    });
    const commandService = new DistributionProposalCommandService({
      proposals: service,
      pilotStore,
      config: { enabled: true, proposalTtlSeconds: 3600 },
    });
    return { service, commandService };
  }

  it('validates and normalizes productId/branchId consistently across direct PG16 propose/snapshot/command boundaries and replay', async () => {
    const mgr = await h.grantMember(`mgr-edge-norm-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-edge-norm-${randomUUID()}`, 'sales');
    const prodUuid = randomUUID();
    const branchSynthetic = `HCM-Q1-${randomUUID().slice(0, 4).toUpperCase()}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-edge-norm-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [prodUuid], branchIds: [branchSynthetic] },
      candidates: [{ userId: sales.userId }],
    });
    const { service, commandService } = makeServices();
    const mgrAuth: AuthContext = { workspaceId: h.ws, userId: mgr.userId, role: 'manager', isDemo: false };
    await commandService.recordPolicyRevision({ auth: mgrAuth, policy });

    const leadId = await seedLead();
    const t0 = new Date('2026-11-30T10:00:00.000Z');

    // Invalid direct productId/branchId (blank, control char, oversized) fail closed before DB writes.
    for (const bad of ['', '   ', 'bad\u0000id', 'x'.repeat(129)]) {
      expect(
        await service.propose({
          workspaceId: h.ws,
          idempotencyKey: `idem-bad-direct-${randomUUID()}`,
          actorUserId: mgr.userId,
          lead: makeLead(h.ws, { leadId, productId: bad, branchId: branchSynthetic }),
          evaluatedAt: t0,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await commandService.generateFromSnapshot({
          auth: mgrAuth,
          idempotencyKey: `idem-bad-snap-${randomUUID()}`,
          lead: makeLead(h.ws, { leadId, productId: prodUuid, branchId: bad }),
          evaluatedAt: t0,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }

    // Create via direct propose() with padded uppercase UUID productId & padded synthetic branchId.
    const idemKey = `idem-edge-norm-${randomUUID()}`;
    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, {
        leadId,
        productId: `  ${prodUuid.toUpperCase()}  `,
        branchId: `  ${branchSynthetic}  `,
      }),
      evaluatedAt: t0,
    });
    expect(created).toMatchObject({ kind: 'proposed', replayed: false });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    // Replay via generateForLead and generateFromSnapshot with canonical/trimmed values -> replays cleanly.
    const replayForLead = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: idemKey,
      leadId,
      productId: prodUuid,
      branchId: branchSynthetic,
      evaluatedAt: new Date(t0.getTime() + 60_000),
    });
    expect(replayForLead).toEqual({ kind: 'proposed', replayed: true, proposal: created.proposal });

    const replaySnapshot = await commandService.generateFromSnapshot({
      auth: mgrAuth,
      idempotencyKey: idemKey,
      lead: makeLead(h.ws, { leadId, productId: ` ${prodUuid} `, branchId: ` ${branchSynthetic} ` }),
      evaluatedAt: new Date(t0.getTime() + 120_000),
    });
    expect(replaySnapshot).toEqual({ kind: 'proposed', replayed: true, proposal: created.proposal });

    // Synthetic branch casing remains distinct (HCM-Q1-... !== hcm-q1-...).
    expect(
      await service.propose({
        workspaceId: h.ws,
        idempotencyKey: idemKey,
        actorUserId: mgr.userId,
        lead: makeLead(h.ws, { leadId, productId: prodUuid, branchId: branchSynthetic.toLowerCase() }),
        evaluatedAt: new Date(t0.getTime() + 180_000),
      }),
    ).toMatchObject({ kind: 'refused', code: 'IDEMPOTENCY_CONFLICT' });

    const cap = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, created.proposal.bucketKey],
    );
    expect(cap.rows).toEqual([{ reserved_count: 1 }]);
  });

  it('fails closed with explicit UNKNOWN replayed_inactive on PG16 when a replayed proposal has malformed expiresAt or unexpected status (I-08)', async () => {
    const mgr = await h.grantMember(`mgr-edge-unk-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-edge-unk-${randomUUID()}`, 'sales');
    const product = `prod-edge-unk-${randomUUID().slice(0, 6)}`;
    const policy = makePolicy(h.ws, {
      policyId: `pol-edge-unk-${randomUUID().slice(0, 6)}`,
      dailyCapacityLimit: 5,
      criteria: { productIds: [product], branchIds: ['hcm-q1'] },
      candidates: [{ userId: sales.userId }],
    });
    const keyring = makeKeyring(h.ws);
    const { service } = makeServices({ keyring });
    await service.recordPolicyRevision({ workspaceId: h.ws, actorUserId: mgr.userId, policy });

    const leadId = await seedLead();
    const t0 = new Date('2026-11-30T10:00:00.000Z');
    const idemKey = `idem-edge-unk-${randomUUID()}`;
    const lead = makeLead(h.ws, { leadId, productId: product, branchId: 'hcm-q1' });

    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: idemKey,
      actorUserId: mgr.userId,
      lead,
      evaluatedAt: t0,
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    // Wrap the real PG16 store to simulate corrupted persisted row reads (malformed expiresAt / unexpected status)
    // while still executing real PG16 advisory locks, transaction-local membership check, and audit insert.
    const runCorruptedReplay = async (mutate: (p: DistributionProposal) => DistributionProposal) => {
      const wrappedStore: DistributionPersistenceStore = {
        ...h.store,
        recordPolicyRevision: (input) => h.store.recordPolicyRevision(input),
        listActivePolicies: (ws) => h.store.listActivePolicies(ws),
        getPolicyRevision: (ws, pid, rev) => h.store.getPolicyRevision(ws, pid, rev),
        findProposalById: (ws, id) => h.store.findProposalById(ws, id),
        listProposals: (ws, q) => h.store.listProposals(ws, q),
        listAuditForWorkspace: (ws, limit) => h.store.listAuditForWorkspace(ws, limit),
        withTransaction: (fn) =>
          h.store.withTransaction((tx) => {
            const wrappedTx: DistributionTransaction = {
              lockIdempotencyScope: (ws, key) => tx.lockIdempotencyScope(ws, key),
              lockLeadProposalScope: (ws, lid) => tx.lockLeadProposalScope(ws, lid),
              findProposalById: (ws, id) => tx.findProposalById(ws, id),
              findProposalByIdempotencyKey: async (ws, key) => {
                const rec = await tx.findProposalByIdempotencyKey(ws, key);
                if (!rec) return null;
                return { ...rec, proposal: mutate(rec.proposal) };
              },
              findActiveProposalByLead: (ws, lid) => tx.findActiveProposalByLead(ws, lid),
              findActiveWorkspaceMembership: tx.findActiveWorkspaceMembership
                ? (ws, uid) => tx.findActiveWorkspaceMembership!(ws, uid)
                : undefined,
              findAuthoritativeLeadForShare: tx.findAuthoritativeLeadForShare
                ? (lid) => tx.findAuthoritativeLeadForShare!(lid)
                : undefined,
              listActivePolicies: (ws) => tx.listActivePolicies(ws),
              recordPolicyRevision: tx.recordPolicyRevision
                ? (input) => tx.recordPolicyRevision!(input)
                : undefined,
              getCapacityForUpdate: (ws, bk, dk) => tx.getCapacityForUpdate(ws, bk, dk),
              tryReserveCapacity: (input) => tx.tryReserveCapacity(input),
              releaseCapacity: (input) => tx.releaseCapacity(input),
              getLastAssignedAt: (ws, uid) => tx.getLastAssignedAt(ws, uid),
              getActiveProposalCount: (ws, uid) => tx.getActiveProposalCount(ws, uid),
              insertProposal: (rec) => tx.insertProposal(rec),
              transitionProposalStatus: (input) => tx.transitionProposalStatus(input),
              appendAudit: (entry) => tx.appendAudit(entry),
              listExpiredActiveProposals: (ws, asOf, limit) => tx.listExpiredActiveProposals(ws, asOf, limit),
            };
            return fn(wrappedTx);
          }),
      };
      const { service: wrappedService } = makeServices({ store: wrappedStore, keyring });
      return wrappedService.propose({
        workspaceId: h.ws,
        idempotencyKey: idemKey,
        actorUserId: mgr.userId,
        lead,
        evaluatedAt: new Date(t0.getTime() + 60_000),
      });
    };

    const malformedExpiryOutcome = await runCorruptedReplay((p) => ({ ...p, expiresAt: 'not-a-timestamp' }));
    expect(malformedExpiryOutcome).toMatchObject({
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'UNKNOWN',
      expiredByClock: false,
      proposal: { proposalId: created.proposal.proposalId },
    });

    const unexpectedStatusOutcome = await runCorruptedReplay((p) => ({
      ...p,
      status: 'future_unrecognized_status' as DistributionProposal['status'],
    }));
    expect(unexpectedStatusOutcome).toMatchObject({
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'UNKNOWN',
      expiredByClock: false,
      proposal: { proposalId: created.proposal.proposalId },
    });

    // Verify real PG16 audit rows recorded UNKNOWN inactiveStatus and Lead/capacity stayed untouched.
    const replayAudits = await h.db.query<{ details: Record<string, unknown> }>(
      `SELECT details FROM distribution_audit
        WHERE workspace_id = $1 AND event_type = 'PROPOSAL_REPLAYED' AND idempotency_key = $2
        ORDER BY recorded_at ASC, id ASC`,
      [h.ws, idemKey],
    );
    expect(replayAudits.rows.map((r) => r.details)).toEqual([
      { status: 'proposed', outcomeKind: 'replayed_inactive', inactiveStatus: 'UNKNOWN', expiredByClock: false },
      {
        status: 'future_unrecognized_status',
        outcomeKind: 'replayed_inactive',
        inactiveStatus: 'UNKNOWN',
        expiredByClock: false,
      },
    ]);

    const cap = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, created.proposal.bucketKey],
    );
    expect(cap.rows).toEqual([{ reserved_count: 1 }]);
    const leadRow = await h.db.query<{ status: string; owner_user_id: string | null }>(
      'SELECT status, owner_user_id FROM lead WHERE id = $1',
      [leadId],
    );
    expect(leadRow.rows).toEqual([{ status: 'New', owner_user_id: null }]);
  });
});
