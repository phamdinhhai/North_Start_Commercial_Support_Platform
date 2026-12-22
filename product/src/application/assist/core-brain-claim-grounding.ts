/**
 * Wave F (GR-A02 / BG-32 / BD-J67) — Typed Commercial Fact Claim Grounding.
 *
 * Replaces raw set-membership numeric checking (which passed `spend=1000 VND` when
 * `impressions=1000` existed) with typed metric/sign/currency/unit claim binding.
 */

export interface TypedCommercialFact {
  readonly factId: string;
  readonly metricId: string;
  readonly subjectId: string | null;
  readonly value: number;
  readonly sign: 'positive' | 'negative' | 'zero';
  readonly currency: string | null;
  readonly unit: 'currency' | 'percent' | 'count' | 'ratio' | 'unknown';
  readonly sourcePath: string;
}

export interface ClaimGroundingViolation {
  readonly kind: 'UNSUPPORTED_NUMBER' | 'METRIC_MISMATCH' | 'SIGN_MISMATCH' | 'CURRENCY_MISMATCH';
  readonly claimSpan: string;
  readonly claimedMetric: string | null;
  readonly claimedValue: string;
  readonly detail: string;
}

export interface GroundedClaimVerificationResult {
  readonly verified: boolean;
  readonly extractedNumbers: readonly string[];
  readonly supportedNumbers: readonly string[];
  readonly unsupportedNumbers: readonly string[];
  readonly typedFactsCount: number;
  readonly violations: readonly ClaimGroundingViolation[];
  readonly action: 'VERIFIED' | 'REFUSED_UNSUPPORTED_NUMBERS' | 'REFUSED_METRIC_MISMATCH';
}

const SIGNED_NUMBER_RE = /(?<![A-Za-z0-9_])((?<![A-Za-z0-9_-])-?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(%?)(?![A-Za-z0-9_])/g;

const METRIC_SYNONYMS: ReadonlyArray<{ readonly metricId: string; readonly pattern: RegExp }> = [
  { metricId: 'spend', pattern: /(?:^|[\s,.;:()\[\]])(spend|chi\s*ph[ií]|ng[aâ]n\s*s[aá]ch\s*đ[aã]\s*chi|ad\s*spend|cost)\s*(?:la|là|is|=|:|-)?\s*(-?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s*(k|tr|trieu|triệu|m|vnd|đ|₫|usd|\$|%)?/giu },
  { metricId: 'impressions', pattern: /(?:^|[\s,.;:()\[\]])(impressions?|luot\s*hien\s*thi|lượt\s*hiển\s*thị)\s*(?:la|là|is|=|:|-)?\s*(-?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s*(k|m|%)?/giu },
  { metricId: 'clicks', pattern: /(?:^|[\s,.;:()\[\]])(clicks?|luot\s*nhap|lượt\s*nhấp)\s*(?:la|là|is|=|:|-)?\s*(-?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s*(k|m|%)?/giu },
  { metricId: 'ctr', pattern: /(?:^|[\s,.;:()\[\]])(ctr|ty\s*le\s*nhap|tỷ\s*lệ\s*nhấp)\s*(?:la|là|is|=|:|-)?\s*(-?)(\d+(?:[.,]\d+)?)\s*(%)?/giu },
  { metricId: 'revenue', pattern: /(?:^|[\s,.;:()\[\]])(revenue|doanh\s*thu(?:\s*(?:đ[aã]\s*)?x[aá]c\s*minh)?|verified\s*revenue)\s*(?:la|là|is|=|:|-)?\s*(-?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?![.,\d])(?!\s*(?:ng[aà]y|days?|th[aá]ng|months?|tu[aầ]n|weeks?|n[aă]m|years?))\s*(k|tr|trieu|triệu|m|vnd|đ|₫|usd|\$)?/giu },
  { metricId: 'leads', pattern: /(?:^|[\s,.;:()\[\]])(leads?|khach\s*tiem\s*nang)\s*(?:la|là|is|=|:|-)?\s*(-?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?![.,\d])/giu },
  { metricId: 'orders', pattern: /(?:^|[\s,.;:()\[\]])(orders?|don\s*hang|đơn\s*hàng)\s*(?:la|là|is|=|:|-)?\s*(-?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?![.,\d])(?!\s*\(?(?:vnd|vnđ|đ|₫|usd|\$|tri[eệ]u|tr\b))/giu },
  { metricId: 'refund', pattern: /(?:^|[\s,.;:()\[\]])(refunds?|hoan\s*tien|hoàn\s*tiền)\s*(?:la|là|is|=|:|-)?\s*(-?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s*(k|tr|trieu|triệu|m|vnd|đ|₫|usd|\$)?/giu },
];

export function normalizeCanonicalNumber(rawDigits: string): string {
  if (/^\d{1,3}(?:\.\d{3})+$/.test(rawDigits)) return rawDigits.replace(/\./g, '');
  if (/^\d{1,3}(?:,\d{3})+$/.test(rawDigits)) return rawDigits.replace(/,/g, '');
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(rawDigits)) return rawDigits.replace(/\./g, '').replace(',', '.');
  if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(rawDigits)) return rawDigits.replace(/,/g, '');
  if (/^\d+,\d+$/.test(rawDigits)) return rawDigits.replace(',', '.');
  return rawDigits;
}

function classifyMetricKey(rawKey: string): { metricId: string; unit: TypedCommercialFact['unit'] } {
  const k = rawKey.toLowerCase();
  if (/(spend|cost)/.test(k)) return { metricId: 'spend', unit: 'currency' };
  if (/impression/.test(k)) return { metricId: 'impressions', unit: 'count' };
  if (/click/.test(k) && !/ctr/.test(k)) return { metricId: 'clicks', unit: 'count' };
  if (/ctr/.test(k)) return { metricId: 'ctr', unit: 'percent' };
  if (/refund/.test(k)) return { metricId: 'refund', unit: 'currency' };
  if (/(revenue|amount|gross|value|minor|price|total|forecast)/.test(k)) return { metricId: 'revenue', unit: 'currency' };
  if (/lead/.test(k)) return { metricId: 'leads', unit: 'count' };
  if (/order/.test(k)) return { metricId: 'orders', unit: 'count' };
  return { metricId: k, unit: 'unknown' };
}

function normalizeCurrencyToken(raw?: string | null): string | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (s === 'vnd' || s === 'đ' || s === '₫') return 'VND';
  if (s === 'usd' || s === '$') return 'USD';
  return null;
}

function applyScaleSuffix(val: number, suffix?: string | null): number {
  if (!suffix) return val;
  const s = suffix.trim().toLowerCase();
  if (s === 'k') return val * 1_000;
  if (s === 'tr' || s === 'trieu' || s === 'triệu' || s === 'm') return val * 1_000_000;
  return val;
}

export function extractTypedFactsFromEvidence(evidencePayloads: readonly unknown[]): readonly TypedCommercialFact[] {
  const facts: TypedCommercialFact[] = [];
  let seq = 0;

  const walk = (node: unknown, path: string, ctxCurrency: string | null, ctxSubject: string | null, depth: number) => {
    if (depth > 8 || node === null || node === undefined) return;
    if (Array.isArray(node)) {
      node.forEach((item, idx) => walk(item, `${path}[${idx}]`, ctxCurrency, ctxSubject, depth + 1));
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      const localCurrency = typeof obj.currency === 'string' && obj.currency.trim()
        ? obj.currency.trim().toUpperCase()
        : ctxCurrency;
      const localSubject =
        (typeof obj.entityId === 'string' && obj.entityId) ||
        (typeof obj.customerId === 'string' && obj.customerId) ||
        (typeof obj.leadId === 'string' && obj.leadId) ||
        (typeof obj.id === 'string' && obj.id) ||
        ctxSubject;
      for (const [k, v] of Object.entries(obj)) {
        const nextPath = path ? `${path}.${k}` : k;
        if (typeof v === 'number' && Number.isFinite(v)) {
          seq += 1;
          const { metricId, unit } = classifyMetricKey(k);
          facts.push(Object.freeze({
            factId: `fact:${seq}`,
            metricId,
            subjectId: localSubject,
            value: v,
            sign: v < 0 ? 'negative' : v > 0 ? 'positive' : 'zero',
            currency: unit === 'currency' ? localCurrency : null,
            unit,
            sourcePath: nextPath,
          }));
        } else if (typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v.trim())) {
          const parsed = Number(v.trim());
          if (Number.isFinite(parsed)) {
            seq += 1;
            const { metricId, unit } = classifyMetricKey(k);
            facts.push(Object.freeze({
              factId: `fact:${seq}`,
              metricId,
              subjectId: localSubject,
              value: parsed,
              sign: parsed < 0 ? 'negative' : parsed > 0 ? 'positive' : 'zero',
              currency: unit === 'currency' ? localCurrency : null,
              unit,
              sourcePath: nextPath,
            }));
          }
        } else {
          walk(v, nextPath, localCurrency, localSubject, depth + 1);
        }
      }
    }
  };

  evidencePayloads.forEach((p, idx) => walk(p, `payload[${idx}]`, null, null, 0));
  return Object.freeze(facts);
}

function matchesNumericValue(factVal: number, claimedVal: number, isPercent: boolean): boolean {
  if (Math.abs(factVal - claimedVal) <= 1e-6) return true;
  if (Math.abs(Number(factVal.toFixed(2)) - claimedVal) <= 1e-6) return true;
  if (Math.abs(Number(factVal.toFixed(1)) - claimedVal) <= 1e-6) return true;
  if (isPercent && factVal >= 0 && factVal <= 1) {
    const asPct = factVal * 100;
    if (Math.abs(asPct - claimedVal) <= 0.05) return true;
  }
  return false;
}

/**
 * Verifies both raw numeric support AND metric/sign/currency-bound entailment against
 * structured tool evidence payloads (GR-A02 / BD-J67).
 */
export function verifyGroundedClaimsAgainstEvidence(
  answer: string,
  evidencePayloads: readonly unknown[],
): GroundedClaimVerificationResult {
  const facts = extractTypedFactsFromEvidence(evidencePayloads);
  const violations: ClaimGroundingViolation[] = [];

  // 1. Collect sign-preserving numeric tokens from evidence
  const signedEvidenceSet = new Set<string>();
  const addSigned = (n: number) => {
    if (!Number.isFinite(n)) return;
    signedEvidenceSet.add(String(n));
    if (!Number.isInteger(n)) {
      signedEvidenceSet.add(Number(n.toFixed(2)).toString());
      signedEvidenceSet.add(Number(n.toFixed(1)).toString());
    }
    if (n > 0 && n <= 1) {
      const pct = n * 100;
      signedEvidenceSet.add(String(pct));
      signedEvidenceSet.add(Number(pct.toFixed(2)).toString());
      signedEvidenceSet.add(Number(pct.toFixed(1)).toString());
      signedEvidenceSet.add(String(Math.round(pct)));
    }
  };
  for (const f of facts) addSigned(f.value);

  const collectStrings = (node: unknown, depth = 0) => {
    if (depth > 8 || node === null || node === undefined) return;
    if (typeof node === 'number') { addSigned(node); return; }
    if (typeof node === 'string') {
      for (const m of node.matchAll(SIGNED_NUMBER_RE)) {
        const canonical = `${m[1]}${normalizeCanonicalNumber(m[2])}`;
        signedEvidenceSet.add(canonical);
        const parsed = Number(canonical);
        if (Number.isFinite(parsed)) addSigned(parsed);
      }
      // Also capture compact duration tokens like "30d", "7d", "90d" from tool window fields
      for (const m of node.matchAll(/\b(\d{1,3})d\b/gi)) {
        signedEvidenceSet.add(m[1]!);
      }
      return;
    }
    if (Array.isArray(node)) { node.forEach((x) => collectStrings(x, depth + 1)); return; }
    if (typeof node === 'object') { Object.values(node as Record<string, unknown>).forEach((x) => collectStrings(x, depth + 1)); }
  };
  for (const payload of evidencePayloads) collectStrings(payload);

  // 2. Metric-bound entailment checks (rejects spend=1000 when impressions=1000 & spend=50000!)
  const factsByMetric = new Map<string, TypedCommercialFact[]>();
  for (const f of facts) {
    const arr = factsByMetric.get(f.metricId) ?? [];
    arr.push(f);
    factsByMetric.set(f.metricId, arr);
  }

  for (const { metricId, pattern } of METRIC_SYNONYMS) {
    const metricFacts = factsByMetric.get(metricId);
    if (!metricFacts || metricFacts.length === 0) continue;
    pattern.lastIndex = 0;
    for (const m of answer.matchAll(pattern)) {
      const signStr = m[2] ?? '';
      const rawNum = m[3] ?? '';
      const suffix = m[4] ?? '';
      const baseNum = Number(`${signStr}${normalizeCanonicalNumber(rawNum)}`);
      if (!Number.isFinite(baseNum)) continue;
      const isPercent = suffix === '%';
      const scaledNum = applyScaleSuffix(baseNum, suffix);
      const claimedCurrency = normalizeCurrencyToken(suffix);

      const exactMetricMatch = metricFacts.some((f) => {
        if (!matchesNumericValue(f.value, scaledNum, isPercent)) return false;
        if (claimedCurrency && f.currency && f.currency !== claimedCurrency) return false;
        return true;
      });
      // For Vietnamese "tổng đơn hàng: 42.000.000", allow if value matches an authoritative revenue/grossOrdersMinor fact
      const orderValueMatchesRevenue =
        metricId === 'orders' &&
        (factsByMetric.get('revenue') ?? []).some((f) => matchesNumericValue(f.value, scaledNum, false));
      if (!exactMetricMatch && !orderValueMatchesRevenue) {
        const signMismatch = metricFacts.some((f) => matchesNumericValue(-f.value, scaledNum, isPercent));
        const currencyMismatch = Boolean(
          claimedCurrency && metricFacts.some((f) => matchesNumericValue(f.value, scaledNum, isPercent) && f.currency && f.currency !== claimedCurrency),
        );
        violations.push(Object.freeze({
          kind: currencyMismatch ? 'CURRENCY_MISMATCH' : signMismatch ? 'SIGN_MISMATCH' : 'METRIC_MISMATCH',
          claimSpan: m[0].trim(),
          claimedMetric: metricId,
          claimedValue: `${signStr}${rawNum}${suffix}`,
          detail: currencyMismatch
            ? `Currency mismatch for metric '${metricId}' (claimed ${claimedCurrency})`
            : signMismatch
              ? `Sign mismatch for metric '${metricId}' (claimed ${scaledNum})`
              : `Metric '${metricId}' claimed value ${scaledNum} does not match evidence facts (${metricFacts.map((f) => f.value).join(', ')})`,
        }));
      }
    }
  }

  // 3. Sign-preserving raw numeric check (keeps backward compatibility; strips leading markdown list ordinals "1. ", "2. ")
  const answerWithoutListOrdinals = answer.replace(/(^|\n)\s*\d{1,2}\.\s+(?=\p{L})/gu, '$1');
  const extracted: string[] = [];
  const supported: string[] = [];
  const unsupported: string[] = [];
  const seen = new Set<string>();
  for (const match of answerWithoutListOrdinals.matchAll(SIGNED_NUMBER_RE)) {
    const display = `${match[1]}${match[2]}${match[3]}`;
    if (seen.has(display)) continue;
    seen.add(display);
    extracted.push(display);
    const canonical = `${match[1]}${normalizeCanonicalNumber(match[2])}`;
    const numVal = Number(canonical);
    if (signedEvidenceSet.has(canonical) || (Number.isFinite(numVal) && signedEvidenceSet.has(String(numVal)))) {
      supported.push(display);
    } else {
      unsupported.push(display);
      violations.push(Object.freeze({
        kind: 'UNSUPPORTED_NUMBER',
        claimSpan: display,
        claimedMetric: null,
        claimedValue: display,
        detail: `Number '${display}' not found in evidence payloads`,
      }));
    }
  }

  const hasMetricViolation = violations.some((v) => v.kind !== 'UNSUPPORTED_NUMBER');
  const allUnsupported = [...new Set([...unsupported, ...violations.filter((v) => v.kind !== 'UNSUPPORTED_NUMBER').map((v) => `${v.claimedMetric}=${v.claimedValue}`)])];
  const verified = violations.length === 0;
  return Object.freeze({
    verified,
    extractedNumbers: Object.freeze(extracted),
    supportedNumbers: Object.freeze(supported),
    unsupportedNumbers: Object.freeze(allUnsupported),
    typedFactsCount: facts.length,
    violations: Object.freeze(violations),
    action: verified ? 'VERIFIED' : hasMetricViolation ? 'REFUSED_METRIC_MISMATCH' : 'REFUSED_UNSUPPORTED_NUMBERS',
  });
}
