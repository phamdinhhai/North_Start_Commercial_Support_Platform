/**
 * W01-09 / W03-09 / W04-09 / W10-05 Canonical Native CSV Export Reconciler.
 * Compares native Meta Ads / TikTok Ads CSV export files against canonical North Start
 * reconciled metrics using exact BigInt micro-units (1e-6) — ZERO floating-point drift!
 */

export interface ComparableAdsMetricRow {
  readonly date: string;
  readonly entityId: string;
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
  readonly reconciledExact: boolean;
  readonly nativeSpendTotalByCurrency: Readonly<Record<string, string>>;
  readonly northStartSpendTotalByCurrency: Readonly<Record<string, string>>;
  readonly spendDeltaByCurrency: Readonly<Record<string, string>>;
  readonly discrepancies: readonly AdsCsvDiscrepancy[];
}

const SCALE = 1_000_000n;

export function parseDecimalToMicros(raw: string | null | undefined): bigint | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim().replace(/,/g, '');
  if (!trimmed) return null;
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!m) throw new Error(`Invalid exact decimal metric: ${raw}`);
  const sign = m[1] === '-' ? -1n : 1n;
  const whole = BigInt(m[2]);
  const fracRaw = (m[3] ?? '').slice(0, 6).padEnd(6, '0');
  const frac = BigInt(fracRaw || '0');
  return sign * (whole * SCALE + frac);
}

export function formatMicrosToDecimal(micros: bigint): string {
  const neg = micros < 0n;
  const abs = neg ? -micros : micros;
  const whole = abs / SCALE;
  const frac = abs % SCALE;
  const fracStr = frac === 0n ? '' : `.${frac.toString().padStart(6, '0').replace(/0+$/, '')}`;
  return `${neg ? '-' : ''}${whole.toString()}${fracStr}`;
}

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
  return Object.freeze(
    parsed.map((r) => Object.freeze({
      date: (r.date ?? r.date_start ?? r.day ?? r['reporting starts'] ?? '').slice(0, 10),
      entityId: r.campaign_id ?? r.entity_id ?? r['campaign id'] ?? '',
      currency: (r.currency ?? r.account_currency ?? 'USD').toUpperCase(),
      spend: r.spend ?? r['amount spent'] ?? null,
      impressions: r.impressions ?? null,
      clicks: r.clicks ?? null,
      conversions: r.conversions ?? r.conversion ?? null,
    })),
  );
}

export function compareNativeCsvAgainstNorthStart(
  nativeRows: readonly ComparableAdsMetricRow[],
  northStartRows: readonly ComparableAdsMetricRow[],
): AdsExportReconciliationReport {
  const rowKey = (r: ComparableAdsMetricRow) => `${r.date}|${r.entityId}|${r.currency.toUpperCase()}`;
  const nativeMap = new Map<string, ComparableAdsMetricRow>();
  const nsMap = new Map<string, ComparableAdsMetricRow>();
  const nativeSpend = new Map<string, bigint>();
  const nsSpend = new Map<string, bigint>();

  for (const r of nativeRows) {
    nativeMap.set(rowKey(r), r);
    const s = parseDecimalToMicros(r.spend);
    if (s !== null) nativeSpend.set(r.currency.toUpperCase(), (nativeSpend.get(r.currency.toUpperCase()) ?? 0n) + s);
  }
  for (const r of northStartRows) {
    nsMap.set(rowKey(r), r);
    const s = parseDecimalToMicros(r.spend);
    if (s !== null) nsSpend.set(r.currency.toUpperCase(), (nsSpend.get(r.currency.toUpperCase()) ?? 0n) + s);
  }

  const discrepancies: AdsCsvDiscrepancy[] = [];
  let matchedKeysCount = 0;

  for (const [k, nr] of nativeMap.entries()) {
    const nsr = nsMap.get(k);
    if (!nsr) {
      discrepancies.push(Object.freeze({ key: k, kind: 'MISSING_IN_NORTH_START' }));
      continue;
    }
    matchedKeysCount += 1;
    for (const metric of ['spend', 'impressions', 'clicks', 'conversions'] as const) {
      const a = parseDecimalToMicros(nr[metric]);
      const b = parseDecimalToMicros(nsr[metric]);
      if (a !== b) {
        const delta = a !== null && b !== null ? formatMicrosToDecimal(b - a) : 'NULL_MISMATCH';
        discrepancies.push(Object.freeze({
          key: k, kind: 'METRIC_DELTA', metric, nativeValue: nr[metric], northStartValue: nsr[metric], exactDelta: delta,
        }));
      }
    }
  }
  for (const k of nsMap.keys()) {
    if (!nativeMap.has(k)) discrepancies.push(Object.freeze({ key: k, kind: 'MISSING_IN_NATIVE_CSV' }));
  }

  const currencies = new Set([...nativeSpend.keys(), ...nsSpend.keys()]);
  const nativeSpendOut: Record<string, string> = {};
  const nsSpendOut: Record<string, string> = {};
  const deltaSpendOut: Record<string, string> = {};
  for (const c of currencies) {
    const a = nativeSpend.get(c) ?? 0n;
    const b = nsSpend.get(c) ?? 0n;
    nativeSpendOut[c] = formatMicrosToDecimal(a);
    nsSpendOut[c] = formatMicrosToDecimal(b);
    deltaSpendOut[c] = formatMicrosToDecimal(b - a);
  }

  return Object.freeze({
    nativeRowCount: nativeRows.length,
    northStartRowCount: northStartRows.length,
    matchedKeysCount,
    reconciledExact: discrepancies.length === 0,
    nativeSpendTotalByCurrency: Object.freeze(nativeSpendOut),
    northStartSpendTotalByCurrency: Object.freeze(nsSpendOut),
    spendDeltaByCurrency: Object.freeze(deltaSpendOut),
    discrepancies: Object.freeze(discrepancies),
  });
}
