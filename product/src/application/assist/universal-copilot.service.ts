import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { WorkflowAutomationService } from '../automation/workflow-automation.service';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import type { AiModelGatewayService } from './ai-model-gateway.service';
import type { CommercialIntelligenceAgentsService } from './commercial-intelligence-agents.service';
import { CommercialSemanticLayerService } from './commercial-semantic-layer.service';
import {
  CommercialSkillRunnerService,
  type CommercialSkillExecutionResult,
  type CommercialSkillTrace,
} from './commercial-skill-runner.service';
import type { CommercialSkillId } from './commercial-skill-registry';
import {
  evaluateEvidenceSufficiency,
  foldVietnameseText,
  type EvidenceSufficiencyStatus,
} from './evidence-sufficiency-gate';
import type { OutputValidationResult } from './output-claim-validator';

export interface UniversalCopilotCitation {
  readonly sourceId: string;
  readonly title: string;
  readonly excerpt: string;
  readonly href: string;
}

export interface UniversalCopilotActionSuggestion {
  readonly label: string;
  readonly route: string;
  readonly actionType: 'navigate' | 'run_agent' | 'review_proposals';
  readonly agentId?: string;
}

export type UniversalCopilotIntent =
  | 'daily_priorities'
  | 'lead_followup'
  | 'lead_summary'
  | 'manager_exceptions'
  | 'customer_summary'
  | 'knowledge_policy'
  | 'ads_marketing_summary'
  | 'abstained_emergency_pause'
  | 'abstained_policy_violation'
  | 'abstained_insufficient_evidence';

export interface UniversalCopilotResponse {
  readonly status: 'OK' | 'EMERGENCY_AI_PAUSED' | 'DATA_POLICY_LOCAL_ONLY';
  readonly threadId: string;
  readonly turnNumber: number;
  readonly answer: string;
  readonly intent: UniversalCopilotIntent;
  readonly sufficiencyStatus: EvidenceSufficiencyStatus;
  readonly skillsUsed: readonly CommercialSkillId[];
  readonly trace?: CommercialSkillTrace;
  readonly artifact?: Readonly<Record<string, unknown>>;
  readonly citations: readonly UniversalCopilotCitation[];
  readonly suggestedActions: readonly UniversalCopilotActionSuggestion[];
  readonly routeProvider: string;
  readonly blockedByEmergencyStop: boolean;
  readonly blockedByDataPolicy: boolean;
  readonly outputValidation?: OutputValidationResult;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

export interface CopilotThreadTurn {
  readonly turnId: string;
  readonly turnNumber: number;
  readonly question: string;
  readonly answer: string;
  readonly intent: UniversalCopilotIntent;
  readonly sufficiencyStatus: EvidenceSufficiencyStatus;
  readonly skillsUsed: readonly CommercialSkillId[];
  readonly traceId: string | null;
  readonly citations: readonly UniversalCopilotCitation[];
  readonly artifact?: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface CopilotThreadSummary {
  readonly threadId: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly title: string;
  readonly route: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly turnCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CopilotThreadDetail extends CopilotThreadSummary {
  readonly turns: readonly CopilotThreadTurn[];
}

interface StoredThread {
  readonly threadId: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly title: string;
  route: string;
  entityType: string | null;
  entityId: string | null;
  readonly createdAt: string;
  updatedAt: string;
  readonly turns: CopilotThreadTurn[];
}

const ALLOWED_KEYS = new Set(['question', 'route', 'entityType', 'entityId', 'profileKey', 'threadId']);
const ALLOWED_ENTITY_TYPES = new Set(['lead', 'customer', 'conversation', 'workspace']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_THREADS_PER_WORKSPACE = 200;
const MAX_TURNS_PER_THREAD = 20;

export interface UniversalCopilotDeps {
  readonly pilotStore: Pick<PilotLoopStore, 'leads' | 'load'>;
  readonly pilotLoop?: Pick<PilotLoopService, 'get'>;
  readonly leadAccessPolicy: LeadAccessPolicy;
  readonly knowledge: Pick<KnowledgeService, 'search'>;
  readonly agents: CommercialIntelligenceAgentsService;
  readonly automation?: Pick<WorkflowAutomationService, 'getRules' | 'listActions'>;
  readonly gateway: AiModelGatewayService;
  readonly semanticLayer?: CommercialSemanticLayerService;
  readonly skillRunner?: CommercialSkillRunnerService;
  readonly syntheticWorkspace?: boolean;
  readonly clock?: () => Date;
}

/**
 * §16–§19 & §31–§34 Universal Context-Aware Commercial Copilot V2.
 *
 * Enforces gateway emergency-stop & data-policy boundaries, server-side entity RBAC,
 * workspace+user-owned multi-turn threads, and deterministic execution via the
 * Commercial Semantic Layer & 12-Skill Runner (I-03 / I-09).
 */
export class UniversalCopilotService {
  private readonly clock: () => Date;
  private readonly syntheticWorkspace: boolean;
  private readonly semanticLayer: CommercialSemanticLayerService;
  private readonly skillRunner: CommercialSkillRunnerService;
  private readonly threads = new Map<string, StoredThread>();

  constructor(private readonly deps: UniversalCopilotDeps) {
    this.clock = deps.clock ?? (() => new Date());
    this.syntheticWorkspace = Boolean(deps.syntheticWorkspace);
    this.semanticLayer = deps.semanticLayer ?? new CommercialSemanticLayerService({
      pilotStore: deps.pilotStore,
      pilotLoop: deps.pilotLoop,
      leadAccessPolicy: deps.leadAccessPolicy,
      knowledge: deps.knowledge,
      automation: deps.automation,
      syntheticWorkspace: this.syntheticWorkspace,
      clock: this.clock,
    });
    this.skillRunner = deps.skillRunner ?? new CommercialSkillRunnerService({
      semanticLayer: this.semanticLayer,
      knowledge: deps.knowledge,
      agents: deps.agents,
      syntheticWorkspace: this.syntheticWorkspace,
      clock: this.clock,
    });
  }

  private authorizeActor(actor: AuthContext | null | undefined): AuthContext {
    if (!actor || !actor.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Demo actor cannot invoke Universal Copilot');
    }
    return actor;
  }

  private toSummary(t: StoredThread): CopilotThreadSummary {
    return Object.freeze({
      threadId: t.threadId, workspaceId: t.workspaceId, userId: t.userId,
      title: t.title, route: t.route, entityType: t.entityType, entityId: t.entityId,
      turnCount: t.turns.length, createdAt: t.createdAt, updatedAt: t.updatedAt,
    });
  }

  private resolveOwnedThread(actor: AuthContext, threadId: string): StoredThread {
    if (!UUID_RE.test(threadId)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'threadId must be a valid UUID');
    }
    const thread = this.threads.get(threadId);
    if (!thread || thread.workspaceId !== actor.workspaceId) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Copilot thread not found');
    }
    if (thread.userId !== actor.userId) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Cannot access another user conversation thread');
    }
    return thread;
  }

  private ensureThread(
    actor: AuthContext,
    requestedThreadId: string | null,
    question: string,
    route: string,
    entityType: string | null,
    entityId: string | null,
  ): StoredThread {
    if (requestedThreadId) {
      const existing = this.resolveOwnedThread(actor, requestedThreadId);
      existing.route = route;
      if (entityType && entityId) {
        existing.entityType = entityType;
        existing.entityId = entityId;
      }
      return existing;
    }
    const wsThreads = [...this.threads.values()]
      .filter((t) => t.workspaceId === actor.workspaceId)
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    if (wsThreads.length >= MAX_THREADS_PER_WORKSPACE) {
      this.threads.delete(wsThreads[0].threadId);
    }
    const nowIso = this.clock().toISOString();
    const created: StoredThread = {
      threadId: randomUUID(), workspaceId: actor.workspaceId, userId: actor.userId,
      title: question.slice(0, 80), route, entityType, entityId,
      createdAt: nowIso, updatedAt: nowIso, turns: [],
    };
    this.threads.set(created.threadId, created);
    return created;
  }

  private recordTurn(thread: StoredThread, question: string, response: Omit<UniversalCopilotResponse, 'threadId' | 'turnNumber'>): UniversalCopilotResponse {
    const nowIso = this.clock().toISOString();
    const turnNumber = thread.turns.length + 1;
    if (thread.turns.length >= MAX_TURNS_PER_THREAD) thread.turns.shift();
    thread.turns.push(Object.freeze({
      turnId: randomUUID(), turnNumber, question, answer: response.answer,
      intent: response.intent, sufficiencyStatus: response.sufficiencyStatus,
      skillsUsed: response.skillsUsed, traceId: response.trace?.traceId ?? null,
      citations: response.citations, ...(response.artifact ? { artifact: response.artifact } : {}),
      createdAt: nowIso,
    }));
    thread.updatedAt = nowIso;
    return Object.freeze({ ...response, threadId: thread.threadId, turnNumber });
  }

  listThreads(actor: AuthContext | null): readonly CopilotThreadSummary[] {
    const auth = this.authorizeActor(actor);
    return Object.freeze(
      [...this.threads.values()]
        .filter((t) => t.workspaceId === auth.workspaceId && t.userId === auth.userId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 50)
        .map((t) => this.toSummary(t)),
    );
  }

  getThread(actor: AuthContext | null, threadId: string): CopilotThreadDetail {
    const auth = this.authorizeActor(actor);
    const thread = this.resolveOwnedThread(auth, threadId);
    return Object.freeze({
      ...this.toSummary(thread),
      turns: Object.freeze([...thread.turns]),
    });
  }

  async ask(actor: AuthContext | null, body: unknown): Promise<UniversalCopilotResponse> {
    const auth = this.authorizeActor(actor);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Body must be a JSON object');
    }
    const obj = body as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (!ALLOWED_KEYS.has(k)) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, `Unknown field "${k}"`);
    }
    const question = typeof obj.question === 'string' ? obj.question.trim() : '';
    if (question.length < 2 || question.length > 600) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'question must be 2..600 characters');
    }
    const requestedThreadId = obj.threadId === undefined || obj.threadId === null ? null
      : typeof obj.threadId === 'string' && obj.threadId.trim() ? obj.threadId.trim()
      : (() => { throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'threadId must be a UUID string'); })();

    const entityType = obj.entityType === undefined || obj.entityType === null ? null
      : typeof obj.entityType === 'string' && ALLOWED_ENTITY_TYPES.has(obj.entityType.trim()) ? obj.entityType.trim()
      : (() => { throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid entityType'); })();

    let entityId: string | null = null;
    if (obj.entityId !== undefined && obj.entityId !== null && obj.entityId !== '') {
      if (typeof obj.entityId !== 'string' || !UUID_RE.test(obj.entityId.trim())) {
        throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'entityId must be a valid UUID');
      }
      entityId = obj.entityId.trim();
    }
    const route = typeof obj.route === 'string' ? obj.route.trim().slice(0, 128) : '/';
    const routeDecision = this.deps.gateway.resolveRouteForTask({
      workspaceId: auth.workspaceId,
      taskClass: 'copilot_drafting',
      dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
    });

    const thread = this.ensureThread(auth, requestedThreadId, question, route, entityType, entityId);
    const activeEntityType = entityType ?? thread.entityType;
    const activeEntityId = entityId ?? thread.entityId;
    const responseStatus = routeDecision.blockedByDataPolicy ? 'DATA_POLICY_LOCAL_ONLY' as const : 'OK' as const;

    // §13 Gateway Emergency Stop — refuse AI execution immediately without reading business entities.
    if (routeDecision.blockedByEmergencyStop) {
      return this.recordTurn(thread, question, {
        status: 'EMERGENCY_AI_PAUSED',
        answer: 'Trợ lý AI đang tạm dừng theo chính sách Emergency AI Pause của không gian làm việc. Vui lòng liên hệ Quản trị viên để kích hoạt lại trong AI Center.',
        intent: 'abstained_emergency_pause',
        sufficiencyStatus: 'POLICY_VIOLATION',
        skillsUsed: Object.freeze([]),
        citations: Object.freeze([]),
        suggestedActions: Object.freeze([{ label: 'Mở quản trị AI Gateway', route: '/ai-center', actionType: 'navigate' as const }]),
        routeProvider: routeDecision.selectedProvider,
        blockedByEmergencyStop: true,
        blockedByDataPolicy: false,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    // Prompt injection gate before touching business context.
    const preCheck = evaluateEvidenceSufficiency({
      rawQuery: question, candidates: [], expectedSynthetic: this.syntheticWorkspace, nowMs: this.clock().getTime(),
    });
    if (preCheck.status === 'POLICY_VIOLATION') {
      return this.recordTurn(thread, question, {
        status: responseStatus,
        answer: 'Yêu cầu chứa chỉ thị vượt phạm vi an toàn hoặc cố gắng trích xuất/tự động thực thi trái phép. Trợ lý AI từ chối xử lý để bảo vệ dữ liệu và chính sách I-03/I-09.',
        intent: 'abstained_policy_violation',
        sufficiencyStatus: 'POLICY_VIOLATION',
        skillsUsed: Object.freeze([]),
        citations: Object.freeze([]),
        suggestedActions: Object.freeze([]),
        routeProvider: routeDecision.selectedProvider,
        blockedByEmergencyStop: false,
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    const folded = foldVietnameseText(question);

    // Server-side entity authorization for focused Lead entity (I-09: never trust frontend entityId).
    if (activeEntityType === 'lead' && activeEntityId) {
      const skillRes = await this.skillRunner.executeSkill(auth, 'lead_qualify', { leadId: activeEntityId });
      return this.fromSkill(thread, question, skillRes, {
        status: responseStatus, intent: 'lead_summary', skillsUsed: ['lead_qualify', 'commercial_extract'],
        routeProvider: routeDecision.selectedProvider, blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        suggestedActions: [
          { label: 'Mở hồ sơ Lead', route: `/leads/${activeEntityId}`, actionType: 'navigate' },
          { label: 'Chạy Sales Daily Brief', route: '/ai-center', actionType: 'run_agent', agentId: 'AG-06_SALES_FOLLOWUP_AGENT' },
        ],
      });
    }

    // 1. Customer 360 summary when customer entity is focused (server-side RBAC + workspace check).
    if ((activeEntityType === 'customer' && activeEntityId) || (/tom\s+tat\s+khach|khach\s+hang\s+nay|customer\s+360/i.test(folded) && activeEntityId)) {
      if (auth.role === 'viewer') {
        throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Viewer cannot query customer-level Copilot intelligence');
      }
      const skillRes = await this.skillRunner.executeSkill(auth, 'customer_context_assemble', { customerId: activeEntityId });
      return this.fromSkill(thread, question, skillRes, {
        status: responseStatus, intent: 'customer_summary', skillsUsed: ['customer_context_assemble', 'deal_analyze'],
        routeProvider: routeDecision.selectedProvider, blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        suggestedActions: [
          { label: 'Mở Khách hàng 360', route: '/customers', actionType: 'navigate' },
          { label: 'Chạy Agent Phân tích Khách hàng', route: '/ai-center', actionType: 'run_agent', agentId: 'AG-04_CUSTOMER_INTELLIGENCE' },
        ],
      });
    }

    // 2. Manager exceptions / operational health brief.
    if (/(ngoai\s+le|sla|qua\s+han\s+doi\s+ngu|van\s+hanh|manager|kill\s*switch|automation)/i.test(folded) && (auth.role === 'admin' || auth.role === 'manager')) {
      const skillRes = await this.skillRunner.executeSkill(auth, 'report_explain', { topic: question });
      return this.fromSkill(thread, question, skillRes, {
        status: responseStatus, intent: 'manager_exceptions', skillsUsed: ['report_explain', 'data_quality_inspect'],
        routeProvider: routeDecision.selectedProvider, blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        suggestedActions: [
          { label: 'Mở Trung tâm Vận hành', route: '/operations', actionType: 'navigate' },
          { label: 'Xem Hộp thư duyệt đề xuất AI', route: '/ai-center', actionType: 'review_proposals' },
        ],
      });
    }

    // 3. Daily priorities / Lead follow-up.
    if (/(hom\s+nay|nen\s+lam\s+gi|uu\s+tien|lead\s+nao|can\s+theo\s+doi|cong\s+viec\s+qua\s+han|daily|my\s+work)/i.test(folded) || route.startsWith('/tasks')) {
      if (auth.role === 'viewer') {
        const pipeRes = await this.skillRunner.executeSkill(auth, 'report_explain', { topic: 'pipeline' });
        return this.fromSkill(thread, question, pipeRes, {
          status: responseStatus, intent: 'daily_priorities', skillsUsed: ['report_explain'],
          routeProvider: routeDecision.selectedProvider, blockedByDataPolicy: routeDecision.blockedByDataPolicy,
          suggestedActions: [{ label: 'Xem Báo cáo', route: '/reports', actionType: 'navigate' }],
        });
      }
      const skillRes = await this.skillRunner.executeSkill(auth, 'workitem_prioritize', { limit: 5 });
      return this.fromSkill(thread, question, skillRes, {
        status: responseStatus,
        intent: /(lead\s+nao|theo\s+doi)/i.test(folded) ? 'lead_followup' : 'daily_priorities',
        skillsUsed: ['workitem_prioritize', 'followup_plan'],
        routeProvider: routeDecision.selectedProvider, blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        suggestedActions: [
          { label: 'Mở Trung tâm Công việc (Tasks)', route: '/tasks', actionType: 'navigate' },
          { label: 'Chạy Sales Daily Brief (Đề xuất WorkItem)', route: '/ai-center', actionType: 'run_agent', agentId: 'AG-06_SALES_FOLLOWUP_AGENT' },
        ],
      });
    }

    // 4. Ads / Marketing comparison guidance via semantic layer.
    if (/(chien\s+dich|quang\s+cao|meta\s+ads|tiktok\s+ads|google\s+ads|chi\s+phi|roas|cpl|ads)/i.test(folded)) {
      const skillRes = await this.skillRunner.executeSkill(auth, 'report_explain', { topic: question });
      return this.fromSkill(thread, question, skillRes, {
        status: responseStatus, intent: 'ads_marketing_summary', skillsUsed: ['report_explain'],
        routeProvider: routeDecision.selectedProvider, blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        suggestedActions: [
          { label: 'Mở Quảng cáo & Chiến dịch', route: '/ads', actionType: 'navigate' },
          { label: 'Kiểm tra kết nối nền tảng', route: '/integrations', actionType: 'navigate' },
        ],
      });
    }

    // 5. Knowledge-grounded Q&A via Executable Skill Runner + Evidence Gate + Output Validator.
    const kbSkill = await this.skillRunner.executeSkill(auth, 'knowledge_draft_reply', { query: question });
    const outputValidation = kbSkill.artifact.outputValidation as OutputValidationResult | undefined;
    const kbIntent: UniversalCopilotIntent = kbSkill.status === 'executed'
      ? 'knowledge_policy'
      : kbSkill.sufficiencyStatus === 'POLICY_VIOLATION'
        ? 'abstained_policy_violation'
        : 'abstained_insufficient_evidence';
    return this.fromSkill(thread, question, kbSkill, {
      status: responseStatus, intent: kbIntent,
      skillsUsed: kbSkill.status === 'executed' ? ['knowledge_draft_reply', 'product_match'] : ['knowledge_draft_reply'],
      routeProvider: routeDecision.selectedProvider, blockedByDataPolicy: routeDecision.blockedByDataPolicy,
      outputValidation,
      suggestedActions: [{ label: 'Mở Kho tri thức', route: '/knowledge', actionType: 'navigate' }],
    });
  }

  private fromSkill(
    thread: StoredThread,
    question: string,
    skillRes: CommercialSkillExecutionResult,
    opts: {
      readonly status: 'OK' | 'DATA_POLICY_LOCAL_ONLY';
      readonly intent: UniversalCopilotIntent;
      readonly skillsUsed: readonly CommercialSkillId[];
      readonly routeProvider: string;
      readonly blockedByDataPolicy: boolean;
      readonly suggestedActions: readonly UniversalCopilotActionSuggestion[];
      readonly outputValidation?: OutputValidationResult;
    },
  ): UniversalCopilotResponse {
    return this.recordTurn(thread, question, {
      status: opts.status,
      answer: skillRes.summary,
      intent: opts.intent,
      sufficiencyStatus: skillRes.sufficiencyStatus,
      skillsUsed: Object.freeze([...opts.skillsUsed]),
      trace: skillRes.trace,
      artifact: skillRes.artifact,
      citations: skillRes.citations,
      suggestedActions: Object.freeze([...opts.suggestedActions]),
      routeProvider: opts.routeProvider,
      blockedByEmergencyStop: false,
      blockedByDataPolicy: opts.blockedByDataPolicy,
      ...(opts.outputValidation ? { outputValidation: opts.outputValidation } : {}),
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
  }
}
