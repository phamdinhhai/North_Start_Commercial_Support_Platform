import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import type { DistributionOutcome } from '../../domain/distribution/distribution.types';
import type { LeadId } from '../../domain/lead/lead';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryCrmOperationsStore } from '../../infra/crm/in-memory-crm-operations.store';
import { InMemoryNativeCrmStore } from '../../infra/crm/in-memory-native-crm.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import type { DistributionProposalCommandService } from '../distribution/distribution-proposal.command';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { CrmOperationsService } from './crm-operations.service';
import { NativeCrmService } from './native-crm.service';

const WS_A = 'ws-w7-bulk-alpha';
const adminA: AuthContext = { workspaceId: WS_A, userId: 'u-admin-a', role: 'admin', isDemo: false };
const managerA: AuthContext = { workspaceId: WS_A, userId: 'u-manager-a', role: 'manager', isDemo: false };
const salesA1: AuthContext = { workspaceId: WS_A, userId: 'u-sales-a1', role: 'sales', isDemo: false };
const salesA2: AuthContext = { workspaceId: WS_A, userId: 'u-sales-a2', role: 'sales', isDemo: false };

function makeProposedOutcome(workspaceId: string, leadId: LeadId, actorId: string, idempotencyKey: string): DistributionOutcome {
  return {
    kind: 'proposed',
    replayed: false,
    proposal: {
      proposalId: randomUUID(),
      idempotencyKey,
      requestDigest: 'stub-digest',
      workspaceId,
      leadId,
      proposedRecipientUserId: salesA2.userId,
      proposedByActorId: actorId,
      policyId: 'pol-default',
      policyRevision: 1,
      bucketKey: 'day:2026-06-15',
      dayKey: '2026-06-15',
      status: 'proposed',
      requiresRecipientAcceptance: true,
      ownershipMutated: false,
      leadStateMutated: false,
      fairnessDisclosure: {
        strategy: 'round_robin',
        policyId: 'pol-default',
        policyRevision: 1,
        capacityScope: 'per_policy',
        bucketKey: 'day:2026-06-15',
        tieBreaker: 'user_id_lexicographical',
        selectedUserId: salesA2.userId,
        candidateEvaluations: [],
      },
      createdAt: '2026-06-15T10:00:00.000Z',
    },
  };
}

function makeStubDistributionCommands(
  handler?: (leadId: LeadId) => DistributionOutcome,
): Pick<DistributionProposalCommandService, 'generateForLead'> {
  return {
    async generateForLead(cmd) {
      if (handler) return handler(cmd.leadId);
      return makeProposedOutcome(cmd.auth.workspaceId, cmd.leadId, cmd.auth.userId, cmd.idempotencyKey);
    },
  };
}

function makeHarness(
  fixedNowIso = '2026-06-15T10:00:00.000Z',
  distributionCommands: Pick<DistributionProposalCommandService, 'generateForLead'> | null = makeStubDistributionCommands(),
) {
  const crmStore = new InMemoryNativeCrmStore();
  const opsStore = new InMemoryCrmOperationsStore(crmStore);
  const pilotStore = new InMemoryPilotStore(new AuditStore());
  const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
  const rbac = new RbacService();
  const classify = () => ({ dataClassification: 'real' as const });
  const now = () => new Date(fixedNowIso);
  const nativeCrm = new NativeCrmService(crmStore, pilotLoop, rbac, classify, opsStore, now);
  const ops = new CrmOperationsService(crmStore, opsStore, nativeCrm, pilotLoop, rbac, classify, now, distributionCommands);
  return { opsStore, pilotLoop, nativeCrm, ops };
}

describe('Wave 7 — Controlled Bulk Operations (W7-J07 & GR03-F01)', () => {
  it('executes controlled bulk stage moves and bulk distribution proposals (responsibilityChanged=false, max 50 guard)', async () => {
    const { nativeCrm, ops, opsStore, pilotLoop } = makeHarness();

    const l1 = await nativeCrm.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Bulk Deal 1',
      utterance: 'Tư vấn N4',
      sourceChannel: 'zalo',
      createDeal: true,
    });
    const l2 = await nativeCrm.intakeLead(salesA2, {
      intakeMode: 'manual_capture',
      displayName: 'Bulk Deal 2',
      utterance: 'Tư vấn N3',
      sourceChannel: 'hotline',
      createDeal: true,
    });

    const missingDealId = randomUUID();
    const bulkMove = await ops.bulkMoveDealStage(managerA, {
      dealIds: [l1.dealId!, l2.dealId!, missingDealId],
      stageKey: 'proposal_sent',
      reason: 'Batch proposal assignment',
    });
    expect(bulkMove.operation).toBe('bulk_stage_move');
    expect(bulkMove.totalRequested).toBe(3);
    expect(bulkMove.succeededCount).toBe(2);
    expect(bulkMove.failedCount).toBe(1);
    expect((await pilotLoop.get(l1.leadId as LeadId))?.lead.status).toBe('New');

    // Bulk distribution proposal delegates to DistributionProposalCommandService and NEVER mutates lead ownership (GR03-F01)
    const proposal = await ops.bulkProposeDistribution(managerA, {
      leadIds: [l1.leadId, l2.leadId],
      note: 'Rebalance morning shift queue',
    });
    expect(proposal.responsibilityChanged).toBe(false);
    expect(proposal.succeededCount).toBe(2);
    expect(proposal.results.every((r) => r.ok && typeof r.proposalId === 'string' && r.proposedUserId === salesA2.userId)).toBe(true);
    expect(opsStore.distributionProposalAudits).toHaveLength(2);
    expect((await pilotLoop.get(l1.leadId as LeadId))?.ownerUserId).toBe(salesA1.userId);

    // Fails closed with 503 DISTRIBUTION_DISABLED when Distribution engine is unavailable (GR03-F01)
    const disabledHarness = makeHarness('2026-06-15T10:00:00.000Z', null);
    await expect(
      disabledHarness.ops.bulkProposeDistribution(managerA, {
        leadIds: [l1.leadId],
        note: 'Should fail closed without fabricating proposals',
      }),
    ).rejects.toMatchObject({ code: 'DISTRIBUTION_DISABLED', status: 503 });

    // Partial refusal handling: eligible lead succeeds while missing/ineligible lead returns explicit code
    const partialHarness = makeHarness('2026-06-15T10:00:00.000Z', makeStubDistributionCommands((leadId) => {
      if (leadId === l2.leadId) {
        return { kind: 'refused', code: 'NO_ELIGIBLE_RECIPIENT', reason: 'All recipients at capacity' };
      }
      return makeProposedOutcome(WS_A, leadId, managerA.userId, `k:${leadId}`);
    }));
    const pLead1 = await partialHarness.nativeCrm.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Partial Bulk 1',
      utterance: 'Tư vấn N5',
      sourceChannel: 'zalo',
    });
    const partialRes = await partialHarness.ops.bulkProposeDistribution(managerA, {
      leadIds: [pLead1.leadId, l2.leadId],
      note: 'Partial batch test',
    });
    expect(partialRes.succeededCount).toBe(1);
    expect(partialRes.failedCount).toBe(1);
    expect(partialRes.results[1]?.errorCode).toBe('LEAD_NOT_FOUND');

    // Max 50 batch guard enforced with 400 INPUT_INVALID
    const fiftyOneIds = Array.from({ length: 51 }, () => randomUUID());
    await expect(
      ops.bulkMoveDealStage(adminA, { dealIds: fiftyOneIds, stageKey: 'proposal_sent' }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    await expect(
      ops.bulkProposeDistribution(adminA, { leadIds: fiftyOneIds, targetOwnerUserId: salesA1.userId }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
  });
});
