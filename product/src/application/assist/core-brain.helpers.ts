import type { DurableAgentId, DurableAgentRuntimeStore } from '../../ports/durable-agent-runtime';
import type {
  CoreBrainNumericVerification,
  CoreBrainReceiptInput,
  CoreBrainReceiptRecord,
  CoreBrainReceiptStore,
} from './core-brain.service';
import { verifyGroundedClaimsAgainstEvidence } from './core-brain-claim-grounding';

export const CORE_BRAIN_AGENT_ID = 'CORE_BRAIN' as unknown as DurableAgentId;

export function verifyNumericClaimsAgainstEvidence(answer: string, evidencePayloads: readonly unknown[]): CoreBrainNumericVerification {
  const grounded = verifyGroundedClaimsAgainstEvidence(answer, evidencePayloads);
  return Object.freeze({
    verified: grounded.verified,
    extractedNumbers: grounded.extractedNumbers,
    supportedNumbers: grounded.supportedNumbers,
    unsupportedNumbers: grounded.unsupportedNumbers,
    action: grounded.verified ? 'VERIFIED' : 'REFUSED_UNSUPPORTED_NUMBERS',
  });
}

/** Adapts `DurableAgentRuntimeStore` (`agent_run` + `agent_step`) as a durable Core Brain receipt store. */
export function createDurableCoreBrainReceiptStore(store: DurableAgentRuntimeStore): CoreBrainReceiptStore {
  return {
    async recordRunReceipt(input: CoreBrainReceiptInput): Promise<CoreBrainReceiptRecord> {
      const run = await store.createRun({
        workspaceId: input.workspaceId, agentId: CORE_BRAIN_AGENT_ID, agentVersion: '1.0', triggerKind: 'manual',
        generationMode: input.executionMode, actorUserId: input.actorUserId, actorRole: input.actorRole,
        inputSummary: { requestId: input.requestId, question: input.question.slice(0, 600), providerId: input.providerId },
        budgetTokensMax: 1200, timeoutMs: 30_000,
      });
      let stepIndex = 1;
      await store.appendStep({
        workspaceId: input.workspaceId, runId: run.id, stepIndex, stepKind: 'context_load', toolId: 'core_brain.plan',
        status: input.plan ? 'completed' : 'failed',
        provenanceJson: { requestId: input.requestId, providerId: input.providerId, executionMode: input.executionMode, plan: input.plan },
        durationMs: 0,
      });
      for (const inv of input.toolInvocations) {
        stepIndex += 1;
        await store.appendStep({
          workspaceId: input.workspaceId, runId: run.id, stepIndex, stepKind: 'tool_call', toolId: inv.toolId, status: inv.status,
          provenanceJson: { requestId: input.requestId, evidenceSourceId: inv.evidenceSourceId ?? null, errorCode: inv.errorCode ?? null },
          durationMs: inv.durationMs,
        });
      }
      stepIndex += 1;
      await store.appendStep({
        workspaceId: input.workspaceId, runId: run.id, stepIndex, stepKind: 'verify', toolId: 'core_brain.verify',
        status: input.status === 'completed' ? 'completed' : input.status === 'cancelled' ? 'skipped' : 'failed',
        provenanceJson: {
          requestId: input.requestId, providerId: input.providerId, citations: input.citations,
          numericVerification: input.numericVerification, autoSendForbidden: true, commercialStateMutated: false,
        },
        durationMs: 0,
      });
      const completed = await store.completeRun({
        workspaceId: input.workspaceId, runId: run.id, status: input.status,
        outputJson: {
          requestId: input.requestId, providerId: input.providerId, executionMode: input.executionMode,
          answer: input.answer, citations: input.citations, numericVerification: input.numericVerification,
          autoSendForbidden: true, commercialStateMutated: false,
        },
        toolsInvoked: input.toolInvocations.map((t) => t.toolId), stepCount: stepIndex, errorCode: input.errorCode ?? null,
      });
      return Object.freeze({ runId: completed.id, persistedAt: completed.completedAt ?? completed.createdAt });
    },
  };
}
