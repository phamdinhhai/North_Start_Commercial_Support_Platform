import type {
  AttributionRecord,
  CorroboratePaymentResult,
  CrmPaymentEvidence,
  OrderSourceSystem,
  OrderWithPaymentsAndRevenue,
  PaymentEntryKind,
  PaymentMethod,
  RevenueIntelligenceReport,
  RevenueIntelligenceWindow,
} from '../domain/revenue/revenue.types';

export const REVENUE_CONTINUITY_STORE = Symbol('REVENUE_CONTINUITY_STORE');
export const REVENUE_CONTINUITY_SERVICE = Symbol('REVENUE_CONTINUITY_SERVICE');

export type RevenueContinuityErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'LEAD_NOT_FOUND'
  | 'LEAD_ACCESS_DENIED'
  | 'ORDER_NOT_FOUND'
  | 'PAYMENT_NOT_FOUND'
  | 'PAYMENT_ALREADY_FINALIZED'
  | 'CURRENCY_MISMATCH'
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

export interface ListOrdersStoreQuery {
  readonly leadId?: string;
}

export interface CreateOrderStoreInput {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly dealId: string | null;
  readonly customerId: string | null;
  readonly externalOrderRef: string | null;
  readonly sourceSystem: OrderSourceSystem;
  readonly grossAmountMinor: number;
  readonly currency: string;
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

export interface RevenueContinuityStore {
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
}
