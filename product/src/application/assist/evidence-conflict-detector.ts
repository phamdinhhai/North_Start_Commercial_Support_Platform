import { splitTitledFacet } from './titled-evidence-facet';
import { foldVietnameseForHybrid as foldVietnameseText } from '../knowledge/hybrid-retrieval-ranker';

export interface ConflictCandidate {
  readonly title: string;
  readonly snippet: string;
}

const POLICY_CONFLICT_DOMAINS = ['hoan', 'giam', 'chiet', 'khau', 'sla', 'bao', 'luu', 'hanh'] as const;
const NEGATIVE_POLICY_RE = /\b(khong\s+(?:ho\s+tro|ap\s+dung|bao\s+gom|cho\s+phep|duoc|hoan|mien\s+phi|chap\s+nhan|cung\s+cap|bao\s+luu|doi\s+tra|xuat)|not\s+(?:supported|included|allowed|applicable|available|refundable)|no\s+(?:refund|trial|warranty|discount|support)|khong\s+co\s+(?:ho\s+tro|uu\s+dai|hoc\s+thu|bao\s+hanh|hoan\s+tien))\b/i;
const AFFIRMATIVE_POLICY_RE = /\b(co\s+(?:ho\s+tro|ap\s+dung|bao\s+gom|hoc\s+thu|bao\s+hanh|hoan\s+tien|xuat)|duoc\s+(?:ap\s+dung|phep|hoan|bao\s+luu|doi\s+tra|hoc\s+thu|mien\s+phi)|ho\s+tro\s+(?:tra\s+gop|xuat|doi|hoan|bao\s+luu|hoc\s+thu|24\/7|trien\s+khai)|cho\s+phep|bao\s+gom|mien\s+phi|chap\s+nhan|supported|included|allowed|eligible|available)\b/i;

const UNIT_REGEXES: readonly RegExp[] = [
  /\b\d{1,4}\s*ngay\b/g,
  /\b\d{1,4}\s*buoi\b/g,
  /\b\d{1,4}\s*tuan\b/g,
  /\b\d{1,4}\s*thang\b/g,
  /\b\d{1,4}\s*gio\b/g,
  /\b\d{1,4}\s*(?:phut|phút|minute|minutes)\b/g,
  /\b\d{1,4}\s*kho\b/g,
  /\b\d{1,4}\s*tai\s+khoan\b/g,
  /\b\d{1,4}\s*nguoi\s+dung\b/g,
  /\b\d{1,4}\s*hoc\s+vien\b/g,
  /\b\d{1,4}\s*chi\s+nhanh\b/g,
  /\b\d{1,4}\s*(?:users?|seats?|accounts?)\b/g,
];

const PAYMENT_METHODS = [
  'chuyen khoan', 'the noi dia', 'the quoc te', 'the tin dung', 'vi sao', 'vi momo',
  'momo', 'zalopay', 'cash', 'tien mat', 'bank transfer',
] as const;
const WEEKDAYS = ['thu hai', 'thu ba', 'thu tu', 'thu nam', 'thu sau', 'thu bay', 'chu nhat'] as const;

function paymentMethods(text: string): ReadonlySet<string> {
  const folded = foldVietnameseText(text);
  return new Set(PAYMENT_METHODS.filter(method => folded.includes(method)));
}

function dateClaims(text: string): ReadonlySet<string> {
  const folded = foldVietnameseText(text);
  return new Set((folded.match(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g) ?? []));
}

function weekdayClaims(text: string): ReadonlySet<string> {
  const folded = foldVietnameseText(text);
  return new Set(WEEKDAYS.filter(day => folded.includes(day)));
}

function stripVersionSuffix(text: string): string {
  return text
    .replace(/\((?:ban|version|v|phien\s+ban|tai\s+lieu|chinh\s+sach)?\s*[a-z0-9.]+\)/gi, ' ')
    .replace(/\b(?:ban|phien\s+ban)\s+[a-z0-9]+\b/gi, ' ')
    .replace(/\b[ab]\b$/gi, ' ')
    .trim();
}

function extractAmounts(text: string): readonly string[] {
  return [
    ...new Set([
      ...(text.match(/\b\d{1,3}(?:[.,]\d{3})+\s*(?:vnd|vnđ|đ|dong)\b/giu) ?? []).map((v) => v.replace(/[^\d]/g, '')),
      ...(text.match(/\b\d+(?:[.,]\d+)?\s*(?:trieu|tr)\b/giu) ?? []).map((v) => String(Math.round(Number(v.replace(/[^\d.,]/g, '').replace(',', '.')) * 1_000_000))),
    ]),
  ];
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
      const sameSplitEntityTopic = Boolean(aSplit && bSplit && aSplit.entity === bSplit.entity && isSameOrNestedTopic(aSplit.topic, bSplit.topic));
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
        const affA = AFFIRMATIVE_POLICY_RE.test(aSnippet);
        const affB = AFFIRMATIVE_POLICY_RE.test(bSnippet);
        if ((negA && !negB && affB) || (negB && !negA && affA)) return true;

        // Payment method claims are mutually exclusive when two approved sources
        // describe the same product and neither source is scoped to a different tier.
        const methodsA = paymentMethods(aSnippet);
        const methodsB = paymentMethods(bSnippet);
        if (methodsA.size === 1 && methodsB.size === 1 && [...methodsA][0] !== [...methodsB][0]) return true;
        const datesA = dateClaims(aSnippet);
        const datesB = dateClaims(bSnippet);
        if (datesA.size === 1 && datesB.size === 1 && [...datesA][0] !== [...datesB][0]) return true;
        const weekdaysA = weekdayClaims(aSnippet);
        const weekdaysB = weekdayClaims(bSnippet);
        if (weekdaysA.size === 1 && weekdaysB.size === 1 && [...weekdaysA][0] !== [...weekdaysB][0]) return true;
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
