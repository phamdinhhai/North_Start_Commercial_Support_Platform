import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import { CommercialToolError, type CommercialToolRegistry, type CommercialToolId } from '../../ports/commercial-tool-registry';
import { ModelProviderError, type ModelProvider, type ModelStructuredOutputContract } from '../../ports/model-provider';

export interface CoreBrainProviderResolver {
  resolveProvider(actor: AuthContext, task: 'complex_reasoning'): Promise<ModelProvider | null>;
}

export interface CoreBrainDeps {
  readonly tools: CommercialToolRegistry;
  readonly providerResolver?: CoreBrainProviderResolver;
  readonly fallbackProvider: ModelProvider;
  readonly clock?: () => Date;
}

export interface CoreBrainInput {
  readonly question: string;
  readonly maxToolSteps?: number;
  readonly signal?: AbortSignal;
}

export interface CoreBrainPlan {
  readonly goal: string;
  readonly toolId: CommercialToolId;
  readonly toolInput: Readonly<Record<string, unknown>>;
  readonly completionCriteria: readonly string[];
  readonly followUpToolId?: CommercialToolId;
}

export interface CoreBrainResponse {
  readonly requestId: string;
  readonly executionMode: 'MODEL_ASSISTED' | 'MODEL_ASSISTED_TEST_DOUBLE' | 'DETERMINISTIC_RULES';
  readonly plan: CoreBrainPlan;
  readonly answer: string;
  readonly citations: readonly { readonly sourceId: string; readonly quote: string }[];
  readonly toolCalls: number;
  readonly providerId: string;
  readonly persistedReceipt: false;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

const TOOL_IDS = new Set<CommercialToolId>([
  'crm.read_lead_context', 'crm.read_customer_360', 'kb.search_approved', 'ops.read_manager_exceptions',
]);

interface PlanOutput { readonly goal: string; readonly toolId: string; readonly toolInput: Record<string, unknown>; readonly completionCriteria: string[]; readonly followUpToolId?: string; }
interface AnswerOutput { readonly answer: string; }

const PLAN_CONTRACT: ModelStructuredOutputContract<PlanOutput> = Object.freeze({
  schemaId: 'north_start_core_brain_plan', schemaVersion: '1',
  parse(raw: unknown): PlanOutput {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain plan must be an object');
    const value = raw as Record<string, unknown>;
    if (typeof value.goal !== 'string' || typeof value.toolId !== 'string' || !value.toolInput || typeof value.toolInput !== 'object' || Array.isArray(value.toolInput) || !Array.isArray(value.completionCriteria)) {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain plan fields are invalid');
    }
    if (!TOOL_IDS.has(value.toolId as CommercialToolId) || value.completionCriteria.some((item) => typeof item !== 'string') || (value.followUpToolId !== undefined && !TOOL_IDS.has(value.followUpToolId as CommercialToolId))) throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain plan tool is invalid');
    return Object.freeze({ goal: value.goal.slice(0, 600), toolId: value.toolId, toolInput: value.toolInput as Record<string, unknown>, completionCriteria: value.completionCriteria.slice(0, 5) as string[], ...(value.followUpToolId ? { followUpToolId: value.followUpToolId as CommercialToolId } : {}) });
  },
});

const ANSWER_CONTRACT: ModelStructuredOutputContract<AnswerOutput> = Object.freeze({
  schemaId: 'north_start_core_brain_answer', schemaVersion: '1',
  parse(raw: unknown): AnswerOutput {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof (raw as Record<string, unknown>).answer !== 'string') throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'Core Brain answer is invalid');
    const answer = ((raw as Record<string, unknown>).answer as string).trim();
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
  constructor(private readonly deps: CoreBrainDeps) { this.clock = deps.clock ?? (() => new Date()); }

  async ask(actor: AuthContext | null, input: CoreBrainInput): Promise<CoreBrainResponse> {
    const auth = requireActor(actor);
    if (!input || typeof input.question !== 'string' || input.question.trim().length < 2 || input.question.length > 600) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'question must be 2..600 characters');
    const maxSteps = input.maxToolSteps ?? 2;
    if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 3) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'maxToolSteps must be 1..3');
    if (input.signal?.aborted) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Core Brain request cancelled');
    const requestId = randomUUID();
    const provider = this.deps.providerResolver
      ? (await this.deps.providerResolver.resolveProvider(auth, 'complex_reasoning')) ?? this.deps.fallbackProvider
      : this.deps.fallbackProvider;
    if (!provider.isEnabled()) throw new ModelProviderError('MODEL_DISABLED', 503, 'No qualified Core Brain provider is enabled');
    const planResult = await provider.generateStructured({
      context: { auth, workspaceId: auth.workspaceId, correlationId: requestId, purpose: 'copilot_analysis', timeoutMs: 10_000, maxOutputTokens: 500, requireEvidenceCitations: true, draftOnly: true },
      systemPrompt: 'Create a bounded commercial plan. Select one authorized read-only tool and optionally one follow-up tool when the first result requires a second bounded lookup. Never invent IDs or permissions.',
      userPrompt: input.question,
      evidence: [], outputContract: PLAN_CONTRACT,
    });
    const plan = planResult.output;
    if (!TOOL_IDS.has(plan.toolId as CommercialToolId)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Model selected an unauthorized tool');
    let toolResult;
    try { toolResult = await this.deps.tools.executeTool(auth, plan.toolId as CommercialToolId, plan.toolInput); }
    catch (error) { if (error instanceof CommercialToolError) throw error; throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 502, 'Authorized tool execution failed'); }
    if (input.signal?.aborted) throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 409, 'Core Brain request cancelled');
    let toolCalls = 1;
    let followUpResult: typeof toolResult | undefined;
    if (plan.followUpToolId && maxSteps > 1) {
      try { followUpResult = await this.deps.tools.executeTool(auth, plan.followUpToolId as CommercialToolId, {}); toolCalls = 2; }
      catch (error) { if (error instanceof CommercialToolError) throw error; throw new DurableAgentRuntimeError('INVALID_STATE_TRANSITION', 502, 'Follow-up tool execution failed'); }
    }
    const sourceId = `tool:${toolResult.toolId}:${requestId}`;
    const answerResult = await provider.generateStructured({
      context: { auth, workspaceId: auth.workspaceId, correlationId: requestId, purpose: 'copilot_analysis', timeoutMs: 10_000, maxOutputTokens: 700, requireEvidenceCitations: true, draftOnly: true },
      systemPrompt: 'Synthesize a concise grounded commercial answer. Cite the supplied tool evidence. Do not claim mutations or approvals.',
      userPrompt: JSON.stringify({ question: input.question, plan, result: toolResult.data, followUpResult: followUpResult?.data }),
      evidence: [{ sourceId, sourceKind: 'handoff_context', excerpt: JSON.stringify({ first: toolResult.data, followUp: followUpResult?.data }).slice(0, 1600) }],
      outputContract: ANSWER_CONTRACT,
    });
    const responsePlan: CoreBrainPlan = Object.freeze({ goal: plan.goal, toolId: plan.toolId as CommercialToolId, toolInput: plan.toolInput, completionCriteria: plan.completionCriteria, ...(plan.followUpToolId ? { followUpToolId: plan.followUpToolId as CommercialToolId } : {}) });
    return Object.freeze({ requestId, executionMode: provider.providerId.includes('test-double') ? 'MODEL_ASSISTED_TEST_DOUBLE' : 'MODEL_ASSISTED', plan: responsePlan, answer: answerResult.output.answer, citations: Object.freeze(answerResult.citations), toolCalls, providerId: provider.providerId, persistedReceipt: false, autoSendForbidden: true, commercialStateMutated: false });
  }
}
