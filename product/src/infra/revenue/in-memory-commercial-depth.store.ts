import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  CatalogPricingSnapshot,
  CommercialDepthStore,
  CreateServiceCaseInput,
  ServiceCaseRecord,
  ServiceCaseStatus,
  UpdateServiceCaseStoreInput,
} from '../../ports/commercial-depth';
import type {
  AttributionOrderInput,
  ForecastDealInput,
  RevenueOrderFact,
  RevenuePaymentEventFact,
} from '../../domain/revenue/wave-de-commerce-analytics';

/** Local/test in-memory store for CommercialDepthService (durable modes use PgCommercialDepthStore). */
export class InMemoryCommercialDepthStore implements CommercialDepthStore {
  private readonly cases = new Map<string, ServiceCaseRecord>();
  private readonly deals = new Map<string, ForecastDealInput[]>();
  private readonly orders = new Map<string, RevenueOrderFact[]>();
  private readonly payments = new Map<string, RevenuePaymentEventFact[]>();
  private readonly attributions = new Map<string, AttributionOrderInput[]>();
  private readonly pricing = new Map<string, CatalogPricingSnapshot>();

  seedForecastDeals(workspaceId: string, items: ForecastDealInput[]): void { this.deals.set(workspaceId, items); }
  seedRevenue(workspaceId: string, orders: RevenueOrderFact[], payments: RevenuePaymentEventFact[]): void {
    this.orders.set(workspaceId, orders);
    this.payments.set(workspaceId, payments);
  }
  seedAttributions(workspaceId: string, items: AttributionOrderInput[]): void { this.attributions.set(workspaceId, items); }
  seedPricing(workspaceId: string, snapshot: CatalogPricingSnapshot): void { this.pricing.set(`${workspaceId}:${snapshot.productId}`, snapshot); }

  async createServiceCase(ctx: AuthContext, input: CreateServiceCaseInput): Promise<ServiceCaseRecord> {
    const now = new Date().toISOString();
    const record: ServiceCaseRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, customerId: input.customerId, orderId: input.orderId,
      title: input.title, category: input.category, severity: input.severity, status: 'new',
      ownerUserId: input.ownerUserId, linkedConversationIds: Object.freeze([...input.linkedConversationIds]),
      responseSlaDueAt: input.responseSlaDueAt, responseSlaSatisfiedAt: null,
      resolutionSlaDueAt: input.resolutionSlaDueAt, resolvedAt: null, resolutionNote: null,
      reopenCount: 0, createdBy: ctx.userId, createdAt: now, updatedAt: now,
    });
    this.cases.set(record.id, record);
    return record;
  }

  async getServiceCase(workspaceId: string, caseId: string): Promise<ServiceCaseRecord | null> {
    const c = this.cases.get(caseId);
    return c && c.workspaceId === workspaceId ? c : null;
  }

  async listServiceCases(
    workspaceId: string,
    filter: { readonly customerId?: string; readonly status?: ServiceCaseStatus; readonly scopedSalesUserId?: string; readonly limit: number },
  ): Promise<readonly ServiceCaseRecord[]> {
    return [...this.cases.values()]
      .filter((c) =>
        c.workspaceId === workspaceId
        && (!filter.customerId || c.customerId === filter.customerId)
        && (!filter.status || c.status === filter.status)
        && (!filter.scopedSalesUserId || c.ownerUserId === filter.scopedSalesUserId || c.createdBy === filter.scopedSalesUserId))
      .slice(0, filter.limit);
  }

  async updateServiceCase(ctx: AuthContext, input: UpdateServiceCaseStoreInput): Promise<ServiceCaseRecord | null> {
    const cur = this.cases.get(input.caseId);
    if (!cur || cur.workspaceId !== ctx.workspaceId) return null;
    const next: ServiceCaseRecord = Object.freeze({
      ...cur,
      status: input.status,
      linkedConversationIds: Object.freeze([...input.linkedConversationIds]),
      responseSlaSatisfiedAt: input.responseSlaSatisfiedAt,
      resolvedAt: input.resolvedAt,
      resolutionNote: input.resolutionNote,
      reopenCount: input.reopenCount,
      updatedAt: new Date().toISOString(),
    });
    this.cases.set(next.id, next);
    return next;
  }

  async listForecastDeals(workspaceId: string): Promise<readonly ForecastDealInput[]> { return this.deals.get(workspaceId) ?? []; }
  async listRevenueOrdersAndPayments(workspaceId: string) {
    return { orders: this.orders.get(workspaceId) ?? [], paymentEvents: this.payments.get(workspaceId) ?? [] };
  }
  async listAttributionOrders(workspaceId: string): Promise<readonly AttributionOrderInput[]> { return this.attributions.get(workspaceId) ?? []; }
  async loadCatalogPricingSnapshot(workspaceId: string, productId: string): Promise<CatalogPricingSnapshot | null> {
    return this.pricing.get(`${workspaceId}:${productId}`) ?? null;
  }
}
