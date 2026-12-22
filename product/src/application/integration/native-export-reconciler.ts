/**
 * W01-09 / W03-09 / W04-09 / W10-05 Canonical Native CSV Export Reconciler.
 * Compares native Meta Ads / TikTok Ads CSV export files against canonical North Start
 * reconciled metrics using exact BigInt nano-units (1e-9):
 * - ZERO floating-point drift.
 * - Fails closed on >9 decimal places (zero silent precision truncation).
 * - Aggregates duplicate (date, entityId, currency) rows consistently so map totals ALWAYS
 *   match currency spend totals, and explicitly surfaces duplicate key counts.
 */

export interface ComparableAdsMetricRow {
  readonly date: string;
  readonly entityId: string;
  readonly entityLevel?: string;
  readonly currency: string;
  readonly spend: string | null;
  readonly impressions: string | null;
  readonly clicks: string | null;
  readonly conversions: string | null;
}

export interface AdsCsvDiscrepancy {
  readonly key: string;
  readonly kind: 'MISSING_IN_NORTH_START' | 'MISSING_IN_NATIVE_CSV' | 'METRIC_DELTA';
  readonly metric?: 'spend' | 'impressions' | 'clicks' | 'conversions';
  readonly nativeValue?: string | null;
  readonly northStartValue?: string | null;
  readonly exactDelta?: string;
}

export interface AdsExportReconciliationReport {
  readonly nativeRowCount: number;
  readonly northStartRowCount: number;
  readonly matchedKeysCount: number;
  readonly duplicateNativeKeysMerged: number;
  readonly duplicateNorthStartKeysMerged: number;
  readonly reconciledExact: boolean;
  readonly nativeSpendTotalByCurrency: Readonly<Record<string, string>>;
  readonly northStartSpendTotalByCurrency: Readonly<Record<string, string>>;
  readonly spendDeltaByCurrency: Readonly<Record<string, string>>;
  readonly discrepancies: readonly AdsCsvDiscrepancy[];
}

const MAX_DECIMAL_PLACES = 9;
const SCALE = 1_000_000_000n;

export function parseDecimalToScaledInt(raw: string | null | undefined): bigint | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim().replace(/,/g, '');
  if (!trimmed) return null;
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!m) throw new Error(`Invalid exact decimal metric: ${raw}`);
  const rawFrac = (m[3] ?? '').replace(/0+$/, '');
  if (rawFrac.length > MAX_DECIMAL_PLACES) {
    throw new Error(`DECIMAL_PRECISION_EXCEEDED: metric "${raw}" exceeds ${MAX_DECIMAL_PLACES} decimal places`);
  }
  const sign = m[1] === '-' ? -1n : 1n;
  const whole = BigInt(m[2]);
  const frac = BigInt(rawFrac.padEnd(MAX_DECIMAL_PLACES, '0') || '0');
  return sign * (whole * SCALE + frac);
}

/** Backwards-compatible alias kept for callers. */
export const parseDecimalToMicros = parseDecimalToScaledInt;

export function formatScaledIntToDecimal(scaled: bigint): string {
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  const whole = abs / SCALE;
  const frac = abs % SCALE;
  const fracStr = frac === 0n ? '' : `.${frac.toString().padStart(MAX_DECIMAL_PLACES, '0').replace(/0+$/, '')}`;
  return `${neg ? '-' : ''}${whole.toString()}${fracStr}`;
}

export const formatMicrosToDecimal = formatScaledIntToDecimal;

export function parseSimpleCsvLines(csvText: string): readonly Readonly<Record<string, string>>[] {
  const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) return Object.freeze([]);
  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i += 1; }
        else inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitRow(lines[0]).map((h) => h.toLowerCase().trim());
  const rows: Readonly<Record<string, string>>[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const vals = splitRow(lines[i]);
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => { rec[h] = vals[idx] ?? ''; });
    rows.push(Object.freeze(rec));
  }
  return Object.freeze(rows);
}

export function parseNativeAdsExportCsv(csvText: string): readonly ComparableAdsMetricRow[] {
  const parsed = parseSimpleCsvLines(csvText);
  const rows = parsed.map((r) => {
    const level = (r.entity_level ?? r.level ?? '').trim().toLowerCase() || undefined;
    const entityId = r.campaign_id ?? r.ad_id ?? r.adgroup_id ?? r.adset_id ?? r.ad_set_id ?? r.entity_id ?? r.native_key ?? r['campaign id'] ?? '';
    return Object.freeze({
      date: (r.date ?? r.date_start ?? r.day ?? r['reporting starts'] ?? '').slice(0, 10),
      entityId,
      ...(level ? { entityLevel: level } : {}),
      currency: ((r.currency || r.account_currency || '').trim().toUpperCase() || 'UNKNOWN'),
      spend: r.spend ?? r['amount spent'] ?? null,
      impressions: r.impressions ?? null,
      clicks: r.clicks ?? null,
      conversions: r.conversions ?? r.conversion ?? null,
    });
  });
  const distinctLevels = new Set(rows.map((r) => r.entityLevel).filter(Boolean));
  if (distinctLevels.size > 1) {
    throw new Error(`MIXED_ENTITY_LEVELS_IN_CSV: cannot sum spend across multiple reporting grains (${[...distinctLevels].join(', ')})`);
  }
  return Object.freeze(rows);
}

interface AggregatedKeyMetrics {
  spend: bigint | null;
  impressions: bigint | null;
  clicks: bigint | null;
  conversions: bigint | null;
}

function addNullable(a: bigint | null, b: bigint | null): bigint | null {
  if (a === null) return b;
  if (b === null) return a;
  return a + b;
}

function aggregateByKey(rows: readonly ComparableAdsMetricRow[]): {
  readonly byKey: Map<string, AggregatedKeyMetrics>;
  readonly spendByCurrency: Map<string, bigint>;
  readonly duplicatesMerged: number;
} {
  const byKey = new Map<string, AggregatedKeyMetrics>();
  const spendByCurrency = new Map<string, bigint>();
  let duplicatesMerged = 0;

  for (const r of rows) {
    const cur = r.currency.toUpperCase();
    const k = `${r.date}|${r.entityId}|${cur}`;
    const spend = parseDecimalToScaledInt(r.spend);
    const impressions = parseDecimalToScaledInt(r.impressions);
    const clicks = parseDecimalToScaledInt(r.clicks);
    const conversions = parseDecimalToScaledInt(r.conversions);
    if (spend !== null) spendByCurrency.set(cur, (spendByCurrency.get(cur) ?? 0n) + spend);

    const existing = byKey.get(k);
    if (existing) {
      duplicatesMerged += 1;
      existing.spend = addNullable(existing.spend, spend);
      existing.impressions = addNullable(existing.impressions, impressions);
      existing.clicks = addNullable(existing.clicks, clicks);
      existing.conversions = addNullable(existing.conversions, conversions);
    } else {
      byKey.set(k, { spend, impressions, clicks, conversions });
    }
  }
  return { byKey, spendByCurrency, duplicatesMerged };
}

export function compareNativeCsvAgainstNorthStart(
  nativeRows: readonly ComparableAdsMetricRow[],
  northStartRows: readonly ComparableAdsMetricRow[],
): AdsExportReconciliationReport {
  const nat = aggregateByKey(nativeRows);
  const ns = aggregateByKey(northStartRows);

  const discrepancies: AdsCsvDiscrepancy[] = [];
  let matchedKeysCount = 0;

  for (const [k, nr] of nat.byKey.entries()) {
    const nsr = ns.byKey.get(k);
    if (!nsr) {
      discrepancies.push(Object.freeze({ key: k, kind: 'MISSING_IN_NORTH_START' }));
      continue;
    }
    matchedKeysCount += 1;
    for (const metric of ['spend', 'impressions', 'clicks', 'conversions'] as const) {
      const a = nr[metric];
      const b = nsr[metric];
      if (a !== b) {
        const delta = a !== null && b !== null ? formatScaledIntToDecimal(b - a) : 'NULL_MISMATCH';
        discrepancies.push(Object.freeze({
          key: k,
          kind: 'METRIC_DELTA',
          metric,
          nativeValue: a !== null ? formatScaledIntToDecimal(a) : null,
          northStartValue: b !== null ? formatScaledIntToDecimal(b) : null,
          exactDelta: delta,
        }));
      }
    }
  }
  for (const k of ns.byKey.keys()) {
    if (!nat.byKey.has(k)) discrepancies.push(Object.freeze({ key: k, kind: 'MISSING_IN_NATIVE_CSV' }));
  }

  const currencies = new Set([...nat.spendByCurrency.keys(), ...ns.spendByCurrency.keys()]);
  const nativeSpendOut: Record<string, string> = {};
  const nsSpendOut: Record<string, string> = {};
  const deltaSpendOut: Record<string, string> = {};
  for (const c of currencies) {
    const a = nat.spendByCurrency.get(c) ?? 0n;
    const b = ns.spendByCurrency.get(c) ?? 0n;
    nativeSpendOut[c] = formatScaledIntToDecimal(a);
    nsSpendOut[c] = formatScaledIntToDecimal(b);
    deltaSpendOut[c] = formatScaledIntToDecimal(b - a);
  }

  return Object.freeze({
    nativeRowCount: nativeRows.length,
    northStartRowCount: northStartRows.length,
    matchedKeysCount,
    duplicateNativeKeysMerged: nat.duplicatesMerged,
    duplicateNorthStartKeysMerged: ns.duplicatesMerged,
    reconciledExact: discrepancies.length === 0,
    nativeSpendTotalByCurrency: Object.freeze(nativeSpendOut),
    northStartSpendTotalByCurrency: Object.freeze(nsSpendOut),
    spendDeltaByCurrency: Object.freeze(deltaSpendOut),
    discrepancies: Object.freeze(discrepancies),
  });
}
