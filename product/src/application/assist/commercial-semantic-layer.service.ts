import { sanitizeUntrustedExcerpt } from './safe-evidence-excerpt';
import { adsObservationSummary } from './ads-observation-summary';
import type { LeadId } from '../../domain/lead/lead';
import type { AuthContext, AuthRole } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import { buildConnectedDataQualitySummary } from '../../ports/connected-data-quality';
import { KnowledgeError } from '../../ports/knowledge';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import type { PilotLoopState } from '../../ports/pilot-loop.types';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { WorkflowAutomationService } from '../automation/workflow-automation.service';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import { canViewPilotLead, requirePilotLeadAccess } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import type { DurableAgentRuntimeService } from './durable-agent-runtime.service';
import type { AdsReportingPageStore } from '../../ports/ads-reporting';

export type SemanticMetricQueryId =
  | 'workspace_pipeline_summary'
  | 'lead_context_snapshot'
  | 'overdue_work_queue'
  | 'knowledge_coverage_summary'
  | 'ads_performance_summary'
  | 'agent_ops_summary';

export interface SemanticDateRange {
  readonly from?: string;
  readonly to?: string;
}

export interface SemanticProvenance {
  readonly sourceServices: readonly string[];
  readonly dataClassification: 'synthetic' | 'real';
  readonly authoritative: boolean;
  readonly queryMode: 'deterministic_typed';
}

export interface SemanticCitation {
  readonly sourceId: string;
  readonly title: string;
  readonly excerpt: string;
  readonly href: string;
}

export interface SemanticQueryResult<TData extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>> {
  readonly queryId: SemanticMetricQueryId;
  readonly workspaceId: string;
  readonly currency: string;
  readonly timezone: string;
  readonly dateRange: SemanticDateRange;
  readonly provenance: SemanticProvenance;
  readonly completeness: 'UNKNOWN';
  readonly summary: string;
  readonly data: TData;
  readonly citations: readonly SemanticCitation[];
}

export interface CommercialSemanticLayerDeps {
  readonly pilotStore: Pick<PilotLoopStore, 'leads' | 'load'>;
  readonly pilotLoop?: Pick<PilotLoopService, 'get'>;
  readonly leadAccessPolicy: LeadAccessPolicy;
  readonly knowledge?: Partial<Pick<KnowledgeService, 'listDocuments' | 'search'>>;
  readonly automation?: Partial<Pick<WorkflowAutomationService, 'getRules' | 'listActions' | 'listRuns'>>;
  readonly agentRuntime?: Pick<DurableAgentRuntimeService, 'getAgentOpsMetrics'>;
  readonly adsReporting?: AdsReportingPageStore;
  readonly syntheticWorkspace?: boolean;
  readonly defaultCurrency?: string;
  readonly defaultTimezone?: string;
  readonly clock?: () => Date;
}

const ALL_ROLES = new Set<AuthRole>(['admin', 'manager', 'sales', 'viewer']);
const OPERATOR_AND_SALES = new Set<AuthRole>(['admin', 'manager', 'sales']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/;
const VALID_QUERIES = new Set<SemanticMetricQueryId>([
  'workspace_pipeline_summary',
  'lead_context_snapshot',
  'overdue_work_queue',
  'knowledge_coverage_summary',
  'ads_performance_summary',
  'agent_ops_summary',
]);

/**
 * §16 Commercial Semantic Layer.
 * Typed, deterministic metric & entity queries backed by domain services — zero raw SQL from prompts.
 * Preserves currency, timezone, dateRange, provenance, completeness='UNKNOWN', and strict RBAC/workspace isolation.
 */
export class CommercialSemanticLayerService {
  private readonly clock: () => Date;
  private readonly syntheticWorkspace: boolean;
  private readonly currency: string;
  private readonly timezone: string;

  constructor(private readonly deps: CommercialSemanticLayerDeps) {
    this.clock = deps.clock ?? (() => new Date());
    this.syntheticWorkspace = Boolean(deps.syntheticWorkspace);
    this.currency = deps.defaultCurrency ?? 'VND';
    this.timezone = deps.defaultTimezone ?? 'Asia/Ho_Chi_Minh';
  }

  private authorize(actor: AuthContext | null | undefined, allowedRoles: ReadonlySet<AuthRole>): AuthContext {
    if (!actor || !actor.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo || !allowedRoles.has(actor.role)) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Actor is not authorized for this semantic query');
    }
    return actor;
  }

  private resolveDateRange(input?: Readonly<Record<string, unknown>>): SemanticDateRange {
    const now = this.clock();
    const defaultTo = new Intl.DateTimeFormat('en-CA', { timeZone: this.timezone }).format(now);
    const defaultFrom = new Date(Date.parse(defaultTo) - 30 * 86_400_000).toISOString().slice(0, 10);
    const from = typeof input?.from === 'string' && ISO_DATE_RE.test(input.from.trim()) ? input.from.trim().slice(0, 10) : defaultFrom;
    const to = typeof input?.to === 'string' && ISO_DATE_RE.test(input.to.trim()) ? input.to.trim().slice(0, 10) : defaultTo;
    return Object.freeze({ from, to });
  }

  private resolveAdsScreenRange(input: Readonly<Record<string, unknown>>): SemanticDateRange {
    function isoDay(value: unknown): string | undefined {
      if (value === undefined) return undefined;
      if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)) {
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value) return value;
      }
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid Ads reporting date');
    }
    const from = isoDay(input.from);
    const to = isoDay(input.to);
    if (from && to && from > to) throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid Ads reporting period');
    return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  }

  private async loadLead(leadId: string): Promise<PilotLoopState | undefined> {
    return this.deps.pilotLoop ? this.deps.pilotLoop.get(leadId as LeadId) : this.deps.pilotStore.load(leadId);
  }

  private async loadAuthorizedLeads(actor: AuthContext, limit = 25): Promise<readonly PilotLoopState[]> {
    const page = await this.deps.pilotStore.leads({
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      actorRole: actor.role,
      classification: this.syntheticWorkspace ? 'synthetic' : 'all',
      limit,
    });
    const out: PilotLoopState[] = [];
    for (const item of page.items) {
      const state = await this.loadLead(item.leadId);
      if (state && state.lead.workspaceId === actor.workspaceId && canViewPilotLead(actor, state, this.deps.leadAccessPolicy)) {
        out.push(state);
      }
    }
    return Object.freeze(out);
  }

  async query(
    actor: AuthContext | null,
    queryId: SemanticMetricQueryId,
    input: Readonly<Record<string, unknown>> = {},
  ): Promise<SemanticQueryResult> {
    if (!VALID_QUERIES.has(queryId)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, `Unsupported semantic query "${String(queryId)}"`);
    }
    const dateRange = queryId === 'ads_performance_summary' && input.screenAdsScope === true
      ? this.resolveAdsScreenRange(input) : this.resolveDateRange(input);
    switch (queryId) {
      case 'workspace_pipeline_summary':
        return this.queryWorkspacePipelineSummary(actor, dateRange);
      case 'lead_context_snapshot':
        return this.queryLeadContextSnapshot(actor, input, dateRange);
      case 'overdue_work_queue':
        return this.queryOverdueWorkQueue(actor, input, dateRange);
      case 'knowledge_coverage_summary':
        return this.queryKnowledgeCoverageSummary(actor, dateRange);
      case 'ads_performance_summary':
        return this.queryAdsPerformanceSummary(actor, input, dateRange);
      case 'agent_ops_summary':
        return this.queryAgentOpsSummary(actor, dateRange);
    }
  }

  private wrap<T extends Readonly<Record<string, unknown>>>(
    queryId: SemanticMetricQueryId,
    workspaceId: string,
    dateRange: SemanticDateRange,
    sourceServices: readonly string[],
    authoritative: boolean,
    summary: string,
    data: T,
    citations: readonly SemanticCitation[],
    currency = this.currency,
  ): SemanticQueryResult<T> {
    return Object.freeze({
      queryId,
      workspaceId,
      currency,
      timezone: this.timezone,
      dateRange,
      provenance: Object.freeze({
        sourceServices: Object.freeze([...sourceServices]),
        dataClassification: this.syntheticWorkspace ? 'synthetic' : 'real',
        authoritative,
        queryMode: 'deterministic_typed' as const,
      }),
      completeness: 'UNKNOWN' as const,
      summary,
      data: Object.freeze(data),
      citations: Object.freeze(citations),
    });
  }

  private async queryWorkspacePipelineSummary(actor: AuthContext | null, dateRange: SemanticDateRange): Promise<SemanticQueryResult> {
    const ctx = this.authorize(actor, ALL_ROLES);
    const leads = ctx.role === 'viewer' ? [] : await this.loadAuthorizedLeads(ctx, 50);
    const byStatus: Record<string, number> = {};
    let openCount = 0;
    let wonCount = 0;
    let lostCount = 0;
    for (const s of leads) {
      byStatus[s.lead.status] = (byStatus[s.lead.status] ?? 0) + 1;
      if (s.lead.status === 'Won') wonCount += 1;
      else if (s.lead.status === 'Lost') lostCount += 1;
      else openCount += 1;
    }
    const summary = ctx.role === 'viewer'
      ? 'Vai trò Người xem (Viewer) chỉ xem báo cáo tổng hợp ở cấp không gian làm việc; chi tiết từng Lead được giới hạn theo chính sách I-09.'
      : `Phễu thương mại trong phạm vi quyền có ${leads.length} Lead (${openCount} đang mở, ${wonCount} Won, ${lostCount} Lost; độ đầy đủ UNKNOWN).`;
    return this.wrap(
      'workspace_pipeline_summary', ctx.workspaceId, dateRange, ['PilotLoopStore'], true, summary,
      { totalAuthorizedLeads: leads.length, openLeads: openCount, wonLeads: wonCount, lostLeads: lostCount, byStatus: Object.freeze(byStatus) },
      [{ sourceId: `semantic:pipeline:${ctx.workspaceId}`, title: 'Tổng quan phễu Lead (Semantic Layer)', excerpt: summary, href: '/reports' }],
    );
  }

  private async queryLeadContextSnapshot(
    actor: AuthContext | null,
    input: Readonly<Record<string, unknown>>,
    dateRange: SemanticDateRange,
  ): Promise<SemanticQueryResult> {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES);
    const leadId = typeof input.leadId === 'string' ? input.leadId.trim() : '';
    if (!UUID_RE.test(leadId)) {
      throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'leadId must be a valid UUID');
    }
    const state = await this.loadLead(leadId);
    requirePilotLeadAccess(ctx, state, this.deps.leadAccessPolicy);
    const lead = state!;
    const nowIso = this.clock().toISOString();
    const overdueWorkCount = lead.workItems.filter(
      (w) => w.responsibleParty === 'internal' && (w.status === 'open' || w.status === 'accepted') && typeof w.dueAt === 'string' && w.dueAt < nowIso,
    ).length;
    const openWorkCount = lead.workItems.filter(
      (w) => w.responsibleParty === 'internal' && ['open', 'accepted', 'proposed'].includes(w.status),
    ).length;
    const rawPayload = lead.envelope?.rawPayload as { utterance?: unknown } | undefined;
    const latestUtterance = typeof rawPayload?.utterance === 'string' ? sanitizeUntrustedExcerpt(rawPayload.utterance, 240) : null;
    const summary = `Lead "${lead.lead.displayName}" (trạng thái ${lead.lead.status}) có ${openWorkCount} việc nội bộ đang mở (${overdueWorkCount} quá hạn).`;
    return this.wrap(
      'lead_context_snapshot', ctx.workspaceId, dateRange, ['PilotLoopService'], true, summary,
      {
        leadId: lead.lead.id, displayName: lead.lead.displayName, status: lead.lead.status,
        ownerUserId: lead.ownerUserId ?? null, openWorkCount, overdueWorkCount,
        hasHandoff: Boolean(lead.handoff), latestUtterance,
      },
      [{ sourceId: `lead:${lead.lead.id}`, title: `Lead: ${lead.lead.displayName}`, excerpt: summary, href: `/leads/${lead.lead.id}` }],
    );
  }

  private async queryOverdueWorkQueue(
    actor: AuthContext | null,
    input: Readonly<Record<string, unknown>>,
    dateRange: SemanticDateRange,
  ): Promise<SemanticQueryResult> {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES);
    const limit = typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.min(20, Math.max(1, Math.floor(input.limit))) : 10;
    const nowIso = this.clock().toISOString();
    const leads = await this.loadAuthorizedLeads(ctx, 25);
    const items: Array<{ readonly leadId: string; readonly displayName: string; readonly status: string; readonly overdueCount: number; readonly openInternalCount: number }> = [];
    for (const state of leads) {
      if (state.lead.status === 'Won' || state.lead.status === 'Lost') continue;
      const overdueCount = state.workItems.filter(
        (w) => w.responsibleParty === 'internal' && (w.status === 'open' || w.status === 'accepted') && typeof w.dueAt === 'string' && w.dueAt < nowIso,
      ).length;
      const openInternalCount = state.workItems.filter(
        (w) => w.responsibleParty === 'internal' && ['open', 'accepted', 'proposed'].includes(w.status),
      ).length;
      if (overdueCount > 0 || openInternalCount === 0) {
        items.push(Object.freeze({ leadId: state.lead.id, displayName: state.lead.displayName, status: state.lead.status, overdueCount, openInternalCount }));
      }
      if (items.length >= limit) break;
    }
    const summary = items.length > 0
      ? `Có ${items.length} Lead cần ưu tiên xử lý trong hàng đợi (${items.filter((i) => i.overdueCount > 0).length} có việc quá hạn).`
      : 'Hiện không có Lead nào quá hạn hoặc bỏ trống công việc theo dõi nội bộ.';
    return this.wrap(
      'overdue_work_queue', ctx.workspaceId, dateRange, ['PilotLoopStore'], true, summary,
      { totalPriorityLeads: items.length, items: Object.freeze(items) },
      items.map((u) => ({
        sourceId: `lead:${u.leadId}`,
        title: `Lead: ${u.displayName}`,
        excerpt: `Trạng thái ${u.status} · ${u.overdueCount > 0 ? `${u.overdueCount} việc quá hạn` : 'Chưa có việc theo dõi nội bộ'}`,
        href: `/leads/${u.leadId}`,
      })),
    );
  }

  private async queryKnowledgeCoverageSummary(actor: AuthContext | null, dateRange: SemanticDateRange): Promise<SemanticQueryResult> {
    const ctx = this.authorize(actor, ALL_ROLES);
    if ((ctx.role === 'admin' || ctx.role === 'manager') && this.deps.knowledge?.listDocuments) {
      try {
        const docs = await this.deps.knowledge.listDocuments(ctx, { limit: 100, includeExpired: true });
        const visible = docs.items.filter((d) =>
          ctx.role === 'admin' || (!d.excludeFromAiRetrieval && (!d.allowedRoles || d.allowedRoles.length === 0 || d.allowedRoles.includes(ctx.role))),
        );
        const nowMs = this.clock().getTime();
        const approved = visible.filter((d) => d.status === 'active' && d.approvalStatus === 'approved' && (!d.effectiveUntil || Date.parse(d.effectiveUntil) > nowMs)).length;
        const draft = visible.filter((d) => d.status === 'active' && d.approvalStatus === 'draft').length;
        const expired = visible.filter((d) => d.status === 'active' && d.effectiveUntil && Date.parse(d.effectiveUntil) <= nowMs).length;
        const summary = `Kho tri thức có ${approved} tài liệu đã phê duyệt hiệu lực, ${draft} bản nháp chờ duyệt và ${expired} tài liệu hết hạn.`;
        return this.wrap(
          'knowledge_coverage_summary', ctx.workspaceId, dateRange, ['KnowledgeService'], true, summary,
          { enabled: true, totalDocuments: visible.length, approvedActive: approved, draftPendingApproval: draft, expired },
          [{ sourceId: `kb:coverage:${ctx.workspaceId}`, title: 'Độ phủ Kho tri thức', excerpt: summary, href: '/knowledge' }],
        );
      } catch (err) {
        if (!(err instanceof KnowledgeError && err.code === 'KNOWLEDGE_DISABLED')) throw err;
      }
    }
    const summary = 'Kho tri thức chỉ trả về các tài liệu đã phê duyệt theo đúng phạm vi vai trò; độ đầy đủ tri thức là UNKNOWN.';
    return this.wrap(
      'knowledge_coverage_summary', ctx.workspaceId, dateRange, ['KnowledgeService'], false, summary,
      { enabled: Boolean(this.deps.knowledge), scopedRole: ctx.role, detailRestricted: true },
      [{ sourceId: `kb:coverage:${ctx.workspaceId}`, title: 'Kho tri thức', excerpt: summary, href: '/knowledge' }],
    );
  }

  private async queryAdsPerformanceSummary(
    actor: AuthContext | null,
    input: Readonly<Record<string, unknown>>,
    dateRange: SemanticDateRange,
  ): Promise<SemanticQueryResult> {
    const ctx = this.authorize(actor, ALL_ROLES);
    if (this.deps.adsReporting) {
      const validProvider = input.provider === 'meta-ads' || input.provider === 'tiktok-ads' || input.provider === 'google-ads'
        ? input.provider : undefined;
      const advertiserScope = typeof input.advertiserScope === 'string' && input.advertiserScope.trim()
        ? input.advertiserScope.trim() : undefined;
      const campaignSearch = typeof input.campaignSearch === 'string' && input.campaignSearch.trim()
        ? input.campaignSearch.trim() : undefined;
      if ((input.provider !== undefined && !validProvider) || (advertiserScope?.length ?? 0) > 160 || (campaignSearch?.length ?? 0) > 160) {
        throw new DurableAgentRuntimeError('INPUT_INVALID', 400, 'Invalid Ads reporting filter');
      }
      const result = await adsObservationSummary(this.deps.adsReporting, ctx.workspaceId, {
        periodStart: dateRange.from, periodEnd: dateRange.to,
        provider: validProvider, advertiserScope, campaignSearch,
      });
      const period = dateRange.from || dateRange.to ? `${dateRange.from ?? '…'} – ${dateRange.to ?? '…'}` : 'toàn bộ thời gian';
      const distinctCurrencies = [...new Set(result.buckets.map(b => b.currency).filter(Boolean))];
      const resolvedCurrency = distinctCurrencies.length === 0
        ? 'UNKNOWN'
        : distinctCurrencies.length === 1 ? distinctCurrencies[0] : 'MULTI_CURRENCY_UNAGGREGATED';
      const distinctLevels = [...new Set(result.buckets.map((b) => b.level).filter(Boolean))];
      const dataQuality = buildConnectedDataQualitySummary({
        authenticationState: result.totalRows > 0 ? 'active' : 'unknown',
        synchronizationState: result.truncated ? 'PARTIAL' : result.totalRows > 0 ? 'COMPLETED' : 'UNKNOWN',
        truncated: result.truncated,
        truncationReason: result.truncated ? 'ACQUISITION_CAP' : 'NONE',
        latestObservedAt: result.latestObservedAt ?? null,
        returnedRowCount: result.totalRows,
        internallyConsistent: !result.truncated ? true : false,
        grainGuard: { activeEntityLevel: distinctLevels.length === 1 ? distinctLevels[0]! : null, multiLevelRollupPrevented: distinctLevels.length > 1, distinctLevelsPresent: distinctLevels },
      });
      const qualityNote = dataQuality.warnings.length > 0 ? ` [Chất lượng dữ liệu (${dataQuality.status}): ${dataQuality.warnings.join(' ')}]` : '';
      let summary: string;
      if (result.totalRows === 0) {
        summary = `Chưa có dữ liệu báo cáo quảng cáo trong kỳ (${period}) (0 bản ghi; trạng thái: ${dataQuality.status}). Mọi phân tích so sánh giữa Meta Ads, TikTok Ads và Google Ads đều tách riêng tuyệt đối theo từng tiền tệ (VND, USD) — không cộng gộp.${qualityNote} Vui lòng kiểm tra kết nối hoặc lịch đồng bộ tại mục Quảng cáo & Chiến dịch.`;
      } else {
        const byCurrency = new Map<string, typeof result.buckets[number][]>();
        for (const b of result.buckets) {
          const cur = b.currency || 'UNKNOWN';
          const list = byCurrency.get(cur) ?? [];
          list.push(b);
          byCurrency.set(cur, list);
        }
        const sections: string[] = [];
        const wasteFlags: string[] = [];
        const formatSpend = (spendRaw: string, cur: string): string => {
          const n = Number(spendRaw);
          if (!Number.isFinite(n)) return `${spendRaw} ${cur}`;
          return ['VND', 'JPY', 'KRW', 'IDR'].includes(cur.toUpperCase())
            ? `${Math.round(n).toLocaleString('vi-VN')} ${cur}`
            : `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur}`;
        };
        for (const [cur, list] of byCurrency.entries()) {
          const parts = list.slice(0, 6).map((b) => {
            const spendNum = Number(b.spend ?? 0);
            const clicksNum = Number(b.clicks ?? 0);
            const imprNum = Number(b.impressions ?? 0);
            const spendFormatted = formatSpend(String(b.spend ?? '0'), cur);
            const ctr = imprNum > 0 ? ((clicksNum / imprNum) * 100).toFixed(2) : null;
            const cpc = clicksNum > 0 && spendNum > 0 ? Math.round(spendNum / clicksNum).toLocaleString('vi-VN') : null;
            if (spendNum > 0 && clicksNum === 0) {
              wasteFlags.push(`${b.provider} (${cur}): phát sinh chi phí ${spendFormatted} nhưng 0 lượt nhấp (giả thuyết đốt phí cần kiểm tra)`);
            } else if (imprNum >= 500 && ctr !== null && Number(ctr) < 0.8) {
              wasteFlags.push(`${b.provider} (${cur}): CTR thấp ${ctr}% (${clicksNum} lượt nhấp / ${imprNum} hiển thị — giả thuyết nội dung/target kém hiệu quả)`);
            }
            const eff = [ctr ? `CTR ${ctr}%` : null, cpc ? `CPC ${cpc} ${cur}` : null].filter(Boolean).join(', ');
            return `${b.provider} (${b.timezone}): chi phí ${spendFormatted}, ${clicksNum} lượt nhấp${eff ? ` (${eff})` : ''}`;
          });
          sections.push(`Nhóm tiền tệ ${cur} (tách riêng, không gộp tiền tệ khác): ${parts.join('; ')}`);
        }
        const periodInterp = typeof input.periodInterpretation === 'string' && input.periodInterpretation.trim()
          ? ` (${input.periodInterpretation.trim()})`
          : '';
        const truncatedNote = result.truncated ? ` [Chỉ quét ${result.scannedRows} bản ghi đầu tiên do chạm giới hạn]` : '';
        const flagNote = wasteFlags.length > 0 ? ` Cảnh báo tối ưu (giả thuyết — không thay doanh thu thực thu): ${wasteFlags.join('; ')}.` : '';
        summary = `So sánh hiệu suất quảng cáo kỳ ${period}${periodInterp} (${result.totalRows} bản ghi). ${sections.join(' | ')}.${flagNote}${truncatedNote}${qualityNote} Độ phủ nguồn và doanh thu thực thu cần đối soát riêng.`;
      }
      return this.wrap(
        'ads_performance_summary', ctx.workspaceId, dateRange, ['AdsReportingStore'], false, summary,
        {
          rowCount: result.totalRows, scannedRows: result.scannedRows, truncated: result.truncated,
          summaryCoverage: result.summaryCoverage, currencies: result.buckets, completeness: dataQuality.completeness, dataQuality,
          title: 'Hiệu suất quảng cáo đã ghi nhận',
          columns: ['Nguồn', 'Kỳ', 'Múi giờ', 'Loại báo cáo', 'Cấp', 'Tiền tệ', 'Chi phí', 'Lượt hiển thị', 'Lượt nhấp'],
          rows: result.buckets.map(b => [b.provider, b.period, b.timezone, b.queryShape, b.level, b.currency, b.spend, b.impressions, b.clicks]),
        },
        result.totalRows ? [{ sourceId: `ads:reporting:${ctx.workspaceId}`, title: 'Báo cáo Quảng cáo', excerpt: summary, href: '/ads' }] : [],
        resolvedCurrency,
      );
    }
    const summary = 'Trợ lý chưa đọc được số liệu quảng cáo cho yêu cầu này. Mở Quảng cáo & Chiến dịch để kiểm tra tài khoản, kỳ báo cáo và tiền tệ.';
    return this.wrap(
      'ads_performance_summary', ctx.workspaceId, dateRange, ['AdsReportingSurface'], false, summary,
      { platformsSupported: Object.freeze(['meta-ads', 'tiktok-ads', 'google-ads']), readOnlyOnly: true, attributionCompleteness: 'UNKNOWN' },
      [],
      'MULTI_CURRENCY_UNAGGREGATED',
    );
  }

  private async queryAgentOpsSummary(actor: AuthContext | null, dateRange: SemanticDateRange): Promise<SemanticQueryResult> {
    const ctx = this.authorize(actor, OPERATOR_AND_SALES);
    const metrics = this.deps.agentRuntime ? await this.deps.agentRuntime.getAgentOpsMetrics(ctx) : null;
    const rules = (ctx.role === 'admin' || ctx.role === 'manager') && this.deps.automation?.getRules
      ? await this.deps.automation.getRules(ctx) : null;
    const actions = (ctx.role === 'admin' || ctx.role === 'manager') && this.deps.automation?.listActions
      ? await this.deps.automation.listActions(ctx, { status: 'open', limit: 25 }) : null;
    const killSwitchActive = Boolean(metrics?.killSwitchActive || rules?.killSwitchActive);
    const summary = `Vận hành AI & Tự động hóa: ${metrics ? `${metrics.completedRuns}/${metrics.totalRuns} lượt chạy hoàn tất` : 'chưa ghi nhận lượt chạy'}, ${actions ? `${actions.items.length} hành động tự động hóa đang mở` : 'phạm vi Sales'}, Kill-Switch ${killSwitchActive ? 'ĐANG BẬT' : 'đang tắt'}.`;
    return this.wrap(
      'agent_ops_summary', ctx.workspaceId, dateRange,
      [...(metrics ? ['DurableAgentRuntimeService'] : []), ...(rules ? ['WorkflowAutomationService'] : ['CommercialSemanticLayerService'])],
      Boolean(metrics || rules), summary,
      {
        totalRuns: metrics?.totalRuns ?? 0, completedRuns: metrics?.completedRuns ?? 0,
        failedRuns: metrics?.failedRuns ?? 0, openGovernedActionsCount: actions?.items.length ?? null,
        killSwitchActive,
      },
      [{ sourceId: `ops:agent-summary:${ctx.workspaceId}`, title: 'Vận hành AI & Tự động hóa', excerpt: summary, href: '/ai-center' }],
    );
  }
}
