import type { LineItemDraftInput } from '../domain/revenue/revenue-w1';
import type {
  AttributionRecord,
  ConvertQuoteResult,
  CorroboratePaymentResult,
  CrmPaymentEvidence,
  CrmQuote,
  OrderSourceSystem,
  OrderWithPaymentsAndRevenue,
  PaymentEntryKind,
  PaymentMethod,
  RevenueIntelligenceReport,
  RevenueIntelligenceWindow,
} from '../domain/revenue/revenue.types';

export const REVENUE_CONTINUITY_STORE = Symbol('REVENUE_CONTINUITY_STORE');
export const REVENUE_CONTINUITY_SERVICE = Symbol('REVENUE_CONTINUITY_SERVICE');
export const EXACT_ATTRIBUTION_STORE = Symbol('EXACT_ATTRIBUTION_STORE');

export type RevenueContinuityErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'LEAD_NOT_FOUND'
  | 'LEAD_ACCESS_DENIED'
  | 'CUSTOMER_NOT_FOUND'
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_INACTIVE'
  | 'ORDER_NOT_FOUND'
  | 'ORDER_TERMINAL'
  | 'PAYMENT_NOT_FOUND'
  | 'PAYMENT_ALREADY_FINALIZED'
  | 'CURRENCY_MISMATCH'
  | 'IDEMPOTENCY_CONFLICT'
  | 'QUOTE_NOT_FOUND'
  | 'QUOTE_STATE_INVALID'
  | 'DISCOUNT_APPROVAL_REQUIRED'
  | 'DISCOUNT_APPROVAL_STALE'
  | 'REVENUE_STORAGE_UNAVAILABLE';

export class RevenueContinuityError extends Error {
  constructor(
    readonly code: RevenueContinuityErrorCode,
    readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 503,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RevenueContinuityError';
  }
}

export const PRICING_APPROVAL_GUARD = Symbol('PRICING_APPROVAL_GUARD');

export interface PricingApprovalGuardPort {
  enforceSalesDiscountCap(
    ctx: { readonly workspaceId: string; readonly userId: string; readonly role: string },
    input: {
      readonly leadId: string | null;
      readonly dealId: string | null;
      readonly quoteId?: string | null;
      readonly lines?: readonly LineItemDraftInput[];
      readonly grossAmountMinor?: number | null;
      readonly discountMinor: number;
      readonly subtotalOverrideMinor?: number | null;
    },
  ): Promise<void>;
}

export interface ListOrdersStoreQuery {
  readonly leadId?: string;
  readonly customerId?: string;
  readonly authorizedSalesUserId?: string;
}

export interface CreateOrderStoreInput {
  readonly workspaceId: string;
  readonly leadId: string | null;
  readonly dealId: string | null;
  readonly customerId: string | null;
  readonly externalOrderRef: string | null;
  readonly sourceSystem: OrderSourceSystem;
  readonly grossAmountMinor?: number;
  readonly currency?: string | null;
  readonly discountMinor?: number;
  readonly lines?: readonly LineItemDraftInput[];
  readonly quoteId?: string | null;
  readonly idempotencyKey?: string | null;
  readonly requestFingerprint?: string | null;
  readonly notes: string | null;
  readonly actorId: string;
}

export interface RecordPaymentStoreInput {
  readonly workspaceId: string;
  readonly orderId: string;
  readonly entryKind: PaymentEntryKind;
  readonly amountMinor: number;
  readonly currency: string;
  readonly paymentMethod: PaymentMethod;
  readonly evidenceRef: string;
  readonly occurredAt: string | null;
  readonly idempotencyKey?: string | null;
  readonly requestFingerprint?: string | null;
  readonly actorId: string;
}

export interface CorroboratePaymentStoreInput {
  readonly workspaceId: string;
  readonly paymentId: string;
  readonly evidenceRef: string;
  readonly note: string | null;
  readonly windowDays: number;
  readonly actorId: string;
}

export interface RevenueIntelligenceStoreQuery {
  readonly workspaceId: string;
  readonly window: RevenueIntelligenceWindow;
  readonly now?: Date;
}

export interface CustomerAccessInfo {
  readonly customerId: string;
  readonly createdBy: string;
  readonly linkedLeadIds: readonly string[];
  readonly dealLeadIds: readonly string[];
}

export interface ListQuotesStoreQuery {
  readonly customerId?: string;
  readonly leadId?: string;
  readonly authorizedSalesUserId?: string;
}

export interface CreateQuoteStoreInput {
  readonly workspaceId: string;
  readonly customerId: string | null;
  readonly leadId: string | null;
  readonly dealId: string | null;
  readonly quoteNumber: string | null;
  readonly parentQuoteId: string | null;
  readonly lines: readonly LineItemDraftInput[];
  readonly discountMinor: number;
  readonly currency: string | null;
  readonly validUntil: string | null;
  readonly notes: string | null;
  readonly actorId: string;
}

export interface QuoteActionStoreInput {
  readonly workspaceId: string;
  readonly quoteId: string;
  readonly actorId: string;
}

export interface RevenueContinuityStore {
  readonly supportsScopedOrderList?: boolean;

  listOrders(
    workspaceId: string,
    query?: ListOrdersStoreQuery,
  ): Promise<readonly OrderWithPaymentsAndRevenue[]>;

  getOrder(
    workspaceId: string,
    orderId: string,
  ): Promise<OrderWithPaymentsAndRevenue | null>;

  createOrder(input: CreateOrderStoreInput): Promise<OrderWithPaymentsAndRevenue>;

  recordPaymentEvidence(
    input: RecordPaymentStoreInput,
  ): Promise<{ readonly payment: CrmPaymentEvidence; readonly order: OrderWithPaymentsAndRevenue }>;

  corroboratePaymentEvidence(
    input: CorroboratePaymentStoreInput,
  ): Promise<CorroboratePaymentResult>;

  listAttributionRecords(
    workspaceId: string,
    orderId: string,
  ): Promise<readonly AttributionRecord[]>;

  getRevenueIntelligence(
    query: RevenueIntelligenceStoreQuery,
  ): Promise<RevenueIntelligenceReport>;

  getCustomerAccessInfo(
    workspaceId: string,
    customerId: string,
  ): Promise<CustomerAccessInfo | null>;

  listQuotes(
    workspaceId: string,
    query?: ListQuotesStoreQuery,
  ): Promise<readonly CrmQuote[]>;

  getQuote(
    workspaceId: string,
    quoteId: string,
  ): Promise<CrmQuote | null>;

  createQuote(input: CreateQuoteStoreInput): Promise<CrmQuote>;

  issueQuote(input: QuoteActionStoreInput): Promise<CrmQuote>;

  acceptQuote(input: QuoteActionStoreInput): Promise<CrmQuote>;

  convertQuoteToOrder(input: QuoteActionStoreInput): Promise<ConvertQuoteResult>;
}

export interface ExactAttributionSnapshotRow {
  readonly id: string;
  readonly workspaceId: string;
  readonly orderId: string;
  readonly leadId: string | null;
  readonly modelVersion: string;
  readonly lastQualifyingChannel: string | null;
  readonly firstTouchChannel: string | null;
  readonly campaignRef: string | null;
  readonly corroboratedRevenueMinor: bigint;
  readonly currency: string;
  readonly status: 'attributed' | 'unknown';
  readonly unknownReason: string | null;
  readonly revisionSeq: number;
  readonly computedAt: string;
}

export interface ExactCurrencyConservationTotal {
  readonly attributedMinor: bigint;
  readonly unattributedMinor: bigint;
  readonly totalMinor: bigint;
  readonly attributedDecimal: string;
  readonly unattributedDecimal: string;
}

export interface ExactAttributionStorePort {
  recomputeForWorkspace(
    actor: { readonly workspaceId: string; readonly userId: string; readonly role: string; readonly isDemo: boolean },
    options?: {
      readonly accountNamespace?: string;
      readonly windowDays?: number;
      readonly touchpoints?: readonly Record<string, unknown>[];
    },
  ): Promise<{
    readonly persistedRows: readonly ExactAttributionSnapshotRow[];
    readonly totalsByCurrency: Readonly<Record<string, ExactCurrencyConservationTotal>>;
  }>;
  listLatestByWorkspace(workspaceId: string): Promise<readonly ExactAttributionSnapshotRow[]>;
  readCurrencyConservationTotals(
    workspaceId: string,
  ): Promise<Readonly<Record<string, ExactCurrencyConservationTotal>>>;
}

export const MARKETING_ATTRIBUTION_CONTINUITY_READER = Symbol('MARKETING_ATTRIBUTION_CONTINUITY_READER');

export interface MarketingAttributionContinuityPort {
  query(workspaceId: string, window?: '7d' | '30d' | 'all'): Promise<unknown>;
}
