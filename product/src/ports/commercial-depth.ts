import type { AuthContext } from './auth';
import type {
  AttributionOrderInput,
  ForecastDealInput,
  PricingPromotionRule,
  RevenueOrderFact,
  RevenuePaymentEventFact,
} from '../domain/revenue/wave-de-commerce-analytics';

/**
 * Waves D & E Commercial Depth Port (BG-17, BG-18, BG-20, BG-22, BG-25, BG-26, BG-27).
 */
export const COMMERCIAL_DEPTH_STORE = Symbol('COMMERCIAL_DEPTH_STORE');

export class CommercialDepthError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export type ServiceCaseSeverity = 'low' | 'normal' | 'high' | 'critical';
export type ServiceCaseStatus =
  | 'new' | 'assigned' | 'in_progress' | 'waiting_customer' | 'waiting_internal'
  | 'escalated' | 'resolved' | 'closed' | 'reopened';

export interface ServiceCaseRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly orderId: string | null;
  readonly title: string;
  readonly category: string;
  readonly severity: ServiceCaseSeverity;
  readonly status: ServiceCaseStatus;
  readonly ownerUserId: string | null;
  readonly linkedConversationIds: readonly string[];
  readonly responseSlaDueAt: string | null;
  readonly responseSlaSatisfiedAt: string | null;
  readonly resolutionSlaDueAt: string | null;
  readonly resolvedAt: string | null;
  readonly resolutionNote: string | null;
  readonly reopenCount: number;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateServiceCaseInput {
  readonly customerId: string;
  readonly orderId: string | null;
  readonly title: string;
  readonly category: string;
  readonly severity: ServiceCaseSeverity;
  readonly ownerUserId: string | null;
  readonly linkedConversationIds: readonly string[];
  readonly responseSlaDueAt: string | null;
  readonly resolutionSlaDueAt: string | null;
}

export interface UpdateServiceCaseStoreInput {
  readonly caseId: string;
  readonly status: ServiceCaseStatus;
  readonly linkedConversationIds: readonly string[];
  readonly responseSlaSatisfiedAt: string | null;
  readonly resolvedAt: string | null;
  readonly resolutionNote: string | null;
  readonly reopenCount: number;
  readonly auditEventType: string;
}

export interface CatalogPricingSnapshot {
  readonly productId: string;
  readonly unitPriceMinor: number;
  readonly currency: string;
  readonly salesMaxDiscountPct: number;
  readonly promotions: readonly PricingPromotionRule[];
}

export interface CommercialDepthStore {
  createServiceCase(ctx: AuthContext, input: CreateServiceCaseInput): Promise<ServiceCaseRecord>;
  getServiceCase(workspaceId: string, caseId: string): Promise<ServiceCaseRecord | null>;
  listServiceCases(
    workspaceId: string,
    filter: { readonly customerId?: string; readonly status?: ServiceCaseStatus; readonly scopedSalesUserId?: string; readonly limit: number },
  ): Promise<readonly ServiceCaseRecord[]>;
  updateServiceCase(ctx: AuthContext, input: UpdateServiceCaseStoreInput): Promise<ServiceCaseRecord | null>;

  listForecastDeals(workspaceId: string): Promise<readonly ForecastDealInput[]>;
  listRevenueOrdersAndPayments(workspaceId: string): Promise<{
    readonly orders: readonly RevenueOrderFact[];
    readonly paymentEvents: readonly RevenuePaymentEventFact[];
  }>;
  listAttributionOrders(workspaceId: string): Promise<readonly AttributionOrderInput[]>;
  loadCatalogPricingSnapshot(workspaceId: string, productId: string): Promise<CatalogPricingSnapshot | null>;
}
