import type { AuthContext } from '../../ports/auth';
import type { AgentActionProposalRecord, DurableAgentRuntimeStore } from '../../ports/durable-agent-runtime';
import type { ManagerOpsBriefResult } from './commercial-intelligence-agents.service';

/**
 * W08-04 Emits grounded Manager Ops (`AG-03`) action proposals when open exceptions or
 * pending governed actions exist, strictly I-03 draft-only with idempotent dedup key.
 */
export async function emitAg03ManagerProposals(
  store: DurableAgentRuntimeStore,
  ctx: AuthContext,
  runId: string,
  dateBucket: string,
  result: ManagerOpsBriefResult,
): Promise<readonly AgentActionProposalRecord[]> {
  const openCount = result.metrics.openGovernedActionsCount + result.metrics.latestRunFindingsCount;
  if (openCount <= 0) return [];
  const upserted = await store.upsertProposal({
    workspaceId: ctx.workspaceId,
    runId,
    agentId: 'AG-03_MANAGER_OPS_COPILOT',
    templateId: 'AUT-T02',
    proposalKind: 'handoff_review',
    targetEntityType: 'workspace',
    targetEntityId: ctx.workspaceId,
    title: `Rà soát ${openCount} ngoại lệ vận hành & tác vụ quản lý (${dateBucket})`,
    rationale: result.summary.slice(0, 950),
    payloadJson: {
      openGovernedActionsCount: result.metrics.openGovernedActionsCount,
      latestRunFindingsCount: result.metrics.latestRunFindingsCount,
      dateBucket,
    },
    idempotencyKey: `ag03:mgr-exceptions:${dateBucket}:${openCount}`,
    createdBy: ctx.userId,
  });
  return [upserted.proposal];
}
