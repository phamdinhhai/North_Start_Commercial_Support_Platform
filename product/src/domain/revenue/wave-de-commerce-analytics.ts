/**
 * Waves D & E (BG-16..BG-28 | GR-B01, GR-B02, GR-M02, GR-M03)
 * Pure framework-independent commerce, pricing, revenue cohort/period,
 * service case, closed-loop attribution conservation, forecast & optimization engines.
 */

// ---------------------------------------------------------------------------
// 1. BG-17 Deterministic Pricing & Promotion Stacking Policy (BD-J46)
// ---------------------------------------------------------------------------
export interface PricingPromotionRule {
  readonly policyCode: string;
  readonly eligibleSegment: 'all' | 'new_buyer' | 'former_buyer' | 'vip' | 'b2b';
  readonly discountPct: number;
  readonly allowStacking: boolean;
  readonly effectiveFromIso: string;
  readonly effectiveUntilIso: string | null;
}

export function evaluateDeterministicPricing(input: {
  readonly catalogUnitPriceMinor: number;
  readonly quantity: number;
  readonly currency: string;
  readonly customerSegment: 'new_buyer' | 'former_buyer' | 'vip' | 'b2b';
  readonly asOfIso: string;
  readonly promotions: readonly PricingPromotionRule[];
  readonly requestedManualDiscountPct?: number;
  readonly salesMaxDiscountPct: number;
}): {
  readonly baseSubtotalMinor: number;
  readonly appliedPromotions: readonly string[];
  readonly excludedPromotions: ReadonlyArray<{ readonly policyCode: string; readonly reason: string }>;
  readonly totalDiscountPct: number;
  readonly finalTotalMinor: number;
  readonly currency: string;
  readonly requiresManagerApproval: boolean;
  readonly pricingAuthority: 'OFFICIAL_CATALOG_SNAPSHOT';
} {
  const baseSubtotalMinor = Math.round(input.catalogUnitPriceMinor * input.quantity);
  const nowMs = Date.parse(input.asOfIso);
  const eligible: PricingPromotionRule[] = [];
  const excluded: Array<{ readonly policyCode: string; readonly reason: string }> = [];

  for (const promo of input.promotions) {
    if (Date.parse(promo.effectiveFromIso) > nowMs) {
      excluded.push({ policyCode: promo.policyCode, reason: 'NOT_YET_EFFECTIVE' });
      continue;
    }
    if (promo.effectiveUntilIso && Date.parse(promo.effectiveUntilIso) < nowMs) {
      excluded.push({ policyCode: promo.policyCode, reason: 'EXPIRED_PROMOTION' });
      continue;
    }
    if (promo.eligibleSegment !== 'all' && promo.eligibleSegment !== input.customerSegment) {
      excluded.push({ policyCode: promo.policyCode, reason: 'SEGMENT_INELIGIBLE' });
      continue;
    }
    eligible.push(promo);
  }

  // Non-stacking rule: if any eligible promo disallows stacking, pick the single highest eligible discount
  const appliedPromos: PricingPromotionRule[] = [];
  const stackable = eligible.filter((p) => p.allowStacking);
  const nonStackable = eligible.filter((p) => !p.allowStacking);

  const stackSum = stackable.reduce((s, p) => s + p.discountPct, 0);
  const bestNonStack = nonStackable.sort((a, b) => b.discountPct - a.discountPct)[0] ?? null;

  let promoDiscountPct = 0;
  if (bestNonStack && bestNonStack.discountPct >= stackSum) {
    appliedPromos.push(bestNonStack);
    promoDiscountPct = bestNonStack.discountPct;
    for (const p of eligible) {
      if (p.policyCode !== bestNonStack.policyCode) {
        excluded.push({ policyCode: p.policyCode, reason: 'NON_STACKABLE_SUPERSEDED' });
      }
    }
  } else {
    appliedPromos.push(...stackable);
    promoDiscountPct = stackSum;
    for (const p of nonStackable) {
      excluded.push({ policyCode: p.policyCode, reason: 'NON_STACKABLE_LOWER_THAN_STACK' });
    }
  }

  const manualPct = Math.max(0, input.requestedManualDiscountPct ?? 0);
  const totalDiscountPct = Math.min(100, promoDiscountPct + manualPct);
  const finalTotalMinor = Math.round(baseSubtotalMinor * (100 - totalDiscountPct) / 100);
  const requiresManagerApproval = manualPct > input.salesMaxDiscountPct;

  return Object.freeze({
    baseSubtotalMinor,
    appliedPromotions: Object.freeze(appliedPromos.map((p) => p.policyCode)),
    excludedPromotions: Object.freeze(excluded),
    totalDiscountPct,
    finalTotalMinor,
    currency: input.currency.toUpperCase(),
    requiresManagerApproval,
    pricingAuthority: 'OFFICIAL_CATALOG_SNAPSHOT',
  });
}

// ---------------------------------------------------------------------------
// 2. BG-18 & BG-26 Exclusive Alternatives + Periodized Per-Currency Forecast (BD-J45, BD-J59)
// ---------------------------------------------------------------------------
export interface ForecastDealInput {
  readonly id: string;
  readonly currency: string;
  readonly expectedValueMinor: number;
  readonly probabilityPct: number;
  readonly isTerminal: boolean;
  readonly subStatusCategory: 'active' | 'delay' | 'cancel';
  readonly expectedCloseDate: string | null;
  readonly alternativeGroupId?: string | null;
}

export interface CurrencyForecastSummary {
  readonly currency: string;
  readonly eligibleDealsCount: number;
  readonly excludedDealsCount: number;
  readonly unweightedExpectedMinor: number;
  readonly weightedForecastMinor: number;
  readonly alternativeResolutionPolicy: 'HIGHEST_EXPECTED_IN_EXCLUSIVE_GROUP';
  readonly isVerifiedRevenue: false;
}

export function computeScopedPipelineForecast(input: {
  readonly deals: readonly ForecastDealInput[];
  readonly periodStartDate: string;
  readonly periodEndDate: string;
}): readonly CurrencyForecastSummary[] {
  const byCurrency = new Map<string, { eligible: ForecastDealInput[]; excludedCount: number }>();

  for (const d of input.deals) {
    const cur = d.currency.toUpperCase();
    const bucket = byCurrency.get(cur) ?? { eligible: [], excludedCount: 0 };
    const inPeriod = Boolean(
      d.expectedCloseDate &&
      d.expectedCloseDate >= input.periodStartDate &&
      d.expectedCloseDate <= input.periodEndDate,
    );
    if (d.isTerminal || d.subStatusCategory === 'cancel' || !inPeriod) {
      bucket.excludedCount += 1;
    } else {
      bucket.eligible.push(d);
    }
    byCurrency.set(cur, bucket);
  }

  const results: CurrencyForecastSummary[] = [];
  for (const [currency, bucket] of [...byCurrency.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // Collapse mutually exclusive alternatives (BD-J45: 8M and 12M for same N3 need NEVER sum to 20M!)
    const standalone: ForecastDealInput[] = [];
    const groups = new Map<string, ForecastDealInput[]>();
    for (const d of bucket.eligible) {
      if (d.alternativeGroupId) {
        const g = groups.get(d.alternativeGroupId) ?? [];
        g.push(d);
        groups.set(d.alternativeGroupId, g);
      } else {
        standalone.push(d);
      }
    }
    const effective = [...standalone];
    let excludedAlternatives = 0;
    for (const groupDeals of groups.values()) {
      const sorted = [...groupDeals].sort((a, b) => b.expectedValueMinor - a.expectedValueMinor);
      effective.push(sorted[0]);
      excludedAlternatives += sorted.length - 1;
    }

    const unweightedExpectedMinor = effective.reduce((s, d) => s + d.expectedValueMinor, 0);
    const weightedForecastMinor = effective.reduce((s, d) => s + Math.round((d.expectedValueMinor * d.probabilityPct) / 100), 0);
    results.push(Object.freeze({
      currency,
      eligibleDealsCount: effective.length,
      excludedDealsCount: bucket.excludedCount + excludedAlternatives,
      unweightedExpectedMinor,
      weightedForecastMinor,
      alternativeResolutionPolicy: 'HIGHEST_EXPECTED_IN_EXCLUSIVE_GROUP',
      isVerifiedRevenue: false,
    }));
  }
  return Object.freeze(results);
}

// ---------------------------------------------------------------------------
// 3. BG-20 / GR-B01 Order Cohort vs Cash Payment Event Period vs Verified Net As-Of (BD-J48..J50)
// ---------------------------------------------------------------------------
export interface RevenueOrderFact {
  readonly orderId: string;
  readonly leadId: string | null;
  readonly currency: string;
  readonly grossAmountMinor: number;
  readonly orderStatus: 'draft' | 'confirmed' | 'cancelled';
  readonly createdAtIso: string;
}

export interface RevenuePaymentEventFact {
  readonly eventId: string;
  readonly orderId: string;
  readonly currency: string;
  readonly kind: 'payment' | 'refund';
  readonly verificationStatus: 'claimed' | 'corroborated' | 'disputed';
  readonly amountMinor: number;
  readonly occurredAtIso: string;
}

export function computeOrderCohortAndCashPeriodRevenue(input: {
  readonly orders: readonly RevenueOrderFact[];
  readonly paymentEvents: readonly RevenuePaymentEventFact[];
  readonly asOfIso: string;
}): Readonly<Record<string, {
  readonly currency: string;
  readonly directOrdersWithoutLeadCount: number;
  readonly orderCohortByMonthMinor: Readonly<Record<string, number>>;
  readonly verifiedCashByMonthMinor: Readonly<Record<string, number>>;
  readonly unverifiedClaimedTotalMinor: number;
  readonly netVerifiedAsOfMinor: number;
}>> {
  const asOfMs = Date.parse(input.asOfIso);
  const activeOrders = new Map<string, RevenueOrderFact>();
  const byCurrency = new Map<string, {
    directNoLead: number;
    cohort: Record<string, number>;
    cash: Record<string, number>;
    unverified: number;
    netVerified: number;
  }>();
  const ensure = (c: string) => {
    const cur = c.toUpperCase();
    let b = byCurrency.get(cur);
    if (!b) {
      b = { directNoLead: 0, cohort: {}, cash: {}, unverified: 0, netVerified: 0 };
      byCurrency.set(cur, b);
    }
    return b;
  };

  for (const o of input.orders) {
    if (o.orderStatus === 'cancelled') continue;
    if (Date.parse(o.createdAtIso) > asOfMs) continue;
    activeOrders.set(o.orderId, o);
    const b = ensure(o.currency);
    if (!o.leadId) b.directNoLead += 1;
    const month = o.createdAtIso.slice(0, 7);
    b.cohort[month] = (b.cohort[month] ?? 0) + o.grossAmountMinor;
  }

  // Deduplicate by eventId so replayed payment webhooks never double-count collections (BD-J50)
  const seenEvents = new Set<string>();
  for (const ev of input.paymentEvents) {
    if (seenEvents.has(ev.eventId)) continue;
    seenEvents.add(ev.eventId);
    if (Date.parse(ev.occurredAtIso) > asOfMs) continue;
    if (!activeOrders.has(ev.orderId)) continue;
    const b = ensure(ev.currency);
    if (ev.verificationStatus !== 'corroborated') {
      if (ev.verificationStatus === 'claimed' && ev.kind === 'payment') {
        b.unverified += ev.amountMinor;
      }
      continue;
    }
    const signed = ev.kind === 'refund' ? -Math.abs(ev.amountMinor) : Math.abs(ev.amountMinor);
    const month = ev.occurredAtIso.slice(0, 7);
    b.cash[month] = (b.cash[month] ?? 0) + signed;
    b.netVerified += signed;
  }

  const out: Record<string, {
    readonly currency: string;
    readonly directOrdersWithoutLeadCount: number;
    readonly orderCohortByMonthMinor: Readonly<Record<string, number>>;
    readonly verifiedCashByMonthMinor: Readonly<Record<string, number>>;
    readonly unverifiedClaimedTotalMinor: number;
    readonly netVerifiedAsOfMinor: number;
  }> = {};
  for (const [currency, b] of byCurrency.entries()) {
    out[currency] = Object.freeze({
      currency,
      directOrdersWithoutLeadCount: b.directNoLead,
      orderCohortByMonthMinor: Object.freeze({ ...b.cohort }),
      verifiedCashByMonthMinor: Object.freeze({ ...b.cash }),
      unverifiedClaimedTotalMinor: b.unverified,
      netVerifiedAsOfMinor: b.netVerified,
    });
  }
  return Object.freeze(out);
}

// ---------------------------------------------------------------------------
// 4. BG-22 Multi-Channel Service Case SLA & Reopen (BD-J52, BD-J53)
// ---------------------------------------------------------------------------
export interface ServiceCaseState {
  readonly caseId: string;
  readonly linkedConversationIds: readonly string[];
  readonly status: 'new' | 'assigned' | 'in_progress' | 'waiting_customer' | 'resolved' | 'closed' | 'reopened';
  readonly responseSlaSatisfied: boolean;
  readonly resolutionSlaSatisfied: boolean;
  readonly reopenCount: number;
}

export function applyServiceCaseEvent(
  state: ServiceCaseState,
  event:
    | { readonly type: 'link_verified_conversation'; readonly conversationId: string }
    | { readonly type: 'human_first_reply' }
    | { readonly type: 'resolve_issue' }
    | { readonly type: 'reopen_after_failed_fix' },
): ServiceCaseState {
  if (event.type === 'link_verified_conversation') {
    const next = state.linkedConversationIds.includes(event.conversationId)
      ? state.linkedConversationIds
      : [...state.linkedConversationIds, event.conversationId];
    return Object.freeze({ ...state, linkedConversationIds: Object.freeze(next) });
  }
  if (event.type === 'human_first_reply') {
    // BD-J53: Fast reply satisfies RESPONSE SLA only — NEVER closes RESOLUTION SLA!
    return Object.freeze({
      ...state,
      status: state.status === 'new' || state.status === 'assigned' ? 'in_progress' : state.status,
      responseSlaSatisfied: true,
    });
  }
  if (event.type === 'resolve_issue') {
    return Object.freeze({ ...state, status: 'resolved', resolutionSlaSatisfied: true });
  }
  return Object.freeze({
    ...state,
    status: 'reopened',
    resolutionSlaSatisfied: false,
    reopenCount: state.reopenCount + 1,
  });
}

// ---------------------------------------------------------------------------
// 5. BG-24 & BG-25 Closed-Loop Attribution Conservation Per Currency (BD-J55, BD-J56)
// ---------------------------------------------------------------------------
export interface AttributionOrderInput {
  readonly orderId: string;
  readonly currency: string;
  readonly verifiedMinor: number;
  readonly touchpointCampaignIds: readonly string[]; // chronological earliest -> latest
}

export function computeConservedAttributionByCurrency(input: {
  readonly orders: readonly AttributionOrderInput[];
  readonly model: 'first_touch' | 'last_touch' | 'linear';
}): Readonly<Record<string, {
  readonly currency: string;
  readonly totalVerifiedMinor: number;
  readonly unattributedMinor: number;
  readonly byCampaignMinor: Readonly<Record<string, number>>;
  readonly conservedExact: boolean;
}>> {
  const byCur = new Map<string, { total: number; unattributed: number; byCamp: Record<string, number> }>();
  const ensure = (c: string) => {
    const k = c.toUpperCase();
    let b = byCur.get(k);
    if (!b) { b = { total: 0, unattributed: 0, byCamp: {} }; byCur.set(k, b); }
    return b;
  };

  for (const o of input.orders) {
    const b = ensure(o.currency);
    b.total += o.verifiedMinor;
    if (o.touchpointCampaignIds.length === 0) {
      b.unattributed += o.verifiedMinor;
      continue;
    }
    if (input.model === 'first_touch') {
      const k = o.touchpointCampaignIds[0];
      b.byCamp[k] = (b.byCamp[k] ?? 0) + o.verifiedMinor;
    } else if (input.model === 'last_touch') {
      const k = o.touchpointCampaignIds[o.touchpointCampaignIds.length - 1];
      b.byCamp[k] = (b.byCamp[k] ?? 0) + o.verifiedMinor;
    } else {
      // Exact integer remainder allocation so sum across touchpoints equals verifiedMinor with 0 rounding drift
      const n = o.touchpointCampaignIds.length;
      const base = Math.trunc(o.verifiedMinor / n);
      let rem = o.verifiedMinor - base * n;
      for (const k of o.touchpointCampaignIds) {
        const extra = rem > 0 ? 1 : rem < 0 ? -1 : 0;
        if (rem !== 0) rem -= extra;
        b.byCamp[k] = (b.byCamp[k] ?? 0) + base + extra;
      }
    }
  }

  const out: Record<string, {
    readonly currency: string;
    readonly totalVerifiedMinor: number;
    readonly unattributedMinor: number;
    readonly byCampaignMinor: Readonly<Record<string, number>>;
    readonly conservedExact: boolean;
  }> = {};
  for (const [currency, b] of byCur.entries()) {
    const attributedSum = Object.values(b.byCamp).reduce((s, v) => s + v, 0);
    out[currency] = Object.freeze({
      currency,
      totalVerifiedMinor: b.total,
      unattributedMinor: b.unattributed,
      byCampaignMinor: Object.freeze({ ...b.byCamp }),
      conservedExact: attributedSum + b.unattributed === b.total,
    });
  }
  return Object.freeze(out);
}

// ---------------------------------------------------------------------------
// 6. BG-27 Performance Scorecard (BD-J60: tasks != reached != qualified)
// ---------------------------------------------------------------------------
export function computeActivityQualityScorecard(activities: ReadonlyArray<{
  readonly taskCompleted: boolean;
  readonly outcome: 'reached' | 'no_answer' | 'invalid_contact' | 'other';
  readonly resultedInQualifiedLead: boolean;
}>): {
  readonly completedTasks: number;
  readonly reachedContacts: number;
  readonly qualifiedLeads: number;
  readonly reachRatePct: number | null;
  readonly qualificationFromReachedPct: number | null;
} {
  const completedTasks = activities.filter((a) => a.taskCompleted).length;
  const reachedContacts = activities.filter((a) => a.outcome === 'reached').length;
  const qualifiedLeads = activities.filter((a) => a.resultedInQualifiedLead).length;
  return Object.freeze({
    completedTasks,
    reachedContacts,
    qualifiedLeads,
    reachRatePct: completedTasks > 0 ? Math.round((reachedContacts / completedTasks) * 10000) / 100 : null,
    qualificationFromReachedPct: reachedContacts > 0 ? Math.round((qualifiedLeads / reachedContacts) * 10000) / 100 : null,
  });
}
