import type { LeadId } from '../../domain/lead/lead';
import type { AuthContext } from '../../ports/auth';
import {
  CommercialToolError,
  type CommercialToolDescriptor,
  type CommercialToolRegistry,
} from '../../ports/commercial-tool-registry';
import { KnowledgeError } from '../../ports/knowledge';
import type { NativeCrmService } from '../crm/native-crm.service';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import { requirePilotLeadAccess } from '../pilot/lead-access';
import type { RevenueContinuityService } from '../revenue/revenue-continuity.service';
import type { WorkflowAutomationService } from '../automation/workflow-automation.service';
import {
  CommercialToolRegistryService,
  assertToolUuid,
  createCommercialToolDescriptor,
} from './commercial-tool-registry.service';
import type {
  AgentActionRecommendation,
  CommercialIntelligenceDeps,
  CurrencyAmountSummary,
  CustomerIntelligenceResult,
  KnowledgeStewardBriefResult,
  ManagerOpsBriefResult,
} from './commercial-intelligence-agents.types';

export type {
  AgentActionRecommendation,
  CommercialIntelligenceDeps,
  CurrencyAmountSummary,
  CustomerIntelligenceResult,
  KnowledgeStewardBriefResult,
  ManagerOpsBriefResult,
} from './commercial-intelligence-agents.types';

const EXPIRING_SOON_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * H1 Commercial Intelligence Agents Service (`AIP-04` Tool Registry + `AG-03/04/05/08/09` vertical slices).
 * Strictly I-03 draft-only / read-only proposals over existing authoritative services.
 */
export class CommercialIntelligenceAgentsService {
  readonly toolRegistry: CommercialToolRegistry;
  private readonly clock: () => Date;

  constructor(private readonly deps: CommercialIntelligenceDeps) {
    this.clock = deps.clock ?? (() => new Date());
    const synthetic = Boolean(deps.syntheticWorkspace);

    this.toolRegistry = new CommercialToolRegistryService(
      [
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'crm.read_lead_context',
            version: '1.0',
            effectClass: 'R0_READ',
            allowedRoles: ['admin', 'manager', 'sales'],
            description: 'Read authorized Lead status, work items, and handoff context (I-09)',
          }),
          allowedInputKeys: new Set(['leadId']),
          execute: async (actor, input) => {
            const leadId = assertToolUuid(input.leadId, 'leadId');
            const state = await deps.pilotLoop.get(leadId as LeadId);
            requirePilotLeadAccess(actor, state, deps.leadAccessPolicy);
            const leadState = state!;
            return {
              data: {
                leadId: leadState.lead.id,
                displayName: leadState.lead.displayName,
                status: leadState.lead.status,
                ownerUserId: leadState.ownerUserId ?? null,
                workItemsCount: leadState.workItems.length,
              },
              provenance: { sourceService: 'PilotLoopService', dataClassification: synthetic ? 'synthetic' : 'real', authoritative: true, completeness: 'UNKNOWN' },
            };
          },
        },
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'crm.read_customer_360',
            version: '1.0',
            effectClass: 'R0_READ',
            allowedRoles: ['admin', 'manager', 'sales'],
            description: 'Read Customer 360 profile, linked leads, W1 itemized orders, and versioned quotes',
          }),
          allowedInputKeys: new Set(['customerId']),
          execute: async (actor, input) => {
            const customerId = assertToolUuid(input.customerId, 'customerId');
            const [detail, ordersResult, quotesResult] = await Promise.all([
              deps.nativeCrm.getCustomer(actor, customerId),
              deps.revenue.listOrders(actor, { customerId }),
              deps.revenue.listQuotes(actor, { customerId }),
            ]);
            return {
              data: { detail, orders: ordersResult.items, quotes: quotesResult.items },
              provenance: { sourceService: 'NativeCrmService+RevenueContinuityService', dataClassification: synthetic ? 'synthetic' : 'real', authoritative: true, completeness: 'UNKNOWN' },
            };
          },
        },
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'kb.search_approved',
            version: '1.0',
            effectClass: 'R0_READ',
            allowedRoles: ['admin', 'manager', 'sales', 'viewer'],
            description: 'Search approved active workspace Knowledge documents with pre-limit SQL scoping',
          }),
          allowedInputKeys: new Set(['query', 'limit']),
          execute: async (actor, input) => {
            if (typeof input.query !== 'string' || !input.query.trim()) {
              throw new CommercialToolError('INPUT_INVALID', 400, 'query is required');
            }
            const limit = typeof input.limit === 'number' ? Math.min(10, Math.max(1, Math.floor(input.limit))) : 5;
            if (deps.governedRagRetriever) {
              const rag = await deps.governedRagRetriever.retrieve(actor, { query: input.query.trim(), limit });
              return {
                data: {
                  status: rag.status,
                  retrievalMode: rag.retrievalMode,
                  rerankerUsed: rag.rerankerUsed,
                  abstentionReason: rag.abstentionReason,
                  citations: rag.citations,
                  conflicts: rag.conflicts,
                  hits: rag.citations,
                },
                provenance: {
                  sourceService: 'GovernedRagRetriever+PgDurableRagIndexStore',
                  retrievalMode: rag.retrievalMode,
                  rerankerUsed: rag.rerankerUsed,
                  dataClassification: synthetic ? 'synthetic' : 'real',
                  authoritative: true,
                  completeness: 'UNKNOWN',
                },
              };
            }
            const res = await deps.knowledge.search(actor, { query: input.query.trim(), isSynthetic: synthetic, limit });
            return {
              data: { hits: res.hits, totalCandidates: res.totalCandidates, retrievalMode: 'lexical_sql_only', rerankerUsed: false },
              provenance: { sourceService: 'KnowledgeService', dataClassification: synthetic ? 'synthetic' : 'real', authoritative: true, completeness: 'UNKNOWN' },
            };
          },
        },
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'ops.read_manager_exceptions',
            version: '1.0',
            effectClass: 'R0_READ',
            allowedRoles: ['admin', 'manager'],
            description: 'Read workspace automation rules, open governed actions, and recent evaluation findings',
          }),
          allowedInputKeys: new Set([]),
          execute: async (actor) => {
            const [rules, openActions, runs] = await Promise.all([
              deps.automation.getRules(actor),
              deps.automation.listActions(actor, { status: 'open', limit: 25 }),
              deps.automation.listRuns(actor, { limit: 5 }),
            ]);
            return {
              data: { rules, openActions, runs },
              provenance: { sourceService: 'WorkflowAutomationService', dataClassification: synthetic ? 'synthetic' : 'real', authoritative: true, completeness: 'UNKNOWN' },
            };
          },
        },
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'assist.draft_qualification_proposal',
            version: '1.0',
            effectClass: 'R1_PROPOSAL',
            allowedRoles: ['admin', 'manager', 'sales'],
            description: 'Draft advisory qualification checklist for a Lead (I-03 draft-only)',
          }),
          allowedInputKeys: new Set(['leadId']),
          execute: async (actor, input) => {
            const leadId = assertToolUuid(input.leadId, 'leadId');
            const state = await deps.pilotLoop.get(leadId as LeadId);
            requirePilotLeadAccess(actor, state, deps.leadAccessPolicy);
            return {
              data: { leadId, advisoryOnly: true, suggestedStatus: state!.lead.status },
              provenance: { sourceService: 'PilotLoopService', dataClassification: synthetic ? 'synthetic' : 'real', authoritative: false, completeness: 'UNKNOWN' },
            };
          },
        },
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'assist.draft_followup_proposal',
            version: '1.0',
            effectClass: 'R1_PROPOSAL',
            allowedRoles: ['admin', 'manager', 'sales'],
            description: 'Draft internal follow-up task recommendation without creating WorkItems autonomously',
          }),
          allowedInputKeys: new Set(['leadId', 'reason']),
          execute: async (actor, input) => {
            const leadId = assertToolUuid(input.leadId, 'leadId');
            const state = await deps.pilotLoop.get(leadId as LeadId);
            requirePilotLeadAccess(actor, state, deps.leadAccessPolicy);
            return {
              data: { leadId, draftFollowUpReason: typeof input.reason === 'string' ? input.reason.slice(0, 240) : 'Theo dõi tư vấn', advisoryOnly: true },
              provenance: { sourceService: 'PilotLoopService', dataClassification: synthetic ? 'synthetic' : 'real', authoritative: false, completeness: 'UNKNOWN' },
            };
          },
        },
        {
          descriptor: createCommercialToolDescriptor({
            toolId: 'assist.draft_kb_steward_proposal',
            version: '1.0',
            effectClass: 'R1_PROPOSAL',
            allowedRoles: ['admin', 'manager'],
            description: 'Audit workspace Knowledge drafts, approved coverage, and expiring policies (draft-only)',
          }),
          allowedInputKeys: new Set([]),
          execute: async (actor) => {
            try {
              const docs = await deps.knowledge.listDocuments(actor, { limit: 100, includeExpired: true });
              return {
                data: { enabled: true, items: docs.items },
                provenance: { sourceService: 'KnowledgeService', dataClassification: synthetic ? 'synthetic' : 'real', authoritative: true, completeness: 'UNKNOWN' },
              };
            } catch (err) {
              if (err instanceof KnowledgeError && err.code === 'KNOWLEDGE_DISABLED') {
                return {
                  data: { enabled: false, items: [] },
                  provenance: { sourceService: 'KnowledgeService', dataClassification: synthetic ? 'synthetic' : 'real', authoritative: false, completeness: 'UNKNOWN' },
                };
              }
              throw err;
            }
          },
        },
      ],
      this.clock,
    );
  }

  listAuthorizedTools(actor: AuthContext | null): readonly CommercialToolDescriptor[] {
    return this.toolRegistry.listAuthorizedTools(actor);
  }

  async generateManagerOpsBrief(actor: AuthContext | null): Promise<ManagerOpsBriefResult> {
    const opsResult = await this.toolRegistry.executeTool<{
      rules: Awaited<ReturnType<WorkflowAutomationService['getRules']>>;
      openActions: Awaited<ReturnType<WorkflowAutomationService['listActions']>>;
      runs: Awaited<ReturnType<WorkflowAutomationService['listRuns']>>;
    }>(actor, 'ops.read_manager_exceptions', {});

    const kbResult = await this.toolRegistry.executeTool<{
      enabled: boolean;
      items: Awaited<ReturnType<KnowledgeService['listDocuments']>>['items'];
    }>(actor, 'assist.draft_kb_steward_proposal', {});

    const { rules, openActions, runs } = opsResult.data;
    const enabledRulesCount = rules.rules.filter((r) => r.enabled).length;
    const latestRun = runs.items[0] ?? null;
    const latestRunFindingsCount = latestRun ? latestRun.findingsCount : 0;
    const kbDraftPendingCount = kbResult.data.items.filter((d) => d.status === 'active' && d.approvalStatus === 'draft').length;
    const kbApprovedActiveCount = kbResult.data.items.filter((d) => d.status === 'active' && d.approvalStatus === 'approved').length;

    const recommendations: AgentActionRecommendation[] = [];
    if (rules.killSwitchActive) {
      recommendations.push({
        code: 'REVIEW_KILL_SWITCH', priority: 'high',
        title: 'Global Kill-Switch tự động hóa đang BẬT',
        rationale: 'Mọi quy tắc cảnh báo nội bộ đang tạm ngưng. Kiểm tra nguyên nhân trước khi mở lại.',
        href: '/operations', requiresHumanAction: true,
      });
    }
    if (openActions.items.length > 0) {
      recommendations.push({
        code: 'RESOLVE_OPEN_ACTIONS', priority: 'high',
        title: `Xử lý ${openActions.items.length} hành động tự động hóa đang mở`,
        rationale: 'Đối soát trạng thái WorkItem thực tế hoặc phân công Sales xử lý các ngoại lệ quá hạn.',
        href: '/operations', requiresHumanAction: true,
      });
    }
    if (kbDraftPendingCount > 0) {
      recommendations.push({
        code: 'APPROVE_KB_DRAFTS', priority: 'medium',
        title: `Phê duyệt ${kbDraftPendingCount} tài liệu Kho tri thức đang ở Bản nháp`,
        rationale: 'Tài liệu bản nháp chưa được AI Copilot sử dụng cho đến khi Admin/Manager phê duyệt.',
        href: '/knowledge', requiresHumanAction: true,
      });
    }
    if (recommendations.length === 0) {
      recommendations.push({
        code: 'OPS_HEALTHY_MONITOR', priority: 'low',
        title: 'Không có ngoại lệ tự động hóa đang mở',
        rationale: 'Tiếp tục theo dõi hàng ngày hoặc chạy thử (Dry-run) khi thay đổi ngưỡng SLA.',
        href: '/operations', requiresHumanAction: true,
      });
    }

    const summary = `Không gian làm việc có ${openActions.items.length} hành động tự động hóa đang mở, ${enabledRulesCount}/${rules.rules.length} quy tắc bật${rules.killSwitchActive ? ' (Kill-Switch ĐANG BẬT)' : ''}, và ${kbApprovedActiveCount} tài liệu KB đã phê duyệt (${kbDraftPendingCount} bản nháp chờ duyệt).`;

    return Object.freeze({
      agentId: 'AG-03_MANAGER_OPS_COPILOT',
      generationMode: 'DETERMINISTIC_RULES',
      workspaceId: opsResult.workspaceId,
      generatedAt: this.clock().toISOString(),
      summary,
      metrics: Object.freeze({
        killSwitchActive: rules.killSwitchActive,
        enabledRulesCount,
        openGovernedActionsCount: openActions.items.length,
        latestRunFindingsCount,
        kbDraftPendingCount,
        kbApprovedActiveCount,
      }),
      openActionsPreview: Object.freeze(
        openActions.items.slice(0, 8).map((a) => ({
          findingId: a.findingId,
          ruleKey: a.ruleKey,
          title: a.title,
          leadId: a.leadId,
          workItemStatus: a.workItemStatus,
          href: `/leads/${encodeURIComponent(a.leadId)}/show`,
        })),
      ),
      recommendations: Object.freeze(recommendations),
      toolsInvoked: Object.freeze(['ops.read_manager_exceptions@1.0', 'assist.draft_kb_steward_proposal@1.0']),
      review: 'REQUIRES_HUMAN_REVIEW',
      autoSendForbidden: true,
      commercialStateMutated: false,
      completeness: 'UNKNOWN',
    });
  }

  async generateCustomerIntelligence(actor: AuthContext | null, body: unknown): Promise<CustomerIntelligenceResult> {
    const toolResult = await this.toolRegistry.executeTool<{
      detail: Awaited<ReturnType<NativeCrmService['getCustomer']>>;
      orders: Awaited<ReturnType<RevenueContinuityService['listOrders']>>['items'];
      quotes: Awaited<ReturnType<RevenueContinuityService['listQuotes']>>['items'];
    }>(actor, 'crm.read_customer_360', body);

    const { detail, orders, quotes } = toolResult.data;
    const byCurrency = new Map<string, { gross: number; verified: number; corroborated: number; uncorroborated: number }>();
    for (const ord of orders) {
      const cur = byCurrency.get(ord.currency) ?? { gross: 0, verified: 0, corroborated: 0, uncorroborated: 0 };
      cur.gross += ord.grossAmountMinor;
      if (ord.verifiedRevenueStatus === 'CORROBORATED') {
        cur.verified += ord.verifiedRevenueMinor ?? 0;
        cur.corroborated += 1;
      } else {
        cur.uncorroborated += 1;
      }
      byCurrency.set(ord.currency, cur);
    }

    const revenueByCurrency: CurrencyAmountSummary[] = [...byCurrency.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, stats]) => ({
        currency,
        grossOrdersMinor: stats.gross,
        verifiedRevenueMinor: stats.verified,
        corroboratedOrdersCount: stats.corroborated,
        uncorroboratedOrdersCount: stats.uncorroborated,
      }));

    const openQuotesCount = quotes.filter((q) => q.status === 'draft' || q.status === 'issued').length;
    const acceptedQuotesCount = quotes.filter((q) => q.status === 'accepted').length;
    const linkedLeadsCount = detail.linkedLeadIds.length;
    const repeatCustomer = orders.length >= 2 || linkedLeadsCount >= 2;
    const totalUncorroborated = revenueByCurrency.reduce((acc, r) => acc + r.uncorroboratedOrdersCount, 0);

    const recommendations: AgentActionRecommendation[] = [];
    if (acceptedQuotesCount > 0) {
      recommendations.push({
        code: 'CONVERT_ACCEPTED_QUOTE', priority: 'high',
        title: `Có ${acceptedQuotesCount} báo giá đã chấp thuận sẵn sàng chuyển thành Đơn hàng W1`,
        rationale: 'Thực hiện chuyển đổi thủ công trong hộp thoại Đơn hàng & Báo giá để giữ nguyên snapshot giá.',
        href: '/customers', requiresHumanAction: true,
      });
    }
    if (totalUncorroborated > 0) {
      recommendations.push({
        code: 'VERIFY_PAYMENT_EVIDENCE', priority: 'medium',
        title: `${totalUncorroborated} đơn hàng chưa có bằng chứng thanh toán xác minh (UNKNOWN)`,
        rationale: 'Đơn hàng chưa đồng nghĩa doanh thu đã thu; cần ghi nhận và đối chiếu bằng chứng thanh toán.',
        href: '/customers', requiresHumanAction: true,
      });
    }
    if (orders.length === 0 && quotes.length === 0) {
      recommendations.push({
        code: 'PREPARE_FIRST_QUOTE_OR_ORDER', priority: 'low',
        title: 'Chưa có Báo giá hoặc Đơn hàng W1 gắn với khách hàng này',
        rationale: 'Có thể tạo Đơn hàng trực tiếp hoặc Báo giá nháp từ danh mục sản phẩm chính thức.',
        href: '/customers', requiresHumanAction: true,
      });
    }

    const currencySummary = revenueByCurrency.length > 0
      ? revenueByCurrency.map((r) => `${r.grossOrdersMinor.toLocaleString('en-US')} ${r.currency} (xác minh: ${r.corroboratedOrdersCount > 0 ? `${r.verifiedRevenueMinor.toLocaleString('en-US')} ${r.currency}` : 'UNKNOWN'})`).join('; ')
      : 'Chưa phát sinh đơn hàng';

    return Object.freeze({
      agentId: 'AG-04_CUSTOMER_INTELLIGENCE',
      generationMode: 'DETERMINISTIC_RULES',
      workspaceId: toolResult.workspaceId,
      customerId: detail.customer.id,
      customerDisplayName: detail.customer.displayName,
      generatedAt: this.clock().toISOString(),
      summary: `Khách hàng "${detail.customer.displayName}" có ${orders.length} đơn hàng, ${quotes.length} báo giá (${acceptedQuotesCount} đã chấp thuận), ${linkedLeadsCount} Lead liên kết. Tổng giá trị đơn theo tiền tệ: ${currencySummary}.`,
      linkedLeadsCount,
      ordersCount: orders.length,
      quotesCount: quotes.length,
      openQuotesCount,
      acceptedQuotesCount,
      repeatCustomer,
      revenueByCurrency: Object.freeze(revenueByCurrency),
      revenueVerificationDisclosure: 'Chỉ thanh toán đã xác minh trừ hoàn tiền mới tính vào doanh thu xác minh; không cộng gộp khác tiền tệ và không tự tạo Lead giả.',
      recommendations: Object.freeze(recommendations),
      toolsInvoked: Object.freeze(['crm.read_customer_360@1.0']),
      review: 'REQUIRES_HUMAN_REVIEW',
      autoSendForbidden: true,
      commercialStateMutated: false,
      completeness: 'UNKNOWN',
    });
  }

  async generateKnowledgeStewardBrief(actor: AuthContext | null): Promise<KnowledgeStewardBriefResult> {
    const res = await this.toolRegistry.executeTool<{
      enabled: boolean;
      items: Awaited<ReturnType<KnowledgeService['listDocuments']>>['items'];
    }>(actor, 'assist.draft_kb_steward_proposal', {});

    const nowMs = this.clock().getTime();
    const soonMs = nowMs + EXPIRING_SOON_WINDOW_MS;
    const docs = res.data.items;

    const approvedActive = docs.filter((d) => d.status === 'active' && d.approvalStatus === 'approved' && (!d.effectiveUntil || Date.parse(d.effectiveUntil) > nowMs));
    const drafts = docs.filter((d) => d.status === 'active' && d.approvalStatus === 'draft');
    const expiring = docs.filter((d) => d.status === 'active' && d.effectiveUntil && Date.parse(d.effectiveUntil) <= soonMs);
    const tombstoned = docs.filter((d) => d.status === 'tombstoned');

    const recommendations: AgentActionRecommendation[] = [];
    if (!res.data.enabled) {
      recommendations.push({
        code: 'KNOWLEDGE_DISABLED', priority: 'medium',
        title: 'Kho tri thức hiện đang tắt trên máy chủ',
        rationale: 'AI Copilot sẽ không có nguồn trích dẫn KB cho tới khi Kho tri thức được bật theo chính sách.',
        href: '/knowledge', requiresHumanAction: true,
      });
    }
    if (drafts.length > 0) {
      recommendations.push({
        code: 'REVIEW_DRAFT_KNOWLEDGE', priority: 'high',
        title: `Rà soát & phê duyệt ${drafts.length} tài liệu bản nháp`,
        rationale: 'Tài liệu mới mặc định ở trạng thái Bản nháp (GR02-G-04) và không tự động xuất bản cho AI.',
        href: '/knowledge', requiresHumanAction: true,
      });
    }
    if (expiring.length > 0) {
      recommendations.push({
        code: 'REFRESH_EXPIRING_POLICY', priority: 'medium',
        title: `${expiring.length} tài liệu đã hết hạn hoặc sắp hết hiệu lực trong 14 ngày`,
        rationale: 'Cập nhật phiên bản mới (append-only) để tránh AI thiếu thông tin chính sách giá/chương trình.',
        href: '/knowledge', requiresHumanAction: true,
      });
    }

    return Object.freeze({
      agentId: 'AG-09_KNOWLEDGE_STEWARD',
      generationMode: 'DETERMINISTIC_RULES',
      workspaceId: res.workspaceId,
      generatedAt: this.clock().toISOString(),
      summary: `Kho tri thức có ${approvedActive.length} tài liệu đã phê duyệt đang hiệu lực, ${drafts.length} bản nháp chờ duyệt, ${expiring.length} tài liệu sắp/đã hết hạn và ${tombstoned.length} bản lưu trữ.`,
      counts: Object.freeze({
        totalDocuments: docs.length,
        approvedActive: approvedActive.length,
        draftPendingApproval: drafts.length,
        expiredOrExpiringSoon: expiring.length,
        tombstoned: tombstoned.length,
      }),
      draftsAwaitingReview: Object.freeze(
        drafts.slice(0, 10).map((d) => ({
          documentId: d.documentId,
          title: d.title,
          revisionNumber: d.currentRevisionNumber,
          category: d.category,
          href: `/knowledge?document=${encodeURIComponent(d.documentId)}`,
        })),
      ),
      expiringSoon: Object.freeze(
        expiring.slice(0, 10).map((d) => ({
          documentId: d.documentId,
          title: d.title,
          effectiveUntil: d.effectiveUntil,
          href: `/knowledge?document=${encodeURIComponent(d.documentId)}`,
        })),
      ),
      recommendations: Object.freeze(recommendations),
      toolsInvoked: Object.freeze(['assist.draft_kb_steward_proposal@1.0']),
      review: 'REQUIRES_HUMAN_REVIEW',
      autoSendForbidden: true,
      commercialStateMutated: false,
      completeness: 'UNKNOWN',
    });
  }
}
