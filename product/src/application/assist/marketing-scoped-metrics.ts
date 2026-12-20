/**
 * Wave F & E (GR-M01 / BG-25 / BG-28 / BD-J58) — Full-Scope Shared Ads Metric Engine.
 *
 * - Never truncates to 100/200 rows before origin/grain filtering.
 * - Enforces matched-validity pairs for weighted ratios (`weightedCtrPct`, `weightedCpc`, `weightedCpm`).
 * - Preserves `null` vs `0` (`UNKNOWN` denominator != `0%`).
 * - Never sums mixed currencies or non-additive `reach` across days.
 * - Separates observed facts from diagnostic hypotheses (never asserts fatigue solely from CTR).
 */

export interface ScopedAdsObservationRow {
  readonly provider: string;
  readonly accountId: string;
  readonly entityId: string;
  readonly entityName: string | null;
  readonly entityLevel?: string;
  readonly currency: string;
  readonly timezone?: string;
  readonly grain?: 'daily' | 'rolling' | 'unknown';
  readonly completeness: string;
  readonly dataOrigin: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly spend: number | null;
  readonly impressions: number | null;
  readonly clicks: number | null;
  readonly leads: number | null;
  readonly reach?: number | null;
}

export interface ScopedAdsBucketAggregate {
  readonly provider: string;
  readonly currency: string;
  readonly timezone: string;
  readonly grain: string;
  readonly dataOrigin: string;
  readonly rowsCount: number;
  readonly totalSpend: number;
  readonly totalImpressions: number;
  readonly totalClicks: number;
  readonly totalPlatformResults: number;
  readonly matchedCtrImpressions: number;
  readonly matchedCtrClicks: number;
  readonly weightedCtrPct: number | null;
  readonly weightedCpc: number | null;
  readonly weightedCpm: number | null;
  readonly reachAggregationNote: 'NON_ADDITIVE_NOT_SUMMED';
  readonly incompleteRowsCount: number;
}

export interface ScopedAdsSummaryResult {
  readonly coverage: {
    readonly mode: 'full' | 'bounded_sample';
    readonly scannedRows: number;
    readonly totalAvailableRows: number;
    readonly truncated: boolean;
    readonly deduplicatedOverlapRows: number;
  };
  readonly buckets: readonly ScopedAdsBucketAggregate[];
  readonly hypotheses: ReadonlyArray<{
    readonly kind: 'LOW_CTR_DIAGNOSTIC_HYPOTHESIS' | 'ZERO_CLICK_SPEND_HYPOTHESIS' | 'INCOMPLETE_DATA_RECONCILIATION';
    readonly provider: string;
    readonly entityId: string;
    readonly entityName: string | null;
    readonly currency: string;
    readonly observedFact: string;
    readonly diagnosticHypothesis: string;
    readonly caveat: string;
  }>;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Deduplicates overlapping daily vs rolling rows for the same `(provider, accountId, entityId, currency)`
 * preferring daily grain when daily rows cover the same entity (GR-B01 / GR-M01 / BD-J58).
 */
export function deduplicateAdsRowsByGrain(rows: readonly ScopedAdsObservationRow[]): {
  readonly effectiveRows: readonly ScopedAdsObservationRow[];
  readonly deduplicatedOverlapRows: number;
} {
  const entitiesWithDaily = new Set<string>();
  for (const r of rows) {
    const isDaily = r.grain === 'daily' || r.periodStart === r.periodEnd;
    if (isDaily) {
      entitiesWithDaily.add(`${r.provider}|${r.accountId}|${r.entityId}|${r.currency}`);
    }
  }

  const seenExact = new Map<string, ScopedAdsObservationRow>();
  let dropped = 0;
  for (const r of rows) {
    const entityKey = `${r.provider}|${r.accountId}|${r.entityId}|${r.currency}`;
    const isDaily = r.grain === 'daily' || r.periodStart === r.periodEnd;
    if (!isDaily && entitiesWithDaily.has(entityKey)) {
      dropped += 1;
      continue;
    }
    const exactKey = `${entityKey}|${r.periodStart}|${r.periodEnd}|${r.timezone ?? 'UNKNOWN'}|${r.dataOrigin}`;
    if (seenExact.has(exactKey)) {
      dropped += 1;
    }
    // Later revision in input overwrites earlier revision for the same slice
    seenExact.set(exactKey, r);
  }
  return Object.freeze({
    effectiveRows: Object.freeze([...seenExact.values()]),
    deduplicatedOverlapRows: dropped,
  });
}

export function aggregateScopedAdsMetrics(
  rows: readonly ScopedAdsObservationRow[],
  options?: { readonly totalAvailableRows?: number; readonly truncated?: boolean },
): ScopedAdsSummaryResult {
  const { effectiveRows, deduplicatedOverlapRows } = deduplicateAdsRowsByGrain(rows);
  const bucketMap = new Map<string, {
    provider: string; currency: string; timezone: string; grain: string; dataOrigin: string;
    rowsCount: number; totalSpend: number; totalImpressions: number; totalClicks: number; totalPlatformResults: number;
    matchedCtrImp: number; matchedCtrClk: number;
    matchedCpcSpend: number; matchedCpcClk: number;
    matchedCpmSpend: number; matchedCpmImp: number;
    incompleteRowsCount: number;
  }>();

  const hypotheses: Array<{
    readonly kind: 'LOW_CTR_DIAGNOSTIC_HYPOTHESIS' | 'ZERO_CLICK_SPEND_HYPOTHESIS' | 'INCOMPLETE_DATA_RECONCILIATION';
    readonly provider: string;
    readonly entityId: string;
    readonly entityName: string | null;
    readonly currency: string;
    readonly observedFact: string;
    readonly diagnosticHypothesis: string;
    readonly caveat: string;
  }> = [];

  for (const r of effectiveRows) {
    const grain = r.grain ?? (r.periodStart === r.periodEnd ? 'daily' : 'rolling');
    const tz = r.timezone ?? 'UNKNOWN';
    const key = `${r.provider}|${r.currency}|${tz}|${grain}|${r.dataOrigin}`;
    const b = bucketMap.get(key) ?? {
      provider: r.provider, currency: r.currency, timezone: tz, grain, dataOrigin: r.dataOrigin,
      rowsCount: 0, totalSpend: 0, totalImpressions: 0, totalClicks: 0, totalPlatformResults: 0,
      matchedCtrImp: 0, matchedCtrClk: 0, matchedCpcSpend: 0, matchedCpcClk: 0,
      matchedCpmSpend: 0, matchedCpmImp: 0, incompleteRowsCount: 0,
    };
    b.rowsCount += 1;
    if (r.spend !== null) b.totalSpend += r.spend;
    if (r.impressions !== null) b.totalImpressions += r.impressions;
    if (r.clicks !== null) b.totalClicks += r.clicks;
    if (r.leads !== null) b.totalPlatformResults += r.leads;

    // Matched validity pairs ONLY (GR-M01 / BD-J58)
    if (r.impressions !== null && r.clicks !== null && r.impressions > 0) {
      b.matchedCtrImp += r.impressions;
      b.matchedCtrClk += r.clicks;
    }
    if (r.spend !== null && r.clicks !== null && r.clicks > 0) {
      b.matchedCpcSpend += r.spend;
      b.matchedCpcClk += r.clicks;
    }
    if (r.spend !== null && r.impressions !== null && r.impressions > 0) {
      b.matchedCpmSpend += r.spend;
      b.matchedCpmImp += r.impressions;
    }
    if (r.completeness !== 'COMPLETE') {
      b.incompleteRowsCount += 1;
    }
    bucketMap.set(key, b);

    if (r.spend !== null && r.spend > 0 && r.clicks === 0) {
      hypotheses.push(Object.freeze({
        kind: 'ZERO_CLICK_SPEND_HYPOTHESIS',
        provider: r.provider, entityId: r.entityId, entityName: r.entityName, currency: r.currency,
        observedFact: `Chi tiêu ${r.spend} ${r.currency} với 0 lượt nhấp trong kỳ ${r.periodStart}..${r.periodEnd}.`,
        diagnosticHypothesis: 'Giả thuyết cần kiểm tra: phân phối sai đối tượng, lỗi liên kết đích hoặc độ trễ ghi nhận dữ liệu.',
        caveat: 'Không kết luận nguyên nhân nhân quả khi chưa kiểm tra phân bổ chuyển đổi và lịch sử chỉnh sửa chiến dịch.',
      }));
    } else if (r.impressions !== null && r.impressions >= 1000 && r.clicks !== null) {
      const ctrPct = (r.clicks / r.impressions) * 100;
      if (ctrPct < 0.8) {
        hypotheses.push(Object.freeze({
          kind: 'LOW_CTR_DIAGNOSTIC_HYPOTHESIS',
          provider: r.provider, entityId: r.entityId, entityName: r.entityName, currency: r.currency,
          observedFact: `CTR quan sát ${round4(ctrPct)}% (${r.clicks}/${r.impressions}) trong kỳ ${r.periodStart}..${r.periodEnd}.`,
          diagnosticHypothesis: 'Giả thuyết cần rà soát: CTR thấp hơn ngưỡng tham chiếu 0.8% có thể do mục tiêu hiển thị/nhận diện, tệp đối tượng rộng hoặc nội dung sáng tạo cần làm mới.',
          caveat: 'CTR thấp không tự động đồng nghĩa creative fatigue nếu chưa đối chiếu frequency, mục tiêu chiến dịch và chất lượng Lead CRM.',
        }));
      }
    }
  }

  const buckets: ScopedAdsBucketAggregate[] = [...bucketMap.values()]
    .sort((a, b) => `${a.provider}:${a.currency}:${a.grain}`.localeCompare(`${b.provider}:${b.currency}:${b.grain}`))
    .map((b) => Object.freeze({
      provider: b.provider,
      currency: b.currency,
      timezone: b.timezone,
      grain: b.grain,
      dataOrigin: b.dataOrigin,
      rowsCount: b.rowsCount,
      totalSpend: round4(b.totalSpend),
      totalImpressions: b.totalImpressions,
      totalClicks: b.totalClicks,
      totalPlatformResults: b.totalPlatformResults,
      matchedCtrImpressions: b.matchedCtrImp,
      matchedCtrClicks: b.matchedCtrClk,
      weightedCtrPct: b.matchedCtrImp > 0 ? round4((b.matchedCtrClk / b.matchedCtrImp) * 100) : null,
      weightedCpc: b.matchedCpcClk > 0 ? round4(b.matchedCpcSpend / b.matchedCpcClk) : null,
      weightedCpm: b.matchedCpmImp > 0 ? round4((b.matchedCpmSpend * 1000) / b.matchedCpmImp) : null,
      reachAggregationNote: 'NON_ADDITIVE_NOT_SUMMED',
      incompleteRowsCount: b.incompleteRowsCount,
    }));

  const totalAvailable = options?.totalAvailableRows ?? rows.length;
  const truncated = Boolean(options?.truncated) || totalAvailable > rows.length;

  return Object.freeze({
    coverage: Object.freeze({
      mode: truncated ? 'bounded_sample' : 'full',
      scannedRows: rows.length,
      totalAvailableRows: totalAvailable,
      truncated,
      deduplicatedOverlapRows,
    }),
    buckets: Object.freeze(buckets),
    hypotheses: Object.freeze(hypotheses),
  });
}
