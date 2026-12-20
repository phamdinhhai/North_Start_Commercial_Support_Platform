import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { CommercialDepthError } from '../../ports/commercial-depth';
import { InMemoryCommercialDepthStore } from '../../infra/revenue/in-memory-commercial-depth.store';
import { CommercialDepthService } from './commercial-depth.service';

const WS = 'ws-com';
const CUST = '11111111-1111-4111-8111-111111111111';
const PROD = '22222222-2222-4222-8222-222222222222';
const mk = (userId: string, role: AuthContext['role']): AuthContext => ({ workspaceId: WS, userId, role, isDemo: false });
const mgr = mk('u-mgr', 'manager');
const sales = mk('u-sales', 'sales');
const viewer = mk('u-viewer', 'viewer');
const foreign: AuthContext = { workspaceId: 'ws-other', userId: 'u-mgr', role: 'manager', isDemo: false };

const reject = async (p: Promise<unknown>) => p.then(() => null, (e: CommercialDepthError) => e);

function setup() {
  const store = new InMemoryCommercialDepthStore();
  const svc = new CommercialDepthService(store, () => new Date('2026-12-20T08:00:00Z'));
  return { store, svc };
}

describe('CommercialDepthService — Waves B/D/E Runtime Wiring', () => {
  it('BG-22: enforces separate response vs resolution SLA and reopen lifecycle on service cases', async () => {
    const { svc } = setup();
    const created = await svc.createServiceCase(sales, {
      customerId: CUST, title: 'Khách phản ánh lỗi tài khoản học', severity: 'high', linkedConversationIds: ['conv-fb-1'],
    });
    expect(created.serviceCase.status).toBe('new');

    const linked = await svc.applyServiceCaseEvent(sales, created.serviceCase.id, {
      type: 'link_verified_conversation', conversationId: 'conv-zalo-2',
    });
    expect(linked.serviceCase.linkedConversationIds).toEqual(['conv-fb-1', 'conv-zalo-2']);

    // Fast human reply satisfies RESPONSE SLA only — NEVER closes RESOLUTION SLA
    const replied = await svc.applyServiceCaseEvent(sales, created.serviceCase.id, { type: 'human_first_reply' });
    expect(replied.responseSlaSatisfied).toBe(true);
    expect(replied.resolutionSlaSatisfied).toBe(false);
    expect(replied.serviceCase.resolvedAt).toBeNull();

    const resolved = await svc.applyServiceCaseEvent(sales, created.serviceCase.id, {
      type: 'resolve_issue', resolutionNote: 'Đã reset tài khoản và xác nhận học viên đăng nhập được',
    });
    expect(resolved.resolutionSlaSatisfied).toBe(true);
    expect(resolved.serviceCase.status).toBe('resolved');

    const reopened = await svc.applyServiceCaseEvent(mgr, created.serviceCase.id, { type: 'reopen_after_failed_fix' });
    expect(reopened.serviceCase.status).toBe('reopened');
    expect(reopened.serviceCase.reopenCount).toBe(1);
    expect(reopened.resolutionSlaSatisfied).toBe(false);

    // Tenant, role & cross-sales I-09 isolation (QA P1-2)
    const otherSales = mk('u-sales-2', 'sales');
    expect((await svc.listServiceCases(otherSales, {})).items).toHaveLength(0);
    expect((await reject(svc.applyServiceCaseEvent(otherSales, created.serviceCase.id, { type: 'resolve_issue' })))?.code).toBe('FORBIDDEN');
    expect((await reject(svc.applyServiceCaseEvent(foreign, created.serviceCase.id, { type: 'resolve_issue' })))?.code).toBe('SERVICE_CASE_NOT_FOUND');
    expect((await reject(svc.createServiceCase(viewer, { customerId: CUST, title: 'x' })))?.code).toBe('FORBIDDEN');
  });

  it('BG-18/BG-26: computes per-currency exclusive-alternative forecast without summing currencies or cancelled deals', async () => {
    const { store, svc } = setup();
    store.seedForecastDeals(WS, [
      { id: 'd1', currency: 'VND', expectedValueMinor: 8_000_000, probabilityPct: 50, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-25', alternativeGroupId: 'grp-n3' },
      { id: 'd2', currency: 'VND', expectedValueMinor: 12_000_000, probabilityPct: 50, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-26', alternativeGroupId: 'grp-n3' },
      { id: 'd3', currency: 'VND', expectedValueMinor: 5_000_000, probabilityPct: 80, isTerminal: false, subStatusCategory: 'cancel', expectedCloseDate: '2026-12-24' },
      { id: 'd4', currency: 'USD', expectedValueMinor: 1_000, probabilityPct: 60, isTerminal: false, subStatusCategory: 'active', expectedCloseDate: '2026-12-28' },
    ]);
    const res = await svc.getScopedForecast(mgr, { periodStartDate: '2026-12-01', periodEndDate: '2026-12-31' });
    expect(res.mixedCurrencySummed).toBe(false);
    expect(res.isVerifiedRevenue).toBe(false);
    expect(res.byCurrency).toEqual([
      expect.objectContaining({ currency: 'USD', eligibleDealsCount: 1, unweightedExpectedMinor: 1_000, weightedForecastMinor: 600 }),
      expect.objectContaining({ currency: 'VND', eligibleDealsCount: 1, excludedDealsCount: 2, unweightedExpectedMinor: 12_000_000, weightedForecastMinor: 6_000_000 }),
    ]);
    expect((await reject(svc.getScopedForecast(sales, {})))?.code).toBe('FORBIDDEN');
  });

  it('BG-20 & BG-25: separates order cohort vs verified cash period and conserves linear attribution exactly', async () => {
    const { store, svc } = setup();
    store.seedRevenue(WS, [
      { orderId: 'o1', leadId: null, currency: 'VND', grossAmountMinor: 10_000_000, orderStatus: 'confirmed', createdAtIso: '2026-11-28T00:00:00Z' },
    ], [
      { eventId: 'e1', orderId: 'o1', currency: 'VND', kind: 'payment', verificationStatus: 'corroborated', amountMinor: 6_000_000, occurredAtIso: '2026-12-02T00:00:00Z' },
      { eventId: 'e2', orderId: 'o1', currency: 'VND', kind: 'payment', verificationStatus: 'claimed', amountMinor: 4_000_000, occurredAtIso: '2026-12-03T00:00:00Z' },
    ]);
    const rev = await svc.getRevenuePeriods(mgr, { asOfIso: '2026-12-20T00:00:00Z' });
    expect(rev.byCurrency.VND).toMatchObject({
      directOrdersWithoutLeadCount: 1,
      orderCohortByMonthMinor: { '2026-11': 10_000_000 },
      verifiedCashByMonthMinor: { '2026-12': 6_000_000 },
      unverifiedClaimedTotalMinor: 4_000_000,
      netVerifiedAsOfMinor: 6_000_000,
    });

    store.seedAttributions(WS, [
      { orderId: 'o1', currency: 'VND', verifiedMinor: 100, touchpointCampaignIds: ['camp-a', 'camp-b', 'camp-c'] },
    ]);
    const attr = await svc.getConservedAttribution(mgr, { model: 'linear' });
    expect(attr.byCurrency.VND.conservedExact).toBe(true);
    expect(attr.causalAttributionClaimed).toBe(false);
    expect(Object.values(attr.byCurrency.VND.byCampaignMinor).reduce((s, v) => s + v, 0)).toBe(100);
  });

  it('BG-17, BG-07, BG-09: evaluates deterministic pricing, reclaim protection, and nurture stop (zero external dispatch)', async () => {
    const { store, svc } = setup();
    store.seedPricing(WS, {
      productId: PROD, unitPriceMinor: 10_000_000, currency: 'VND', salesMaxDiscountPct: 5,
      promotions: [{
        policyCode: 'VIP-15', eligibleSegment: 'vip', discountPct: 15, allowStacking: false,
        effectiveFromIso: '2026-12-01T00:00:00Z', effectiveUntilIso: '2026-12-31T00:00:00Z',
      }],
    });
    const priced = await svc.evaluatePricing(sales, { productId: PROD, quantity: 1, customerSegment: 'vip', requestedManualDiscountPct: 8 });
    expect(priced.appliedPromotions).toEqual(['VIP-15']);
    expect(priced.requiresManagerApproval).toBe(true);
    expect(priced.finalTotalMinor).toBe(7_700_000);

    const reclaimProtected = await svc.evaluateReclaimPolicy(mgr, {
      lastActivityAtIso: '2026-12-10T00:00:00Z', inactivityThresholdHours: 24, acceptedByOwner: true,
      nextValidAppointmentIso: '2026-12-22T09:00:00Z',
    });
    expect(reclaimProtected.eligibleForReclaim).toBe(false);
    expect(reclaimProtected.poolStatus).toBe('protected');

    const nurture = await svc.evaluateNurturePolicy(mgr, {
      currentStatus: 'nurture_active', customerOptedOut: false, customerReplied: false,
      hasVerifiedPurchaseOrWon: false, hasOpenComplaintOrCase: false,
    });
    expect(nurture.shouldStop).toBe(false);
    expect(nurture.canDispatchExternalMessage).toBe(false);
  });
});
