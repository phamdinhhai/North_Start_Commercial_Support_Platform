import type { LeadId } from '../../domain/lead/lead';
import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import type { WorkflowAutomationService } from '../automation/workflow-automation.service';
import { canViewPilotLead } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import type { CommercialIntelligenceAgentsService } from './commercial-intelligence-agents.service';
import type { AiModelGatewayService } from './ai-model-gateway.service';
import {
  evaluateEvidenceSufficiency,
  foldVietnameseText,
  type EvidenceSufficiencyStatus,
} from './evidence-sufficiency-gate';
import type { CommercialSkillId } from './commercial-skill-registry';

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

export interface UniversalCopilotResponse {
  readonly answer: string;
  readonly intent:
    | 'daily_priorities'
    | 'lead_followup'
    | 'manager_exceptions'
    | 'customer_summary'
    | 'knowledge_policy'
    | 'ads_marketing_summary'
    | 'abstained_policy_violation'
    | 'abstained_insufficient_evidence';
  readonly sufficiencyStatus: EvidenceSufficiencyStatus;
  readonly skillsUsed: readonly CommercialSkillId[];
  readonly citations: readonly UniversalCopilotCitation[];
  readonly suggestedActions: readonly UniversalCopilotActionSuggestion[];
  readonly routeProvider: string;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

const ALLOWED_KEYS = new Set(['question', 'route', 'entityType', 'entityId', 'profileKey']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface UniversalCopilotDeps {
  readonly pilotStore: Pick<PilotLoopStore, 'leads' | 'load'>;
  readonly pilotLoop?: Pick<PilotLoopService, 'get'>;
  readonly leadAccessPolicy: LeadAccessPolicy;
  readonly knowledge: Pick<KnowledgeService, 'search'>;
  readonly agents: CommercialIntelligenceAgentsService;
  readonly automation?: Pick<WorkflowAutomationService, 'getRules' | 'listActions'>;
  readonly gateway: AiModelGatewayService;
  readonly syntheticWorkspace?: boolean;
  readonly clock?: () => Date;
}

/**
 * §31–§34 Universal Context-Aware Commercial Copilot.
 *
 * Understands current workspace, user role, active route, and selected entity.
 * Strictly read-only & evidence-grounded: invokes authorized internal queries + Evidence Sufficiency Gate,
 * never mutates commercial state or sends external messages.
 */
export class UniversalCopilotService {
  private readonly clock: () => Date;
  private readonly syntheticWorkspace: boolean;

  constructor(private readonly deps: UniversalCopilotDeps) {
    this.clock = deps.clock ?? (() => new Date());
    this.syntheticWorkspace = Boolean(deps.syntheticWorkspace);
  }

  async ask(actor: AuthContext | null, body: unknown): Promise<UniversalCopilotResponse> {
    if (!actor || !actor.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Demo actor cannot invoke Universal Copilot');
    }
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
    const entityId = typeof obj.entityId === 'string' && UUID_RE.test(obj.entityId.trim()) ? obj.entityId.trim() : null;
    const entityType = typeof obj.entityType === 'string' ? obj.entityType.trim() : null;
    const route = typeof obj.route === 'string' ? obj.route.trim().slice(0, 128) : '/';
    const folded = foldVietnameseText(question);
    const routeDecision = this.deps.gateway.resolveRouteForTask({
      workspaceId: actor.workspaceId,
      taskClass: 'copilot_drafting',
      dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
    });

    // Gate prompt injection immediately before touching any business context.
    const preCheck = evaluateEvidenceSufficiency({
      rawQuery: question,
      candidates: [],
      expectedSynthetic: this.syntheticWorkspace,
      nowMs: this.clock().getTime(),
    });
    if (preCheck.status === 'POLICY_VIOLATION') {
      return Object.freeze({
        answer: 'Yêu cầu chứa chỉ thị vượt phạm vi an toàn hoặc cố gắng trích xuất/tự động thực thi trái phép. Trợ lý AI từ chối xử lý để bảo vệ dữ liệu và chính sách I-03/I-09.',
        intent: 'abstained_policy_violation',
        sufficiencyStatus: 'POLICY_VIOLATION',
        skillsUsed: Object.freeze([]),
        citations: Object.freeze([]),
        suggestedActions: Object.freeze([]),
        routeProvider: routeDecision.selectedProvider,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    // 1. Customer 360 summary when customer entity is focused or explicitly asked.
    if ((entityType === 'customer' && entityId) || (/tom\s+tat\s+khach|khach\s+hang\s+nay|customer\s+360/i.test(folded) && entityId)) {
      if (actor.role === 'viewer') {
        throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Viewer cannot query customer-level Copilot intelligence');
      }
      const intel = await this.deps.agents.generateCustomerIntelligence(actor, { customerId: entityId! });
      return Object.freeze({
        answer: intel.summary,
        intent: 'customer_summary',
        sufficiencyStatus: 'SUFFICIENT_APPROVED',
        skillsUsed: Object.freeze(['customer_context_assemble', 'deal_analyze'] as const),
        citations: Object.freeze([
          {
            sourceId: `customer:${intel.customerId}`,
            title: `Khách hàng 360: ${intel.customerDisplayName}`,
            excerpt: `Đơn hàng: ${intel.ordersCount} · Báo giá đã chấp thuận: ${intel.acceptedQuotesCount} · Lead liên kết: ${intel.linkedLeadsCount}`,
            href: `/customers`,
          },
        ]),
        suggestedActions: Object.freeze([
          { label: 'Mở Khách hàng 360', route: '/customers', actionType: 'navigate' as const },
          { label: 'Chạy Agent Phân tích Khách hàng', route: '/ai-center', actionType: 'run_agent' as const, agentId: 'AG-04_CUSTOMER_INTELLIGENCE' },
        ]),
        routeProvider: routeDecision.selectedProvider,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    // 2. Manager exceptions / operational health brief.
    if (/(ngoai\s+le|sla|qua\s+han\s+doi\s+ngu|van\s+hanh|manager|kill\s*switch|automation)/i.test(folded) && (actor.role === 'admin' || actor.role === 'manager')) {
      const brief = await this.deps.agents.generateManagerOpsBrief(actor);
      return Object.freeze({
        answer: brief.summary,
        intent: 'manager_exceptions',
        sufficiencyStatus: 'SUFFICIENT_APPROVED',
        skillsUsed: Object.freeze(['report_explain', 'data_quality_inspect'] as const),
        citations: Object.freeze([
          {
            sourceId: `ops:manager-brief:${actor.workspaceId}`,
            title: 'Bản tin Vận hành Quản lý (Manager Ops)',
            excerpt: `Hành động chờ xử lý: ${brief.metrics.openGovernedActionsCount} · Tài liệu KB chờ duyệt: ${brief.metrics.kbDraftPendingCount}`,
            href: '/operations',
          },
        ]),
        suggestedActions: Object.freeze([
          { label: 'Mở Trung tâm Vận hành', route: '/operations', actionType: 'navigate' as const },
          { label: 'Xem Hộp thư duyệt đề xuất AI', route: '/ai-center', actionType: 'review_proposals' as const },
        ]),
        routeProvider: routeDecision.selectedProvider,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    // 3. Daily priorities / Lead follow-up ("Hôm nay tôi nên làm gì?", "Lead nào cần theo dõi?")
    if (/(hom\s+nay|nen\s+lam\s+gi|uu\s+tien|lead\s+nao|can\s+theo\s+doi|cong\s+viec\s+qua\s+han|daily|my\s+work)/i.test(folded) || route.startsWith('/tasks')) {
      if (actor.role === 'viewer') {
        return Object.freeze({
          answer: 'Vai trò Người xem (Viewer) chỉ có quyền đọc báo cáo tổng hợp và không có hàng đợi công việc Sales cá nhân.',
          intent: 'daily_priorities',
          sufficiencyStatus: 'SUFFICIENT_APPROVED',
          skillsUsed: Object.freeze(['report_explain'] as const),
          citations: Object.freeze([]),
          suggestedActions: Object.freeze([{ label: 'Xem Báo cáo', route: '/reports', actionType: 'navigate' as const }]),
          routeProvider: routeDecision.selectedProvider,
          autoSendForbidden: true as const,
          commercialStateMutated: false as const,
        });
      }
      const nowIso = this.clock().toISOString();
      const page = await this.deps.pilotStore.leads({
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        actorRole: actor.role,
        classification: this.syntheticWorkspace ? 'synthetic' : 'all',
        limit: 25,
      });
      const urgent: Array<{ id: string; name: string; status: string; overdue: number }> = [];
      for (const item of page.items) {
        const state = this.deps.pilotLoop ? await this.deps.pilotLoop.get(item.leadId as LeadId) : await this.deps.pilotStore.load(item.leadId);
        if (!state || !canViewPilotLead(actor, state, this.deps.leadAccessPolicy)) continue;
        if (state.lead.status === 'Won' || state.lead.status === 'Lost') continue;
        const overdue = state.workItems.filter(
          (w) => w.responsibleParty === 'internal' && (w.status === 'open' || w.status === 'accepted') && w.dueAt !== undefined && w.dueAt < nowIso,
        ).length;
        const openInternal = state.workItems.filter((w) => w.responsibleParty === 'internal' && ['open', 'accepted', 'proposed'].includes(w.status)).length;
        if (overdue > 0 || openInternal === 0) {
          urgent.push({ id: state.lead.id, name: state.lead.displayName, status: state.lead.status, overdue });
        }
        if (urgent.length >= 5) break;
      }
      const answer = urgent.length > 0
        ? `Trong phạm vi quyền của bạn, có ${urgent.length} Lead ưu tiên hôm nay: ${urgent.map((u) => `${u.name} (${u.overdue > 0 ? `${u.overdue} việc quá hạn` : 'chưa có việc theo dõi mở'})`).join('; ')}. Bạn có thể chạy Sales Daily Brief để phát hành đề xuất WorkItem chờ duyệt.`
        : `Tuyệt vời — hiện không có Lead nào trong phạm vi quyền của bạn bị quá hạn hoặc bỏ trống công việc theo dõi nội bộ.`;
      return Object.freeze({
        answer,
        intent: /(lead\s+nao|theo\s+doi)/i.test(folded) ? 'lead_followup' : 'daily_priorities',
        sufficiencyStatus: 'SUFFICIENT_APPROVED',
        skillsUsed: Object.freeze(['workitem_prioritize', 'followup_plan'] as const),
        citations: Object.freeze(
          urgent.map((u) => ({
            sourceId: `lead:${u.id}`,
            title: `Lead: ${u.name}`,
            excerpt: `Trạng thái ${u.status} · ${u.overdue > 0 ? `${u.overdue} việc quá hạn` : 'Chưa có việc theo dõi nội bộ'}`,
            href: `/leads/${u.id}`,
          })),
        ),
        suggestedActions: Object.freeze([
          { label: 'Mở Trung tâm Công việc (Tasks)', route: '/tasks', actionType: 'navigate' as const },
          { label: 'Chạy Sales Daily Brief (Đề xuất WorkItem)', route: '/ai-center', actionType: 'run_agent' as const, agentId: 'AG-06_SALES_FOLLOWUP_AGENT' },
        ]),
        routeProvider: routeDecision.selectedProvider,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    // 4. Ads / Marketing comparison guidance.
    if (/(chien\s+dich|quang\s+cao|meta\s+ads|tiktok\s+ads|google\s+ads|chi\s+phi|roas|cpl|ads)/i.test(folded)) {
      return Object.freeze({
        answer: 'Báo cáo hiệu suất quảng cáo Meta Ads, TikTok Ads và Google Ads được tổng hợp theo từng tài khoản và khung thời gian thực tế tại màn hình Quảng cáo & Chiến dịch (chỉ đọc, không tự chỉnh ngân sách hay trạng thái chiến dịch).',
        intent: 'ads_marketing_summary',
        sufficiencyStatus: 'SUFFICIENT_APPROVED',
        skillsUsed: Object.freeze(['report_explain'] as const),
        citations: Object.freeze([
          {
            sourceId: 'surface:ads-reporting',
            title: 'Quảng cáo & Chiến dịch (Ads Intelligence)',
            excerpt: 'Dữ liệu chỉ đọc đồng bộ từ các tài khoản quảng cáo đã kích hoạt (bảo toàn chiến dịch 0 chi tiêu và chỉ số null trung thực).',
            href: '/ads',
          },
        ]),
        suggestedActions: Object.freeze([
          { label: 'Mở Quảng cáo & Chiến dịch', route: '/ads', actionType: 'navigate' as const },
          { label: 'Kiểm tra kết nối nền tảng', route: '/integrations', actionType: 'navigate' as const },
        ]),
        routeProvider: routeDecision.selectedProvider,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    // 5. Knowledge-grounded Q&A through the §21 Evidence Sufficiency Gate.
    const search = await this.deps.knowledge.search(actor, {
      query: question.slice(0, 256),
      isSynthetic: this.syntheticWorkspace,
      limit: 4,
    }).catch(() => ({ hits: [] }));

    const gate = evaluateEvidenceSufficiency({
      rawQuery: question,
      candidates: search.hits.map((h) => ({
        documentId: h.documentId,
        revisionNumber: h.revisionNumber,
        title: h.title,
        snippet: h.snippet,
        matchedTerms: h.matchedTerms,
        isSynthetic: h.isSynthetic,
      })),
      expectedSynthetic: this.syntheticWorkspace,
      nowMs: this.clock().getTime(),
    });

    if (gate.status !== 'SUFFICIENT_APPROVED' || gate.accepted.length === 0) {
      return Object.freeze({
        answer: `Chưa đủ tài liệu đã phê duyệt trong Kho tri thức để trả lời chắc chắn câu hỏi này (trạng thái căn cứ: ${gate.status}). Không tự suy diễn chính sách hay báo giá — vui lòng bổ sung tài liệu vào Kho tri thức hoặc chuyển Quản lý xác nhận.`,
        intent: 'abstained_insufficient_evidence',
        sufficiencyStatus: gate.status,
        skillsUsed: Object.freeze(['knowledge_draft_reply'] as const),
        citations: Object.freeze([]),
        suggestedActions: Object.freeze([
          { label: 'Mở Kho tri thức', route: '/knowledge', actionType: 'navigate' as const },
        ]),
        routeProvider: routeDecision.selectedProvider,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    const citations = gate.accepted.map((doc) => ({
      sourceId: `kb:${doc.documentId}:r${doc.revisionNumber}`,
      title: doc.title,
      excerpt: doc.snippet.slice(0, 240),
      href: `/knowledge`,
    }));

    return Object.freeze({
      answer: `Căn cứ tài liệu đã phê duyệt trong Kho tri thức:\n` + citations.map((c, i) => `[${i + 1}] ${c.title}: ${c.excerpt}`).join('\n'),
      intent: 'knowledge_policy',
      sufficiencyStatus: 'SUFFICIENT_APPROVED',
      skillsUsed: Object.freeze(['knowledge_draft_reply', 'product_match'] as const),
      citations: Object.freeze(citations),
      suggestedActions: Object.freeze([
        { label: 'Mở Kho tri thức', route: '/knowledge', actionType: 'navigate' as const },
      ]),
      routeProvider: routeDecision.selectedProvider,
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
  }
}
