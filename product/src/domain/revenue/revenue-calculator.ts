import {
  ATTRIBUTION_MODEL_VERSION,
  CHANNEL_NOT_OBSERVED_REASON,
  DEFAULT_ATTRIBUTION_WINDOW_DAYS,
  DIRECT_CUSTOMER_ORDER_NO_LEAD_REASON,
  NO_CORROBORATED_REVENUE_REASON,
  PAYMENT_NOT_CORROBORATED_REASON,
  type AttributionStatus,
  type CompletenessDisclosure,
  type CrmOrder,
  type CrmPaymentEvidence,
  type CurrencyRevenueTotal,
  type FunnelLeakageReport,
  type OrderRevenueSummary,
  type OrderStatus,
  type OrderWithPaymentsAndRevenue,
  type RoasStatus,
} from './revenue.types';

const ZERO_DECIMAL_CURRENCIES = new Set(['VND', 'JPY', 'KRW', 'IDR', 'CLP', 'PYG', 'UGX']);

/**
 * Pure verified-revenue computation for a single order (I-08, ADR-008).
 *
 * Rules:
 * - Only `corroborated` payments minus `corroborated` refunds count toward `verifiedRevenueMinor`.
 * - `claimed` and `disputed` payments NEVER increase `verifiedRevenueMinor`.
 * - Entries whose currency does not match `order.currency` are never summed into the order total.
 * - Orders with zero corroborated payments MUST surface `verifiedRevenueStatus: 'UNKNOWN'`
 *   with `unknownReason: 'PAYMENT_NOT_CORROBORATED'`.
 */
export function computeOrderRevenueSummary(
  order: Pick<CrmOrder, 'currency'>,
  payments: readonly CrmPaymentEvidence[],
): OrderRevenueSummary {
  let claimedPaymentMinor = 0;
  let claimedRefundMinor = 0;
  let corroboratedPaymentMinor = 0;
  let corroboratedRefundMinor = 0;
  let corroboratedPaymentsCount = 0;

  for (const entry of payments) {
    if (entry.currency !== order.currency) continue;
    if (entry.verificationStatus === 'claimed') {
      if (entry.entryKind === 'payment') claimedPaymentMinor += entry.amountMinor;
      else claimedRefundMinor += entry.amountMinor;
    } else if (entry.verificationStatus === 'corroborated') {
      if (entry.entryKind === 'payment') {
        corroboratedPaymentMinor += entry.amountMinor;
        corroboratedPaymentsCount += 1;
      } else {
        corroboratedRefundMinor += entry.amountMinor;
      }
    }
  }

  const claimedNetMinor = claimedPaymentMinor - claimedRefundMinor;
  const verifiedRevenueMinor = corroboratedPaymentMinor - corroboratedRefundMinor;

  if (corroboratedPaymentsCount === 0) {
    return Object.freeze({
      claimedNetMinor,
      verifiedRevenueMinor: 0,
      verifiedRevenueStatus: 'UNKNOWN',
      unknownReason: PAYMENT_NOT_CORROBORATED_REASON,
    });
  }

  return Object.freeze({
    claimedNetMinor,
    verifiedRevenueMinor,
    verifiedRevenueStatus: 'CORROBORATED',
    unknownReason: null,
  });
}

/**
 * Deterministic order status derivation after a payment or refund is corroborated.
 * Claimed payments NEVER transition an order to `partially_paid`, `paid`, or `refunded`.
 */
export function deriveOrderStatusFromCorroboratedPayments(
  currentStatus: OrderStatus,
  grossAmountMinor: number,
  currency: string,
  payments: readonly CrmPaymentEvidence[],
): OrderStatus {
  if (currentStatus === 'cancelled') {
    return 'cancelled';
  }
  let corroboratedPayments = 0;
  let corroboratedRefunds = 0;

  for (const entry of payments) {
    if (entry.currency !== currency || entry.verificationStatus !== 'corroborated') continue;
    if (entry.entryKind === 'payment') corroboratedPayments += entry.amountMinor;
    else corroboratedRefunds += entry.amountMinor;
  }

  const netCorroborated = corroboratedPayments - corroboratedRefunds;

  if (corroboratedRefunds > 0 && netCorroborated <= 0) {
    return 'refunded';
  }
  if (corroboratedPayments === 0) {
    return currentStatus;
  }
  if (netCorroborated >= grossAmountMinor) {
    return 'paid';
  }
  if (netCorroborated > 0) {
    return 'partially_paid';
  }
  return 'refunded';
}

export function normalizeChannelName(raw: string | null | undefined): string {
  if (!raw) return 'unknown';
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return 'unknown';
  const base = trimmed.includes(':') ? trimmed.split(':')[0]!.trim() : trimmed;
  return base || 'unknown';
}

export function mapAdsProviderToChannel(provider: string): string {
  const normalized = provider.trim().toLowerCase();
  if (normalized === 'meta-ads') return 'meta';
  if (normalized === 'tiktok-ads') return 'tiktok';
  if (normalized === 'google-ads') return 'google';
  return normalized || 'unknown';
}

export interface AttributionDraftInput {
  readonly sourceChannel: string | null | undefined;
  readonly firstTouchChannel?: string | null | undefined;
  readonly campaignRef?: string | null | undefined;
  readonly windowDays?: number;
  readonly corroboratedRevenueMinor: number;
  readonly currency: string;
  readonly directCustomerOrderWithoutLead?: boolean;
}

export interface AttributionDraft {
  readonly modelVersion: typeof ATTRIBUTION_MODEL_VERSION;
  readonly lastQualifyingChannel: string;
  readonly firstTouchChannel: string;
  readonly campaignRef: string | null;
  readonly windowDays: number;
  readonly corroboratedRevenueMinor: number;
  readonly currency: string;
  readonly status: AttributionStatus;
  readonly unknownReason: string | null;
}

/**
 * Computes an append-only ADR-008 attribution record snapshot.
 * Never fabricates channel lineage: falls back to `unknown` with explicit `unknownReason` (I-08).
 */
export function buildAttributionDraft(input: AttributionDraftInput): AttributionDraft {
  const windowDays = input.windowDays ?? DEFAULT_ATTRIBUTION_WINDOW_DAYS;

  if (input.directCustomerOrderWithoutLead) {
    return Object.freeze({
      modelVersion: ATTRIBUTION_MODEL_VERSION,
      lastQualifyingChannel: 'direct',
      firstTouchChannel: 'direct',
      campaignRef: input.campaignRef?.trim() || null,
      windowDays,
      corroboratedRevenueMinor: input.corroboratedRevenueMinor,
      currency: input.currency,
      status: 'unknown',
      unknownReason:
        input.corroboratedRevenueMinor <= 0
          ? NO_CORROBORATED_REVENUE_REASON
          : DIRECT_CUSTOMER_ORDER_NO_LEAD_REASON,
    });
  }

  const lastQualifyingChannel = normalizeChannelName(input.sourceChannel);
  const firstTouchChannel = normalizeChannelName(input.firstTouchChannel ?? input.sourceChannel);

  let status: AttributionStatus = 'attributed';
  let unknownReason: string | null = null;

  if (lastQualifyingChannel === 'unknown') {
    status = 'unknown';
    unknownReason = CHANNEL_NOT_OBSERVED_REASON;
  } else if (input.corroboratedRevenueMinor <= 0) {
    status = 'unknown';
    unknownReason = NO_CORROBORATED_REVENUE_REASON;
  }

  return Object.freeze({
    modelVersion: ATTRIBUTION_MODEL_VERSION,
    lastQualifyingChannel,
    firstTouchChannel,
    campaignRef: input.campaignRef?.trim() || null,
    windowDays,
    corroboratedRevenueMinor: input.corroboratedRevenueMinor,
    currency: input.currency,
    status,
    unknownReason,
  });
}

/**
 * Aggregates order & payment totals strictly grouped by ISO currency code.
 * Mixed currencies (e.g. VND and USD) are NEVER summed together (I-08, ADR-008).
 */
export function computeCurrencyTotals(
  orders: readonly OrderWithPaymentsAndRevenue[],
): readonly CurrencyRevenueTotal[] {
  const buckets = new Map<
    string,
    {
      grossOrdersMinor: number;
      claimedPaymentsMinor: number;
      verifiedRevenueMinor: number;
      refundedMinor: number;
      corroboratedOrdersCount: number;
      uncorroboratedOrdersCount: number;
    }
  >();

  for (const order of orders) {
    const bucket = buckets.get(order.currency) ?? {
      grossOrdersMinor: 0,
      claimedPaymentsMinor: 0,
      verifiedRevenueMinor: 0,
      refundedMinor: 0,
      corroboratedOrdersCount: 0,
      uncorroboratedOrdersCount: 0,
    };

    bucket.grossOrdersMinor += order.grossAmountMinor;
    bucket.verifiedRevenueMinor += order.verifiedRevenueMinor;

    if (order.verifiedRevenueStatus === 'CORROBORATED') {
      bucket.corroboratedOrdersCount += 1;
    } else {
      bucket.uncorroboratedOrdersCount += 1;
    }

    for (const payment of order.payments) {
      if (payment.currency !== order.currency) continue;
      if (payment.entryKind === 'payment' && payment.verificationStatus === 'claimed') {
        bucket.claimedPaymentsMinor += payment.amountMinor;
      } else if (payment.entryKind === 'refund' && payment.verificationStatus === 'corroborated') {
        bucket.refundedMinor += payment.amountMinor;
      }
    }

    buckets.set(order.currency, bucket);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, bucket]) => Object.freeze({ currency, ...bucket }));
}

export function roundPercentage(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 10_000) / 100;
}

export function computeFunnelLeakage(input: {
  readonly totalLeads: number;
  readonly unassignedLeads: number;
  readonly leadsWithDeal: number;
  readonly dealsWon: number;
  readonly ordersCreated: number;
  readonly ordersCorroborated: number;
  readonly leadsWithOrder?: number;
}): FunnelLeakageReport {
  const leadNumerator = input.leadsWithOrder ?? Math.min(input.ordersCreated, input.totalLeads);
  return Object.freeze({
    totalLeads: input.totalLeads,
    unassignedLeads: input.unassignedLeads,
    leadsWithDeal: input.leadsWithDeal,
    dealsWon: input.dealsWon,
    ordersCreated: input.ordersCreated,
    ordersCorroborated: input.ordersCorroborated,
    conversionLeadToOrderPct: roundPercentage(leadNumerator, input.totalLeads),
    conversionOrderToVerifiedPct: roundPercentage(input.ordersCorroborated, input.ordersCreated),
  });
}

/**
 * Honest ROAS status check: only COMPUTED when there is at least one currency with both
 * positive corroborated verified revenue and positive observed ad spend, and spend observation
 * completeness is complete. Otherwise UNKNOWN (I-08).
 */
export function resolveRoasStatus(
  verifiedByCurrency: Readonly<Record<string, number>>,
  adSpendByCurrency: Readonly<Record<string, number>>,
  hasIncompleteSpend = false,
): RoasStatus {
  if (hasIncompleteSpend) return 'UNKNOWN';
  const spendCurrencies = Object.entries(adSpendByCurrency).filter(([, value]) => value > 0);
  if (spendCurrencies.length === 0) return 'UNKNOWN';
  const hasMatchedPositiveCurrency = spendCurrencies.some(
    ([currency]) => (verifiedByCurrency[currency] ?? 0) > 0,
  );
  return hasMatchedPositiveCurrency ? 'COMPUTED' : 'UNKNOWN';
}

export function resolveIntelligenceCompleteness(input: {
  readonly ordersCreated: number;
  readonly uncorroboratedOrders: number;
  readonly hasObservedAdSpend: boolean;
  readonly hasIncompleteAdSpend: boolean;
}): CompletenessDisclosure {
  if (input.ordersCreated === 0 || input.uncorroboratedOrders > 0) return 'UNKNOWN';
  if (!input.hasObservedAdSpend || input.hasIncompleteAdSpend) return 'UNKNOWN';
  return 'COMPLETE';
}

/** Converts ads provider metrics (`spend` decimal or `costMicros`) into integer minor units. */
export function parseAdSpendToMinor(
  metrics: Readonly<Record<string, unknown>> | null | undefined,
  currency: string,
): number {
  if (!metrics || typeof metrics !== 'object') return 0;
  const factor = ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 1 : 100;

  const rawCostMicros = metrics.costMicros ?? metrics.cost_micros;
  if (typeof rawCostMicros === 'number' || typeof rawCostMicros === 'string') {
    const micros = Number(rawCostMicros);
    if (Number.isFinite(micros) && micros > 0) {
      return Math.round((micros / 1_000_000) * factor);
    }
  }

  const rawSpendMinor = metrics.spendMinor;
  if (typeof rawSpendMinor === 'number' || typeof rawSpendMinor === 'string') {
    const minor = Number(rawSpendMinor);
    if (Number.isFinite(minor) && minor > 0) {
      return Math.round(minor);
    }
  }

  const rawSpend = metrics.spend;
  if (typeof rawSpend === 'number' || typeof rawSpend === 'string') {
    const major = Number(rawSpend);
    if (Number.isFinite(major) && major > 0) {
      return Math.round(major * factor);
    }
  }

  return 0;
}
