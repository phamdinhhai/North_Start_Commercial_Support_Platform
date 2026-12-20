import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  DurableAgentRuntimeError,
  type AgentRunRecord,
  type AgentStepRecord,
  type DurableAgentId,
  type DurableAgentRuntimeStore,
} from '../../ports/durable-agent-runtime';
import { CommercialToolError, type CommercialToolExecutionResult, type CommercialToolId, type CommercialToolRegistry } from '../../ports/commercial-tool-registry';
import { ModelProviderError, type ModelEvidenceSnippet, type ModelProvider, type ModelStructuredOutputContract } from '../../ports/model-provider';

export interface CoreBrainProviderResolver {
  resolveProvider(actor: AuthContext, task: 'complex_reasoning'): Promise<ModelProvider | null>;
}
export interface CoreBrainToolStepSpec {
  readonly toolId: CommercialToolId;
  readonly toolInput: Readonly<Record<string, unknown>>;
}
export interface CoreBrainToolInvocationRecord {
  readonly stepIndex: number;
  readonly toolId: CommercialToolId;
  readonly status: 'completed' | 'failed';
  readonly durationMs: number;
  readonly evidenceSourceId?: string;
  readonly errorCode?: string;
}
export interface CoreBrainNumericVerification {
  readonly verified: boolean;
  readonly extractedNumbers: readonly string[];
  readonly supportedNumbers: readonly string[];
  readonly unsupportedNumbers: readonly string[];
  readonly action: 'VERIFIED' | 'REFUSED_UNSUPPORTED_NUMBERS';
}
export interface CoreBrainReceiptInput {
  readonly requestId: string;
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly actorRole: AuthContext['role'];
  readonly question: string;
  readonly executionMode: CoreBrainResponse['executionMode'];
  readonly providerId: string;
  readonly plan: CoreBrainPlan | null;
  readonly toolInvocations: readonly CoreBrainToolInvocationRecord[];
  readonly citations: readonly { readonly sourceId: string; readonly quote: string }[];
  readonly numericVerification: CoreBrainNumericVerification;
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly answer: string | null;
  readonly errorCode?: string | null;
}
export interface CoreBrainReceiptRecord { readonly runId: string; readonly persistedAt: string; }
export interface CoreBrainReceiptStore { recordRunReceipt(input: CoreBrainReceiptInput): Promise<CoreBrainReceiptRecord>; }

export interface CoreBrainDeps {
  readonly tools: CommercialToolRegistry;
  readonly providerResolver?: CoreBrainProviderResolver;
  readonly fallbackProvider: ModelProvider;
  readonly receiptStore?: CoreBrainReceiptStore;
  readonly durableRuntimeStore?: DurableAgentRuntimeStore;
  /** W07-03: Revalidates actor workspace/role scope before every tool invocation (fail closed on revocation). */
  readonly revalidateActorScope?: (actor: AuthContext) => Promise<boolean>;
  readonly clock?: () => Date;
}
export interface CoreBrainInput { readonly question: string; readonly maxToolSteps?: number; readonly signal?: AbortSignal; }
export interface CoreBrainPlan {
  readonly goal: string;
  readonly toolId: CommercialToolId;
  readonly toolInput: Readonly<Record<string, unknown>>;
  readonly completionCriteria: readonly string[];
  readonly followUpToolId?: CommercialToolId;
  readonly followUpToolInput?: Readonly<Record<string, unknown>>;
  readonly additionalSteps?: readonly CoreBrainToolStepSpec[];
  readonly needsIterativeRefinement?: boolean;
}
export interface CoreBrainResponse {
  readonly requestId: string;
  readonly runId: string | null;
  readonly executionMode: 'MODEL_ASSISTED' | 'MODEL_ASSISTED_TEST_DOUBLE' | 'DETERMINISTIC_RULES';
  readonly plan: CoreBrainPlan;
  readonly answer: string;
  readonly citations: readonly { readonly sourceId: string; readonly quote: string }[];
  readonly toolCalls: number;
  readonly toolsInvoked: readonly CommercialToolId[];
  readonly numericVerification: CoreBrainNumericVerification;
  readonly providerId: string;
  readonly persistedReceipt: boolean;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

import {
  CORE_BRAIN_AGENT_ID,
  createDurableCoreBrainReceiptStore,
  verifyNumericClaimsAgainstEvidence,
} from './core-brain.helpers';
export { createDurableCoreBrainReceiptStore, verifyNumericClaimsAgainstEvidence } from './core-brain.helpers';

export const CORE_BRAIN_ALLOWED_TOOL_IDS: ReadonlySet<CommercialToolId> = new Set<CommercialToolId>([
  'crm.read_lead_context', 'crm.read_customer_360', 'kb.search_approved',
  'ops.read_manager_exceptions', 'ads.read_campaign_summary', 'inbox.read_conversation_summary',
]);
const TOOL_IDS = CORE_BRAIN_ALLOWED_TOOL_IDS;

interface PlanOutput {
  readonly goal: string;
  readonly toolId: CommercialToolId;
  readonly toolInput: Record<string, unknown>;
  readonly completionCriteria: string[];
  readonly followUpToolId?: CommercialToolId;
  readonly followUpToolInput?: Record<string, unknown>;
  readonly additionalSteps?: readonly CoreBrainToolStepSpec[];
  readonly needsIterativeRefinement?: boolean;
}
interface AnswerOutput { readonly answer: string; }

const isPlainObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const PLAN_CONTRACT: ModelStructuredOutputContract<PlanOutput> = Object.freeze({
  schemaId: 'north_start_core_brain_plan', schemaVersion: '1',
  parse(raw: unknown): PlanOutput {
    if (!isPlainObject(raw)) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain plan must be an object');
    if (typeof raw.goal !== 'string' || typeof raw.toolId !== 'string' || !isPlainObject(raw.toolInput) || !Array.isArray(raw.completionCriteria)) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain plan fields are invalid');
    }
    if (!TOOL_IDS.has(raw.toolId as CommercialToolId) || raw.completionCriteria.some((i) => typeof i !== 'string') ||
      (raw.followUpToolId !== undefined && (typeof raw.followUpToolId !== 'string' || !TOOL_IDS.has(raw.followUpToolId as CommercialToolId)))) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain plan tool is invalid');
    }
    if (raw.followUpToolInput !== undefined && !isPlainObject(raw.followUpToolInput)) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain followUpToolInput must be an object');
    }
    let additionalSteps: CoreBrainToolStepSpec[] | undefined;
    if (raw.additionalSteps !== undefined) {
      if (!Array.isArray(raw.additionalSteps)) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'additionalSteps must be an array');
      additionalSteps = raw.additionalSteps.slice(0, 2).map((item) => {
        if (!isPlainObject(item) || typeof item.toolId !== 'string' || !TOOL_IDS.has(item.toolId as CommercialToolId) || !isPlainObject(item.toolInput)) {
          throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'additionalSteps item is invalid');
        }
        return Object.freeze({ toolId: item.toolId as CommercialToolId, toolInput: Object.freeze({ ...item.toolInput }) });
      });
    }
    return Object.freeze({
      goal: raw.goal.slice(0, 600), toolId: raw.toolId as CommercialToolId, toolInput: raw.toolInput,
      completionCriteria: raw.completionCriteria.slice(0, 5) as string[],
      ...(raw.followUpToolId ? { followUpToolId: raw.followUpToolId as CommercialToolId } : {}),
      ...(raw.followUpToolInput ? { followUpToolInput: raw.followUpToolInput } : {}),
      ...(additionalSteps && additionalSteps.length > 0 ? { additionalSteps: Object.freeze(additionalSteps) } : {}),
      ...(typeof raw.needsIterativeRefinement === 'boolean' ? { needsIterativeRefinement: raw.needsIterativeRefinement } : {}),
    });
  },
});

const ANSWER_CONTRACT: ModelStructuredOutputContract<AnswerOutput> = Object.freeze({
  schemaId: 'north_start_core_brain_answer', schemaVersion: '1',
  parse(raw: unknown): AnswerOutput {
    if (!isPlainObject(raw) || typeof raw.answer !== 'string') throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain answer is invalid');
    const answer = raw.answer.trim();
    if (!answer || answer.length > 4000) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain answer bounds invalid');
    return Object.freeze({ answer });
  },
});

function requireActor(actor: AuthContext | null): AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
  if (actor.isDemo) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Demo actor cannot invoke Core Brain');
  return actor;
}

export class CoreBrainService {
  private readonly clock: () => Date;
  private readonly receiptStore?: CoreBrainReceiptStore;
  private readonly runtimeStore?: DurableAgentRuntimeStore;

  constructor(private readonly deps: CoreBrainDeps) {
    this.clock = deps.clock ?? (() => new Date());
    this.runtimeStore = deps.durableRuntimeStore;
    this.receiptStore = deps.receiptStore
      ?? (deps.durableRuntimeStore ? createDurableCoreBrainReceiptStore(deps.durableRuntimeStore) : undefined);
  }

  /** §9 Workspace & RBAC-scoped Core Brain run history (sales/viewer see only own runs). */
  async listRuns(actor: AuthContext | null, options?: { readonly limit?: number }): Promise<readonly AgentRunRecord[]> {
    const auth = requireActor(actor);
    if (!this.runtimeStore) return Object.freeze([]);
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 25)));
    const all = await this.runtimeStore.listRuns(auth.workspaceId, { agentId: CORE_BRAIN_AGENT_ID, limit });
    const scoped = auth.role === 'admin' || auth.role === 'manager'
      ? all
      : all.filter((r) => r.actorUserId === auth.userId);
    return Object.freeze(scoped);
  }

  /** §9 Workspace & RBAC-scoped single Core Brain run detail with durable step-by-step trace. */
  async getRun(
    actor: AuthContext | null,
    runId: string,
  ): Promise<{ readonly run: AgentRunRecord; readonly steps: readonly AgentStepRecord[] }> {
    const auth = requireActor(actor);
    if (!this.runtimeStore) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Core Brain run store unavailable');
    const found = await this.runtimeStore.getRun(auth.workspaceId, runId);
    if (!found || found.run.agentId !== CORE_BRAIN_AGENT_ID) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Core Brain run not found');
    }
    if (auth.role !== 'admin' && auth.role !== 'manager' && found.run.actorUserId !== auth.userId) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Insufficient role to inspect another actor Core Brain run');
    }
    return found;
  }

  /** §7 Recovers orphaned/interrupted Core Brain runs stuck in `running` beyond `staleAfterMs` (admin/manager only). */
  async recoverInterruptedRuns(
    actor: AuthContext | null,
    options?: { readonly staleAfterMs?: number },
  ): Promise<{ readonly recoveredRunIds: readonly string[] }> {
    const auth = requireActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Interrupted-run recovery requires admin or manager role');
    }
    if (!this.runtimeStore) return Object.freeze({ recoveredRunIds: Object.freeze([]) });
    const staleAfterMs = Math.max(0, Math.floor(options?.staleAfterMs ?? 60_000));
    const cutoffMs = this.clock().getTime() - staleAfterMs;
    const candidates = await this.runtimeStore.listRuns(auth.workspaceId, { agentId: CORE_BRAIN_AGENT_ID, limit: 100 });
    const recoveredRunIds: string[] = [];
    for (const run of candidates) {
      if (run.status !== 'running') continue;
      const startedMs = Date.parse(run.startedAt);
      if (staleAfterMs > 0 && Number.isFinite(startedMs) && startedMs > cutoffMs) continue;
      const detail = await this.runtimeStore.getRun(auth.workspaceId, run.id);
      const nextStepIdx = (detail?.steps.length ?? 0) + 1;
      await this.runtimeStore.appendStep({
        workspaceId: auth.workspaceId, runId: run.id, stepIndex: nextStepIdx,
        stepKind: 'verify', toolId: 'core_brain.recover', status: 'failed',
        provenanceJson: { reason: 'INTERRUPTED_RUN_RECOVERED', recoveredBy: auth.userId, staleAfterMs }, durationMs: 0,
      });
      await this.runtimeStore.completeRun({
        workspaceId: auth.workspaceId, runId: run.id, status: 'failed',
        outputJson: { recoveredBy: auth.userId, reason: 'INTERRUPTED_RUN_RECOVERED' },
        toolsInvoked: ['core_brain.recover'], stepCount: nextStepIdx,
        errorCode: 'INTERRUPTED_RUN_RECOVERED',
      });
      recoveredRunIds.push(run.id);
    }
    return Object.freeze({ recoveredRunIds: Object.freeze(recoveredRunIds) });
  }

  private resolveAuthorizedToolIds(auth: AuthContext): ReadonlySet<CommercialToolId> {
    const listed = this.deps.tools.listAuthorizedTools(auth);
    // GR-A02 / BD-J68: Fail closed — empty authorized tool list means ZERO tools, NEVER all TOOL_IDS!
    if (!listed || listed.length === 0) return new Set<CommercialToolId>();
    const allowed = new Set<CommercialToolId>();
    for (const d of listed) if (d.effectClass === 'R0_READ' && TOOL_IDS.has(d.toolId)) allowed.add(d.toolId);
    return allowed;
  }

  private checkNotCancelled(signal?: AbortSignal): void {
    if (signal?.aborted) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Core Brain request cancelled');
  }

  async ask(actor: AuthContext | null, input: CoreBrainInput): Promise<CoreBrainResponse> {
    const auth = requireActor(actor);
    if (!input || typeof input.question !== 'string' || input.question.trim().length < 2 || input.question.length > 600) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'question must be 2..600 characters');
    }
    const maxSteps = input.maxToolSteps ?? 2;
    if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 3) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'maxToolSteps must be 1..3');
    }
    this.checkNotCancelled(input.signal);

    const requestId = randomUUID();
    const provider = this.deps.providerResolver
      ? (await this.deps.providerResolver.resolveProvider(auth, 'complex_reasoning')) ?? this.deps.fallbackProvider
      : this.deps.fallbackProvider;
    if (!provider.isEnabled()) throw new ModelProviderError('MODEL_DISABLED', 503, 'No qualified Core Brain provider is enabled');

    const executionMode: CoreBrainResponse['executionMode'] = provider.providerId.includes('test-double')
      ? 'MODEL_ASSISTED_TEST_DOUBLE' : 'MODEL_ASSISTED';
    const authorizedToolIds = this.resolveAuthorizedToolIds(auth);
    if (authorizedToolIds.size === 0) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'No authorized read-only commercial tools available for actor');
    }
    const toolInvocations: CoreBrainToolInvocationRecord[] = [];
    const toolResults: CommercialToolExecutionResult[] = [];
    const evidenceSnippets: ModelEvidenceSnippet[] = [];
    let responsePlan: CoreBrainPlan | null = null;
    const emptyVerification: CoreBrainNumericVerification = Object.freeze({
      verified: true, extractedNumbers: Object.freeze([]), supportedNumbers: Object.freeze([]),
      unsupportedNumbers: Object.freeze([]), action: 'VERIFIED',
    });

    // §9 Persist run (`status = 'running'`) BEFORE planning or tool execution so crashes/cancels are auditable!
    let liveRunId: string | null = null;
    let persistedSteps = 0;
    if (this.runtimeStore) {
      const created = await this.runtimeStore.createRun({
        workspaceId: auth.workspaceId, agentId: CORE_BRAIN_AGENT_ID, agentVersion: '1.0', triggerKind: 'manual',
        generationMode: executionMode, actorUserId: auth.userId, actorRole: auth.role,
        inputSummary: { requestId, question: input.question.slice(0, 600), providerId: provider.providerId },
        budgetTokensMax: 1200, timeoutMs: 30_000,
      });
      liveRunId = created.id;
    }
    const appendLiveStep = async (
      stepKind: 'context_load' | 'tool_call' | 'verify',
      toolId: string,
      status: 'completed' | 'failed' | 'skipped',
      provenanceJson: Record<string, unknown>,
      durationMs: number,
    ) => {
      if (!this.runtimeStore || !liveRunId) return;
      persistedSteps += 1;
      await this.runtimeStore.appendStep({
        workspaceId: auth.workspaceId, runId: liveRunId, stepIndex: persistedSteps,
        stepKind, toolId, status, provenanceJson, durationMs,
      });
    };

    try {
      const planStart = this.clock().getTime();
      const planResult = await provider.generateStructured({
        context: { auth, workspaceId: auth.workspaceId, correlationId: requestId, purpose: 'copilot_analysis', timeoutMs: 10_000, maxOutputTokens: 500, requireEvidenceCitations: true, draftOnly: true, ...(input.signal ? { signal: input.signal } : {}) },
        systemPrompt: `Create a bounded commercial plan. Authorized read-only tools: ${[...authorizedToolIds].join(', ')}. Select one authorized read-only tool and optional follow-up steps (max ${maxSteps}). Never invent IDs or permissions.`,
        userPrompt: input.question, evidence: [], outputContract: PLAN_CONTRACT,
      });
      const plan = planResult.output;
      responsePlan = Object.freeze({
        goal: plan.goal, toolId: plan.toolId, toolInput: plan.toolInput, completionCriteria: plan.completionCriteria,
        ...(plan.followUpToolId ? { followUpToolId: plan.followUpToolId } : {}),
        ...(plan.followUpToolInput ? { followUpToolInput: plan.followUpToolInput } : {}),
        ...(plan.additionalSteps ? { additionalSteps: plan.additionalSteps } : {}),
        ...(plan.needsIterativeRefinement !== undefined ? { needsIterativeRefinement: plan.needsIterativeRefinement } : {}),
      });
      await appendLiveStep('context_load', 'core_brain.plan', 'completed', {
        requestId, providerId: provider.providerId, executionMode, plan: responsePlan,
      }, Math.max(0, this.clock().getTime() - planStart));

      const stepQueue: CoreBrainToolStepSpec[] = [{ toolId: plan.toolId, toolInput: plan.toolInput }];
      if (plan.followUpToolId) stepQueue.push({ toolId: plan.followUpToolId, toolInput: plan.followUpToolInput ?? {} });
      if (plan.additionalSteps) stepQueue.push(...plan.additionalSteps);

      let refined = false;
      while (toolResults.length < maxSteps) {
        this.checkNotCancelled(input.signal);
        let nextStep = stepQueue.shift();
        if (!nextStep && plan.needsIterativeRefinement && !refined && toolResults.length > 0) {
          refined = true;
          const refineResult = await provider.generateStructured({
            context: { auth, workspaceId: auth.workspaceId, correlationId: requestId, purpose: 'copilot_analysis', timeoutMs: 10_000, maxOutputTokens: 400, requireEvidenceCitations: true, draftOnly: true, ...(input.signal ? { signal: input.signal } : {}) },
            systemPrompt: `Inspect prior tool evidence and select one bounded next read-only tool from: ${[...authorizedToolIds].join(', ')}.`,
            userPrompt: JSON.stringify({ question: input.question, priorResults: toolResults.map((r) => ({ toolId: r.toolId, data: r.data })) }),
            evidence: evidenceSnippets, outputContract: PLAN_CONTRACT,
          });
          nextStep = { toolId: refineResult.output.toolId, toolInput: refineResult.output.toolInput };
        }
        if (!nextStep) break;
        if (!TOOL_IDS.has(nextStep.toolId) || !authorizedToolIds.has(nextStep.toolId)) {
          throw new DurableAgentRuntimeError('FORBIDDEN', 403, `Model selected an unauthorized tool: ${nextStep.toolId}`);
        }
        if (this.deps.revalidateActorScope && !(await this.deps.revalidateActorScope(auth))) {
          throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Actor scope revoked before tool execution');
        }
        const stepIdx = toolResults.length + 1;
        const startedMs = this.clock().getTime();
        try {
          const result = await this.deps.tools.executeTool(auth, nextStep.toolId, nextStep.toolInput);
          const sourceId = `tool:${result.toolId}:${requestId}:step${stepIdx}`;
          const durationMs = Math.max(0, this.clock().getTime() - startedMs);
          toolResults.push(result);
          toolInvocations.push(Object.freeze({ stepIndex: stepIdx, toolId: result.toolId, status: 'completed', durationMs, evidenceSourceId: sourceId }));
          evidenceSnippets.push(Object.freeze({ sourceId, sourceKind: 'handoff_context', excerpt: JSON.stringify(result.data).slice(0, 1600) }));
          await appendLiveStep('tool_call', result.toolId, 'completed', { requestId, evidenceSourceId: sourceId }, durationMs);
        } catch (error) {
          const errorCode = error instanceof CommercialToolError ? error.code : 'TOOL_EXECUTION_FAILED';
          const durationMs = Math.max(0, this.clock().getTime() - startedMs);
          toolInvocations.push(Object.freeze({ stepIndex: stepIdx, toolId: nextStep.toolId, status: 'failed', durationMs, errorCode }));
          await appendLiveStep('tool_call', nextStep.toolId, 'failed', { requestId, errorCode }, durationMs);
          if (error instanceof CommercialToolError) throw error;
          throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 502, 'Authorized tool execution failed');
        }
      }

      this.checkNotCancelled(input.signal);
      const synthStart = this.clock().getTime();
      const answerResult = await provider.generateStructured({
        context: { auth, workspaceId: auth.workspaceId, correlationId: requestId, purpose: 'copilot_analysis', timeoutMs: 10_000, maxOutputTokens: 700, requireEvidenceCitations: true, draftOnly: true, ...(input.signal ? { signal: input.signal } : {}) },
        systemPrompt: 'Synthesize a concise grounded commercial answer. Cite the supplied tool evidence. Use ONLY numbers present in tool evidence. Do not claim mutations or approvals.',
        userPrompt: JSON.stringify({ question: input.question, plan: responsePlan, results: toolResults.map((r, i) => ({ step: i + 1, toolId: r.toolId, data: r.data })) }),
        evidence: evidenceSnippets, outputContract: ANSWER_CONTRACT,
      });

      const numericVerification = verifyNumericClaimsAgainstEvidence(answerResult.output.answer, toolResults.map((r) => r.data));
      const finalAnswer = numericVerification.verified
        ? answerResult.output.answer
        : `Không thể xác nhận số liệu (${numericVerification.unsupportedNumbers.join(', ')}) vì không khớp bằng chứng công cụ trả về. Vui lòng kiểm tra trực tiếp dữ liệu nguồn.`;
      const citations = Object.freeze(answerResult.citations);
      let runId: string | null = liveRunId;
      let persistedReceipt = false;

      if (this.runtimeStore && liveRunId) {
        await appendLiveStep('verify', 'core_brain.verify', 'completed', {
          requestId, providerId: provider.providerId, citations, numericVerification,
          autoSendForbidden: true, commercialStateMutated: false,
        }, Math.max(0, this.clock().getTime() - synthStart));
        await this.runtimeStore.completeRun({
          workspaceId: auth.workspaceId, runId: liveRunId, status: 'completed',
          outputJson: {
            requestId, providerId: provider.providerId, executionMode, answer: finalAnswer,
            citations, numericVerification, autoSendForbidden: true, commercialStateMutated: false,
          },
          toolsInvoked: toolInvocations.map((t) => t.toolId), stepCount: persistedSteps,
          errorCode: numericVerification.verified ? null : 'UNSUPPORTED_NUMERIC_CLAIM',
        });
        persistedReceipt = true;
      } else if (this.receiptStore) {
        const receipt = await this.receiptStore.recordRunReceipt({
          requestId, workspaceId: auth.workspaceId, actorUserId: auth.userId, actorRole: auth.role,
          question: input.question, executionMode, providerId: provider.providerId, plan: responsePlan,
          toolInvocations: Object.freeze([...toolInvocations]), citations, numericVerification,
          status: 'completed', answer: finalAnswer, errorCode: numericVerification.verified ? null : 'UNSUPPORTED_NUMERIC_CLAIM',
        });
        runId = receipt.runId;
        persistedReceipt = true;
      }

      return Object.freeze({
        requestId, runId, executionMode, plan: responsePlan,
        answer: finalAnswer, citations, toolCalls: toolResults.length,
        toolsInvoked: Object.freeze(toolResults.map((r) => r.toolId)), numericVerification,
        providerId: provider.providerId, persistedReceipt,
        autoSendForbidden: true as const, commercialStateMutated: false as const,
      });
    } catch (error) {
      const isCancelled = Boolean(input.signal?.aborted) ||
        (error instanceof DurableAgentRuntimeError && error.status === 409 && /cancelled/i.test(error.message));
      const errorCode = error instanceof DurableAgentRuntimeError || error instanceof CommercialToolError || error instanceof ModelProviderError
        ? error.code : 'CORE_BRAIN_FAILED';
      const terminalStatus = isCancelled ? 'cancelled' : 'failed';
      if (this.runtimeStore && liveRunId) {
        try {
          await appendLiveStep('verify', 'core_brain.verify', isCancelled ? 'skipped' : 'failed', {
            requestId, providerId: provider.providerId, errorCode, autoSendForbidden: true, commercialStateMutated: false,
          }, 0);
          await this.runtimeStore.completeRun({
            workspaceId: auth.workspaceId, runId: liveRunId, status: terminalStatus,
            outputJson: { requestId, providerId: provider.providerId, executionMode, errorCode, autoSendForbidden: true, commercialStateMutated: false },
            toolsInvoked: toolInvocations.map((t) => t.toolId), stepCount: persistedSteps, errorCode,
          });
        } catch { /* preserve primary error */ }
      } else if (this.receiptStore) {
        try {
          await this.receiptStore.recordRunReceipt({
            requestId, workspaceId: auth.workspaceId, actorUserId: auth.userId, actorRole: auth.role,
            question: input.question, executionMode, providerId: provider.providerId, plan: responsePlan,
            toolInvocations: Object.freeze([...toolInvocations]), citations: Object.freeze([]),
            numericVerification: emptyVerification, status: terminalStatus, answer: null, errorCode,
          });
        } catch { /* preserve primary error */ }
      }
      throw error;
    }
  }
}
