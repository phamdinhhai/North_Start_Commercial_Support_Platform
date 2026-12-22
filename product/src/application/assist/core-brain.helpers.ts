import type { CommercialToolId } from '../../ports/commercial-tool-registry';
import type { DurableAgentId, DurableAgentRuntimeStore } from '../../ports/durable-agent-runtime';
import { ModelProviderError, type ModelStructuredOutputContract } from '../../ports/model-provider';
import type {
  CoreBrainNumericVerification,
  CoreBrainReceiptInput,
  CoreBrainReceiptRecord,
  CoreBrainReceiptStore,
  CoreBrainToolStepSpec,
} from './core-brain.service';
import { verifyGroundedClaimsAgainstEvidence } from './core-brain-claim-grounding';

export const CORE_BRAIN_AGENT_ID = 'CORE_BRAIN' as unknown as DurableAgentId;

export const CORE_BRAIN_ALLOWED_TOOL_IDS: ReadonlySet<CommercialToolId> = new Set<CommercialToolId>([
  'crm.read_lead_context', 'crm.read_customer_360', 'crm.search_customers', 'kb.search_approved',
  'ops.read_manager_exceptions', 'ops.read_data_quality', 'ops.read_work_queue',
  'ads.read_campaign_summary', 'inbox.read_conversation_summary', 'revenue.read_intelligence',
  'service.read_cases_and_retention', 'analytics.compare_periods', 'org.read_team_structure',
  'report.build_structured_summary',
]);

export interface CoreBrainIntelligenceModeConfig {
  readonly mode: import('../../ports/model-provider').ModelIntelligenceMode;
  readonly defaultMaxSteps: number;
  readonly maxReplans: number;
  readonly parallelTools: boolean;
  readonly planTokens: number;
  readonly synthTokens: number;
}

export function resolveIntelligenceModeConfig(raw?: string): CoreBrainIntelligenceModeConfig {
  if (raw === 'fast') return Object.freeze({ mode: 'fast', defaultMaxSteps: 1, maxReplans: 0, parallelTools: false, planTokens: 1_200, synthTokens: 1_500 });
  if (raw === 'deep') return Object.freeze({ mode: 'deep', defaultMaxSteps: 4, maxReplans: 1, parallelTools: true, planTokens: 2_500, synthTokens: 3_000 });
  if (raw === 'research') return Object.freeze({ mode: 'research', defaultMaxSteps: 6, maxReplans: 2, parallelTools: true, planTokens: 2_500, synthTokens: 3_500 });
  return Object.freeze({ mode: 'balanced', defaultMaxSteps: 2, maxReplans: 1, parallelTools: false, planTokens: 2_000, synthTokens: 2_500 });
}

export interface CoreBrainPlanOutput {
  readonly goal: string;
  readonly toolId: CommercialToolId;
  readonly toolInput: Record<string, unknown>;
  readonly completionCriteria: string[];
  readonly followUpToolId?: CommercialToolId;
  readonly followUpToolInput?: Record<string, unknown>;
  readonly additionalSteps?: readonly CoreBrainToolStepSpec[];
  readonly needsIterativeRefinement?: boolean;
}

export interface CoreBrainAnswerOutput { readonly answer: string; }

const isPlainObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export const CORE_BRAIN_PLAN_CONTRACT: ModelStructuredOutputContract<CoreBrainPlanOutput> = Object.freeze({
  schemaId: 'north_start_core_brain_plan', schemaVersion: '1',
  parse(raw: unknown): CoreBrainPlanOutput {
    if (!isPlainObject(raw)) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain plan must be an object');
    if (typeof raw.goal !== 'string' || typeof raw.toolId !== 'string' || !isPlainObject(raw.toolInput) || !Array.isArray(raw.completionCriteria)) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain plan fields are invalid');
    }
    const rawFollowUp = raw.followUpToolId === null || raw.followUpToolId === '' ? undefined : raw.followUpToolId;
    const rawFollowUpInput = raw.followUpToolInput === null ? undefined : raw.followUpToolInput;
    const rawAdditional = raw.additionalSteps === null ? undefined : raw.additionalSteps;
    if (!CORE_BRAIN_ALLOWED_TOOL_IDS.has(raw.toolId as CommercialToolId) || raw.completionCriteria.some((i) => typeof i !== 'string') ||
      (rawFollowUp !== undefined && (typeof rawFollowUp !== 'string' || !CORE_BRAIN_ALLOWED_TOOL_IDS.has(rawFollowUp as CommercialToolId)))) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain plan tool is invalid');
    }
    if (rawFollowUpInput !== undefined && !isPlainObject(rawFollowUpInput)) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain followUpToolInput must be an object');
    }
    let additionalSteps: CoreBrainToolStepSpec[] | undefined;
    if (rawAdditional !== undefined) {
      if (!Array.isArray(rawAdditional)) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'additionalSteps must be an array');
      additionalSteps = rawAdditional.slice(0, 4).map((item) => {
        if (!isPlainObject(item) || typeof item.toolId !== 'string' || !CORE_BRAIN_ALLOWED_TOOL_IDS.has(item.toolId as CommercialToolId) || !isPlainObject(item.toolInput)) {
          throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'additionalSteps item is invalid');
        }
        return Object.freeze({ toolId: item.toolId as CommercialToolId, toolInput: Object.freeze({ ...item.toolInput }) });
      });
    }
    return Object.freeze({
      goal: raw.goal.slice(0, 600), toolId: raw.toolId as CommercialToolId, toolInput: raw.toolInput,
      completionCriteria: raw.completionCriteria.slice(0, 5) as string[],
      ...(rawFollowUp ? { followUpToolId: rawFollowUp as CommercialToolId } : {}),
      ...(rawFollowUpInput ? { followUpToolInput: rawFollowUpInput } : {}),
      ...(additionalSteps && additionalSteps.length > 0 ? { additionalSteps: Object.freeze(additionalSteps) } : {}),
      ...(typeof raw.needsIterativeRefinement === 'boolean' ? { needsIterativeRefinement: raw.needsIterativeRefinement } : {}),
    });
  },
});

export const CORE_BRAIN_ANSWER_CONTRACT: ModelStructuredOutputContract<CoreBrainAnswerOutput> = Object.freeze({
  schemaId: 'north_start_core_brain_answer', schemaVersion: '1',
  parse(raw: unknown): CoreBrainAnswerOutput {
    if (!isPlainObject(raw) || typeof raw.answer !== 'string') throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain answer is invalid');
    const answer = raw.answer.trim();
    if (!answer || answer.length > 4000) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain answer bounds invalid');
    return Object.freeze({ answer });
  },
});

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

/** Recovers orphaned Core Brain runs stuck in `running` beyond `staleAfterMs`. */
export async function recoverInterruptedCoreBrainRunsHelper(
  runtimeStore: DurableAgentRuntimeStore | undefined,
  workspaceId: string,
  actorUserId: string,
  nowMs: number,
  staleAfterMsRaw?: number,
): Promise<{ readonly recoveredRunIds: readonly string[] }> {
  if (!runtimeStore) return Object.freeze({ recoveredRunIds: Object.freeze([]) });
  const staleAfterMs = Math.max(0, Math.floor(staleAfterMsRaw ?? 60_000));
  const cutoffMs = nowMs - staleAfterMs;
  const candidates = await runtimeStore.listRuns(workspaceId, { agentId: CORE_BRAIN_AGENT_ID, limit: 100 });
  const recoveredRunIds: string[] = [];
  for (const run of candidates) {
    if (run.status !== 'running') continue;
    const startedMs = Date.parse(run.startedAt);
    if (staleAfterMs > 0 && Number.isFinite(startedMs) && startedMs > cutoffMs) continue;
    const detail = await runtimeStore.getRun(workspaceId, run.id);
    const nextStepIdx = (detail?.steps.length ?? 0) + 1;
    await runtimeStore.appendStep({
      workspaceId, runId: run.id, stepIndex: nextStepIdx,
      stepKind: 'verify', toolId: 'core_brain.recover', status: 'failed',
      provenanceJson: { reason: 'INTERRUPTED_RUN_RECOVERED', recoveredBy: actorUserId, staleAfterMs }, durationMs: 0,
    });
    await runtimeStore.completeRun({
      workspaceId, runId: run.id, status: 'failed',
      outputJson: { recoveredBy: actorUserId, reason: 'INTERRUPTED_RUN_RECOVERED' },
      toolsInvoked: ['core_brain.recover'], stepCount: nextStepIdx,
      errorCode: 'INTERRUPTED_RUN_RECOVERED',
    });
    recoveredRunIds.push(run.id);
  }
  return Object.freeze({ recoveredRunIds: Object.freeze(recoveredRunIds) });
}
