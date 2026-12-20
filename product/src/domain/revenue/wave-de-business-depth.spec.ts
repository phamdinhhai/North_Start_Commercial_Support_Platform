import { describe, expect, it } from 'vitest';
import {
  applyServiceCaseEvent,
  computeActivityQualityScorecard,
  computeConservedAttributionByCurrency,
  computeOrderCohortAndCashPeriodRevenue,
  computeScopedPipelineForecast,
  evaluateDeterministicPricing,
  type ServiceCaseState,
} from './wave-de-commerce-analytics';

describe('Waves D & E Business Depth Acceptance (GR-B01..02, GR-M02..03, BG-16..28)', () => {
  it('BD-J46 / BG-17: deterministic catalog pricing excludes expired promo, blocks prohibited stacking, enforces sales cap approval', () => {
    const res = evaluateDeterministicPricing({
      catalogUnitPriceMinor: 10_000_000,
      quantity: 1,
      currency: 'VND',
      customerSegment: 'former_buyer',
      asOfIso: '2026-12-20T00:00:00Z',
      salesMaxDiscountPct: 10,
      requestedManualDiscountPct: 15,
      promotions: [
        { policyCode: 'EXPIRED_BF', eligibleSegment: 'all', discountPct: 30, allowStacking: false, effectiveFromIso: '2026-11-01T00:00:00Z', effectiveUntilIso: '2026-11-30T23:59:59Z' },
        { policyCode: 'ALUMNI_10', eligibleSegment: 'former_buyer', discountPct: 10, allowStacking: false, effectiveFromIso: '2026-01-01T00:00:00Z', effectiveUntilIso: null },
        { policyCode: 'WINTER_5', eligibleSegment: 'all', discountPct: 5, allowStacking: true, effectiveFromIso: '2026-12-01T00:00:00Z', effectiveUntilIso: '2026-12-31T23:59:59Z' },
      ],
    });
    expect(res.appliedPromotions).toEqual(['ALUMNI_10']);
    expect(res.excludedPromotions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ policyCode: 'EXPIRED_BF', reason: 'EXPIRED_PROMOTION' }),
        expect.objectContaining({ policyCode: 'WINTER_5', reason: 'NON_STACKABLE_SUPERSEDED' }),
      ]),
    );
    expect(res.totalDiscountPct).toBe(25);
    expect(res.finalTotalMinor).toBe(7_500_000);
    expect(res.requiresManagerApproval).toBe(true);
    expect(res.pricingAuthority).toBe('OFFICIAL_CATALOG_SNAPSHOT');
  });

  it('BD-J45 & BD-J59 / BG-18 & BG-26: exclusive alternatives 8M/12M do NOT sum to 20M; weighted forecast 100*0.8+200*0.5+300*0.2 = 240M; per-currency isolated', () => {
    // BD-J45: Exclusive options 8M & 12M for same N3 need + independent Kaiwa 4M
    const altForecast = computeScopedPipelineForecast({
      periodStartDate: '2026-12-01',
      periodEndDate: '2026-12-31',
      deals: [
        { id: 'd-n3-a', currency: 'VND', expectedValueMinor: 8_000_000, probabilityPct: 50, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-25', alternativeGroupId: 'need-n3' },
        { id: 'd-n3-b', currency: 'VND', expectedValueMinor: 12_000_000, probabilityPct: 50, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-25', alternativeGroupId: 'need-n3' },
        { id: 'd-kaiwa', currency: 'VND', expectedValueMinor: 4_000_000, probabilityPct: 50, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-28', alternativeGroupId: null },
      ],
    });
    expect(altForecast).toHaveLength(1);
    expect(altForecast[0].unweightedExpectedMinor).toBe(16_000_000); // 12M + 4M (NOT 24M!)
    expect(altForecast[0].weightedForecastMinor).toBe(8_000_000);

    // BD-J59: 100M*0.8 + 200M*0.5 + 300M*0.2 = 240M; excludes cancelled, out-of-window, lost, and keeps USD separate
    const weighted = computeScopedPipelineForecast({
      periodStartDate: '2026-12-01',
      periodEndDate: '2026-12-31',
      deals: [
        { id: 'd1', currency: 'VND', expectedValueMinor: 100_000_000, probabilityPct: 80, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-10' },
        { id: 'd2', currency: 'VND', expectedValueMinor: 200_000_000, probabilityPct: 50, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-15' },
        { id: 'd3', currency: 'VND', expectedValueMinor: 300_000_000, probabilityPct: 20, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-29' },
        { id: 'd-cancel', currency: 'VND', expectedValueMinor: 500_000_000, probabilityPct: 90, isTerminal: false, subStatusCategory: 'cancel', expectedCloseDate: '2026-12-20' },
        { id: 'd-out', currency: 'VND', expectedValueMinor: 900_000_000, probabilityPct: 80, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2027-02-01' },
        { id: 'd-usd', currency: 'USD', expectedValueMinor: 10_000, probabilityPct: 50, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-18' },
      ],
    });
    expect(weighted).toHaveLength(2);
    const vnd = weighted.find((w) => w.currency === 'VND')!;
    const usd = weighted.find((w) => w.currency === 'USD')!;
    expect(vnd.weightedForecastMinor).toBe(240_000_000);
    expect(vnd.isVerifiedRevenue).toBe(false);
    expect(usd.weightedForecastMinor).toBe(5_000);
  });

  it('BD-J48, BD-J49, BD-J50 / BG-20 & GR-B01: Lead Nov, Order Dec 10M, Jan +3M, Feb +7M, Refund Mar -1M => Net 9M; direct order without Lead; unverified & duplicate events guarded', () => {
    const rev = computeOrderCohortAndCashPeriodRevenue({
      asOfIso: '2027-03-31T23:59:59Z',
      orders: [
        { orderId: 'ord-1', leadId: 'lead-nov', currency: 'VND', grossAmountMinor: 10_000_000, orderStatus: 'confirmed', createdAtIso: '2026-12-15T10:00:00Z' },
        { orderId: 'ord-direct', leadId: null, currency: 'VND', grossAmountMinor: 2_000_000, orderStatus: 'confirmed', createdAtIso: '2026-12-20T10:00:00Z' },
        { orderId: 'ord-cancelled', leadId: null, currency: 'VND', grossAmountMinor: 5_000_000, orderStatus: 'cancelled', createdAtIso: '2026-12-21T10:00:00Z' },
      ],
      paymentEvents: [
        { eventId: 'pay-jan', orderId: 'ord-1', currency: 'VND', kind: 'payment', verificationStatus: 'corroborated', amountMinor: 3_000_000, occurredAtIso: '2027-01-10T09:00:00Z' },
        // Duplicate replay of pay-jan MUST NOT double count!
        { eventId: 'pay-jan', orderId: 'ord-1', currency: 'VND', kind: 'payment', verificationStatus: 'corroborated', amountMinor: 3_000_000, occurredAtIso: '2027-01-10T09:00:00Z' },
        { eventId: 'pay-feb', orderId: 'ord-1', currency: 'VND', kind: 'payment', verificationStatus: 'corroborated', amountMinor: 7_000_000, occurredAtIso: '2027-02-05T09:00:00Z' },
        { eventId: 'ref-mar', orderId: 'ord-1', currency: 'VND', kind: 'refund', verificationStatus: 'corroborated', amountMinor: 1_000_000, occurredAtIso: '2027-03-02T09:00:00Z' },
        // Unverified claim on direct order stays strictly excluded from verified collections
        { eventId: 'claim-1', orderId: 'ord-direct', currency: 'VND', kind: 'payment', verificationStatus: 'claimed', amountMinor: 2_000_000, occurredAtIso: '2026-12-20T10:05:00Z' },
      ],
    });
    const vnd = rev['VND'];
    expect(vnd.directOrdersWithoutLeadCount).toBe(1);
    expect(vnd.orderCohortByMonthMinor['2026-12']).toBe(12_000_000); // 10M + 2M direct (cancelled excluded)
    expect(vnd.verifiedCashByMonthMinor['2027-01']).toBe(3_000_000);
    expect(vnd.verifiedCashByMonthMinor['2027-02']).toBe(7_000_000);
    expect(vnd.verifiedCashByMonthMinor['2027-03']).toBe(-1_000_000);
    expect(vnd.netVerifiedAsOfMinor).toBe(9_000_000);
    expect(vnd.unverifiedClaimedTotalMinor).toBe(2_000_000);
  });

  it('BD-J52 & BD-J53 / BG-22: 3 channels link to 1 verified case; prompt human reply closes response SLA only, NOT resolution SLA; reopen tracked', () => {
    let c: ServiceCaseState = {
      caseId: 'case-1', linkedConversationIds: ['fb-conv-1'], status: 'assigned',
      responseSlaSatisfied: false, resolutionSlaSatisfied: false, reopenCount: 0,
    };
    c = applyServiceCaseEvent(c, { type: 'link_verified_conversation', conversationId: 'tt-conv-2' });
    c = applyServiceCaseEvent(c, { type: 'link_verified_conversation', conversationId: 'zalo-conv-3' });
    expect(c.linkedConversationIds).toHaveLength(3);

    c = applyServiceCaseEvent(c, { type: 'human_first_reply' });
    expect(c.responseSlaSatisfied).toBe(true);
    expect(c.resolutionSlaSatisfied).toBe(false);

    c = applyServiceCaseEvent(c, { type: 'resolve_issue' });
    expect(c.status).toBe('resolved');
    expect(c.resolutionSlaSatisfied).toBe(true);

    c = applyServiceCaseEvent(c, { type: 'reopen_after_failed_fix' });
    expect(c.status).toBe('reopened');
    expect(c.resolutionSlaSatisfied).toBe(false);
    expect(c.reopenCount).toBe(1);
  });

  it('BD-J55, BD-J56, BD-J60 / BG-24, BG-25, BG-27: attribution conserves 100% per currency across models; scorecard separates 20 calls / 5 reached / 0 qualified', () => {
    const orders = [
      { orderId: 'o1', currency: 'VND', verifiedMinor: 10_000_000, touchpointCampaignIds: ['meta-c1', 'tiktok-c2', 'offline-ev3'] },
      { orderId: 'o2', currency: 'VND', verifiedMinor: 5_000_000, touchpointCampaignIds: [] },
      { orderId: 'o3', currency: 'USD', verifiedMinor: 200, touchpointCampaignIds: ['meta-c1', 'tiktok-c2'] },
    ];
    for (const model of ['first_touch', 'last_touch', 'linear'] as const) {
      const res = computeConservedAttributionByCurrency({ orders, model });
      expect(res['VND'].totalVerifiedMinor).toBe(15_000_000);
      expect(res['VND'].unattributedMinor).toBe(5_000_000);
      expect(res['VND'].conservedExact).toBe(true);
      expect(res['USD'].totalVerifiedMinor).toBe(200);
      expect(res['USD'].conservedExact).toBe(true);
    }

    const activities = [
      ...Array.from({ length: 5 }, () => ({ taskCompleted: true, outcome: 'reached' as const, resultedInQualifiedLead: false })),
      ...Array.from({ length: 15 }, () => ({ taskCompleted: true, outcome: 'no_answer' as const, resultedInQualifiedLead: false })),
    ];
    const score = computeActivityQualityScorecard(activities);
    expect(score.completedTasks).toBe(20);
    expect(score.reachedContacts).toBe(5);
    expect(score.qualifiedLeads).toBe(0);
    expect(score.reachRatePct).toBe(25);
    expect(score.qualificationFromReachedPct).toBe(0);
  });
});
