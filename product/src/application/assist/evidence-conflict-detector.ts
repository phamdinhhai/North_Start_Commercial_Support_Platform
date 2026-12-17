import { splitTitledFacet, stripLeadingEntityClassifier } from './titled-evidence-facet';
import { foldVietnameseForHybrid as foldVietnameseText } from '../knowledge/hybrid-retrieval-ranker';

export interface ConflictCandidate {
  readonly title: string;
  readonly snippet: string;
}

const POLICY_CONFLICT_DOMAINS = ['hoan', 'giam', 'chiet', 'khau', 'sla', 'bao', 'luu', 'hanh'] as const;
const NEGATIVE_POLICY_RE = /\b(khong\s+(?:ho\s+tro|ap\s+dung|bao\s+gom|cho\s+phep|duoc|hoan|mien\s+phi|chap\s+nhan|cung\s+cap|bao\s+luu|doi\s+tra|xuat)|not\s+(?:supported|included|allowed|applicable|available|refundable)|no\s+(?:refund|trial|warranty|discount|support)|khong\s+co\s+(?:ho\s+tro|uu\s+dai|hoc\s+thu|bao\s+hanh|hoan\s+tien))\b/i;
const NEGATIVE_POLICY_GLOBAL_RE = new RegExp(NEGATIVE_POLICY_RE.source, 'gi');
const AFFIRMATIVE_POLICY_RE = /\b(co\s+(?:ho\s+tro|ap\s+dung|bao\s+gom|hoc\s+thu|bao\s+hanh|hoan\s+tien|xuat)|duoc\s+(?:ap\s+dung|phep|hoan|bao\s+luu|doi\s+tra|hoc\s+thu|mien\s+phi)|ho\s+tro\s+(?:tra\s+gop|xuat|doi|hoan|bao\s+luu|hoc\s+thu|24\/7|trien\s+khai)|(?<!khong\s+|chua\s+)ap\s+dung|cho\s+phep|bao\s+gom|mien\s+phi|chap\s+nhan|supported|included|allowed|eligible|available)\b/i;

const UNIT_REGEXES: readonly RegExp[] = [
  /\b\d{1,4}\s*(?:ngay lam viec|ngay|business days?|days?)\b/g,
  /\b\d{1,4}\s*(?:buoi|sessions?)\b/g,
  /\b\d{1,4}\s*(?:tuan|weeks?)\b/g,
  /\b\d{1,4}\s*(?:thang|months?)\b/g,
  /\b\d{1,4}\s*(?:gio|hours?)\b/g,
  /\b\d{1,4}\s*(?:phut|phút|minute|minutes)\b/g,
  /\b\d{1,4}\s*kho\b/g,
  /\b\d{1,4}\s*tai\s+khoan\b/g,
  /\b\d{1,4}\s*nguoi\s+dung\b/g,
  /\b\d{1,4}\s*hoc\s+vien\b/g,
  /\b\d{1,4}\s*chi\s+nhanh\b/g,
  /\b\d{1,4}\s*(?:users?|seats?|accounts?)\b/g,
];

const PAYMENT_METHODS = [
  'chuyen khoan', 'the noi dia', 'the ghi no', 'the quoc te', 'the tin dung', 'vi sao', 'vi momo',
  'momo', 'zalopay', 'cash', 'tien mat', 'bank transfer', 'wire transfer',
  'credit card', 'debit card', 'paypal', 'qr', 'invoice', 'hoa don', 'tra gop', 'installment',
] as const;
const WEEKDAYS = [
  'thu hai', 'thu ba', 'thu tu', 'thu nam', 'thu sau', 'thu bay', 'chu nhat',
  'mondays', 'tuesdays', 'wednesdays', 'thursdays', 'fridays', 'saturdays', 'sundays',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun',
] as const;
const WEEKDAY_RE = new RegExp(`\\b(?:${WEEKDAYS.join('|')})\\b`, 'g');
const CLOCK_RANGE_RE = /\b([01]?\d|2[0-3])(?:\s*h\s*|:)([0-5]\d)\s*(?:den|toi|to|[-–—])\s*([01]?\d|2[0-3])(?:\s*h\s*|:)([0-5]\d)\b/g;
const AMPM_CLOCK_RANGE_RE = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\s*(?:to|until|[-–—])\s*(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/gi;
const RECURRING_WEEKLY_RE = /\b(?:hang tuan|moi tuan|weekly|every week|every|on|thu hai|thu ba|thu tu|thu nam|thu sau|thu bay|chu nhat|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/;

function paymentMethods(text: string): ReadonlySet<string> {
  const folded = foldVietnameseText(text);
  return new Set(PAYMENT_METHODS.filter(method => folded.includes(method)));
}

function dateClaims(text: string): ReadonlySet<string> {
  const folded = foldVietnameseText(text);
  return new Set((folded.match(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g) ?? []));
}

function ampmRanges(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  const toMin = (h: string, m: string | undefined, mer: string) => {
    let hr = Number(h) % 12;
    if (mer.toLowerCase() === 'pm') hr += 12;
    return hr * 60 + Number(m ?? '0');
  };
  for (const m of text.matchAll(AMPM_CLOCK_RANGE_RE)) {
    out.add(`${toMin(m[1], m[2], m[3])}-${toMin(m[4], m[5], m[6])}`);
  }
  return out;
}

function clockRanges(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  const range = /\b([01]?\d|2[0-3])\s*(?::|h)\s*([0-5]\d)\s*(?:den|toi|to|[-–—])\s*([01]?\d|2[0-3])\s*(?::|h)\s*([0-5]\d)\b/g;
  for (const match of text.matchAll(range)) {
    out.add(`${Number(match[1]) * 60 + Number(match[2])}-${Number(match[3]) * 60 + Number(match[4])}`);
  }
  return out;
}

function entryLevelClaims(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(?:ielts\s+\d(?:\.\d)?|toeic\s+\d{3,4}|band\s+\d(?:\.\d)?|[abc][12]|n[1-5]|hsk\s*[1-6]|toefl\s+\d{2,3})\b/g)) {
    out.add(m[0].replace(/\s+/g, ' '));
  }
  return out;
}

function campusLocationClaims(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(?:co so\s+[a-z0-9]+|chi nhanh\s+[a-z0-9]+|quan\s+\d{1,2}|district\s+\d{1,2}|campus\s+[a-z0-9]+|building\s+[a-z0-9]+|room\s+[a-z0-9]+|floor\s+\d{1,2}|tang\s+\d{1,2}|ha noi|hanoi|ho chi minh|hcmc|da nang|danang|online|truc tuyen)\b/g)) {
    out.add(m[0].replace(/\s+/g, ' '));
  }
  return out;
}

function setsDisjointAndNonEmpty(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  for (const v of a) if (b.has(v)) return false;
  return true;
}

const SHIFT_MARKER_RE = /\b(?:buoi sang|buoi chieu|buoi toi|ca sang|ca chieu|ca toi|morning|afternoon|evening|night)\b/;

function extractPredicateValueMap(snippet: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const rawClause of snippet.split(/(?<!\d)[.!?]|[;\n]/)) {
    const clause = rawClause.trim().replace(/\s+/g, ' ');
    if (clause.length < 18 || SHIFT_MARKER_RE.test(clause)) continue;
    const match = clause.match(/^([a-z0-9][a-z0-9 -]{10,110}?)(?:\s+(?:la|is|are)\s+|:\s+)(.+)$/);
    if (!match) continue;
    const pred = match[1].trim();
    const val = match[2].trim().replace(/[.!?]+$/, '').trim();
    if (pred.split(' ').length >= 3 && val.length >= 2) {
      out.set(pred, val);
    }
  }
  return out;
}

function hasSamePredicateValueConflict(aSnippet: string, bSnippet: string): boolean {
  const aMap = extractPredicateValueMap(aSnippet);
  const bMap = extractPredicateValueMap(bSnippet);
  for (const [pred, aVal] of aMap) {
    const bVal = bMap.get(pred);
    if (!bVal || aVal === bVal) continue;
    // Currency amounts are compared with format normalization by extractAmounts().
    if (extractAmounts(aVal).length > 0 && extractAmounts(bVal).length > 0) continue;
    return true;
  }
  return false;
}

function setsDifferOnSameTopic(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  if (a.size !== b.size) return true;
  for (const v of a) if (!b.has(v)) return true;
  return false;
}

function scheduleClaims(text: string, kind: 'weekdays' | 'clock'): Map<string, Set<string>> {
  const claims = new Map<string, Set<string>>();
  for (const clause of text.split(/(?<!\d)[.!?]|[;\n]/)) {
    const matches = kind === 'weekdays' ? [...clause.matchAll(WEEKDAY_RE)] : [...clause.matchAll(CLOCK_RANGE_RE)];
    if (matches.length === 0 || (kind === 'weekdays' && !RECURRING_WEEKLY_RE.test(clause))) continue;
    // Compare the same schedule description with its value removed. Keep cohort,
    // shift, location and other qualifiers alongside the normalized schedule.
    const placeholders = kind === 'weekdays'
      ? clause.replace(WEEKDAY_RE, '@').replace(/@(?:\s*(?:,|va|and)\s*@)+/g, '@')
      : clause.replace(CLOCK_RANGE_RE, '@');
    const scope = placeholders.trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
    const values = kind === 'weekdays'
      ? matches.map(match => match[0])
      : matches.map(([, startHour, startMinute, endHour, endMinute]) =>
        `${Number(startHour) * 60 + Number(startMinute)}-${Number(endHour) * 60 + Number(endMinute)}`);
    const claim = [...new Set(values)].sort().join(',');
    const sameScope = claims.get(scope) ?? new Set<string>();
    sameScope.add(claim);
    claims.set(scope, sameScope);
  }
  return claims;
}

function hasScheduleMismatch(a: string, b: string, kind: 'weekdays' | 'clock'): boolean {
  const aClaims = scheduleClaims(a, kind);
  const bClaims = scheduleClaims(b, kind);
  return [...aClaims].some(([scope, values]) => {
    const other = bClaims.get(scope);
    return values.size === 1 && other?.size === 1 && !other.has([...values][0]);
  });
}

function stripVersionSuffix(text: string): string {
  return text
    .replace(/\((?:ban|version|v|phien\s+ban|tai\s+lieu|chinh\s+sach)?\s*[a-z0-9.]+\)/gi, ' ')
    .replace(/\b(?:ban|phien\s+ban)\s+[a-z0-9]+\b/gi, ' ')
    .replace(/\brev\s+[a-z0-9]+\b/gi, ' ')
    .replace(/\b[ab]\b$/gi, ' ')
    .trim();
}

function normalizeCurrencyNumber(raw: string): string | null {
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(raw)) {
    return raw.replace(/[.,]/g, '');
  }
  if (/^\d{1,3}(?:[.,]\d{3})+[.,]\d{1,2}$/.test(raw)) {
    const lastSep = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
    const intPart = raw.slice(0, lastSep).replace(/[.,]/g, '');
    const fracPart = raw.slice(lastSep + 1);
    const num = Number(`${intPart}.${fracPart}`);
    return Number.isFinite(num) ? String(num) : null;
  }
  if (/^\d+(?:[.,]\d+)?$/.test(raw)) {
    const num = Number(raw.replace(',', '.'));
    return Number.isFinite(num) ? String(num) : null;
  }
  return null;
}

function extractAmounts(text: string): readonly string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(\d+(?:[.,]\d+)*)\s*(vnd|vnđ|dong|usd|eur)\b/giu)) {
    const norm = normalizeCurrencyNumber(m[1]);
    const rawUnit = m[2].toLowerCase();
    const unit = rawUnit === 'dong' || rawUnit === 'vnđ' ? 'vnd' : rawUnit;
    if (norm !== null) out.add(`${unit}:${norm}`);
  }
  for (const m of text.matchAll(/(?:^|[^\w$])\$\s*(\d+(?:[.,]\d+)*)/g)) {
    const norm = normalizeCurrencyNumber(m[1]);
    if (norm !== null) out.add(`usd:${norm}`);
  }
  for (const m of text.matchAll(/\b(\d{1,3}(?:[.,]\d{3})+|\d{4,})\s*(?:đ|d)\b/giu)) {
    const norm = normalizeCurrencyNumber(m[1]);
    if (norm !== null) out.add(`vnd:${norm}`);
  }
  for (const m of text.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(?:trieu|tr)\b/giu)) {
    const num = Number(m[1].replace(',', '.'));
    if (Number.isFinite(num)) out.add(`vnd:${Math.round(num * 1_000_000)}`);
  }
  return [...out];
}

const NON_UNIT_FOLLOW_WORDS = new Set([
  'vnd', 'dong', 'usd', 'eur', 'trieu', 'tr', 'nghin', 'ngan', 'phan', 'tram',
  'va', 'hoac', 'den', 'toi', 'la', 'cho', 'cua', 'trong', 'tu', 'voi', 'neu', 'khi',
  'theo', 'tren', 'duoi', 'tai', 'bang', 'qua', 'sau', 'truoc', 'moi', 'co', 'khong',
  'duoc', 'se', 'da', 'dang', 'ma', 'thi', 'nhu', 'de', 've', 'con', 'chi', 'cac', 'nhung',
  'and', 'or', 'to', 'of', 'in', 'for', 'with', 'per', 'at', 'on', 'by', 'is', 'are', 'from',
]);
const NON_UNIT_PREFIX_WORDS = new Set(['thu', 'part', 'cap', 'phien', 'ban', 'version', 'so', 'ma', 'tang', 'phong', 'nhom']);

function extractGenericUnitCounts(foldedSnippet: string): Map<string, Set<string>> {
  const cleaned = foldedSnippet
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
    .replace(/\b\d+(?:[.,]\d+)*\s*(?:vnd|vnđ|dong|usd|eur|trieu|tr|%)\b/gi, ' ')
    .replace(/\b(?:\d{1,3}(?:[.,]\d{3})+|\d{4,})\s*d\b/gi, ' ');
  const map = new Map<string, Set<string>>();
  const record = (numRaw: string, unit: string) => {
    if (/^(?:19|20)\d\d$/.test(numRaw)) return;
    const key = unit.toLowerCase();
    if (NON_UNIT_FOLLOW_WORDS.has(key)) return;
    const num = Number(numRaw.replace(',', '.'));
    if (!Number.isFinite(num)) return;
    let set = map.get(key);
    if (!set) {
      set = new Set<string>();
      map.set(key, set);
    }
    set.add(String(num));
  };
  for (const m of cleaned.matchAll(/\b(\d+(?:[.,]\d+)?)\s+([a-z]{2,20})\b/g)) {
    const before = cleaned.slice(Math.max(0, (m.index ?? 0) - 16), m.index ?? 0).trim().split(/\s+/).pop() ?? '';
    if (NON_UNIT_PREFIX_WORDS.has(before)) continue;
    record(m[1], m[2]);
  }
  for (const m of cleaned.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(kb|mb|gb|tb)\b/g)) {
    record(m[1], m[2]);
  }
  return map;
}

function hasGenericUnitMismatch(aSnippet: string, bSnippet: string): boolean {
  const aCounts = extractGenericUnitCounts(aSnippet);
  const bCounts = extractGenericUnitCounts(bSnippet);
  for (const [unit, aVals] of aCounts) {
    const bVals = bCounts.get(unit);
    if (aVals.size === 1 && bVals && bVals.size === 1 && [...aVals][0] !== [...bVals][0]) return true;
  }
  return false;
}

const VARIANT_TIER_TOKENS = new Set([
  'starter', 'basic', 'standard', 'growth', 'pro', 'plus', 'premium', 'enterprise', 'vip', 'max', 'lite', 'free', 'team', 'business',
  'n1', 'n2', 'n3', 'n4', 'n5', 'a1', 'a2', 'b1', 'b2', 'c1', 'c2', 'ielts', 'toeic', 'jlpt', 'kaiwa', 'foundation', 'academic',
]);

function hasDistinctVariantToken(aTokens: readonly string[], bTokens: readonly string[]): boolean {
  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  const isVariant = (t: string) => VARIANT_TIER_TOKENS.has(t) || (/\d/.test(t) && !/^(?:19|20)\d\d$/.test(t));
  return aTokens.some((t) => isVariant(t) && !bSet.has(t)) || bTokens.some((t) => isVariant(t) && !aSet.has(t));
}

function isSameOrNestedTopic(aTopic: string, bTopic: string): boolean {
  if (aTopic === bTopic) return true;
  return ` ${aTopic} `.includes(` ${bTopic} `) || ` ${bTopic} `.includes(` ${aTopic} `);
}

function pricingDocumentTopic(topic: string): string {
  // A trailing document number is ambiguous in product names, instalment
  // labels and unspecified topics. Strip it only from an explicitly named
  // price document, after the entity title has already been separated.
  return topic.replace(/^((?:bang|bieu) (?:gia|phi)(?: (?:vnd|usd|eur))?|price (?:list|sheet)(?: (?:vnd|usd|eur))?) \d{1,3}$/, '$1');
}

export function detectContradictoryEvidenceClaims(
  candidates: readonly ConflictCandidate[],
  distinctiveTokens: (text: string) => readonly string[],
): boolean {
  if (candidates.length < 2) return false;
  const norm = (s: string) => (stripVersionSuffix(foldVietnameseText(s)).match(/[a-z0-9]+/g) ?? []).join(' ');

  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const aText = foldVietnameseText(`${candidates[i].title} ${candidates[i].snippet}`);
      const bText = foldVietnameseText(`${candidates[j].title} ${candidates[j].snippet}`);
      const aSnippet = foldVietnameseText(candidates[i].snippet);
      const bSnippet = foldVietnameseText(candidates[j].snippet);
      const aTitle = foldVietnameseText(candidates[i].title);
      const bTitle = foldVietnameseText(candidates[j].title);
      const aSplit = splitTitledFacet(stripVersionSuffix(aTitle));
      const bSplit = splitTitledFacet(stripVersionSuffix(bTitle));
      const sameNormalizedTitle = norm(aTitle) === norm(bTitle) && norm(aTitle).length > 0;
      const sameSplitEntityTopic = Boolean(
        aSplit && bSplit
        && stripLeadingEntityClassifier(aSplit.entity) === stripLeadingEntityClassifier(bSplit.entity)
        && isSameOrNestedTopic(pricingDocumentTopic(aSplit.topic), pricingDocumentTopic(bSplit.topic)),
      );
      const differentSplitFacet = Boolean(aSplit && bSplit && !sameSplitEntityTopic);
      const aTokens = distinctiveTokens(stripVersionSuffix(aTitle));
      const bTokens = distinctiveTokens(stripVersionSuffix(bTitle));
      const distinctVariant = !sameNormalizedTitle && !sameSplitEntityTopic && hasDistinctVariantToken(aTokens, bTokens);
      if (differentSplitFacet || distinctVariant) continue;

      const overlap = aTokens.filter((token) => bTokens.includes(token)).length;
      const unionMax = Math.max(aTokens.length, bTokens.length, 1);
      const sharedEntity = sameNormalizedTitle || sameSplitEntityTopic || (overlap >= 2 && overlap / unionMax >= 0.65);
      const sharedPolicyDomain = POLICY_CONFLICT_DOMAINS.some((kw) => aTitle.includes(kw) && bTitle.includes(kw));

      if (sharedEntity) {
        const amountsA = extractAmounts(aText);
        const amountsB = extractAmounts(bText);
        if (amountsA.length > 0 && amountsB.length > 0 && amountsA.some((amount) => !amountsB.includes(amount))) return true;
        const negA = NEGATIVE_POLICY_RE.test(aSnippet);
        const negB = NEGATIVE_POLICY_RE.test(bSnippet);
        const affA = AFFIRMATIVE_POLICY_RE.test(aSnippet.replace(NEGATIVE_POLICY_GLOBAL_RE, ' '));
        const affB = AFFIRMATIVE_POLICY_RE.test(bSnippet.replace(NEGATIVE_POLICY_GLOBAL_RE, ' '));
        if ((negA && !negB && affB) || (negB && !negA && affA)) return true;

        // Payment method claims are mutually exclusive when two approved sources
        // describe the same product and neither source is scoped to a different tier.
        const methodsA = paymentMethods(aSnippet);
        const methodsB = paymentMethods(bSnippet);
        if (setsDifferOnSameTopic(methodsA, methodsB) && (aSplit?.topic.includes('payment') || aSplit?.topic.includes('thanh toan') || (methodsA.size === 1 && methodsB.size === 1))) return true;
        const datesA = dateClaims(aSnippet);
        const datesB = dateClaims(bSnippet);
        if (datesA.size === 1 && datesB.size === 1 && [...datesA][0] !== [...datesB][0]) return true;
        const weekdaysA = new Set(aSnippet.match(WEEKDAY_RE) ?? []);
        const weekdaysB = new Set(bSnippet.match(WEEKDAY_RE) ?? []);
        if (weekdaysA.size === 1 && weekdaysB.size === 1 && [...weekdaysA][0] !== [...weekdaysB][0]) return true;
        const ampmA = ampmRanges(aSnippet);
        const ampmB = ampmRanges(bSnippet);
        if (setsDisjointAndNonEmpty(ampmA, ampmB)) return true;
        const clockA = clockRanges(aSnippet);
        const clockB = clockRanges(bSnippet);
        if (setsDisjointAndNonEmpty(clockA, clockB) && !SHIFT_MARKER_RE.test(aSnippet) && !SHIFT_MARKER_RE.test(bSnippet)) return true;
        const locA = campusLocationClaims(aSnippet);
        const locB = campusLocationClaims(bSnippet);
        if (setsDisjointAndNonEmpty(locA, locB)) return true;
        const lvlA = entryLevelClaims(aSnippet);
        const lvlB = entryLevelClaims(bSnippet);
        if (setsDisjointAndNonEmpty(lvlA, lvlB)) return true;
        if (hasSamePredicateValueConflict(aSnippet, bSnippet)) return true;
        if (hasScheduleMismatch(aSnippet, bSnippet, 'weekdays') || hasScheduleMismatch(aSnippet, bSnippet, 'clock')) return true;
        if (hasGenericUnitMismatch(aSnippet, bSnippet)) return true;
      }
      if (!sharedPolicyDomain && !sharedEntity) continue;

      const pctA = new Set((aText.match(/\b\d{1,3}\s*%/g) ?? []).map((m) => m.replace(/\s+/g, '')));
      const pctB = new Set((bText.match(/\b\d{1,3}\s*%/g) ?? []).map((m) => m.replace(/\s+/g, '')));
      if (pctA.size === 1 && pctB.size === 1 && [...pctA][0] !== [...pctB][0]) return true;

      for (const unitRe of UNIT_REGEXES) {
        const uA = new Set((aText.match(unitRe) ?? []).map((m) => m.replace(/\s+/g, ' ')));
        const uB = new Set((bText.match(unitRe) ?? []).map((m) => m.replace(/\s+/g, ' ')));
        if (uA.size === 1 && uB.size === 1 && [...uA][0] !== [...uB][0]) return true;
      }
    }
  }
  return false;
}
