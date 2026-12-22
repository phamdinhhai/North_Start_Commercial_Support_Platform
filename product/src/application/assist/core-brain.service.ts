import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  DurableAgentRuntimeError,
  type AgentRunRecord,
  type AgentStepRecord,
  type DurableAgentId,
  type DurableAgentRuntimeStore,
} from '../../ports/durable-agent-runtime';
import { CommercialToolError, type CommercialToolDescriptor, type CommercialToolExecutionResult, type CommercialToolId, type CommercialToolRegistry } from '../../ports/commercial-tool-registry';
import type { ConnectedDataQualityReaderPort } from '../../ports/connected-data-quality';
import { ModelProviderError, type ModelEvidenceSnippet, type ModelIntelligenceMode, type ModelProvider } from '../../ports/model-provider';
import type { DurableMemoryStorePort } from '../../ports/wave-b-product-read';
import type { AiModelGatewayService, ModelProviderFamily } from './ai-model-gateway.service';
import { evaluateEvidenceSufficiency } from './evidence-sufficiency-gate';
import type { OutputValidationResult } from './output-claim-validator';
import {
  assembleCoreBrainContext,
  buildPlanningSystemPrompt,
  buildPlanningUserPrompt,
  buildSynthesisSystemPrompt,
  classifyToolEvidenceSourceKind,
  extractKbEvidenceSnippets,
  validateCoreBrainOptionalInputs,
  verifyCoreBrainSynthesizedAnswer,
  type CoreBrainPriorTurn,
} from './core-brain-context.helper';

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
  readonly gateway?: Pick<AiModelGatewayService, 'checkExecutionPolicy' | 'recordProviderOutcome'>;
  readonly dataQualityReader?: ConnectedDataQualityReaderPort | null;
  readonly memoryStore?: DurableMemoryStorePort | null;
  readonly syntheticWorkspace?: boolean;
  readonly receiptStore?: CoreBrainReceiptStore;
  readonly durableRuntimeStore?: DurableAgentRuntimeStore;
  /** W07-03: Revalidates actor workspace/role scope before every tool invocation (fail closed on revocation). */
  readonly revalidateActorScope?: (actor: AuthContext) => Promise<boolean>;
  readonly clock?: () => Date;
}
export interface CoreBrainInput {
  readonly question: string;
  readonly intelligenceMode?: ModelIntelligenceMode;
  readonly maxToolSteps?: number;
  readonly signal?: AbortSignal;
  readonly priorTurns?: readonly CoreBrainPriorTurn[];
  readonly activeEntity?: { readonly entityType: string; readonly entityId: string } | null;
  readonly activeEntityAuthorized?: boolean;
  readonly surfaceRoute?: string | null;
  readonly onProgress?: (ev: { readonly stage: string; readonly detail?: Readonly<Record<string, unknown>> }) => void;
}
export interface CoreBrainPlan {
  readonly goal: string; readonly toolId: CommercialToolId; readonly toolInput: Readonly<Record<string, unknown>>;
  readonly completionCriteria: readonly string[]; readonly followUpToolId?: CommercialToolId;
  readonly followUpToolInput?: Readonly<Record<string, unknown>>; readonly additionalSteps?: readonly CoreBrainToolStepSpec[];
  readonly needsIterativeRefinement?: boolean;
}
export interface CoreBrainResponse {
  readonly requestId: string; readonly runId: string | null;
  readonly executionMode: 'MODEL_ASSISTED' | 'MODEL_ASSISTED_TEST_DOUBLE' | 'DETERMINISTIC_RULES';
  readonly plan: CoreBrainPlan; readonly answer: string;
  readonly citations: readonly { readonly sourceId: string; readonly quote: string }[];
  readonly toolCalls: number; readonly toolsInvoked: readonly CommercialToolId[];
  readonly numericVerification: CoreBrainNumericVerification; readonly outputValidation?: OutputValidationResult;
  readonly contextSummary?: Readonly<{ readonly dataQualityStatus: string; readonly memoryEntriesLoaded: number; readonly priorTurnsUsed: number; readonly replanCount: number; readonly intelligenceMode?: ModelIntelligenceMode; readonly parallelToolBatches?: number }>;
  readonly providerId: string; readonly persistedReceipt: boolean;
  readonly autoSendForbidden: true; readonly commercialStateMutated: false;
}

import {
  CORE_BRAIN_AGENT_ID,
  CORE_BRAIN_ALLOWED_TOOL_IDS,
  CORE_BRAIN_ANSWER_CONTRACT,
  CORE_BRAIN_PLAN_CONTRACT,
  createDurableCoreBrainReceiptStore,
  recoverInterruptedCoreBrainRunsHelper,
  resolveIntelligenceModeConfig,
} from './core-brain.helpers';
export { CORE_BRAIN_ALLOWED_TOOL_IDS, createDurableCoreBrainReceiptStore, verifyNumericClaimsAgainstEvidence } from './core-brain.helpers';

const TOOL_IDS = CORE_BRAIN_ALLOWED_TOOL_IDS;
const PLAN_CONTRACT = CORE_BRAIN_PLAN_CONTRACT;
const ANSWER_CONTRACT = CORE_BRAIN_ANSWER_CONTRACT;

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

  async listRuns(actor: AuthContext | null, options?: { readonly limit?: number }): Promise<readonly AgentRunRecord[]> {
    const auth = requireActor(actor);
    if (!this.runtimeStore) return Object.freeze([]);
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 25)));
    const all = await this.runtimeStore.listRuns(auth.workspaceId, { agentId: CORE_BRAIN_AGENT_ID, limit });
    return Object.freeze(auth.role === 'admin' || auth.role === 'manager' ? all : all.filter((r) => r.actorUserId === auth.userId));
  }

  async getRun(actor: AuthContext | null, runId: string): Promise<{ readonly run: AgentRunRecord; readonly steps: readonly AgentStepRecord[] }> {
    const auth = requireActor(actor);
    if (!this.runtimeStore) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Core Brain run store unavailable');
    const found = await this.runtimeStore.getRun(auth.workspaceId, runId);
    if (!found || found.run.agentId !== CORE_BRAIN_AGENT_ID) throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Core Brain run not found');
    if (auth.role !== 'admin' && auth.role !== 'manager' && found.run.actorUserId !== auth.userId) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Insufficient role to inspect another actor Core Brain run');
    return found;
  }

  async recoverInterruptedRuns(actor: AuthContext | null, options?: { readonly staleAfterMs?: number }): Promise<{ readonly recoveredRunIds: readonly string[] }> {
    const auth = requireActor(actor);
    if (auth.role !== 'admin' && auth.role !== 'manager') throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Interrupted-run recovery requires admin or manager role');
    return recoverInterruptedCoreBrainRunsHelper(this.runtimeStore, auth.workspaceId, auth.userId, this.clock().getTime(), options?.staleAfterMs);
  }

  private async resolveAuthorizedTools(auth: AuthContext): Promise<{ readonly ids: ReadonlySet<CommercialToolId>; readonly descriptors: readonly CommercialToolDescriptor[] }> {
    const listed = typeof this.deps.tools.listAuthorizedToolsAsync === 'function'
      ? await this.deps.tools.listAuthorizedToolsAsync(auth)
      : this.deps.tools.listAuthorizedTools(auth);
    // GR-A02 / BD-J68: Fail closed — empty authorized tool list means ZERO tools, NEVER all TOOL_IDS!
    if (!listed || listed.length === 0) return { ids: new Set<CommercialToolId>(), descriptors: Object.freeze([]) };
    const allowed = new Set<CommercialToolId>();
    const descriptors: CommercialToolDescriptor[] = [];
    for (const d of listed) {
      if (d.effectClass === 'R0_READ' && TOOL_IDS.has(d.toolId)) {
        allowed.add(d.toolId);
        descriptors.push(d);
      }
    }
    return { ids: allowed, descriptors: Object.freeze(descriptors) };
  }

  private checkNotCancelled(signal?: AbortSignal): void {
    if (signal?.aborted) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Core Brain request cancelled');
  }

  async ask(actor: AuthContext | null, input: CoreBrainInput): Promise<CoreBrainResponse> {
    const auth = requireActor(actor);
    if (!input || typeof input.question !== 'string' || input.question.trim().length < 2 || input.question.length > 600) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'question must be 2..600 characters');
    }
    const modeCfg = resolveIntelligenceModeConfig(input.intelligenceMode);
    const maxSteps = input.maxToolSteps ?? modeCfg.defaultMaxSteps;
    if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 6) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'maxToolSteps must be 1..6');
    }
    validateCoreBrainOptionalInputs(input);
    this.checkNotCancelled(input.signal);

    // Prompt-injection pre-gate BEFORE touching any LLM provider or commercial tool
    const preCheck = evaluateEvidenceSufficiency({
      rawQuery: input.question, candidates: [], expectedSynthetic: Boolean(this.deps.syntheticWorkspace), nowMs: this.clock().getTime(),
    });
    if (preCheck.status === 'POLICY_VIOLATION') {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Core Brain refused unsafe or policy-violating prompt');
    }

    // Unified Gateway Policy Gate: emergency stop (DB + memory), real-data egress (O-AI HOLD), circuit breaker
    let gatewayFamily: ModelProviderFamily | null = null;
    if (this.deps.gateway) {
      const policy = await this.deps.gateway.checkExecutionPolicy({
        actor: auth,
        taskClass: 'complex_reasoning',
        dataClassification: this.deps.syntheticWorkspace ? 'synthetic' : 'real',
      });
      if (!policy.allowed) {
        throw new ModelProviderError('MODEL_DISABLED', 503, `Core Brain gateway blocked execution: ${policy.reason ?? 'POLICY_BLOCKED'}`);
      }
      gatewayFamily = policy.selectedProvider;
    }

    const requestId = randomUUID();
    const provider = this.deps.providerResolver
      ? (await this.deps.providerResolver.resolveProvider(auth, 'complex_reasoning')) ?? this.deps.fallbackProvider
      : this.deps.fallbackProvider;
    if (!provider.isEnabled()) throw new ModelProviderError('MODEL_DISABLED', 503, 'No qualified Core Brain provider is enabled');
    // P1-2: Fail CLOSED if route assumed local_ollama for real data but resolved provider is external
    if (!this.deps.syntheticWorkspace && gatewayFamily === 'local_ollama' && !provider.providerId.includes('ollama') && !provider.providerId.includes('deterministic')) {
      throw new ModelProviderError('MODEL_DISABLED', 503, 'Core Brain gateway blocked execution: DATA_POLICY_BLOCKED');
    }

    const executionMode: CoreBrainResponse['executionMode'] = provider.providerId.includes('test-double')
      ? 'MODEL_ASSISTED_TEST_DOUBLE' : 'MODEL_ASSISTED';
    const { ids: authorizedToolIds, descriptors: authorizedToolDescriptors } = await this.resolveAuthorizedTools(auth);
    if (authorizedToolIds.size === 0) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'No authorized read-only commercial tools available for actor');
    }
    const assembledCtx = await assembleCoreBrainContext({
      auth, question: input.question, authorizedTools: authorizedToolDescriptors,
      dataQualityReader: this.deps.dataQualityReader, memoryStore: this.deps.memoryStore,
      priorTurns: input.priorTurns, activeEntity: input.activeEntity,
      activeEntityAuthorized: Boolean(input.activeEntityAuthorized), surfaceRoute: input.surfaceRoute,
      nowMs: this.clock().getTime(),
    });
    input.onProgress?.({ stage: 'context_assembled', detail: { authorizedTools: authorizedToolIds.size, skillsSelected: assembledCtx.skillSummaryLines.length, memoryEntries: assembledCtx.memoryEntries.length, dataQuality: assembledCtx.dataQualityStatus } });
    const toolInvocations: CoreBrainToolInvocationRecord[] = [];
    const toolResults: CommercialToolExecutionResult[] = [];
    const evidenceSnippets: ModelEvidenceSnippet[] = [];
    let responsePlan: CoreBrainPlan | null = null;
    let replanCount = 0;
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
        context: { auth, workspaceId: auth.workspaceId, correlationId: `${requestId}:plan`, purpose: 'copilot_analysis', timeoutMs: 60_000, maxOutputTokens: modeCfg.planTokens, requireEvidenceCitations: true, draftOnly: true, ...(input.signal ? { signal: input.signal } : {}) },
        systemPrompt: buildPlanningSystemPrompt(assembledCtx, authorizedToolIds, maxSteps),
        userPrompt: buildPlanningUserPrompt(input.question, assembledCtx), evidence: [], outputContract: PLAN_CONTRACT,
      });
      if (gatewayFamily) this.deps.gateway?.recordProviderOutcome(gatewayFamily, true);
      const plan = planResult.output;
      responsePlan = Object.freeze({
        goal: plan.goal, toolId: plan.toolId, toolInput: plan.toolInput, completionCriteria: plan.completionCriteria,
        ...(plan.followUpToolId ? { followUpToolId: plan.followUpToolId } : {}),
        ...(plan.followUpToolInput ? { followUpToolInput: plan.followUpToolInput } : {}),
        ...(plan.additionalSteps ? { additionalSteps: plan.additionalSteps } : {}),
        ...(plan.needsIterativeRefinement !== undefined ? { needsIterativeRefinement: plan.needsIterativeRefinement } : {}),
      });
      input.onProgress?.({ stage: 'plan_ready', detail: { goal: plan.goal, toolId: plan.toolId, followUpToolId: plan.followUpToolId ?? null, intelligenceMode: modeCfg.mode } });
      await appendLiveStep('context_load', 'core_brain.plan', 'completed', {
        requestId, providerId: provider.providerId, executionMode, plan: responsePlan, intelligenceMode: modeCfg.mode,
        dataQualityStatus: assembledCtx.dataQualityStatus, memoryEntriesLoaded: assembledCtx.memoryEntries.length, priorTurnsUsed: assembledCtx.priorTurns.length,
      }, Math.max(0, this.clock().getTime() - planStart));

      const stepQueue: CoreBrainToolStepSpec[] = [{ toolId: plan.toolId, toolInput: plan.toolInput }];
      if (plan.followUpToolId) stepQueue.push({ toolId: plan.followUpToolId, toolInput: plan.followUpToolInput ?? {} });
      if (plan.additionalSteps) stepQueue.push(...plan.additionalSteps);
      let parallelToolBatches = 0;

      const executeValidatedTool = async (stepSpec: CoreBrainToolStepSpec, stepIdx: number) => {
        this.checkNotCancelled(input.signal);
        if (!TOOL_IDS.has(stepSpec.toolId) || !authorizedToolIds.has(stepSpec.toolId)) throw new DurableAgentRuntimeError('FORBIDDEN', 403, `Model selected an unauthorized tool: ${stepSpec.toolId}`);
        if (this.deps.revalidateActorScope && !(await this.deps.revalidateActorScope(auth))) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Actor scope revoked before tool execution');
        const startedMs = this.clock().getTime();
        input.onProgress?.({ stage: 'tool_start', detail: { stepIndex: stepIdx, toolId: stepSpec.toolId } });
        try {
          const result = await this.deps.tools.executeTool(auth, stepSpec.toolId, stepSpec.toolInput);
          return { result, durationMs: Math.max(0, this.clock().getTime() - startedMs), stepIdx };
        } catch (error) {
          const errorCode = error instanceof CommercialToolError ? error.code : 'TOOL_EXECUTION_FAILED';
          const durationMs = Math.max(0, this.clock().getTime() - startedMs);
          toolInvocations.push(Object.freeze({ stepIndex: stepIdx, toolId: stepSpec.toolId, status: 'failed', durationMs, errorCode }));
          throw { __toolErr: error instanceof CommercialToolError ? error : new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 502, 'Authorized tool execution failed'), toolId: stepSpec.toolId, errorCode, durationMs };
        }
      };

      // Parallel independent batch execution (Promise.allSettled prevents post-completion step races)
      if (modeCfg.parallelTools && stepQueue.length > 1) {
        this.checkNotCancelled(input.signal);
        const batch = stepQueue.splice(0, Math.min(stepQueue.length, maxSteps));
        parallelToolBatches += 1;
        const settled = await Promise.allSettled(batch.map((s, idx) => executeValidatedTool(s, idx + 1)));
        let firstErr: unknown = null;
        for (const outcome of settled) {
          if (outcome.status === 'rejected') {
            const r = outcome.reason as { __toolErr?: unknown; toolId?: string; errorCode?: string; durationMs?: number };
            if (r?.__toolErr) {
              await appendLiveStep('tool_call', r.toolId ?? 'unknown', 'failed', { requestId, errorCode: r.errorCode, parallelBatch: parallelToolBatches }, r.durationMs ?? 0);
              if (!firstErr) firstErr = r.__toolErr;
            } else if (!firstErr) firstErr = outcome.reason;
            continue;
          }
          const item = outcome.value;
          const sourceId = `tool:${item.result.toolId}:${requestId}:step${item.stepIdx}`;
          toolResults.push(item.result);
          toolInvocations.push(Object.freeze({ stepIndex: item.stepIdx, toolId: item.result.toolId, status: 'completed', durationMs: item.durationMs, evidenceSourceId: sourceId }));
          evidenceSnippets.push(Object.freeze({ sourceId, sourceKind: classifyToolEvidenceSourceKind(item.result.toolId), excerpt: JSON.stringify(item.result.data).slice(0, 1600) }));
          evidenceSnippets.push(...extractKbEvidenceSnippets(item.result.toolId, item.result.data));
          await appendLiveStep('tool_call', item.result.toolId, 'completed', { requestId, evidenceSourceId: sourceId, parallelBatch: parallelToolBatches }, item.durationMs);
          input.onProgress?.({ stage: 'tool_done', detail: { stepIndex: item.stepIdx, toolId: item.result.toolId, durationMs: item.durationMs } });
        }
        if (firstErr) throw firstErr;
      }

      while (toolResults.length < maxSteps) {
        this.checkNotCancelled(input.signal);
        let nextStep = stepQueue.shift();
        if (!nextStep && plan.needsIterativeRefinement && replanCount < modeCfg.maxReplans && toolResults.length > 0) {
          replanCount += 1;
          input.onProgress?.({ stage: 'replanning', detail: { replanCount } });
          const replanStart = this.clock().getTime();
          const refineResult = await provider.generateStructured({
            context: { auth, workspaceId: auth.workspaceId, correlationId: `${requestId}:replan:${replanCount}`, purpose: 'copilot_analysis', timeoutMs: 60_000, maxOutputTokens: modeCfg.planTokens, requireEvidenceCitations: true, draftOnly: true, ...(input.signal ? { signal: input.signal } : {}) },
            systemPrompt: `Inspect prior tool observations and return ONLY JSON {"goal":"...","toolId":"<one of: ${[...authorizedToolIds].join(', ')}>","toolInput":{},"completionCriteria":["..."],"citations":[{"sourceId":"<sourceId>","quote":"..."}]}. Workspace data quality: ${assembledCtx.dataQualityStatus}.`,
            userPrompt: JSON.stringify({ question: input.question, priorResults: toolResults.map((r) => ({ toolId: r.toolId, data: r.data })) }),
            evidence: evidenceSnippets, outputContract: PLAN_CONTRACT,
          });
          if (gatewayFamily) this.deps.gateway?.recordProviderOutcome(gatewayFamily, true);
          nextStep = { toolId: refineResult.output.toolId, toolInput: refineResult.output.toolInput };
          await appendLiveStep('context_load', 'core_brain.replan', 'completed', { requestId, replanCount, nextToolId: nextStep.toolId }, Math.max(0, this.clock().getTime() - replanStart));
        }
        if (!nextStep) break;
        let item: { result: CommercialToolExecutionResult; durationMs: number; stepIdx: number };
        try { item = await executeValidatedTool(nextStep, toolResults.length + 1); }
        catch (err) {
          const r = err as { __toolErr?: unknown; toolId?: string; errorCode?: string; durationMs?: number };
          if (r?.__toolErr) { await appendLiveStep('tool_call', r.toolId ?? nextStep.toolId, 'failed', { requestId, errorCode: r.errorCode }, r.durationMs ?? 0); throw r.__toolErr; }
          throw err;
        }
        const sourceId = `tool:${item.result.toolId}:${requestId}:step${item.stepIdx}`;
        toolResults.push(item.result);
        toolInvocations.push(Object.freeze({ stepIndex: item.stepIdx, toolId: item.result.toolId, status: 'completed', durationMs: item.durationMs, evidenceSourceId: sourceId }));
        evidenceSnippets.push(Object.freeze({ sourceId, sourceKind: classifyToolEvidenceSourceKind(item.result.toolId), excerpt: JSON.stringify(item.result.data).slice(0, 1600) }));
        evidenceSnippets.push(...extractKbEvidenceSnippets(item.result.toolId, item.result.data));
        await appendLiveStep('tool_call', item.result.toolId, 'completed', { requestId, evidenceSourceId: sourceId }, item.durationMs);
        input.onProgress?.({ stage: 'tool_done', detail: { stepIndex: item.stepIdx, toolId: item.result.toolId, durationMs: item.durationMs } });
      }

      this.checkNotCancelled(input.signal);
      input.onProgress?.({ stage: 'synthesizing', detail: { toolCalls: toolResults.length } });
      const synthStart = this.clock().getTime();
      const answerResult = await provider.generateStructured({
        context: { auth, workspaceId: auth.workspaceId, correlationId: `${requestId}:synth`, purpose: 'copilot_analysis', timeoutMs: 60_000, maxOutputTokens: modeCfg.synthTokens, requireEvidenceCitations: true, draftOnly: true, ...(input.signal ? { signal: input.signal } : {}) },
        systemPrompt: buildSynthesisSystemPrompt(assembledCtx),
        userPrompt: JSON.stringify({
          question: input.question, plan: responsePlan,
          ...(this.deps.dataQualityReader ? { dataQuality: { status: assembledCtx.dataQualityStatus, warnings: assembledCtx.dataQualityWarnings } } : {}),
          ...(assembledCtx.memoryEntries.length > 0 ? { governedMemory: assembledCtx.memoryEntries } : {}),
          ...(assembledCtx.priorTurns.length > 0 ? { priorTurns: assembledCtx.priorTurns } : {}),
          results: toolResults.map((r, i) => ({ step: i + 1, toolId: r.toolId, data: r.data })),
        }),
        evidence: evidenceSnippets, outputContract: ANSWER_CONTRACT,
      });
      if (gatewayFamily) this.deps.gateway?.recordProviderOutcome(gatewayFamily, true);

      const verification = verifyCoreBrainSynthesizedAnswer({
        answer: answerResult.output.answer, question: input.question,
        toolPayloads: toolResults.map((r) => r.data), evidenceSnippets,
        dataQualityWarnings: assembledCtx.dataQualityWarnings,
      });
      const numericVerification = verification.numericVerification;
      const outputValidation = verification.outputValidation;
      const finalAnswer = verification.finalAnswer;
      input.onProgress?.({ stage: 'verified', detail: { accepted: verification.accepted, numericVerified: numericVerification.verified } });
      const citations = Object.freeze(answerResult.citations);
      const contextSummary = Object.freeze({
        dataQualityStatus: assembledCtx.dataQualityStatus,
        memoryEntriesLoaded: assembledCtx.memoryEntries.length,
        priorTurnsUsed: assembledCtx.priorTurns.length,
        replanCount,
        intelligenceMode: modeCfg.mode,
        parallelToolBatches,
      });
      let runId: string | null = liveRunId;
      let persistedReceipt = false;

      if (this.runtimeStore && liveRunId) {
        await appendLiveStep('verify', 'core_brain.verify', verification.accepted ? 'completed' : 'failed', {
          requestId, providerId: provider.providerId, citations, numericVerification, outputValidation,
          contextSummary, autoSendForbidden: true, commercialStateMutated: false,
        }, Math.max(0, this.clock().getTime() - synthStart));
        await this.runtimeStore.completeRun({
          workspaceId: auth.workspaceId, runId: liveRunId, status: 'completed',
          outputJson: { requestId, providerId: provider.providerId, executionMode, answer: finalAnswer, citations, numericVerification, outputValidation, contextSummary, autoSendForbidden: true, commercialStateMutated: false },
          toolsInvoked: toolInvocations.map((t) => t.toolId), stepCount: persistedSteps, errorCode: verification.errorCode,
        });
        persistedReceipt = true;
      } else if (this.receiptStore) {
        const receipt = await this.receiptStore.recordRunReceipt({
          requestId, workspaceId: auth.workspaceId, actorUserId: auth.userId, actorRole: auth.role,
          question: input.question, executionMode, providerId: provider.providerId, plan: responsePlan,
          toolInvocations: Object.freeze([...toolInvocations]), citations, numericVerification,
          status: 'completed', answer: finalAnswer, errorCode: verification.errorCode,
        });
        runId = receipt.runId;
        persistedReceipt = true;
      }

      return Object.freeze({
        requestId, runId, executionMode, plan: responsePlan,
        answer: finalAnswer, citations, toolCalls: toolResults.length,
        toolsInvoked: Object.freeze(toolResults.map((r) => r.toolId)), numericVerification,
        outputValidation, contextSummary,
        providerId: provider.providerId, persistedReceipt,
        autoSendForbidden: true as const, commercialStateMutated: false as const,
      });
    } catch (error) {
      if (gatewayFamily && error instanceof ModelProviderError) {
        this.deps.gateway?.recordProviderOutcome(gatewayFamily, false);
      }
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
