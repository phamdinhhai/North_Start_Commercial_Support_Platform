import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import { createHmacContentDigester } from '../../domain/content-digest/content-digester';
import { PersistentDistributionProposalService } from '../../application/distribution/persistent-distribution.service';
import { DistributionProposalCommandService } from '../../application/distribution/distribution-proposal.command';
import { runProposalStaleDetection } from '../../application/distribution/distribution-lifecycle.helpers';
import { PgPilotStore } from '../postgres/pg-pilot.store';
import {
  makeKeyring,
  makeLead,
  makePolicy,
  setupDistributionPgHarness,
  type DistributionPgHarness,
} from './distribution-pg.test-helpers';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('R4.16.4 Distribution PG16 — policy criteria/candidate routing normalization & stale input validation', () => {
  let h: DistributionPgHarness;
  let pilotStore: PgPilotStore;

  beforeAll(async () => {
    h = await setupDistributionPgHarness('dist_routing_cons');
    pilotStore = new PgPilotStore(h.db);
  }, 60_000);

  afterAll(async () => {
    if (h) await h.cleanup();
  }, 30_000);

  async function seedLead(workspaceId = h.ws): Promise<LeadId> {
    const leadId = randomUUID() as LeadId;
    await h.db.query(
      `INSERT INTO lead (id, workspace_id, status, display_name) VALUES ($1, $2, 'New', 'Routing Consistency Lead')`,
      [leadId, workspaceId],
    );
    return leadId;
  }

  function makeServices() {
    const service = new PersistentDistributionProposalService({
      config: { enabled: true, proposalTtlSeconds: 3600 },
      membershipReader: h.memberships,
      store: h.store,
      contentDigester: createHmacContentDigester(makeKeyring(h.ws)),
    });
    const commandService = new DistributionProposalCommandService({
      proposals: service,
      pilotStore,
      config: { enabled: true, proposalTtlSeconds: 3600 },
    });
    return { service, commandService };
  }

  it('validates and normalizes policy criteria and candidate productIds/branchIds across PG16 persistence, readback, and inline evaluation', async () => {
    const mgr = await h.grantMember(`mgr-routing-pg-${randomUUID()}`, 'manager');
    const salesMatch = await h.grantMember(`sales-routing-match-${randomUUID()}`, 'sales');
    const salesMismatch = await h.grantMember(`sales-routing-mismatch-${randomUUID()}`, 'sales');
    const prodUuid = randomUUID();
    const branchSynthetic = `HCM-Q1-${randomUUID().slice(0, 4).toUpperCase()}`;
    const { service, commandService } = makeServices();
    const mgrAuth: AuthContext = { workspaceId: h.ws, userId: mgr.userId, role: 'manager', isDemo: false };
    const t0 = new Date('2026-11-30T11:00:00.000Z');

    // 1. Invalid policy criteria/candidate routing lists fail closed with INVALID_INPUT before DB writes.
    const invalidLists: unknown[] = [[''], ['   '], ['bad\u0000id'], ['x'.repeat(129)], [123], 'not-array'];
    for (let i = 0; i < invalidLists.length; i++) {
      const badList = invalidLists[i] as readonly string[];
      expect(
        await service.recordPolicyRevision({
          workspaceId: h.ws,
          actorUserId: mgr.userId,
          policy: makePolicy(h.ws, {
            policyId: `pol-bad-crit-${i}-${randomUUID().slice(0, 4)}`,
            criteria: { productIds: badList },
            candidates: [{ userId: salesMatch.userId }],
          }),
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await service.recordPolicyRevision({
          workspaceId: h.ws,
          actorUserId: mgr.userId,
          policy: makePolicy(h.ws, {
            policyId: `pol-bad-cand-${i}-${randomUUID().slice(0, 4)}`,
            criteria: {},
            candidates: [{ userId: salesMatch.userId, branchIds: badList }],
          }),
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }

    // 2. Persist policy with padded uppercase UUID productIds and padded case-sensitive synthetic branchIds
    //    on both criteria and candidates; verify normalized persistence and readback.
    const policyId = `pol-routing-pg-${randomUUID().slice(0, 6)}`;
    const recorded = await commandService.recordPolicyRevision({
      auth: mgrAuth,
      policy: makePolicy(h.ws, {
        policyId,
        dailyCapacityLimit: 5,
        criteria: {
          productIds: [`  ${prodUuid.toUpperCase()}  `],
          branchIds: [`  ${branchSynthetic}  `],
        },
        candidates: [
          {
            userId: salesMatch.userId,
            productIds: [`  ${prodUuid.toUpperCase()}  `],
            branchIds: [`  ${branchSynthetic}  `],
          },
          {
            userId: salesMismatch.userId,
            productIds: [prodUuid],
            branchIds: [branchSynthetic.toLowerCase()], // case-sensitive synthetic ID must remain distinct
          },
        ],
      }),
    });
    expect(recorded.kind).toBe('recorded');
    if (recorded.kind !== 'recorded') throw new Error('expected recorded');
    expect(recorded.policy.criteria.productIds).toEqual([prodUuid]);
    expect(recorded.policy.criteria.branchIds).toEqual([branchSynthetic]);
    expect(recorded.policy.candidates[0].productIds).toEqual([prodUuid]);
    expect(recorded.policy.candidates[0].branchIds).toEqual([branchSynthetic]);
    expect(recorded.policy.candidates[1].branchIds).toEqual([branchSynthetic.toLowerCase()]);

    const rawRow = await h.db.query<{
      criteria: { productIds?: string[]; branchIds?: string[] };
      candidates: Array<{ userId: string; productIds?: string[]; branchIds?: string[] }>;
    }>(
      `SELECT criteria, candidates FROM distribution_policy_revision
        WHERE workspace_id = $1 AND policy_id = $2 AND revision = 1`,
      [h.ws, policyId],
    );
    expect(rawRow.rows[0]?.criteria).toEqual({ productIds: [prodUuid], branchIds: [branchSynthetic] });
    expect(rawRow.rows[0]?.candidates[0]).toMatchObject({
      userId: salesMatch.userId,
      productIds: [prodUuid],
      branchIds: [branchSynthetic],
    });

    // 3. Verify PG16 readback normalization for legacy unnormalized rows already stored in DB.
    const legacyPolicyId = `pol-legacy-unnorm-${randomUUID().slice(0, 6)}`;
    const legacyProdUuid = randomUUID();
    const legacyBranch = `HN-Q2-${randomUUID().slice(0, 4).toUpperCase()}`;
    await h.db.query(
      `INSERT INTO distribution_policy_revision (
         workspace_id, policy_id, revision, active, priority,
         overlap_resolution, capacity_scope, fairness_strategy,
         daily_capacity_limit, eligible_roles, criteria, candidates, created_by
       ) VALUES ($1, $2, 1, true, 10, 'fail_closed_conflict', 'per_policy', 'round_robin',
                 5, $3::text[], $4::jsonb, $5::jsonb, $6)`,
      [
        h.ws,
        legacyPolicyId,
        ['sales'],
        JSON.stringify({ productIds: [`  ${legacyProdUuid.toUpperCase()}  `], branchIds: [`  ${legacyBranch}  `] }),
        JSON.stringify([
          {
            userId: salesMatch.userId,
            productIds: [` ${legacyProdUuid.toUpperCase()} `],
            branchIds: [` ${legacyBranch} `],
          },
        ]),
        mgr.userId,
      ],
    );
    await h.db.query(
      `INSERT INTO distribution_policy_active (workspace_id, policy_id, active_revision, active, updated_by)
       VALUES ($1, $2, 1, true, $3)`,
      [h.ws, legacyPolicyId, mgr.userId],
    );

    const readBackLegacy = await h.store.getPolicyRevision(h.ws, legacyPolicyId, 1);
    expect(readBackLegacy?.criteria).toEqual({ productIds: [legacyProdUuid], branchIds: [legacyBranch] });
    expect(readBackLegacy?.candidates[0]).toMatchObject({
      userId: salesMatch.userId,
      productIds: [legacyProdUuid],
      branchIds: [legacyBranch],
    });

    // 4. Canonical Lead matches both persisted normalized policy and legacy readback-normalized policy.
    const leadId1 = await seedLead();
    const proposed1 = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: `idem-routing-pg-1-${randomUUID()}`,
      leadId: leadId1,
      productId: prodUuid,
      branchId: branchSynthetic,
      evaluatedAt: t0,
    });
    expect(proposed1).toMatchObject({
      kind: 'proposed',
      replayed: false,
      proposal: {
        proposedRecipientUserId: salesMatch.userId,
        ownershipMutated: false,
        leadStateMutated: false,
      },
    });
    if (proposed1.kind !== 'proposed') throw new Error('expected proposed');
    const mismatchEval = proposed1.proposal.fairnessDisclosure.candidateEvaluations.find(
      (e) => e.userId === salesMismatch.userId,
    );
    expect(mismatchEval?.eligible).toBe(false);
    expect(mismatchEval?.exclusionReasons).toContain('BRANCH_MISMATCH');

    const leadIdLegacy = await seedLead();
    const proposedLegacy = await commandService.generateForLead({
      auth: mgrAuth,
      idempotencyKey: `idem-routing-pg-legacy-${randomUUID()}`,
      leadId: leadIdLegacy,
      productId: legacyProdUuid,
      branchId: legacyBranch,
      evaluatedAt: t0,
    });
    expect(proposedLegacy).toMatchObject({
      kind: 'proposed',
      replayed: false,
      proposal: { policyId: legacyPolicyId, proposedRecipientUserId: salesMatch.userId },
    });

    // 5. Inline policy evaluation with padded uppercase UUID / padded synthetic IDs also matches canonical Lead.
    //    Reuses the recorded policyId/revision so the PG FK to distribution_policy_revision is satisfied while
    //    exercising unnormalized inline command.policies evaluation directly.
    const leadIdInline = await seedLead();
    const inlineRes = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `idem-routing-pg-inline-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: leadIdInline, productId: prodUuid, branchId: branchSynthetic }),
      policies: [
        makePolicy(h.ws, {
          policyId,
          revision: 1,
          dailyCapacityLimit: 5,
          criteria: {
            productIds: [`  ${prodUuid.toUpperCase()}  `],
            branchIds: [`  ${branchSynthetic}  `],
          },
          candidates: [
            {
              userId: salesMatch.userId,
              productIds: [` ${prodUuid.toUpperCase()} `],
              branchIds: [` ${branchSynthetic} `],
            },
          ],
        }),
      ],
      evaluatedAt: t0,
    });
    expect(inlineRes).toMatchObject({
      kind: 'proposed',
      replayed: false,
      proposal: { proposedRecipientUserId: salesMatch.userId },
    });

    // 6. Synthetic branch casing remains distinct at policy criteria level.
    const leadIdWrongCase = await seedLead();
    expect(
      await commandService.generateForLead({
        auth: mgrAuth,
        idempotencyKey: `idem-routing-pg-case-${randomUUID()}`,
        leadId: leadIdWrongCase,
        productId: prodUuid,
        branchId: branchSynthetic.toLowerCase(),
        evaluatedAt: t0,
      }),
    ).toMatchObject({ kind: 'refused', code: 'NO_MATCHING_POLICY' });
  });

  it('fails closed on malformed legacy JSONB inner shapes across PG16 getPolicyRevision, listActivePolicies, and propose without TypeError', async () => {
    const mgr = await h.grantMember(`mgr-malformed-jsonb-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-malformed-jsonb-${randomUUID()}`, 'sales');
    const { service } = makeServices();
    const t0 = new Date('2026-11-30T11:30:00.000Z');
    const policyId = `pol-malformed-jsonb-${randomUUID().slice(0, 8)}`;
    const prod = `prod-malformed-iso-${randomUUID().slice(0, 6)}`;

    await h.db.query(
      `INSERT INTO distribution_policy_revision (
         workspace_id, policy_id, revision, active, priority,
         overlap_resolution, capacity_scope, fairness_strategy,
         daily_capacity_limit, eligible_roles, criteria, candidates, created_by
       ) VALUES ($1, $2, 1, true, 100, 'fail_closed_conflict', 'per_policy', 'round_robin',
                 5, $3::text[], $4::jsonb, $5::jsonb, $6)`,
      [
        h.ws,
        policyId,
        ['sales'],
        JSON.stringify({ productIds: null, branchIds: { bad: true }, allowedDaysOfWeek: 'monday', timeWindowUtc: [] }),
        JSON.stringify([null, { userId: 'sales-legacy', productIds: 'not-array' }]),
        mgr.userId,
      ],
    );
    await h.db.query(
      `INSERT INTO distribution_policy_active (workspace_id, policy_id, active_revision, active, updated_by)
       VALUES ($1, $2, 1, true, $3)`,
      [h.ws, policyId, mgr.userId],
    );

    const readBack = await h.store.getPolicyRevision(h.ws, policyId, 1);
    expect(readBack).toMatchObject({ policyId, active: false, criteria: {}, candidates: [] });
    expect(readBack?.active).toBe(false);
    expect(readBack?.candidates).toEqual([]);

    // Exercise listActivePolicies directly with the malformed active row in PG16.
    const activePolicies = await h.store.listActivePolicies(h.ws);
    const listedMalformed = activePolicies.find((p) => p.policyId === policyId);
    expect(listedMalformed).toMatchObject({ policyId, active: false, criteria: {}, candidates: [] });

    // Exercise propose() end-to-end when only the malformed active policy would exist for `prod` -> fails closed with NO_MATCHING_POLICY (never TypeError).
    const leadNoMatch = await seedLead();
    const refusedRes = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `idem-malformed-nomatch-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: leadNoMatch, productId: prod, branchId: 'HCM-Q9' }),
      evaluatedAt: t0,
    });
    expect(refusedRes).toMatchObject({ kind: 'refused', code: 'NO_MATCHING_POLICY' });

    // A coexisting valid active policy for `prod` still matches cleanly without conflicting with or crashing on the malformed active row.
    const validPolicyId = `pol-valid-alongside-${randomUUID().slice(0, 6)}`;
    const recordedValid = await service.recordPolicyRevision({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      policy: makePolicy(h.ws, {
        policyId: validPolicyId,
        priority: 10,
        dailyCapacityLimit: 3,
        criteria: { productIds: [prod], branchIds: ['HCM-Q9'] },
        candidates: [{ userId: sales.userId }],
      }),
    });
    expect(recordedValid.kind).toBe('recorded');

    const leadValidMatch = await seedLead();
    const proposedRes = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `idem-malformed-valid-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId: leadValidMatch, productId: prod, branchId: 'HCM-Q9' }),
      evaluatedAt: t0,
    });
    expect(proposedRes).toMatchObject({
      kind: 'proposed',
      replayed: false,
      proposal: {
        policyId: validPolicyId,
        proposedRecipientUserId: sales.userId,
        ownershipMutated: false,
        leadStateMutated: false,
      },
    });
  });

  it('validates currentLead.productId/branchId in detectAndMarkStaleProposal and runProposalStaleDetection before normalize on PG16', async () => {
    const mgr = await h.grantMember(`mgr-stale-pg-${randomUUID()}`, 'manager');
    const sales = await h.grantMember(`sales-stale-pg-${randomUUID()}`, 'sales');
    const prod = `prod-stale-pg-${randomUUID().slice(0, 6)}`;
    const { service } = makeServices();
    const t0 = new Date('2026-11-30T12:00:00.000Z');

    await service.recordPolicyRevision({
      workspaceId: h.ws,
      actorUserId: mgr.userId,
      policy: makePolicy(h.ws, {
        policyId: `pol-stale-pg-${randomUUID().slice(0, 6)}`,
        dailyCapacityLimit: 5,
        criteria: { productIds: [prod], branchIds: ['HCM-Q1'] },
        candidates: [{ userId: sales.userId }],
      }),
    });

    const leadId = await seedLead();
    const created = await service.propose({
      workspaceId: h.ws,
      idempotencyKey: `idem-stale-pg-${randomUUID()}`,
      actorUserId: mgr.userId,
      lead: makeLead(h.ws, { leadId, productId: prod, branchId: 'HCM-Q1' }),
      evaluatedAt: t0,
    });
    if (created.kind !== 'proposed') throw new Error('expected proposed');

    const checkedAt = new Date(t0.getTime() + 60_000);
    for (const bad of ['', '   ', 'bad\u0000id', 'x'.repeat(129), 42, null]) {
      expect(
        await service.detectAndMarkStaleProposal({
          workspaceId: h.ws,
          actorUserId: mgr.userId,
          proposalId: created.proposal.proposalId,
          currentLead: makeLead(h.ws, { leadId, productId: bad as string, branchId: 'HCM-Q1' }),
          checkedAt,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });

      expect(
        await runProposalStaleDetection(h.store, h.memberships, {
          workspaceId: h.ws,
          actorUserId: mgr.userId,
          proposalId: created.proposal.proposalId,
          currentLead: makeLead(h.ws, { leadId, productId: prod, branchId: bad as string }),
          checkedAt,
        }),
      ).toMatchObject({ kind: 'refused', code: 'INVALID_INPUT' });
    }

    const capAfter = await h.db.query<{ reserved_count: number }>(
      'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
      [h.ws, created.proposal.bucketKey],
    );
    expect(capAfter.rows).toEqual([{ reserved_count: 1 }]);
    const leadAfter = await h.db.query<{ status: string; owner_user_id: string | null }>(
      'SELECT status, owner_user_id FROM lead WHERE id = $1',
      [leadId],
    );
    expect(leadAfter.rows).toEqual([{ status: 'New', owner_user_id: null }]);
  });
});
