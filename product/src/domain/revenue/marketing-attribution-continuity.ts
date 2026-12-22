/**
 * Marketing-to-Customer-to-Revenue Attribution Continuity Domain Calculator (Sec 9 / I-01 / I-02 / I-08 / I-12).
 *
 * Strictly separates:
 * - Observed advertising referrals (e.g., Pancake `ad_ids` matched to native Ads entities)
 * - Commercial pipeline linkage (Customer -> Lead -> Qualified Lead -> Won Deal)
 * - Verified cash outcomes (corroborated payments minus refunds per currency — never mixed, never double-counted)
 *
 * Unavailable denominators or incomplete spend MUST remain `UNKNOWN` (`null`), never silently `0`.
 */

export interface AttributionContinuityBucketInput {
  readonly scopeKey: string;
  readonly provider: string;
  readonly entityLevel: 'ad' | 'campaign' | 'channel';
  readonly entityName: string | null;
  readonly currency: string;
  readonly spendMinor: number | null;
  readonly spendIncomplete: boolean;
  readonly connectedConversations: number;
  readonly adReferredConversations: number;
  readonly linkedCustomers: number;
  readonly linkedLeads: number;
  readonly qualifiedLeads: number;
  readonly wonDeals: number;
  readonly corroboratedOrders: number;
  readonly uncorroboratedOrders: number;
  readonly verifiedRevenueMinor: number;
  readonly openServiceCases: number;
}

export interface ComputedUnitMetric {
  readonly value: number | null;
  readonly status: 'COMPUTED' | 'UNKNOWN';
  readonly unknownReason: string | null;
}

export interface AttributionContinuityBucket {
  readonly scopeKey: string;
  readonly provider: string;
  readonly entityLevel: 'ad' | 'campaign' | 'channel';
  readonly entityName: string | null;
  readonly currency: string;
  readonly dataCoverage: {
    readonly spendIncomplete: boolean;
    readonly attributionCertainty: 'OBSERVED_REFERRAL_ONLY' | 'OBSERVED_WITH_VERIFIED_OUTCOME' | 'PARTIAL_COVERAGE';
  };
  readonly observedReferral: {
    readonly connectedConversations: number;
    readonly adReferredConversations: number;
    readonly linkedCustomers: number;
    readonly linkedLeads: number;
    readonly qualifiedLeads: number;
    readonly wonDeals: number;
    readonly openServiceCases: number;
  };
  readonly verifiedOutcome: {
    readonly corroboratedOrders: number;
    readonly uncorroboratedOrders: number;
    readonly verifiedRevenueMinor: number;
    readonly verifiedRevenueStatus: 'CORROBORATED' | 'UNKNOWN';
  };
  readonly unitEconomics: {
    readonly costPerConnectedConversationMinor: ComputedUnitMetric;
    readonly qualifiedConversationRatePct: ComputedUnitMetric;
    readonly costPerQualifiedLeadMinor: ComputedUnitMetric;
    readonly leadConversionRatePct: ComputedUnitMetric;
    readonly verifiedRoas: ComputedUnitMetric;
    readonly causalAttributionClaimed: false;
  };
}

function unknownMetric(reason: string): ComputedUnitMetric {
  return Object.freeze({ value: null, status: 'UNKNOWN', unknownReason: reason });
}

function computedMetric(value: number): ComputedUnitMetric {
  return Object.freeze({ value, status: 'COMPUTED', unknownReason: null });
}

export function computeMarketingAttributionContinuity(
  inputs: readonly AttributionContinuityBucketInput[],
): readonly AttributionContinuityBucket[] {
  return Object.freeze(
    inputs.map((b) => {
      const currency = (b.currency || 'UNKNOWN').trim().toUpperCase();
      const spendValid = b.spendMinor !== null && b.spendMinor >= 0 && !b.spendIncomplete;

      const costPerConnectedConversationMinor = !spendValid
        ? unknownMetric(b.spendIncomplete ? 'PARTIAL_SPEND_COVERAGE' : 'SPEND_UNAVAILABLE')
        : b.connectedConversations <= 0
          ? unknownMetric('ZERO_CONNECTED_CONVERSATIONS')
          : computedMetric(Math.round(b.spendMinor! / b.connectedConversations));

      const qualifiedConversationRatePct = b.connectedConversations <= 0
        ? unknownMetric('ZERO_CONNECTED_CONVERSATIONS')
        : computedMetric(Number(((b.qualifiedLeads / b.connectedConversations) * 100).toFixed(2)));

      const costPerQualifiedLeadMinor = !spendValid
        ? unknownMetric(b.spendIncomplete ? 'PARTIAL_SPEND_COVERAGE' : 'SPEND_UNAVAILABLE')
        : b.qualifiedLeads <= 0
          ? unknownMetric('ZERO_QUALIFIED_LEADS')
          : computedMetric(Math.round(b.spendMinor! / b.qualifiedLeads));

      const leadConversionRatePct = b.linkedLeads <= 0
        ? unknownMetric('ZERO_LINKED_LEADS')
        : computedMetric(Number(((b.wonDeals / b.linkedLeads) * 100).toFixed(2)));

      const verifiedRevenueStatus: 'CORROBORATED' | 'UNKNOWN' =
        b.corroboratedOrders > 0 ? 'CORROBORATED' : 'UNKNOWN';

      const verifiedRoas = !spendValid
        ? unknownMetric(b.spendIncomplete ? 'PARTIAL_SPEND_COVERAGE' : 'SPEND_UNAVAILABLE')
        : b.spendMinor! <= 0
          ? unknownMetric('ZERO_SPEND')
          : verifiedRevenueStatus !== 'CORROBORATED'
            ? unknownMetric('NO_CORROBORATED_REVENUE')
            : computedMetric(Number((b.verifiedRevenueMinor / b.spendMinor!).toFixed(4)));

      const attributionCertainty = b.spendIncomplete
        ? 'PARTIAL_COVERAGE'
        : verifiedRevenueStatus === 'CORROBORATED'
          ? 'OBSERVED_WITH_VERIFIED_OUTCOME'
          : 'OBSERVED_REFERRAL_ONLY';

      return Object.freeze({
        scopeKey: b.scopeKey,
        provider: b.provider,
        entityLevel: b.entityLevel,
        entityName: b.entityName,
        currency,
        dataCoverage: Object.freeze({ spendIncomplete: b.spendIncomplete, attributionCertainty }),
        observedReferral: Object.freeze({
          connectedConversations: b.connectedConversations,
          adReferredConversations: b.adReferredConversations,
          linkedCustomers: b.linkedCustomers,
          linkedLeads: b.linkedLeads,
          qualifiedLeads: b.qualifiedLeads,
          wonDeals: b.wonDeals,
          openServiceCases: b.openServiceCases,
        }),
        verifiedOutcome: Object.freeze({
          corroboratedOrders: b.corroboratedOrders,
          uncorroboratedOrders: b.uncorroboratedOrders,
          verifiedRevenueMinor: b.verifiedRevenueMinor,
          verifiedRevenueStatus,
        }),
        unitEconomics: Object.freeze({
          costPerConnectedConversationMinor,
          qualifiedConversationRatePct,
          costPerQualifiedLeadMinor,
          leadConversionRatePct,
          verifiedRoas,
          causalAttributionClaimed: false as const,
        }),
      });
    }),
  );
}
