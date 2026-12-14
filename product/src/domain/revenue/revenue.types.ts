/**
 * Domain types for Closed-Loop Revenue Continuity, Order/Payment Evidence,
 * and Multi-Model Attribution (M4 / J08 — ADR-008, I-05, I-08, I-09).
 *
 * Canonical separation:
 *   Commercial Outcome (Won) != Order != Payment Evidence != Verified Revenue
 */

export const ATTRIBUTION_MODEL_VERSION = 'adr008-v1' as const;
export const DEFAULT_ATTRIBUTION_WINDOW_DAYS = 30;
export const VERIFIED_REVENUE_RULE = 'ONLY_CORROBORATED_PAYMENTS_MINUS_REFUNDS' as const;
export const PAYMENT_NOT_CORROBORATED_REASON = 'PAYMENT_NOT_CORROBORATED' as const;
export const CHANNEL_NOT_OBSERVED_REASON = 'CHANNEL_NOT_OBSERVED' as const;
export const NO_CORROBORATED_REVENUE_REASON = 'NO_CORROBORATED_REVENUE' as const;
export const DIRECT_CUSTOMER_ORDER_NO_LEAD_REASON = 'DIRECT_CUSTOMER_ORDER_NO_LEAD' as const;

export const ORDER_MODELS = ['legacy_gross', 'itemized_w1'] as const;
export type OrderModel = (typeof ORDER_MODELS)[number];

export const QUOTE_STATUSES = [
  'draft',
  'issued',
  'accepted',
  'superseded',
  'cancelled',
  'converted',
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const ORDER_SOURCE_SYSTEMS = ['native_crm', 'pancake_pos', 'external_crm'] as const;
export type OrderSourceSystem = (typeof ORDER_SOURCE_SYSTEMS)[number];

export const ORDER_STATUSES = [
  'draft',
  'confirmed',
  'partially_paid',
  'paid',
  'cancelled',
  'refunded',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_ENTRY_KINDS = ['payment', 'refund'] as const;
export type PaymentEntryKind = (typeof PAYMENT_ENTRY_KINDS)[number];

export const PAYMENT_METHODS = ['bank_transfer', 'cash', 'card', 'cod', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_VERIFICATION_STATUSES = ['claimed', 'corroborated', 'disputed'] as const;
export type PaymentVerificationStatus = (typeof PAYMENT_VERIFICATION_STATUSES)[number];

export const ATTRIBUTION_STATUSES = ['attributed', 'unknown'] as const;
export type AttributionStatus = (typeof ATTRIBUTION_STATUSES)[number];

export const REVENUE_INTELLIGENCE_WINDOWS = ['7d', '30d', 'all'] as const;
export type RevenueIntelligenceWindow = (typeof REVENUE_INTELLIGENCE_WINDOWS)[number];

export type VerifiedRevenueStatus = 'CORROBORATED' | 'UNKNOWN';
export type RoasStatus = 'COMPUTED' | 'UNKNOWN';
export type CompletenessDisclosure = 'COMPLETE' | 'PARTIAL' | 'UNKNOWN';

export interface CrmOrder {
  readonly id: string;
  readonly workspaceId: string;
  readonly leadId: string | null;
  readonly dealId: string | null;
  readonly customerId: string | null;
  readonly externalOrderRef: string | null;
  readonly sourceSystem: OrderSourceSystem;
  readonly orderStatus: OrderStatus;
  readonly orderModel: OrderModel;
  readonly subtotalMinor: number | null;
  readonly discountMinor: number;
  readonly grossAmountMinor: number;
  readonly currency: string;
  readonly quoteId: string | null;
  readonly idempotencyKey?: string | null;
  readonly notes: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CrmOrderLineItem {
  readonly id: string;
  readonly workspaceId: string;
  readonly orderId: string;
  readonly lineIndex: number;
  readonly productId: string | null;
  readonly priceRevisionId: string | null;
  readonly productCodeSnapshot: string;
  readonly productNameSnapshot: string;
  readonly descriptionSnapshot: string | null;
  readonly unitLabelSnapshot: string | null;
  readonly quantity: number;
  readonly unitPriceMinor: number;
  readonly discountMinor: number;
  readonly lineTotalMinor: number;
  readonly currency: string;
  readonly createdAt: string;
}

export interface CrmPaymentEvidence {
  readonly id: string;
  readonly workspaceId: string;
  readonly orderId: string;
  readonly entryKind: PaymentEntryKind;
  readonly amountMinor: number;
  readonly currency: string;
  readonly paymentMethod: PaymentMethod;
  readonly verificationStatus: PaymentVerificationStatus;
  readonly evidenceRef: string;
  readonly recordedBy: string;
  readonly verifiedBy: string | null;
  readonly verifiedAt: string | null;
  readonly occurredAt: string | null;
  readonly version: number;
  readonly idempotencyKey?: string | null;
  readonly createdAt: string;
}

export interface AttributionRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly orderId: string;
  readonly leadId: string | null;
  readonly modelVersion: string;
  readonly lastQualifyingChannel: string;
  readonly firstTouchChannel: string;
  readonly campaignRef: string | null;
  readonly windowDays: number;
  readonly corroboratedRevenueMinor: number;
  readonly currency: string;
  readonly status: AttributionStatus;
  readonly unknownReason: string | null;
  readonly revisionSeq?: number | null;
  readonly computedAt: string;
}

export interface OrderRevenueSummary {
  readonly claimedNetMinor: number;
  readonly verifiedRevenueMinor: number;
  readonly verifiedRevenueStatus: VerifiedRevenueStatus;
  readonly unknownReason: string | null;
}

export interface OrderWithPaymentsAndRevenue extends CrmOrder, OrderRevenueSummary {
  readonly lineItems: readonly CrmOrderLineItem[];
  readonly payments: readonly CrmPaymentEvidence[];
  readonly latestAttribution: AttributionRecord | null;
}

export interface CrmQuoteLineItem {
  readonly id: string;
  readonly workspaceId: string;
  readonly quoteId: string;
  readonly lineIndex: number;
  readonly productId: string | null;
  readonly priceRevisionId: string | null;
  readonly productCodeSnapshot: string;
  readonly productNameSnapshot: string;
  readonly descriptionSnapshot: string | null;
  readonly unitLabelSnapshot: string | null;
  readonly quantity: number;
  readonly unitPriceMinor: number;
  readonly discountMinor: number;
  readonly lineTotalMinor: number;
  readonly currency: string;
  readonly createdAt: string;
}

export interface CrmQuote {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly leadId: string | null;
  readonly dealId: string | null;
  readonly quoteNumber: string;
  readonly versionNo: number;
  readonly parentQuoteId: string | null;
  readonly status: QuoteStatus;
  readonly currency: string;
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly totalMinor: number;
  readonly validUntil: string | null;
  readonly notes: string | null;
  readonly issuedAt: string | null;
  readonly issuedBy: string | null;
  readonly acceptedAt: string | null;
  readonly acceptedBy: string | null;
  readonly convertedOrderId: string | null;
  readonly conversionIdempotencyKey: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lineItems: readonly CrmQuoteLineItem[];
}

export interface ConvertQuoteResult {
  readonly quote: CrmQuote;
  readonly order: OrderWithPaymentsAndRevenue;
}

export interface CurrencyRevenueTotal {
  readonly currency: string;
  readonly grossOrdersMinor: number;
  readonly claimedPaymentsMinor: number;
  readonly verifiedRevenueMinor: number;
  readonly refundedMinor: number;
  readonly corroboratedOrdersCount: number;
  readonly uncorroboratedOrdersCount: number;
}

export interface AcquisitionToRevenueRow {
  readonly channel: string;
  readonly leads: number;
  readonly deals: number;
  readonly wonDeals: number;
  readonly corroboratedOrders: number;
  readonly lastTouchVerifiedByCurrency: Readonly<Record<string, number>>;
  readonly firstTouchVerifiedByCurrency: Readonly<Record<string, number>>;
  readonly adSpendByCurrency: Readonly<Record<string, number>>;
  readonly roasStatus: RoasStatus;
}

export interface FunnelLeakageReport {
  readonly totalLeads: number;
  readonly unassignedLeads: number;
  readonly leadsWithDeal: number;
  readonly dealsWon: number;
  readonly ordersCreated: number;
  readonly ordersCorroborated: number;
  readonly conversionLeadToOrderPct: number | null;
  readonly conversionOrderToVerifiedPct: number | null;
}

export interface StatusOccurrenceRow {
  readonly stageKey: string;
  readonly distinctLeads: number;
  readonly totalTransitions: number;
  readonly currentlyInStage: number;
}

export interface RevenueIntelligenceDisclosures {
  readonly completeness: CompletenessDisclosure;
  readonly revenueRule: typeof VERIFIED_REVENUE_RULE;
  readonly mixedCurrencySummed: false;
}

export interface RevenueIntelligenceReport {
  readonly window: RevenueIntelligenceWindow;
  readonly modelVersion: typeof ATTRIBUTION_MODEL_VERSION;
  readonly attributionWindowDays: number;
  readonly generatedAt: string;
  readonly currencyTotals: readonly CurrencyRevenueTotal[];
  readonly acquisitionToRevenue: readonly AcquisitionToRevenueRow[];
  readonly funnelLeakage: FunnelLeakageReport;
  readonly statusOccurrence: readonly StatusOccurrenceRow[];
  readonly disclosures: RevenueIntelligenceDisclosures;
}

export interface CorroboratePaymentResult {
  readonly payment: CrmPaymentEvidence;
  readonly order: OrderWithPaymentsAndRevenue;
  readonly attribution: AttributionRecord;
}
