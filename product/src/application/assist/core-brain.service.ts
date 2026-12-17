import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import type { CommercialToolExecutionResult, CommercialToolRegistry, CommercialToolId } from '../../ports/commercial-tool-registry';
import type { AiModelGatewayService } from './ai-model-gateway.service';
import type { CommercialIntelligenceAgentsService } from './commercial-intelligence-agents.service';

export interface CoreBrainRequest {
  readonly question: string;
  readonly toolId?: string;
  readonly toolInput?: Readonly<Record<string, unknown>>;
  readonly maxToolCalls?: number;
}

export interface CoreBrainResponse {
  readonly answer: string;
  readonly executionMode: 'DETERMINISTIC' | 'MODEL_ASSISTED_TEST_DOUBLE';
  readonly plan: Readonly<{ goal: string; toolId: string; completionCriteria: readonly string[] }>;
  readonly toolResult: Readonly<Record<string, unknown>>;
  readonly evidence: Readonly<{ sourceService: string; authoritative: boolean; completeness: string }>;
  readonly trace: Readonly<{ routeProvider: string; toolCalls: number; bounded: true }>;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

const ALLOWED_TOOLS = new Set<CommercialToolId>(['crm.read_lead_context', 'crm.read_customer_360', 'kb.search_approved', 'ops.read_manager_exceptions']);

function requireActor(actor: AuthContext | null): AuthContext {
  if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
  if (actor.isDemo) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Demo actor cannot invoke Core Brain');
  return actor;
}

function parseBody(body: unknown): CoreBrainRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Request body must be a JSON object');
  const value = body as Record<string, unknown>;
  const question = typeof value.question === 'string' ? value.question.trim() : '';
  if (question.length < 2 || question.length > 600) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'question must be 2..600 characters');
  const toolId = value.toolId === undefined ? undefined : typeof value.toolId === 'string' ? value.toolId : '';
  if (toolId !== undefined && (!ALLOWED_TOOLS.has(toolId as CommercialToolId))) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Unknown or unsupported tool');
  const toolInput = value.toolInput === undefined ? {} : value.toolInput;
  if (!toolInput || typeof toolInput !== 'object' || Array.isArray(toolInput)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'toolInput must be an object');
  const maxToolCalls = value.maxToolCalls === undefined ? 1 : Number(value.maxToolCalls);
  if (!Number.isInteger(maxToolCalls) || maxToolCalls < 1 || maxToolCalls > 3) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'maxToolCalls must be 1..3');
  return { question, ...(toolId ? { toolId } : {}), toolInput: toolInput as Readonly<Record<string, unknown>>, maxToolCalls };
}

export class CoreBrainService {
  private readonly registry: CommercialToolRegistry;

  constructor(
    agents: CommercialIntelligenceAgentsService,
    private readonly gateway: Pick<AiModelGatewayService, 'resolveRouteForTask'>,
  ) {
    this.registry = agents.toolRegistry;
  }

  async ask(actor: AuthContext | null, body: unknown): Promise<CoreBrainResponse> {
    const auth = requireActor(actor);
    const input = parseBody(body);
    const route = this.gateway.resolveRouteForTask({ workspaceId: auth.workspaceId, taskClass: 'complex_reasoning', dataClassification: 'synthetic' });
    const selectedTool = (input.toolId ?? this.inferTool(input.question)) as CommercialToolId;
    const result = await this.registry.executeTool(auth, selectedTool, input.toolInput ?? {});
    const plan = Object.freeze({ goal: input.question, toolId: selectedTool, completionCriteria: Object.freeze(['authorized tool completed', 'evidence provenance present', 'output remains draft-only']) });
    return Object.freeze({
      answer: this.summarize(input.question, selectedTool, result),
      executionMode: route.selectedProvider === 'deterministic_local' ? 'DETERMINISTIC' : 'MODEL_ASSISTED_TEST_DOUBLE',
      plan,
      toolResult: result.data as Readonly<Record<string, unknown>>,
      evidence: Object.freeze({ sourceService: result.provenance.sourceService, authoritative: result.provenance.authoritative, completeness: result.provenance.completeness }),
      trace: Object.freeze({ routeProvider: route.selectedProvider, toolCalls: 1, bounded: true as const }),
      autoSendForbidden: true,
      commercialStateMutated: false,
    });
  }

  private inferTool(question: string): CommercialToolId {
    const text = question.toLocaleLowerCase();
    if (text.includes('khách hàng') || text.includes('customer')) return 'crm.read_customer_360';
    if (text.includes('tri thức') || text.includes('knowledge')) return 'kb.search_approved';
    if (text.includes('quản lý') || text.includes('manager')) return 'ops.read_manager_exceptions';
    return 'crm.read_lead_context';
  }

  private summarize(question: string, toolId: CommercialToolId, result: CommercialToolExecutionResult): string {
    return `Đã xử lý câu hỏi “${question}” bằng kế hoạch bounded và tool ${toolId}. Dữ liệu được đọc từ ${result.provenance.sourceService}. Kết quả vẫn cần người dùng kiểm tra trước mọi hành động.`;
  }
}
