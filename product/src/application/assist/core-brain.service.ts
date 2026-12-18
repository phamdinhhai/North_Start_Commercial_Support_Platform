import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError, type DurableAgentId, type DurableAgentRuntimeStore } from '../../ports/durable-agent-runtime';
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

export const CORE_BRAIN_ALLOWED_TOOL_IDS: ReadonlySet<CommercialToolId> = new Set<CommercialToolId>([
  'crm.read_lead_context', 'crm.read_customer_360', 'kb.search_approved',
  'ops.read_manager_exceptions', 'ads.read_campaign_summary', 'inbox.read_conversation_summary',
]);
const TOOL_IDS = CORE_BRAIN_ALLOWED_TOOL_IDS;
const CORE_BRAIN_AGENT_ID = 'CORE_BRAIN' as unknown as DurableAgentId;
const NUMBER_TOKEN_RE = /(?<![A-Za-z0-9_])(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(%?)(?![A-Za-z0-9_])/g;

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

function normalizeNumericToken(rawDigits: string): string {
  if (/^\d{1,3}(?:\.\d{3})+$/.test(rawDigits)) return rawDigits.replace(/\./g, '');
  if (/^\d{1,3}(?:,\d{3})+$/.test(rawDigits)) return rawDigits.replace(/,/g, '');
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(rawDigits)) return rawDigits.replace(/\./g, '').replace(',', '.');
  if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(rawDigits)) return rawDigits.replace(/,/g, '');
  if (/^\d+,\d+$/.test(rawDigits)) return rawDigits.replace(',', '.');
  return rawDigits;
}

function addNumericVariants(target: Set<string>, n: number): void {
  if (!Number.isFinite(n)) return;
  const abs = Math.abs(n);
  target.add(String(abs));
  if (!Number.isInteger(abs)) {
    target.add(Number(abs.toFixed(2)).toString());
    target.add(Number(abs.toFixed(1)).toString());
  }
  if (abs > 0 && abs <= 1) {
    const pct = abs * 100;
    target.add(String(pct));
    target.add(Number(pct.toFixed(2)).toString());
    target.add(Number(pct.toFixed(1)).toString());
    target.add(String(Math.round(pct)));
  }
}

function collectEvidenceNumbers(value: unknown, target: Set<string>, depth = 0): void {
  if (depth > 8 || value === null || value === undefined) return;
  if (typeof value === 'number') { addNumericVariants(target, value); return; }
  if (typeof value === 'string') {
    for (const m of value.matchAll(NUMBER_TOKEN_RE)) {
      const canonical = normalizeNumericToken(m[1]);
      target.add(canonical);
      const parsed = Number(canonical);
      if (Number.isFinite(parsed)) addNumericVariants(target, parsed);
    }
    return;
  }
  if (Array.isArray(value)) { for (const item of value) collectEvidenceNumbers(item, target, depth + 1); return; }
  if (typeof value === 'object') { for (const val of Object.values(value as Record<string, unknown>)) collectEvidenceNumbers(val, target, depth + 1); }
}

export function verifyNumericClaimsAgainstEvidence(answer: string, evidencePayloads: readonly unknown[]): CoreBrainNumericVerification {
  const evidenceNumbers = new Set<string>();
  for (const payload of evidencePayloads) collectEvidenceNumbers(payload, evidenceNumbers);
  const extracted: string[] = [];
  const supported: string[] = [];
  const unsupported: string[] = [];
  const seen = new Set<string>();
  for (const match of answer.matchAll(NUMBER_TOKEN_RE)) {
    const display = `${match[1]}${match[2]}`;
    if (seen.has(display)) continue;
    seen.add(display);
    extracted.push(display);
    const canonical = normalizeNumericToken(match[1]);
    const numVal = Number(canonical);
    if (evidenceNumbers.has(canonical) || (Number.isFinite(numVal) && evidenceNumbers.has(String(numVal)))) supported.push(display);
    else unsupported.push(display);
  }
  return Object.freeze({
    verified: unsupported.length === 0,
    extractedNumbers: Object.freeze(extracted),
    supportedNumbers: Object.freeze(supported),
    unsupportedNumbers: Object.freeze(unsupported),
    action: unsupported.length === 0 ? 'VERIFIED' : 'REFUSED_UNSUPPORTED_NUMBERS',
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

export class CoreBrainService {
  private readonly clock: () => Date;
  private readonly receiptStore?: CoreBrainReceiptStore;

  constructor(private readonly deps: CoreBrainDeps) {
    this.clock = deps.clock ?? (() => new Date());
    this.receiptStore = deps.receiptStore
      ?? (deps.durableRuntimeStore ? createDurableCoreBrainReceiptStore(deps.durableRuntimeStore) : undefined);
  }

  private resolveAuthorizedToolIds(auth: AuthContext): ReadonlySet<CommercialToolId> {
    const listed = this.deps.tools.listAuthorizedTools(auth);
    if (!listed || listed.length === 0) return TOOL_IDS;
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
    const toolInvocations: CoreBrainToolInvocationRecord[] = [];
    const toolResults: CommercialToolExecutionResult[] = [];
    const evidenceSnippets: ModelEvidenceSnippet[] = [];
    let responsePlan: CoreBrainPlan | null = null;
    const emptyVerification: CoreBrainNumericVerification = Object.freeze({
      verified: true, extractedNumbers: Object.freeze([]), supportedNumbers: Object.freeze([]),
      unsupportedNumbers: Object.freeze([]), action: 'VERIFIED',
    });

    try {
      const planResult = await provider.generateStructured({
        context: { auth, workspaceId: auth.workspaceId, correlationId: requestId, purpose: 'copilot_analysis', timeoutMs: 10_000, maxOutputTokens: 500, requireEvidenceCitations: true, draftOnly: true },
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
            context: { auth, workspaceId: auth.workspaceId, correlationId: requestId, purpose: 'copilot_analysis', timeoutMs: 10_000, maxOutputTokens: 400, requireEvidenceCitations: true, draftOnly: true },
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
        const stepIdx = toolResults.length + 1;
        const startedMs = this.clock().getTime();
        try {
          const result = await this.deps.tools.executeTool(auth, nextStep.toolId, nextStep.toolInput);
          const sourceId = `tool:${result.toolId}:${requestId}:step${stepIdx}`;
          toolResults.push(result);
          toolInvocations.push(Object.freeze({ stepIndex: stepIdx, toolId: result.toolId, status: 'completed', durationMs: Math.max(0, this.clock().getTime() - startedMs), evidenceSourceId: sourceId }));
          evidenceSnippets.push(Object.freeze({ sourceId, sourceKind: 'handoff_context', excerpt: JSON.stringify(result.data).slice(0, 1600) }));
        } catch (error) {
          const errorCode = error instanceof CommercialToolError ? error.code : 'TOOL_EXECUTION_FAILED';
          toolInvocations.push(Object.freeze({ stepIndex: stepIdx, toolId: nextStep.toolId, status: 'failed', durationMs: Math.max(0, this.clock().getTime() - startedMs), errorCode }));
          if (error instanceof CommercialToolError) throw error;
          throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 502, 'Authorized tool execution failed');
        }
      }

      this.checkNotCancelled(input.signal);
      const answerResult = await provider.generateStructured({
        context: { auth, workspaceId: auth.workspaceId, correlationId: requestId, purpose: 'copilot_analysis', timeoutMs: 10_000, maxOutputTokens: 700, requireEvidenceCitations: true, draftOnly: true },
        systemPrompt: 'Synthesize a concise grounded commercial answer. Cite the supplied tool evidence. Use ONLY numbers present in tool evidence. Do not claim mutations or approvals.',
        userPrompt: JSON.stringify({ question: input.question, plan: responsePlan, results: toolResults.map((r, i) => ({ step: i + 1, toolId: r.toolId, data: r.data })) }),
        evidence: evidenceSnippets, outputContract: ANSWER_CONTRACT,
      });

      const numericVerification = verifyNumericClaimsAgainstEvidence(answerResult.output.answer, toolResults.map((r) => r.data));
      const finalAnswer = numericVerification.verified
        ? answerResult.output.answer
        : `Không thể xác nhận số liệu (${numericVerification.unsupportedNumbers.join(', ')}) vì không khớp bằng chứng công cụ trả về. Vui lòng kiểm tra trực tiếp dữ liệu nguồn.`;
      const citations = Object.freeze(answerResult.citations);
      const receipt = this.receiptStore
        ? await this.receiptStore.recordRunReceipt({
            requestId, workspaceId: auth.workspaceId, actorUserId: auth.userId, actorRole: auth.role,
            question: input.question, executionMode, providerId: provider.providerId, plan: responsePlan,
            toolInvocations: Object.freeze([...toolInvocations]), citations, numericVerification,
            status: 'completed', answer: finalAnswer, errorCode: numericVerification.verified ? null : 'UNSUPPORTED_NUMERIC_CLAIM',
          })
        : null;

      return Object.freeze({
        requestId, runId: receipt ? receipt.runId : null, executionMode, plan: responsePlan,
        answer: finalAnswer, citations, toolCalls: toolResults.length,
        toolsInvoked: Object.freeze(toolResults.map((r) => r.toolId)), numericVerification,
        providerId: provider.providerId, persistedReceipt: receipt !== null,
        autoSendForbidden: true as const, commercialStateMutated: false as const,
      });
    } catch (error) {
      const isCancelled = Boolean(input.signal?.aborted) ||
        (error instanceof DurableAgentRuntimeError && error.status === 409 && /cancelled/i.test(error.message));
      const errorCode = error instanceof DurableAgentRuntimeError || error instanceof CommercialToolError || error instanceof ModelProviderError
        ? error.code : 'CORE_BRAIN_FAILED';
      if (this.receiptStore) {
        try {
          await this.receiptStore.recordRunReceipt({
            requestId, workspaceId: auth.workspaceId, actorUserId: auth.userId, actorRole: auth.role,
            question: input.question, executionMode, providerId: provider.providerId, plan: responsePlan,
            toolInvocations: Object.freeze([...toolInvocations]), citations: Object.freeze([]),
            numericVerification: emptyVerification, status: isCancelled ? 'cancelled' : 'failed', answer: null, errorCode,
          });
        } catch { /* preserve primary error */ }
      }
      throw error;
    }
  }
}
