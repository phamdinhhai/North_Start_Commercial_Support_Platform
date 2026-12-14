import { describe, expect, it } from 'vitest';
import {
  buildAttributionDraft,
  computeCurrencyTotals,
  computeFunnelLeakage,
  computeOrderRevenueSummary,
  deriveOrderStatusFromCorroboratedPayments,
  parseAdSpendToMinor,
  resolveIntelligenceCompleteness,
  resolveRoasStatus,
} from './revenue-calculator';
import {
  ATTRIBUTION_MODEL_VERSION,
  CHANNEL_NOT_OBSERVED_REASON,
  NO_CORROBORATED_REVENUE_REASON,
  PAYMENT_NOT_CORROBORATED_REASON,
  type CrmPaymentEvidence,
  type OrderWithPaymentsAndRevenue,
} from './revenue.types';

function makePayment(overrides: Partial<CrmPaymentEvidence> = {}): CrmPaymentEvidence {
  return {
    id: 'pay-1',
    workspaceId: 'ws-1',
    orderId: 'ord-1',
    entryKind: 'payment',
    amountMinor: 5_000_000,
    currency: 'VND',
    paymentMethod: 'bank_transfer',
    verificationStatus: 'claimed',
    evidenceRef: 'bank-tx-001',
    recordedBy: 'u-sales',
    verifiedBy: null,
    verifiedAt: null,
    occurredAt: null,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('revenue-calculator (I-08, I-05, ADR-008)', () => {
  it('I-08: claimed and disputed payments NEVER count toward verifiedRevenueMinor', () => {
    const summary = computeOrderRevenueSummary(
      { currency: 'VND' },
      [
        makePayment({ id: 'p1', amountMinor: 3_000_000, verificationStatus: 'claimed' }),
        makePayment({ id: 'p2', amountMinor: 2_000_000, verificationStatus: 'disputed' }),
      ],
    );

    expect(summary).toEqual({
      claimedNetMinor: 3_000_000,
      verifiedRevenueMinor: 0,
      verifiedRevenueStatus: 'UNKNOWN',
      unknownReason: PAYMENT_NOT_CORROBORATED_REASON,
    });
  });

  it('I-05 & I-08: corroborated refunds reduce net verified revenue without deleting payment rows', () => {
    const payments: CrmPaymentEvidence[] = [
      makePayment({
        id: 'p1',
        entryKind: 'payment',
        amountMinor: 5_800_000,
        verificationStatus: 'corroborated',
        verifiedBy: 'u-mgr',
        verifiedAt: '2026-12-01T01:00:00.000Z',
        version: 2,
      }),
      makePayment({
        id: 'r1',
        entryKind: 'refund',
        amountMinor: 1_800_000,
        verificationStatus: 'corroborated',
        verifiedBy: 'u-mgr',
        verifiedAt: '2026-12-02T01:00:00.000Z',
        version: 2,
      }),
      makePayment({
        id: 'r2',
        entryKind: 'refund',
        amountMinor: 500_000,
        verificationStatus: 'claimed',
      }),
    ];

    const summary = computeOrderRevenueSummary({ currency: 'VND' }, payments);
    expect(summary).toEqual({
      claimedNetMinor: -500_000,
      verifiedRevenueMinor: 4_000_000,
      verifiedRevenueStatus: 'CORROBORATED',
      unknownReason: null,
    });

    expect(deriveOrderStatusFromCorroboratedPayments('paid', 5_800_000, 'VND', payments)).toBe(
      'partially_paid',
    );
  });

  it('derives order status transitions accurately across partial, paid, and full refund', () => {
    const claimedOnly = [makePayment({ amountMinor: 5_800_000, verificationStatus: 'claimed' })];
    expect(deriveOrderStatusFromCorroboratedPayments('confirmed', 5_800_000, 'VND', claimedOnly)).toBe(
      'confirmed',
    );

    const partial = [makePayment({ amountMinor: 2_000_000, verificationStatus: 'corroborated' })];
    expect(deriveOrderStatusFromCorroboratedPayments('confirmed', 5_800_000, 'VND', partial)).toBe(
      'partially_paid',
    );

    const paid = [
      ...partial,
      makePayment({ id: 'p2', amountMinor: 3_800_000, verificationStatus: 'corroborated' }),
    ];
    expect(deriveOrderStatusFromCorroboratedPayments('partially_paid', 5_800_000, 'VND', paid)).toBe(
      'paid',
    );

    const fullyRefunded = [
      ...paid,
      makePayment({ id: 'r1', entryKind: 'refund', amountMinor: 5_800_000, verificationStatus: 'corroborated' }),
    ];
    expect(deriveOrderStatusFromCorroboratedPayments('paid', 5_800_000, 'VND', fullyRefunded)).toBe(
      'refunded',
    );
  });

  it('I-08: mixed currencies (VND vs USD) are strictly grouped and NEVER summed', () => {
    const vndOrder: OrderWithPaymentsAndRevenue = {
      id: 'ord-vnd',
      workspaceId: 'ws-1',
      leadId: 'lead-1',
      dealId: null,
      customerId: null,
      externalOrderRef: null,
      sourceSystem: 'native_crm',
      orderStatus: 'paid',
      orderModel: 'legacy_gross',
      subtotalMinor: null,
      discountMinor: 0,
      grossAmountMinor: 5_800_000,
      currency: 'VND',
      quoteId: null,
      notes: null,
      createdBy: 'u-1',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T01:00:00.000Z',
      lineItems: [],
      payments: [
        makePayment({
          orderId: 'ord-vnd',
          amountMinor: 5_800_000,
          currency: 'VND',
          verificationStatus: 'corroborated',
        }),
      ],
      claimedNetMinor: 0,
      verifiedRevenueMinor: 5_800_000,
      verifiedRevenueStatus: 'CORROBORATED',
      unknownReason: null,
      latestAttribution: null,
    };

    const usdOrder: OrderWithPaymentsAndRevenue = {
      ...vndOrder,
      id: 'ord-usd',
      orderStatus: 'confirmed',
      grossAmountMinor: 25_000,
      currency: 'USD',
      payments: [
        makePayment({
          id: 'pay-usd',
          orderId: 'ord-usd',
          amountMinor: 25_000,
          currency: 'USD',
          verificationStatus: 'claimed',
        }),
      ],
      claimedNetMinor: 25_000,
      verifiedRevenueMinor: 0,
      verifiedRevenueStatus: 'UNKNOWN',
      unknownReason: PAYMENT_NOT_CORROBORATED_REASON,
    };

    const totals = computeCurrencyTotals([vndOrder, usdOrder]);
    expect(totals).toEqual([
      {
        currency: 'USD',
        grossOrdersMinor: 25_000,
        claimedPaymentsMinor: 25_000,
        verifiedRevenueMinor: 0,
        refundedMinor: 0,
        corroboratedOrdersCount: 0,
        uncorroboratedOrdersCount: 1,
      },
      {
        currency: 'VND',
        grossOrdersMinor: 5_800_000,
        claimedPaymentsMinor: 0,
        verifiedRevenueMinor: 5_800_000,
        refundedMinor: 0,
        corroboratedOrdersCount: 1,
        uncorroboratedOrdersCount: 0,
      },
    ]);
  });

  it('ADR-008: builds versioned attribution draft and surfaces honest UNKNOWN reasons', () => {
    const attributed = buildAttributionDraft({
      sourceChannel: 'pancake',
      corroboratedRevenueMinor: 5_800_000,
      currency: 'VND',
    });
    expect(attributed).toMatchObject({
      modelVersion: ATTRIBUTION_MODEL_VERSION,
      lastQualifyingChannel: 'pancake',
      firstTouchChannel: 'pancake',
      windowDays: 30,
      corroboratedRevenueMinor: 5_800_000,
      status: 'attributed',
      unknownReason: null,
    });

    const missingChannel = buildAttributionDraft({
      sourceChannel: null,
      corroboratedRevenueMinor: 5_800_000,
      currency: 'VND',
    });
    expect(missingChannel).toMatchObject({
      lastQualifyingChannel: 'unknown',
      firstTouchChannel: 'unknown',
      status: 'unknown',
      unknownReason: CHANNEL_NOT_OBSERVED_REASON,
    });

    const zeroAfterRefund = buildAttributionDraft({
      sourceChannel: 'zalo',
      corroboratedRevenueMinor: 0,
      currency: 'VND',
    });
    expect(zeroAfterRefund).toMatchObject({
      status: 'unknown',
      unknownReason: NO_CORROBORATED_REVENUE_REASON,
    });
  });

  it('computes honest ROAS status, completeness, funnel percentages, and ad spend minor units', () => {
    expect(resolveRoasStatus({ VND: 5_000_000 }, {})).toBe('UNKNOWN');
    expect(resolveRoasStatus({ VND: 5_000_000 }, { USD: 10_000 })).toBe('UNKNOWN');
    expect(resolveRoasStatus({ VND: 5_000_000 }, { VND: 1_000_000 }, true)).toBe('UNKNOWN');
    expect(resolveRoasStatus({ VND: 5_000_000 }, { VND: 1_000_000 }, false)).toBe('COMPUTED');

    expect(
      resolveIntelligenceCompleteness({
        ordersCreated: 1,
        uncorroboratedOrders: 0,
        hasObservedAdSpend: false,
        hasIncompleteAdSpend: false,
      }),
    ).toBe('UNKNOWN');

    expect(parseAdSpendToMinor({ spend: '19.75' }, 'USD')).toBe(1975);
    expect(parseAdSpendToMinor({ spend: '500000' }, 'VND')).toBe(500_000);
    expect(parseAdSpendToMinor({ costMicros: '15000000' }, 'USD')).toBe(1500);

    expect(
      computeFunnelLeakage({
        totalLeads: 4,
        unassignedLeads: 1,
        leadsWithDeal: 2,
        dealsWon: 1,
        ordersCreated: 2,
        ordersCorroborated: 1,
        leadsWithOrder: 2,
      }),
    ).toEqual({
      totalLeads: 4,
      unassignedLeads: 1,
      leadsWithDeal: 2,
      dealsWon: 1,
      ordersCreated: 2,
      ordersCorroborated: 1,
      conversionLeadToOrderPct: 50,
      conversionOrderToVerifiedPct: 50,
    });
  });
});
