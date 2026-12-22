import type { AuthContext } from '../../ports/auth';
import type { AgentActionProposalRecord, DurableAgentRuntimeStore } from '../../ports/durable-agent-runtime';
import type { CommercialIntelligenceAgentsService } from './commercial-intelligence-agents.service';
import { sanitizeText, withExecutionSupport } from './durable-agent-runtime.helpers';

export interface SpecialistAgentBriefOutput {
  readonly summary: string;
  readonly toolsInvoked: readonly string[];
  readonly proposals: readonly AgentActionProposalRecord[];
  readonly data: Readonly<Record<string, unknown>>;
}

/**
 * Runs AG-07 (Service & Retention Agent) and AG-08 (Revenue & Attribution Analyst)
 * through the governed CommercialToolRegistry with I-03 draft-only proposals.
 */
export async function runExtendedSpecialistAgent(
  agentId: 'AG-07_SERVICE_RETENTION' | 'AG-08_REVENUE_ANALYST',
  ctx: AuthContext,
  runId: string,
  dateBucket: string,
  agents: CommercialIntelligenceAgentsService,
  store: DurableAgentRuntimeStore,
): Promise<SpecialistAgentBriefOutput> {
  if (agentId === 'AG-07_SERVICE_RETENTION') {
    const res = await agents.toolRegistry.executeTool(ctx, 'service.read_cases_and_retention', { limit: 25 });
    const d = res.data as { readonly available?: boolean; readonly totalCases?: number; readonly openCases?: number; readonly urgentCases?: number };
    const total = Number(d.totalCases ?? 0);
    const open = Number(d.openCases ?? 0);
    const urgent = Number(d.urgentCases ?? 0);
    const proposals: AgentActionProposalRecord[] = [];
    if (urgent > 0) {
      const upserted = await store.upsertProposal({
        workspaceId: ctx.workspaceId,
        runId,
        agentId,
        templateId: 'AG-07',
        proposalKind: 'service_retention_action',
        targetEntityType: 'workspace',
        targetEntityId: ctx.workspaceId,
        title: sanitizeText(`Ưu tiên xử lý ${urgent} ticket CSKH khẩn cấp`, 240, 'Ưu tiên xử lý ticket CSKH'),
        rationale: sanitizeText(`Phát hiện ${urgent} phiếu hỗ trợ mức khẩn cấp trong tổng số ${open} phiếu đang mở (tổng ${total}). Đề xuất CSKH phản hồi ngay (I-03 draft-only).`, 1000, 'Cần phản hồi ticket khẩn cấp.'),
        payloadJson: { totalCases: total, openCases: open, urgentCases: urgent },
        idempotencyKey: `ag07:urgent-service:${dateBucket}:${ctx.workspaceId}`,
        createdBy: ctx.userId,
      });
      proposals.push(withExecutionSupport(upserted.proposal));
    }
    return Object.freeze({
      summary: `Bản tin CSKH & Giữ chân (${dateBucket}): ${d.available ? `${total} phiếu hỗ trợ (${open} đang mở, ${urgent} khẩn cấp)` : 'Phân hệ Service Case chưa khả dụng'}. Đã tạo ${proposals.length} đề xuất hành động (I-03 draft-only).`,
      toolsInvoked: Object.freeze(['service.read_cases_and_retention@1.0']),
      proposals: Object.freeze(proposals),
      data: Object.freeze({ ...d }),
    });
  }

  const [revRes, cmpRes] = await Promise.all([
    agents.toolRegistry.executeTool(ctx, 'revenue.read_intelligence', {}),
    agents.toolRegistry.executeTool(ctx, 'analytics.compare_periods', {}),
  ]);
  const rev = revRes.data as {
    readonly available?: boolean;
    readonly report?: {
      readonly currencyTotals?: ReadonlyArray<{ readonly corroboratedOrdersCount?: number; readonly uncorroboratedOrdersCount?: number }>;
      readonly totals?: { readonly orderCount?: number; readonly currencyTotals?: readonly unknown[] };
      readonly ordersCount?: number;
      readonly currencyBreakdown?: readonly unknown[];
    };
  };
  const cmp = cmpRes.data as { readonly available?: boolean; readonly comparisons?: readonly unknown[] };
  const directCurrencies = Array.isArray(rev.report?.currencyTotals) ? rev.report.currencyTotals : null;
  const currencyGroups = directCurrencies
    ? directCurrencies.length
    : Array.isArray(rev.report?.totals?.currencyTotals)
      ? rev.report.totals.currencyTotals.length
      : Array.isArray(rev.report?.currencyBreakdown)
        ? rev.report.currencyBreakdown.length
        : 0;
  const derivedOrders = directCurrencies
    ? directCurrencies.reduce((sum, c) => sum + Number(c.corroboratedOrdersCount ?? 0) + Number(c.uncorroboratedOrdersCount ?? 0), 0)
    : 0;
  const ordersCount = Number(rev.report?.totals?.orderCount ?? rev.report?.ordersCount ?? derivedOrders);
  const comparisonsCount = Array.isArray(cmp.comparisons) ? cmp.comparisons.length : 0;
  return Object.freeze({
    summary: `Phân tích Doanh thu & Đối soát kỳ (${dateBucket}): ${ordersCount} đơn hàng, ${currencyGroups} nhóm tiền tệ tách biệt, đối chiếu ${comparisonsCount} cặp kỳ quảng cáo (không trộn tiền tệ, I-03 draft-only).`,
    toolsInvoked: Object.freeze(['revenue.read_intelligence@1.0', 'analytics.compare_periods@1.0']),
    proposals: Object.freeze([]),
    data: Object.freeze({ revenue: rev, periodComparison: cmp }),
  });
}
