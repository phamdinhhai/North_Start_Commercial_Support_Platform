import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  CatalogPricingSnapshot,
  CommercialDepthStore,
  CreateServiceCaseInput,
  ServiceCaseRecord,
  ServiceCaseSeverity,
  ServiceCaseStatus,
  UpdateServiceCaseStoreInput,
} from '../../ports/commercial-depth';
import type {
  AttributionOrderInput,
  ForecastDealInput,
  PricingPromotionRule,
  RevenueOrderFact,
  RevenuePaymentEventFact,
} from '../../domain/revenue/wave-de-commerce-analytics';
import type { PostgresService } from '../postgres/postgres.service';

type Row = Record<string, unknown>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(String(v)).toISOString());
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function mapCase(r: Row): ServiceCaseRecord {
  return Object.freeze({
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    customerId: String(r.customer_id),
    orderId: r.order_id === null ? null : String(r.order_id),
    title: String(r.title),
    category: String(r.category),
    severity: r.severity as ServiceCaseSeverity,
    status: r.status as ServiceCaseStatus,
    ownerUserId: r.owner_user_id === null ? null : String(r.owner_user_id),
    linkedConversationIds: Object.freeze(strArr(r.linked_conversation_ids)),
    responseSlaDueAt: iso(r.response_sla_due_at),
    responseSlaSatisfiedAt: iso(r.response_sla_satisfied_at),
    resolutionSlaDueAt: iso(r.resolution_sla_due_at),
    resolvedAt: iso(r.resolved_at),
    resolutionNote: r.resolution_note === null ? null : String(r.resolution_note),
    reopenCount: Number(r.reopen_count ?? 0),
    createdBy: String(r.created_by),
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  });
}

const TERMINAL_STAGE_RE = /(won|lost|closed|cancelled|enrolled|order_confirmed)/i;
const stageProbability = (stageKey: string): number => {
  const k = stageKey.toLowerCase();
  if (k.includes('proposal') || k.includes('quote') || k.includes('l6')) return 60;
  if (k.includes('qualif') || k.includes('l4')) return 40;
  if (k.includes('contact') || k.includes('l2')) return 25;
  return 15;
};

export class PgCommercialDepthStore implements CommercialDepthStore {
  constructor(private readonly db: PostgresService) {}

  async createServiceCase(ctx: AuthContext, input: CreateServiceCaseInput): Promise<ServiceCaseRecord> {
    return this.db.withTransaction(async (tx) => {
      const id = randomUUID();
      const res = await tx.query<Row>(
        `INSERT INTO crm_service_case (
           id, workspace_id, customer_id, order_id, title, category, severity, status,
           owner_user_id, linked_conversation_ids, response_sla_due_at, resolution_sla_due_at, created_by
         ) VALUES ($1,$2,$3::uuid,$4::uuid,$5,$6,$7,'new',$8,$9::text[],$10,$11,$12) RETURNING *`,
        [
          id, ctx.workspaceId, input.customerId, input.orderId, input.title, input.category, input.severity,
          input.ownerUserId, input.linkedConversationIds, input.responseSlaDueAt, input.resolutionSlaDueAt, ctx.userId,
        ],
      );
      const record = mapCase(res.rows[0]!);
      await tx.query(
        `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
         VALUES ('crm-service-case', $1, $2, $3, 'service_case.created', $4::jsonb)`,
        [record.id, ctx.workspaceId, ctx.userId, JSON.stringify({ customerId: record.customerId, severity: record.severity })],
      );
      return record;
    });
  }

  async getServiceCase(workspaceId: string, caseId: string): Promise<ServiceCaseRecord | null> {
    const r = await this.db.query<Row>('SELECT * FROM crm_service_case WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, caseId]);
    return r.rows[0] ? mapCase(r.rows[0]) : null;
  }

  async listServiceCases(
    workspaceId: string,
    filter: { readonly customerId?: string; readonly status?: ServiceCaseStatus; readonly scopedSalesUserId?: string; readonly limit: number },
  ): Promise<readonly ServiceCaseRecord[]> {
    const r = await this.db.query<Row>(
      `SELECT * FROM crm_service_case
        WHERE workspace_id=$1
          AND ($2::uuid IS NULL OR customer_id=$2::uuid)
          AND ($3::text IS NULL OR status=$3)
          AND ($4::text IS NULL OR owner_user_id=$4 OR created_by=$4)
        ORDER BY updated_at DESC, id DESC LIMIT $5`,
      [workspaceId, filter.customerId ?? null, filter.status ?? null, filter.scopedSalesUserId ?? null, filter.limit],
    );
    return r.rows.map(mapCase);
  }

  async updateServiceCase(ctx: AuthContext, input: UpdateServiceCaseStoreInput): Promise<ServiceCaseRecord | null> {
    return this.db.withTransaction(async (tx) => {
      const res = await tx.query<Row>(
        `UPDATE crm_service_case
            SET status=$3, linked_conversation_ids=$4::text[], response_sla_satisfied_at=$5,
                resolved_at=$6, resolution_note=$7, reopen_count=$8, updated_at=now()
          WHERE workspace_id=$1 AND id=$2::uuid RETURNING *`,
        [
          ctx.workspaceId, input.caseId, input.status, input.linkedConversationIds,
          input.responseSlaSatisfiedAt, input.resolvedAt, input.resolutionNote, input.reopenCount,
        ],
      );
      if (!res.rows[0]) return null;
      const record = mapCase(res.rows[0]);
      await tx.query(
        `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
         VALUES ('crm-service-case', $1, $2, $3, $4, $5::jsonb)`,
        [record.id, ctx.workspaceId, ctx.userId, input.auditEventType, JSON.stringify({ status: record.status, reopenCount: record.reopenCount })],
      );
      return record;
    });
  }

  async listForecastDeals(workspaceId: string): Promise<readonly ForecastDealInput[]> {
    const r = await this.db.query<Row>(
      `SELECT id, stage_key, expected_value_minor, currency, sub_status_category, expected_close_date, alternative_group_id
         FROM crm_deal WHERE workspace_id=$1`,
      [workspaceId],
    );
    return r.rows.map((row) => {
      const stageKey = String(row.stage_key ?? '');
      const closeRaw = row.expected_close_date;
      const expectedCloseDate = closeRaw ? new Date(String(closeRaw)).toISOString().slice(0, 10) : null;
      return Object.freeze({
        id: String(row.id),
        currency: String(row.currency ?? 'VND'),
        expectedValueMinor: Number(row.expected_value_minor ?? 0),
        probabilityPct: stageProbability(stageKey),
        isTerminal: TERMINAL_STAGE_RE.test(stageKey),
        subStatusCategory: (row.sub_status_category === 'cancel' || row.sub_status_category === 'delay' ? row.sub_status_category : 'active') as 'active' | 'delay' | 'cancel',
        expectedCloseDate,
        alternativeGroupId: row.alternative_group_id === null ? null : String(row.alternative_group_id),
      });
    });
  }

  async listRevenueOrdersAndPayments(workspaceId: string): Promise<{
    readonly orders: readonly RevenueOrderFact[];
    readonly paymentEvents: readonly RevenuePaymentEventFact[];
  }> {
    const [ordRes, payRes] = await Promise.all([
      this.db.query<Row>(
        `SELECT id, lead_id, currency, gross_amount_minor, order_status, created_at FROM crm_order WHERE workspace_id=$1`,
        [workspaceId],
      ),
      this.db.query<Row>(
        `SELECT id, order_id, currency, entry_kind, verification_status, amount_minor, COALESCE(occurred_at, created_at) AS eff_at
           FROM crm_payment_evidence WHERE workspace_id=$1`,
        [workspaceId],
      ),
    ]);
    const orders: RevenueOrderFact[] = ordRes.rows.map((r) => Object.freeze({
      orderId: String(r.id),
      leadId: r.lead_id === null ? null : String(r.lead_id),
      currency: String(r.currency),
      grossAmountMinor: Number(r.gross_amount_minor),
      orderStatus: (r.order_status === 'cancelled' || r.order_status === 'refunded' ? 'cancelled' : r.order_status === 'draft' ? 'draft' : 'confirmed') as 'draft' | 'confirmed' | 'cancelled',
      createdAtIso: iso(r.created_at)!,
    }));
    const paymentEvents: RevenuePaymentEventFact[] = payRes.rows.map((r) => Object.freeze({
      eventId: String(r.id),
      orderId: String(r.order_id),
      currency: String(r.currency),
      kind: (r.entry_kind === 'refund' ? 'refund' : 'payment') as 'payment' | 'refund',
      verificationStatus: (r.verification_status === 'corroborated' || r.verification_status === 'disputed' ? r.verification_status : 'claimed') as 'claimed' | 'corroborated' | 'disputed',
      amountMinor: Number(r.amount_minor),
      occurredAtIso: iso(r.eff_at)!,
    }));
    return { orders, paymentEvents };
  }

  async listAttributionOrders(workspaceId: string): Promise<readonly AttributionOrderInput[]> {
    const r = await this.db.query<Row>(
      `SELECT order_id, currency, corroborated_revenue_minor, first_touch_channel, last_qualifying_channel, campaign_ref, status
         FROM attribution_record WHERE workspace_id=$1`,
      [workspaceId],
    );
    return r.rows.map((row) => {
      const touchpoints: string[] = [];
      if (row.status === 'attributed') {
        const first = row.first_touch_channel ? String(row.first_touch_channel) : null;
        const last = row.campaign_ref ? String(row.campaign_ref) : (row.last_qualifying_channel ? String(row.last_qualifying_channel) : null);
        if (first && first !== 'unknown') touchpoints.push(first);
        if (last && last !== 'unknown' && last !== first) touchpoints.push(last);
      }
      return Object.freeze({
        orderId: String(row.order_id),
        currency: String(row.currency),
        verifiedMinor: Number(row.corroborated_revenue_minor),
        touchpointCampaignIds: Object.freeze(touchpoints),
      });
    });
  }

  async loadCatalogPricingSnapshot(workspaceId: string, productId: string): Promise<CatalogPricingSnapshot | null> {
    const prodRes = await this.db.query<Row>(
      `SELECT id, price_minor, currency FROM crm_product_catalog WHERE workspace_id=$1 AND id=$2::uuid AND active=TRUE LIMIT 1`,
      [workspaceId, productId],
    );
    const prod = prodRes.rows[0];
    if (!prod) return null;
    const polRes = await this.db.query<Row>(
      `SELECT policy_code, policy_kind, eligible_segment, discount_pct, max_sales_discount_pct, allow_stacking, effective_from, effective_until
         FROM crm_pricing_policy WHERE workspace_id=$1 AND active=TRUE`,
      [workspaceId],
    );
    let salesMaxDiscountPct = 10;
    const promotions: PricingPromotionRule[] = [];
    for (const p of polRes.rows) {
      if (p.policy_kind === 'sales_discount_cap') {
        salesMaxDiscountPct = Number(p.max_sales_discount_pct ?? p.discount_pct ?? 10);
      } else if (p.policy_kind === 'promotion') {
        promotions.push(Object.freeze({
          policyCode: String(p.policy_code),
          eligibleSegment: String(p.eligible_segment) as PricingPromotionRule['eligibleSegment'],
          discountPct: Number(p.discount_pct ?? 0),
          allowStacking: Boolean(p.allow_stacking),
          effectiveFromIso: iso(p.effective_from)!,
          effectiveUntilIso: iso(p.effective_until),
        }));
      }
    }
    return Object.freeze({
      productId: String(prod.id),
      unitPriceMinor: Number(prod.price_minor),
      currency: String(prod.currency),
      salesMaxDiscountPct,
      promotions: Object.freeze(promotions),
    });
  }
}
