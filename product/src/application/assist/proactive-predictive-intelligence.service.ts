import type { AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError, type DurableAgentRuntimeStore } from '../../ports/durable-agent-runtime';

export interface ProactiveSignalItem {
  readonly signalId: string;
  readonly category: 'ads_spend_anomaly' | 'inbox_unlinked_backlog' | 'sla_overdue_risk' | 'service_retention_risk' | 'data_quality_degradation';
  readonly severity: 'high' | 'medium' | 'low';
  readonly title: string;
  readonly detail: string;
  readonly metricValue: number;
  readonly baselineMean: number | null;
  readonly zScore: number | null;
  readonly currency: string | null;
  readonly recommendedOwnerRole: string;
  readonly href: string;
}

export interface PredictiveReadinessBlock {
  readonly modelName: 'lead_conversion_propensity' | 'customer_churn_risk' | 'revenue_short_horizon_forecast';
  readonly status: 'STATISTICAL_ACTIVE' | 'INSUFFICIENT_HISTORICAL_DATA';
  readonly observedSamples: number;
  readonly requiredMinSamples: number;
  readonly summary: string;
  readonly scoreSummary: Readonly<Record<string, number>> | null;
  readonly honestyDisclosure: string;
}

export interface ProactiveIntelligenceSnapshot {
  readonly workspaceId: string;
  readonly generatedAt: string;
  readonly signals: readonly ProactiveSignalItem[];
  readonly predictiveModels: readonly PredictiveReadinessBlock[];
  readonly emittedProposalIds: readonly string[];
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}

export interface ProactiveSqlReader {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ readonly rows: readonly T[] }>;
}

const MIN_ADS_BASELINE_DAYS = 5;
const MIN_PREDICTIVE_SAMPLES = 10;

/**
 * Section III.10 — Proactive Event/Threshold Detection & Deterministic Statistical Intelligence.
 * Uses pure statistical Z-score anomaly detection and baseline-gated scoring — NEVER asks an LLM
 * to fabricate probabilities or financial forecasts without verified historical denominators.
 */
export class ProactivePredictiveIntelligenceService {
  constructor(
    private readonly db: ProactiveSqlReader | null,
    private readonly runtimeStore?: DurableAgentRuntimeStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async evaluateWorkspaceSignals(
    actor: AuthContext | null,
    options?: { readonly emitProposals?: boolean },
  ): Promise<ProactiveIntelligenceSnapshot> {
    if (!actor?.workspaceId?.trim() || !actor.userId?.trim()) {
      throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
    }
    if (actor.isDemo || (actor.role !== 'admin' && actor.role !== 'manager' && actor.role !== 'sales')) {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Role not authorized for proactive intelligence');
    }

    if (options?.emitProposals && actor.role !== 'admin' && actor.role !== 'manager') {
      throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Emitting proactive anomaly proposals requires admin or manager role');
    }

    const signals: ProactiveSignalItem[] = [];
    const predictiveModels: PredictiveReadinessBlock[] = [];
    const emittedProposalIds: string[] = [];

    if (!this.db) {
      return Object.freeze({
        workspaceId: actor.workspaceId,
        generatedAt: this.clock().toISOString(),
        signals: Object.freeze([]),
        predictiveModels: Object.freeze<readonly PredictiveReadinessBlock[]>([
          {
            modelName: 'lead_conversion_propensity' as const, status: 'INSUFFICIENT_HISTORICAL_DATA' as const,
            observedSamples: 0, requiredMinSamples: MIN_PREDICTIVE_SAMPLES,
            summary: 'Không khả dụng nguồn PostgreSQL để tính mẫu thống kê.',
            scoreSummary: null, honestyDisclosure: 'Không sử dụng LLM để đoán xác suất khi thiếu dữ liệu lịch sử.',
          },
        ]),
        emittedProposalIds: Object.freeze([]),
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
      });
    }

    // 1. Per-provider, per-currency daily Ads spend Z-score anomaly detector (latest revision, single-day campaign level, never sums currencies!)
    const adsDaily = await this.db.query<{ provider: string; currency: string; day: string; spend: string }>(
      `SELECT o.provider, o.currency, o.period_start::text AS day,
              COALESCE(SUM(
                CASE WHEN (COALESCE(r.metrics, o.metrics)->>'spend') ~ '^-?[0-9]+(\\.[0-9]+)?$'
                     THEN (COALESCE(r.metrics, o.metrics)->>'spend')::numeric ELSE 0 END
              ), 0)::text AS spend
         FROM ads_reporting_observation o
         LEFT JOIN LATERAL (
           SELECT mr.metrics FROM ads_reporting_metric_revision mr
            WHERE mr.observation_id = o.id ORDER BY mr.revision DESC LIMIT 1
         ) r ON true
        WHERE o.workspace_id = $1
          AND o.period_start = o.period_end
          AND o.period_start >= (CURRENT_DATE - INTERVAL '30 days')
          AND COALESCE(NULLIF(o.dimensions->>'entityLevel', ''), 'campaign') = 'campaign'
        GROUP BY o.provider, o.currency, o.period_start
        ORDER BY o.provider, o.currency, o.period_start ASC`,
      [actor.workspaceId],
    );

    const groupedAds = new Map<string, Array<{ provider: string; currency: string; day: string; spend: number }>>();
    for (const r of adsDaily.rows) {
      const k = `${r.provider}:${r.currency}`;
      const list = groupedAds.get(k) ?? [];
      list.push({ provider: r.provider, currency: r.currency, day: r.day, spend: Number(r.spend) || 0 });
      groupedAds.set(k, list);
    }

    for (const rows of groupedAds.values()) {
      if (rows.length < MIN_ADS_BASELINE_DAYS) continue;
      const latest = rows[rows.length - 1]!;
      const baseline = rows.slice(0, -1);
      const mean = baseline.reduce((s, x) => s + x.spend, 0) / baseline.length;
      const variance = baseline.reduce((s, x) => s + (x.spend - mean) ** 2, 0) / baseline.length;
      const std = Math.sqrt(variance);
      if (std > 0) {
        const z = (latest.spend - mean) / std;
        if (Math.abs(z) >= 2.0) {
          signals.push(Object.freeze({
            signalId: `ads-z:${latest.provider}:${latest.currency}:${latest.day}`,
            category: 'ads_spend_anomaly',
            severity: Math.abs(z) >= 3.0 ? 'high' : 'medium',
            title: `Biến động bất thường chi tiêu ${latest.provider} (${latest.currency}) ngày ${latest.day}`,
            detail: `Chi tiêu ngày ${latest.day} đạt ${latest.spend.toLocaleString('en-US')} ${latest.currency} so với trung bình nền ${mean.toFixed(2)} ${latest.currency} (Z-score = ${z.toFixed(2)}).`,
            metricValue: Number(latest.spend.toFixed(2)),
            baselineMean: Number(mean.toFixed(2)),
            zScore: Number(z.toFixed(2)),
            currency: latest.currency,
            recommendedOwnerRole: 'marketing_manager',
            href: '/ads',
          }));
        }
      }
    }

    // 2. Canonical PostgreSQL counts (real tables: conversation_head_projection, commercial_envelope, lead, crm_customer, crm_service_case, crm_order)
    const countsRes = await this.db.query<{
      unlinked_convs: string; total_convs: string; total_leads: string; won_leads: string; lost_leads: string;
      total_customers: string; open_cases: string; total_orders: string;
    }>(
      `SELECT
         (SELECT COUNT(*)::text FROM conversation_head_projection chp
           JOIN source_receipt sr ON sr.workspace_id = chp.workspace_id AND sr.id = chp.last_receipt_id
          WHERE chp.workspace_id = $1 AND sr.lead_id IS NULL) AS unlinked_convs,
         (SELECT COUNT(*)::text FROM conversation_head_projection WHERE workspace_id = $1) AS total_convs,
         (SELECT COUNT(*)::text FROM lead WHERE workspace_id = $1) AS total_leads,
         (SELECT COUNT(*)::text FROM lead WHERE workspace_id = $1 AND status = 'Won') AS won_leads,
         (SELECT COUNT(*)::text FROM lead WHERE workspace_id = $1 AND status = 'Lost') AS lost_leads,
         (SELECT COUNT(*)::text FROM crm_customer WHERE workspace_id = $1) AS total_customers,
         (SELECT COUNT(*)::text FROM crm_service_case WHERE workspace_id = $1 AND status NOT IN ('resolved', 'closed')) AS open_cases,
         (SELECT COUNT(*)::text FROM crm_order WHERE workspace_id = $1) AS total_orders`,
      [actor.workspaceId],
    );

    const c = countsRes.rows[0];
    const unlinkedConvs = Number(c?.unlinked_convs ?? 0);
    const totalConvs = Number(c?.total_convs ?? 0);
    const totalLeads = Number(c?.total_leads ?? 0);
    const wonLeads = Number(c?.won_leads ?? 0);
    const lostLeads = Number(c?.lost_leads ?? 0);
    const totalCustomers = Number(c?.total_customers ?? 0);
    const openCases = Number(c?.open_cases ?? 0);
    const totalOrders = Number(c?.total_orders ?? 0);

    if (unlinkedConvs >= 10) {
      signals.push(Object.freeze({
        signalId: `inbox-unlinked:${actor.workspaceId}`,
        category: 'inbox_unlinked_backlog',
        severity: unlinkedConvs >= 50 ? 'high' : 'medium',
        title: `${unlinkedConvs}/${totalConvs} hội thoại Hộp thư chưa gắn Lead`,
        detail: 'Lượng lớn hội thoại chưa đi qua quy trình thẩm định (Qualification Candidate → Lead), có nguy cơ bỏ sót cơ hội bán hàng.',
        metricValue: unlinkedConvs,
        baselineMean: null,
        zScore: null,
        currency: null,
        recommendedOwnerRole: 'sales_manager',
        href: '/inbox',
      }));
    }

    if (openCases >= 5) {
      signals.push(Object.freeze({
        signalId: `cskh-open-cases:${actor.workspaceId}`,
        category: 'service_retention_risk',
        severity: openCases >= 15 ? 'high' : 'medium',
        title: `${openCases} phiếu CSKH đang mở cần ưu tiên giữ chân`,
        detail: 'Tồn đọng phiếu hỗ trợ/khiếu nại có thể làm tăng rủi ro rời bỏ khách hàng nếu không xử lý đúng hạn SLA.',
        metricValue: openCases,
        baselineMean: null,
        zScore: null,
        currency: null,
        recommendedOwnerRole: 'cskh_lead',
        href: '/operations',
      }));
    }

    // 3. Deterministic Baseline-Gated Predictive Readiness Models (zero fabricated probabilities!)
    const closedLeads = wonLeads + lostLeads;
    predictiveModels.push(Object.freeze({
      modelName: 'lead_conversion_propensity',
      status: closedLeads >= MIN_PREDICTIVE_SAMPLES ? 'STATISTICAL_ACTIVE' : 'INSUFFICIENT_HISTORICAL_DATA',
      observedSamples: closedLeads,
      requiredMinSamples: MIN_PREDICTIVE_SAMPLES,
      summary: closedLeads >= MIN_PREDICTIVE_SAMPLES
        ? `Tỷ lệ thắng lịch sử quan sát: ${((wonLeads / closedLeads) * 100).toFixed(1)}% (${wonLeads}/${closedLeads} Lead đã chốt).`
        : `Chưa đủ mẫu lịch sử Lead đã đóng (${closedLeads}/${MIN_PREDICTIVE_SAMPLES}) để chấm xác suất chuyển đổi đáng tin cậy.`,
      scoreSummary: closedLeads >= MIN_PREDICTIVE_SAMPLES ? { empiricalWinRatePct: Number(((wonLeads / closedLeads) * 100).toFixed(2)), closedLeads, activeLeads: totalLeads - closedLeads } : null,
      honestyDisclosure: 'Chỉ kích hoạt chấm điểm xác suất thống kê khi đủ tối thiểu 10 Lead đã chốt; tuyệt đối không dùng LLM đoán xác suất.',
    }));

    predictiveModels.push(Object.freeze({
      modelName: 'customer_churn_risk',
      status: totalCustomers >= MIN_PREDICTIVE_SAMPLES && totalOrders >= MIN_PREDICTIVE_SAMPLES ? 'STATISTICAL_ACTIVE' : 'INSUFFICIENT_HISTORICAL_DATA',
      observedSamples: Math.min(totalCustomers, totalOrders),
      requiredMinSamples: MIN_PREDICTIVE_SAMPLES,
      summary: totalCustomers >= MIN_PREDICTIVE_SAMPLES && totalOrders >= MIN_PREDICTIVE_SAMPLES
        ? `Đã kích hoạt giám sát rủi ro rời bỏ trên ${totalCustomers} khách hàng (${totalOrders} đơn hàng, ${openCases} phiếu CSKH mở).`
        : `Chưa đủ lịch sử giao dịch lặp lại (${totalOrders}/${MIN_PREDICTIVE_SAMPLES} đơn hàng) để ước lượng rủi ro rời bỏ.`,
      scoreSummary: totalCustomers >= MIN_PREDICTIVE_SAMPLES && totalOrders >= MIN_PREDICTIVE_SAMPLES ? { openCaseRatioPct: Number(((openCases / Math.max(1, totalCustomers)) * 100).toFixed(2)), totalCustomers, totalOrders } : null,
      honestyDisclosure: 'Chỉ số rủi ro giữ chân dựa trên dữ liệu CSKH & đơn hàng xác minh; không bịa xác suất churn.',
    }));

    if (options?.emitProposals && this.runtimeStore && (actor.role === 'admin' || actor.role === 'manager')) {
      const dateBucket = this.clock().toISOString().slice(0, 10);
      for (const sig of signals.filter((s) => s.severity === 'high').slice(0, 3)) {
        const upserted = await this.runtimeStore.upsertProposal({
          workspaceId: actor.workspaceId,
          runId: null,
          agentId: 'AG-10_EXECUTIVE_MASTER',
          templateId: 'PROACTIVE-Z',
          proposalKind: 'proactive_anomaly_alert',
          targetEntityType: 'workspace',
          targetEntityId: actor.workspaceId,
          title: sig.title.slice(0, 220),
          rationale: sig.detail.slice(0, 900),
          payloadJson: { signalId: sig.signalId, category: sig.category, metricValue: sig.metricValue, zScore: sig.zScore, href: sig.href },
          idempotencyKey: `proactive:${dateBucket}:${sig.signalId}`.slice(0, 120),
          createdBy: actor.userId,
        });
        emittedProposalIds.push(upserted.proposal.id);
      }
    }

    return Object.freeze({
      workspaceId: actor.workspaceId,
      generatedAt: this.clock().toISOString(),
      signals: Object.freeze(signals),
      predictiveModels: Object.freeze(predictiveModels),
      emittedProposalIds: Object.freeze(emittedProposalIds),
      autoSendForbidden: true as const,
      commercialStateMutated: false as const,
    });
  }
}
