import { randomUUID } from 'node:crypto';
import type { LeadId } from '../../domain/lead/lead';
import type { CopilotThreadDetail, CopilotThreadRecord, CopilotThreadStore, CopilotThreadSummary, CopilotThreadTurn, UniversalCopilotActionSuggestion, UniversalCopilotIntent } from '../../ports/copilot-thread-store';
import { InMemoryCopilotThreadStore } from './in-memory-copilot-thread.store';
import type { UniversalCopilotResponse } from './copilot-thread.types';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { WorkflowAutomationService } from '../automation/workflow-automation.service';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import type { NativeCrmService } from '../crm/native-crm.service';
import type { RevenueContinuityService } from '../revenue/revenue-continuity.service';
import type { CommercialDepthService } from '../revenue/commercial-depth.service';
import type { CustomerConsentAndScopeService } from '../governance/customer-consent-and-scope.service';
import { resolveCommercialCopilotQuestion } from './copilot-commercial-resolver';
import { canViewPilotLead } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import type { AiModelGatewayService } from './ai-model-gateway.service';
import type { CommercialIntelligenceAgentsService } from './commercial-intelligence-agents.service';
import { CommercialSemanticLayerService } from './commercial-semantic-layer.service';
import {
  CommercialSkillRunnerService,
  isAdsReportTopic,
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
import { deriveSafeThreadTitle, revalidateHistoricalTurn } from './copilot-thread-continuity.helper';
import { synthesizeGroundedCopilotAnswer } from './copilot-generative-synthesizer';
import type { GovernedRagRetriever } from './governed-rag-retriever';
import type { GovernedRagSource } from '../../ports/governed-rag';

const ALLOWED_KEYS = new Set(['question', 'route', 'entityType', 'entityId', 'profileKey', 'threadId', 'intelligenceMode']);
const ALLOWED_ENTITY_TYPES = new Set(['lead', 'customer', 'conversation', 'workspace']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_THREADS_PER_WORKSPACE = 200;
const MAX_TURNS_PER_THREAD = 20;

export interface UniversalCopilotDeps {
  readonly pilotStore: Pick<PilotLoopStore, 'leads' | 'load'>;
  readonly pilotLoop?: Pick<PilotLoopService, 'get'>;
  readonly nativeCrm?: Pick<NativeCrmService, 'getCustomer' | 'listCustomers'>;
  readonly revenue?: Pick<RevenueContinuityService, 'listOrders' | 'getRevenueIntelligence'>;
  readonly commercialDepth?: Pick<CommercialDepthService, 'listServiceCases'>;
  readonly consentService?: CustomerConsentAndScopeService;
  readonly adsReporting?: import('../../ports/ads-reporting').AdsReportingPageStore;
  readonly leadAccessPolicy: LeadAccessPolicy;
  readonly knowledge: Pick<KnowledgeService, 'search'> & Partial<Pick<KnowledgeService, 'getDocument'>>;
  readonly governedRagRetriever?: Pick<GovernedRagRetriever, 'retrieve'>;
  readonly governedRagSource?: Pick<GovernedRagSource, 'getDocumentAuthorization'>;
  readonly agents: CommercialIntelligenceAgentsService;
  readonly automation?: Pick<WorkflowAutomationService, 'getRules' | 'listActions'>;
  readonly gateway: AiModelGatewayService;
  readonly semanticLayer?: CommercialSemanticLayerService;
  readonly skillRunner?: CommercialSkillRunnerService;
  readonly syntheticWorkspace?: boolean;
  readonly clock?: () => Date;
  readonly threadStore?: CopilotThreadStore;
  readonly coreBrain?: Pick<import('./core-brain.service').CoreBrainService, 'ask'>;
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
  private readonly threads: CopilotThreadStore;

  constructor(private readonly deps: UniversalCopilotDeps) {
    this.threads = deps.threadStore ?? new InMemoryCopilotThreadStore();
    this.clock = deps.clock ?? (() => new Date());
    this.syntheticWorkspace = Boolean(deps.syntheticWorkspace);
    this.semanticLayer = deps.semanticLayer ?? new CommercialSemanticLayerService({
      pilotStore: deps.pilotStore,
      pilotLoop: deps.pilotLoop,
      leadAccessPolicy: deps.leadAccessPolicy,
      knowledge: deps.knowledge,
      automation: deps.automation,
      ...(deps.adsReporting ? { adsReporting: deps.adsReporting } : {}),
      syntheticWorkspace: this.syntheticWorkspace,
      clock: this.clock,
    });
    this.skillRunner = deps.skillRunner ?? new CommercialSkillRunnerService({
      semanticLayer: this.semanticLayer,
      knowledge: deps.knowledge,
      ...(deps.governedRagRetriever ? { governedRagRetriever: deps.governedRagRetriever } : {}),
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

  private toSummary(t: CopilotThreadRecord): CopilotThreadSummary {
    const { ownerRole: _role, turns, ...summary } = t;
    return { ...summary, turnCount: turns.length };
  }

  private validateThreadId(threadId: string): void {
    if (!UUID_RE.test(threadId)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'threadId must be a valid UUID');
    }
  }

  private async resolveOwnedThread(actor: AuthContext, threadId: string): Promise<CopilotThreadRecord> {
    this.validateThreadId(threadId);
    const thread = await this.threads.load(actor, threadId);
    if (!thread || !await this.canReadThreadContext(actor, thread)) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Copilot thread not found');
    }
    return thread;
  }

  private async canReadThreadContext(actor: AuthContext, thread: CopilotThreadRecord): Promise<boolean> {
    if (!this.threads.durable || !thread.entityId) return true;
    if (thread.entityType === 'lead') {
      const lead = await (this.deps.pilotLoop?.get(thread.entityId as LeadId) ?? this.deps.pilotStore.load(thread.entityId));
      return !!lead && lead.lead.workspaceId === actor.workspaceId && canViewPilotLead(actor, lead, this.deps.leadAccessPolicy);
    }
    if (thread.entityType !== 'customer') return thread.entityType === 'workspace';
    if (!this.deps.nativeCrm) return false;
    try {
      await this.deps.nativeCrm.getCustomer(actor, thread.entityId);
      return true;
    } catch (cause) {
      if (cause && typeof cause === 'object' && 'status' in cause && (cause.status === 403 || cause.status === 404)) return false;
      throw cause;
    }
  }

  private newThread(actor: AuthContext, route: string, entityType: string | null, entityId: string | null): CopilotThreadRecord {
    const now = this.clock().toISOString();
    return {
      threadId: randomUUID(), workspaceId: actor.workspaceId, userId: actor.userId, ownerRole: actor.role,
      title: 'Cuộc trò chuyện', route: route.split(/[?#]/)[0], entityType, entityId,
      createdAt: now, updatedAt: now, archived: false, turns: [],
    };
  }

  private async recordTurn(
    actor: AuthContext,
    grantId: string,
    thread: CopilotThreadRecord,
    question: string,
    response: Omit<UniversalCopilotResponse, 'threadId' | 'turnNumber'>,
  ): Promise<UniversalCopilotResponse> {
    if (!await this.canReadThreadContext(actor, thread)) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Copilot thread context not found');
    }
    const turnNumber = (thread.turns.at(-1)?.turnNumber ?? 0) + 1;
    const range = response.intent === 'ads_marketing_summary' ? response.artifact?.dateRange as { from?: string; to?: string } | undefined : undefined;
    const entityRef = response.artifact?.resolvedEntityRef as { entityType: 'customer' | 'lead'; entityId: string } | undefined;
    if (turnNumber === 1 && thread.title === 'Cuộc trò chuyện') {
      thread = { ...thread, title: deriveSafeThreadTitle(question, response.intent) };
    }
    const turn: CopilotThreadTurn = {
      ...(range?.from && range?.to ? { adsDateRange: { from: range.from, to: range.to } } : {}),
      ...(entityRef?.entityType && entityRef?.entityId ? { resolvedEntityRef: entityRef } : {}),
      turnId: randomUUID(), turnNumber, question,
      answer: response.answer,
      intent: response.intent, sufficiencyStatus: response.sufficiencyStatus,
      skillsUsed: response.skillsUsed, traceId: response.trace?.traceId ?? null,
      ...(response.trace ? { trace: response.trace } : {}),
      routeProvider: response.routeProvider,
      citations: response.citations,
      suggestedActions: response.suggestedActions,
      ...(response.artifact ? { artifact: response.artifact } : {}),
      createdAt: this.clock().toISOString(),
    };
    if (!await this.threads.append(actor, grantId, thread, turn)) {
      throw new DurableAgentRuntimeError('VERSION_CONFLICT', 409, 'Copilot thread changed or access expired');
    }
    return { ...response, threadId: thread.threadId, turnNumber };
  }

  private async requireActiveMembershipGrant(auth: AuthContext): Promise<string> {
    const grantId = await this.threads.begin(auth);
    if (!grantId) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Copilot membership is no longer active');
    return grantId;
  }

  async listThreads(actor: AuthContext | null): Promise<readonly CopilotThreadSummary[]> {
    const auth = this.authorizeActor(actor);
    await this.requireActiveMembershipGrant(auth);
    const threads = await this.threads.list(auth);
    const visible = await Promise.all(threads.map(thread => this.canReadThreadContext(auth, thread)));
    return threads.filter((_, index) => visible[index]).map(thread => this.toSummary(thread));
  }

  async getThread(actor: AuthContext | null, threadId: string): Promise<CopilotThreadDetail> {
    const auth = this.authorizeActor(actor);
    await this.requireActiveMembershipGrant(auth);
    const thread = await this.resolveOwnedThread(auth, threadId);
    const revalidationDeps = {
      pilotStore: this.deps.pilotStore,
      leadAccessPolicy: this.deps.leadAccessPolicy,
      nativeCrm: this.deps.nativeCrm,
      knowledge: this.deps.knowledge,
      governedRagSource: this.deps.governedRagSource,
      nowMs: this.clock().getTime(),
    };
    const turns = this.threads.durable
      ? await Promise.all(thread.turns.map(turn => revalidateHistoricalTurn(revalidationDeps, auth, turn)))
      : thread.turns;
    return { ...this.toSummary(thread), turns };
  }

  async archiveThread(actor: AuthContext | null, threadId: string, archived: boolean): Promise<{ archived: boolean }> {
    const auth = this.authorizeActor(actor);
    await this.requireActiveMembershipGrant(auth);
    await this.resolveOwnedThread(auth, threadId);
    if (!await this.threads.archive(auth, threadId, archived)) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Copilot thread not found');
    }
    return { archived };
  }

  async deleteThread(actor: AuthContext | null, threadId: string): Promise<{ deleted: true }> {
    const auth = this.authorizeActor(actor);
    await this.requireActiveMembershipGrant(auth);
    this.validateThreadId(threadId);
    if (!await this.threads.delete(auth, threadId)) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Copilot thread not found');
    }
    return { deleted: true };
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
    const rawMode = obj.intelligenceMode;
    const intelligenceMode = rawMode === 'fast' || rawMode === 'balanced' || rawMode === 'deep' || rawMode === 'research' ? rawMode : undefined;
    if (rawMode !== undefined && !intelligenceMode) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'intelligenceMode must be fast, balanced, deep, or research');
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
    const rawRoute = typeof obj.route === 'string' ? obj.route.trim() : '/';
    const screenAdsScope = rawRoute.startsWith('/ads?');
    if (screenAdsScope && rawRoute.length > 8192) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Ads reporting scope is too long');
    }
    const route = screenAdsScope ? rawRoute : rawRoute.slice(0, 512);
    const routePath = route.split(/[?#]/)[0] || '/';
    const routeQuery = route.includes('?') ? new URLSearchParams(route.split('?')[1]?.split('#')[0] ?? '') : new URLSearchParams();
    const routeDecision = this.deps.gateway.resolveRouteForTask({
      workspaceId: auth.workspaceId,
      taskClass: 'copilot_drafting',
      dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
    });

    const grantId = await this.threads.begin(auth);
    if (!grantId) throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Copilot membership is no longer active');
    const thread = requestedThreadId
      ? await this.resolveOwnedThread(auth, requestedThreadId)
      : this.newThread(auth, route, entityType, entityId);
    if (thread.archived || (entityType !== null && entityType !== thread.entityType) ||
        (entityId !== null && entityId !== thread.entityId)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Start a new thread to change its context');
    }
    const activeEntityType = thread.entityType;
    const activeEntityId = thread.entityId;
    const responseStatus = routeDecision.blockedByDataPolicy ? 'DATA_POLICY_LOCAL_ONLY' as const : 'OK' as const;

    // §13 Gateway Emergency Stop (unified in-memory + DB-persisted, fail-closed) — refuse AI immediately without reading business entities.
    const dbEmergencyPaused = typeof this.deps.gateway.isEmergencyDisabledAsync === 'function'
      ? await this.deps.gateway.isEmergencyDisabledAsync(auth.workspaceId)
      : false;
    if (routeDecision.blockedByEmergencyStop || dbEmergencyPaused) {
      return this.recordTurn(auth, grantId, thread, question, {
        status: 'EMERGENCY_AI_PAUSED',
        answer: 'Trợ lý AI đang tạm dừng theo chính sách Emergency AI Pause của không gian làm việc. Vui lòng liên hệ Quản trị viên để kích hoạt lại trong AI Center.',
        intent: 'abstained_emergency_pause',
        sufficiencyStatus: 'POLICY_VIOLATION',
        skillsUsed: Object.freeze([]),
        citations: Object.freeze([]),
        suggestedActions: Object.freeze([{ label: 'Mở quản trị AI Gateway', route: '/ai-center', actionType: 'navigate' as const }]),
        routeProvider: 'deterministic_local',
        blockedByEmergencyStop: true,
        blockedByDataPolicy: false,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    // I-09: Enforce viewer customer-level restriction (403) and entity access (404) BEFORE invoking CoreBrain or entity memory!
    if (activeEntityType === 'customer' && activeEntityId && auth.role === 'viewer') {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Viewer cannot query customer-level Copilot intelligence');
    }
    if (activeEntityId && !(await this.canReadThreadContext(auth, thread))) {
      throw new DurableAgentRuntimeError('NOT_FOUND', 404, 'Copilot thread context not found');
    }

    // Prompt injection gate before touching business context.
    const preCheck = evaluateEvidenceSufficiency({
      rawQuery: question, candidates: [], expectedSynthetic: this.syntheticWorkspace, nowMs: this.clock().getTime(),
    });
    if (preCheck.status === 'POLICY_VIOLATION') {
      return this.recordTurn(auth, grantId, thread, question, {
        status: responseStatus,
        answer: 'Yêu cầu chứa chỉ thị vượt phạm vi an toàn hoặc cố gắng trích xuất/tự động thực thi trái phép. Trợ lý AI từ chối xử lý để bảo vệ dữ liệu và chính sách I-03/I-09.',
        intent: 'abstained_policy_violation',
        sufficiencyStatus: 'POLICY_VIOLATION',
        skillsUsed: Object.freeze([]),
        citations: Object.freeze([]),
        suggestedActions: Object.freeze([]),
        routeProvider: 'deterministic_local',
        blockedByEmergencyStop: false,
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    const folded = foldVietnameseText(question);
    // GR-A01 / BG-32 / BD-J65 & Ultimate AI Core Priority 1: Route via shared governed CoreBrainService.
    if (this.deps.coreBrain) {
      const { tryExecuteViaSharedCoreBrain } = await import('./universal-copilot-brain.router');
      const reasoningPolicy = typeof this.deps.gateway.checkExecutionPolicy === 'function'
        ? await this.deps.gateway.checkExecutionPolicy({
            actor: auth,
            taskClass: 'complex_reasoning',
            dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
          })
        : {
            allowed: !routeDecision.blockedByEmergencyStop && !routeDecision.blockedByDataPolicy && !routeDecision.blockedByCircuitBreaker && routeDecision.selectedProvider !== 'deterministic_local',
            selectedProvider: routeDecision.selectedProvider,
          };
      const llmCentricActive = reasoningPolicy.allowed && reasoningPolicy.selectedProvider !== 'deterministic_local';
      const priorTurns = thread.turns.slice(-4).map((t) => ({
        question: t.question,
        answer: t.answer,
      }));
      const brainAttempt = await tryExecuteViaSharedCoreBrain({
        auth, question, coreBrain: this.deps.coreBrain,
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        llmCentricActive,
        activeEntityType, activeEntityId,
        activeEntityAuthorized: Boolean(activeEntityId),
        surfaceRoute: routePath,
        priorTurns,
        ...(intelligenceMode ? { intelligenceMode } : {}),
      });
      if (brainAttempt.handled && brainAttempt.answer) {
        return this.recordTurn(auth, grantId, thread, question, {
          status: responseStatus, answer: brainAttempt.answer, intent: brainAttempt.intent ?? 'knowledge_policy',
          sufficiencyStatus: 'SUFFICIENT_APPROVED', skillsUsed: Object.freeze(['knowledge_draft_reply']),
          artifact: Object.freeze({
            coreBrainRunId: brainAttempt.runId ?? null,
            toolsInvoked: brainAttempt.toolsInvoked ?? [],
            ...(brainAttempt.contextSummary ? { contextSummary: brainAttempt.contextSummary } : {}),
          }),
          citations: Object.freeze([...(brainAttempt.citations ?? [])]),
          suggestedActions: Object.freeze([...(brainAttempt.suggestedActions ?? [])]),
          routeProvider: brainAttempt.routeProvider ?? 'core_brain',
          ...(brainAttempt.outputValidation ? { outputValidation: brainAttempt.outputValidation } : {}),
          blockedByEmergencyStop: false,
          blockedByDataPolicy: routeDecision.blockedByDataPolicy, autoSendForbidden: true as const, commercialStateMutated: false as const,
        });
      }
    }

    // Server-side entity authorization for focused Lead entity (I-09: never trust frontend entityId).
    if (activeEntityType === 'lead' && activeEntityId) {
      const skillRes = await this.skillRunner.executeSkill(auth, 'lead_qualify', { leadId: activeEntityId });
      return this.fromSkill(auth, grantId, thread, question, skillRes, {
        status: responseStatus, intent: 'lead_summary',
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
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
      return this.fromSkill(auth, grantId, thread, question, skillRes, {
        status: responseStatus, intent: 'customer_summary',
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        suggestedActions: [
          { label: 'Mở Khách hàng 360', route: '/customers', actionType: 'navigate' },
          { label: 'Chạy Agent Phân tích Khách hàng', route: '/ai-center', actionType: 'run_agent', agentId: 'AG-04_CUSTOMER_INTELLIGENCE' },
        ],
      });
    }

    // 1b. Multi-domain Authoritative Commercial Resolver (NL entity lookup, multi-turn anaphora, Revenue/Payment, Service/Consent, I-09)
    const priorEntity = [...thread.turns].reverse().find((t) => t.resolvedEntityRef)?.resolvedEntityRef ?? null;
    const commercialResolved = await resolveCommercialCopilotQuestion(
      {
        pilotStore: this.deps.pilotStore,
        leadAccessPolicy: this.deps.leadAccessPolicy,
        nativeCrm: this.deps.nativeCrm,
        revenue: this.deps.revenue,
        commercialDepth: this.deps.commercialDepth,
        consentService: this.deps.consentService,
        knowledge: this.deps.knowledge,
        ...(this.deps.governedRagRetriever ? { governedRagRetriever: this.deps.governedRagRetriever } : {}),
        syntheticWorkspace: this.syntheticWorkspace,
      },
      auth,
      question,
      priorEntity,
    );
    if (commercialResolved.handled && commercialResolved.answer) {
      const cites = Object.freeze([...(commercialResolved.citations ?? [])]);
      const baseArtifact = commercialResolved.resolvedEntity
        ? { resolvedEntityRef: { entityType: commercialResolved.resolvedEntity.entityType, entityId: commercialResolved.resolvedEntity.entityId } }
        : undefined;
      const synth = await synthesizeGroundedCopilotAnswer({
        gateway: this.deps.gateway, auth, dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
        question, deterministicAnswer: commercialResolved.answer, citations: cites, artifact: baseArtifact,
        sufficiencyStatus: commercialResolved.sufficiencyStatus ?? 'SUFFICIENT_APPROVED', blockedByEmergencyStop: false,
      });
      return this.recordTurn(auth, grantId, thread, question, {
        status: responseStatus,
        answer: synth.answer,
        intent: commercialResolved.intent ?? 'knowledge_policy',
        sufficiencyStatus: commercialResolved.sufficiencyStatus ?? 'SUFFICIENT_APPROVED',
        skillsUsed: Object.freeze(['knowledge_draft_reply']),
        ...(baseArtifact ? { artifact: Object.freeze({ ...baseArtifact, ...(synth.modelId ? { modelSynthesis: { modelId: synth.modelId, latencyMs: synth.latencyMs } } : {}) }) } : {}),
        citations: cites,
        suggestedActions: Object.freeze([...(commercialResolved.suggestedActions ?? [])]),
        routeProvider: synth.routeProvider,
        ...(synth.outputValidation ? { outputValidation: synth.outputValidation } : {}),
        blockedByEmergencyStop: false,
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    const adsContext = routePath === '/ads' || thread.turns.at(-1)?.intent === 'ads_marketing_summary';
    const adsFollowup = /\b(chi\s+phi|luot\s+nhap|clicks?|ctr|impressions?|hien\s+thi|meta|tiktok|google|chien\s+dich|so\s+sanh)\b/.test(folded)
      && !/\b(khoa|hoc|jlpt|kaiwa|san pham)\b/.test(folded);
    if (isAdsReportTopic(question) || (adsContext && adsFollowup)) {
      const previousRange = adsContext && !screenAdsScope ? thread.turns.at(-1)?.adsDateRange : undefined;
      const mentionedProviders = [
        /\bmeta\b|\bfacebook\b/.test(folded) ? 'meta-ads' : null,
        /\btiktok\b/.test(folded) ? 'tiktok-ads' : null,
        /\bgoogle\b/.test(folded) ? 'google-ads' : null,
      ].filter((p): p is 'meta-ads' | 'tiktok-ads' | 'google-ads' => p !== null);
      const singleProvider = mentionedProviders.length === 1 ? mentionedProviders[0] : undefined;
      const skillRes = await this.skillRunner.executeSkill(auth, 'report_explain', {
        ...previousRange,
        ...(!screenAdsScope && singleProvider ? { provider: singleProvider } : {}),
        ...(screenAdsScope ? { screenAdsScope: true } : {}),
        ...(routeQuery.has('provider') ? { provider: routeQuery.get('provider') } : {}),
        ...(routeQuery.get('advertiserScope') ? { advertiserScope: routeQuery.get('advertiserScope') } : {}),
        ...(routeQuery.get('campaignSearch') ? { campaignSearch: routeQuery.get('campaignSearch') } : {}),
        ...(routeQuery.has('periodStart') ? { from: routeQuery.get('periodStart') } : {}),
        ...(routeQuery.has('periodEnd') ? { to: routeQuery.get('periodEnd') } : {}),
        topic: question,
        surfaceRoute: '/ads',
      });
      return this.fromSkill(auth, grantId, thread, question, skillRes, {
        status: responseStatus, intent: 'ads_marketing_summary',
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        suggestedActions: [
          { label: 'Mở Quảng cáo & Chiến dịch', route: '/ads', actionType: 'navigate' },
          { label: 'Kiểm tra kết nối nền tảng', route: '/integrations', actionType: 'navigate' },
        ],
      });
    }

    // 2. Manager exceptions / operational health brief.
    if (/(ngoai\s+le|sla|qua\s+han\s+doi\s+ngu|van\s+hanh|manager|kill\s*switch|automation)/i.test(folded) && (auth.role === 'admin' || auth.role === 'manager')) {
      const skillRes = await this.skillRunner.executeSkill(auth, 'report_explain', { topic: question });
      return this.fromSkill(auth, grantId, thread, question, skillRes, {
        status: responseStatus, intent: 'manager_exceptions',
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        suggestedActions: [
          { label: 'Mở Trung tâm Vận hành', route: '/operations', actionType: 'navigate' },
          { label: 'Xem Hộp thư duyệt đề xuất AI', route: '/ai-center', actionType: 'review_proposals' },
        ],
      });
    }

    // 3. Daily priorities / Lead follow-up (avoid hijacking policy-precedence questions containing "ưu tiên quy tắc").
    const isPolicyPrecedenceQuestion = /uu\s+tien\s+(quy\s+tac|chinh\s+sach|nguyen\s+tac)/i.test(folded);
    if ((!isPolicyPrecedenceQuestion && /(hom\s+nay|nen\s+lam\s+gi|uu\s+tien|lead\s+nao|can\s+theo\s+doi|cong\s+viec\s+qua\s+han|daily|my\s+work)/i.test(folded)) || route.startsWith('/tasks')) {
      if (auth.role === 'viewer') {
        const pipeRes = await this.skillRunner.executeSkill(auth, 'report_explain', { topic: 'pipeline' });
        return this.fromSkill(auth, grantId, thread, question, pipeRes, {
          status: responseStatus, intent: 'daily_priorities',
          blockedByDataPolicy: routeDecision.blockedByDataPolicy,
          suggestedActions: [{ label: 'Xem Báo cáo', route: '/reports', actionType: 'navigate' }],
        });
      }
      const skillRes = await this.skillRunner.executeSkill(auth, 'workitem_prioritize', { limit: 5 });
      return this.fromSkill(auth, grantId, thread, question, skillRes, {
        status: responseStatus,
        intent: /(lead\s+nao|theo\s+doi)/i.test(folded) ? 'lead_followup' : 'daily_priorities',
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        suggestedActions: [
          { label: 'Mở Trung tâm Công việc (Tasks)', route: '/tasks', actionType: 'navigate' },
          { label: 'Chạy Sales Daily Brief (Đề xuất WorkItem)', route: '/ai-center', actionType: 'run_agent', agentId: 'AG-06_SALES_FOLLOWUP_AGENT' },
        ],
      });
    }

    // 5. Knowledge-grounded Q&A via Executable Skill Runner + Governed RAG + Evidence Gate + Output Validator.
    if (auth.role === 'viewer') {
      if (this.deps.governedRagRetriever) {
        const rag = await this.deps.governedRagRetriever.retrieve(auth, { query: question, limit: 3 }).catch(() => null);
        if (rag && rag.status === 'GROUNDED' && rag.citations.length > 0) {
          const baseAns = `Thông tin tra cứu chỉ-đọc từ Kho tri thức đã phê duyệt (${rag.citations[0].title}): ${rag.citations[0].excerpt.slice(0, 320)}`;
          const cites = Object.freeze(rag.citations.slice(0, 2).map((c) => ({
            sourceId: c.documentId, title: c.title, excerpt: c.excerpt.slice(0, 220), href: '/knowledge',
          })));
          const synth = await synthesizeGroundedCopilotAnswer({
            gateway: this.deps.gateway, auth, dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
            question, deterministicAnswer: baseAns, citations: cites,
            sufficiencyStatus: 'SUFFICIENT_APPROVED', blockedByEmergencyStop: false,
          });
          return this.recordTurn(auth, grantId, thread, question, {
            status: responseStatus,
            answer: synth.answer,
            intent: 'knowledge_policy',
            sufficiencyStatus: 'SUFFICIENT_APPROVED',
            skillsUsed: Object.freeze([]),
            artifact: Object.freeze({ retrievalMode: rag.retrievalMode, rerankerUsed: rag.rerankerUsed }),
            citations: cites,
            suggestedActions: Object.freeze([{ label: 'Mở Kho tri thức', route: '/knowledge', actionType: 'navigate' as const }]),
            routeProvider: synth.routeProvider,
            ...(synth.outputValidation ? { outputValidation: synth.outputValidation } : {}),
            blockedByEmergencyStop: false,
            blockedByDataPolicy: routeDecision.blockedByDataPolicy,
            autoSendForbidden: true as const,
            commercialStateMutated: false as const,
          });
        }
        if (rag && rag.abstentionReason === 'CONFLICTING_VERSIONS_UNRESOLVED') {
          return this.recordTurn(auth, grantId, thread, question, {
            status: responseStatus,
            answer: 'Phát hiện tài liệu xung đột chưa được phê duyệt nhất quán — tạm dừng trả lời để tránh thông tin sai lệch (UNKNOWN).',
            intent: 'abstained_insufficient_evidence',
            sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
            skillsUsed: Object.freeze([]),
            citations: Object.freeze([]),
            suggestedActions: Object.freeze([{ label: 'Mở Kho tri thức', route: '/knowledge', actionType: 'navigate' as const }]),
            routeProvider: 'deterministic_local',
            blockedByEmergencyStop: false,
            blockedByDataPolicy: routeDecision.blockedByDataPolicy,
            autoSendForbidden: true as const,
            commercialStateMutated: false as const,
          });
        }
      }
      const kbHits = await this.deps.knowledge.search(auth, { query: question, limit: 3, isSynthetic: this.syntheticWorkspace }).catch(() => ({ hits: [] }));
      const hasHits = kbHits.hits.length > 0;
      return this.recordTurn(auth, grantId, thread, question, {
        status: responseStatus,
        answer: hasHits
          ? `Thông tin tra cứu chỉ-đọc từ Kho tri thức đã phê duyệt (${kbHits.hits[0].title}): ${kbHits.hits[0].snippet}`
          : 'Không tìm thấy tài liệu đã phê duyệt phù hợp trong phạm vi chỉ-đọc của bạn (chưa đủ dữ liệu — UNKNOWN).',
        intent: hasHits ? 'knowledge_policy' : 'abstained_insufficient_evidence',
        sufficiencyStatus: hasHits ? 'SUFFICIENT_APPROVED' : 'INSUFFICIENT_EVIDENCE',
        skillsUsed: Object.freeze([]),
        citations: Object.freeze(kbHits.hits.slice(0, 2).map((h) => ({
          sourceId: h.documentId, title: h.title, excerpt: h.snippet.slice(0, 220), href: '/knowledge',
        }))),
        suggestedActions: Object.freeze([{ label: 'Mở Kho tri thức', route: '/knowledge', actionType: 'navigate' as const }]),
        routeProvider: 'deterministic_local',
        blockedByEmergencyStop: false,
        blockedByDataPolicy: routeDecision.blockedByDataPolicy,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }
    const kbSkill = await this.skillRunner.executeSkill(auth, 'knowledge_draft_reply', { query: question });
    const outputValidation = kbSkill.artifact.outputValidation as OutputValidationResult | undefined;
    const kbIntent: UniversalCopilotIntent = kbSkill.status === 'executed'
      ? 'knowledge_policy'
      : kbSkill.sufficiencyStatus === 'POLICY_VIOLATION'
        ? 'abstained_policy_violation'
        : 'abstained_insufficient_evidence';
    return this.fromSkill(auth, grantId, thread, question, kbSkill, {
      status: responseStatus, intent: kbIntent,
      blockedByDataPolicy: routeDecision.blockedByDataPolicy,
      outputValidation,
      suggestedActions: [{ label: 'Mở Kho tri thức', route: '/knowledge', actionType: 'navigate' }],
    });
  }

  private async fromSkill(
    auth: AuthContext,
    grantId: string,
    thread: CopilotThreadRecord,
    question: string,
    skillRes: CommercialSkillExecutionResult,
    opts: {
      readonly status: 'OK' | 'DATA_POLICY_LOCAL_ONLY';
      readonly intent: UniversalCopilotIntent;
      readonly blockedByDataPolicy: boolean;
      readonly suggestedActions: readonly UniversalCopilotActionSuggestion[];
      readonly outputValidation?: OutputValidationResult;
    },
  ): Promise<UniversalCopilotResponse> {
    const synth = await synthesizeGroundedCopilotAnswer({
      gateway: this.deps.gateway, auth, dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
      question, deterministicAnswer: skillRes.summary, citations: skillRes.citations, artifact: skillRes.artifact,
      sufficiencyStatus: skillRes.sufficiencyStatus, blockedByEmergencyStop: false,
    });
    return this.recordTurn(auth, grantId, thread, question, {
      status: opts.status,
      answer: synth.answer,
      intent: opts.intent,
      sufficiencyStatus: skillRes.sufficiencyStatus,
      skillsUsed: Object.freeze([skillRes.trace.skillId]),
      trace: skillRes.trace,
      artifact: skillRes.artifact,
      citations: skillRes.citations,
      suggestedActions: Object.freeze([...opts.suggestedActions]),
      routeProvider: synth.routeProvider,
      blockedByEmergencyStop: false,
      blockedByDataPolicy: opts.blockedByDataPolicy,
      ...(synth.outputValidation ?? opts.outputValidation ? { outputValidation: synth.outputValidation ?? opts.outputValidation } : {}),
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
  }
}
