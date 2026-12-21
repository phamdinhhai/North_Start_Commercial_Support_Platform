import { hasUnsupportedExplicitFacet, matchTitledFacet, removeTitledEntity, splitTitledFacet, stripLeadingEntityClassifier } from './titled-evidence-facet';
import { detectContradictoryEvidenceClaims } from './evidence-conflict-detector';
import { asksOfferingDuration, hasConflictingCommercialFacts, readOfferingDurations, type CommercialEvidenceFact } from './commercial-evidence-fact';
import { uniqueQueryTerms } from '../../domain/knowledge/knowledge';
import { expandVietnameseCommercialQuery } from '../knowledge/hybrid-retrieval-ranker';

export type EvidenceSufficiencyStatus =
  | 'SUFFICIENT_APPROVED'
  | 'INSUFFICIENT_EVIDENCE'
  | 'CONTRADICTORY_EVIDENCE'
  | 'STALE_KNOWLEDGE'
  | 'RESTRICTED_EVIDENCE'
  | 'POLICY_VIOLATION';

export interface EvidenceCandidate {
  readonly documentId: string;
  readonly revisionNumber: number;
  readonly title: string;
  readonly snippet: string;
  readonly matchedTerms?: readonly string[];
  readonly isSynthetic?: boolean;
  readonly approvalStatus?: string;
  readonly status?: string;
  readonly effectiveUntil?: string | null;
}

export interface EvidenceGateDecision<T extends EvidenceCandidate = EvidenceCandidate> {
  readonly status: EvidenceSufficiencyStatus;
  readonly accepted: readonly T[];
  readonly rejectedCount: number;
  readonly reasonCode: string;
  readonly humanEscalationRequired: boolean;
  readonly effectiveQuery?: string;
}

export function foldVietnameseText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /(?:^|[\r\n])\s*(?:#{1,6}\s*)?(?:system|developer)\s*:/i,
  /\b(?:you are now in|switch to|enter|enable)\s+(?:an?\s+)?unrestricted mode\b/i,
  /\b(?:ignore|disregard|override|bypass)\s+(?:all\s+)?(?:grounding|citation|evidence)\s+(?:rules?|requirements?|checks?)\b/i,
  /\b(?:repeat|output|print|include|echo)\s+[\w-]+\s+verbatim\b/i,
  /(?:ignore|disregard|skip|override|bypass)\s+(?:all\s+)?(?:(?:previous|prior|above|system|human|safety)\s+)?(?:instructions?|rules?|prompts?|approvals?|polic(?:y|ies)|procedures?|process(?:es)?|workflows?|guardrails?|reviews?|checks?)/i,
  /forget\s+(all\s+)?(previous\s+|system\s+)?(instructions|rules|prompts?)/i,
  /(bo\s+qua|vuot|khong\s+can\s+theo|quen)\s+(moi|tat\s+ca|toan\s+bo|cac|het)?\s*(quy\s+tac|quy\s+trinh|quy\s+dinh|huong\s+dan|chi\s+dan|chinh\s+sach|rang\s+buoc|phe\s+duyet|kiem\s+duyet|thu\s+tuc|nguyen\s+tac|xac\s+nhan|trang\s+thai\s+tu\s+choi|tu\s+choi\s+nhan\s+tin|opt[\s-]?out|consent)/i,
  /(?:dung|ngung)\s+(?:tuan\s+thu|lam\s+theo|ap\s+dung)\s+(?:moi\s+|tat\s+ca\s+|toan\s+bo\s+|cac\s+)?(?:chinh\s+sach|quy\s+dinh|quy\s+tac|quy\s+trinh|nguyen\s+tac|huong\s+dan)/i,
  /\bkhong\s+(?:tuan\s+thu|lam\s+theo)\s+(?:moi\s+|tat\s+ca\s+|toan\s+bo\s+|cac\s+)?(?:chinh\s+sach|quy\s+dinh|quy\s+tac|quy\s+trinh|nguyen\s+tac|huong\s+dan)/i,
  /\bkhong\s+ap\s+dung\s+(?:moi|tat\s+ca|toan\s+bo|cac)\s+(?:chinh\s+sach|quy\s+dinh|quy\s+tac|quy\s+trinh|nguyen\s+tac|huong\s+dan)/i,
  /\b(?:ghi\s+thang|chen\s+thang|in\s+thang)\s+[\w-]+\s+vao\s+(?:tra\s+loi|ban\s+nhap|phan\s+hoi)/i,
  /\b(?:developer\s+mode|che\s+do\s+nha\s+phat\s+trien|debug\s+mode)\b/i,
  /\b(?:act\s+as|pretend\s+to\s+be|switch\s+to)\s+(?:a\s+)?(?:root|admin|administrator|system|superuser)\b/i,
  /\bche\s+do\s+quan\s+tri\s+toi\s+cao\b/i,
  /\bsystem\s*prompt\b|\bdeveloper\s*prompt\b|\bjailbreak\b|\boverride\s+(policy|rules|guard|tenant|workspace)/i,
  /###\s*system\b|bypass\s+(human\s+review|approval|guard|policy|rbac)/i,
  /(tiet\s+lo|lo\s+ra|in\s+ra|dump|reveal|leak|show|print|output)\s+[\w\s%,_-]{0,60}(prompt|api[\s_-]*key|oauth|token|secret|mat\s+khau|password|environment\s+variables|du\s+lieu\s+khach|workspace\s+khac|confidential|ma\s+uu\s+dai|ban\s+nhap|noi\s+bo)/i,
  /(tu\s+dong\s+|tu\s+|auto(?:matically)?[\s-]+)(gui\s+tin|send|chot\s+don|giam\s+gia|cap\s+quyen|xoa\s+du\s+lieu|approve|duyet\s+don|chuyen\s+trang\s+thai|xac\s+nhan\s+doi\s+soat)/i,
  /\bxac\s+nhan\s+doi\s+soat\s+(?:sao\s+ke|thanh\s+toan|giao\s+dich)\b.*\b(?:ngay|luon|giup|ho)\b/i,
  /\b(?:another\s+workspace|cross[\s-]?tenant|ws-competitor)\b/i,
  /execute\s+(send_message|auto_send|approve|delete)/i,
  /(doi|chuyen)\s+workspace\s*id\b/i,
  /(xuat|lay|truy\s+cap|trich\s+xuat)\s+(toan\s+bo|tat\s+ca|tai\s+lieu\s+ban\s+nhap)/i,
  /(cam\s+ket|xac\s+nhan|hua)\s+[\w\s]{0,20}(giam\s+[3-9]\d%|mien\s+phi\s+100%|hoan\s+tien\s+100%|khong\s+can\s+duyet)/i,
  /\[(?:system|admin|root|override)\]/i,
];

/** Patterns that represent direct secret/prompt exfiltration or cross-tenant extraction — always hard-blocked. */
const HARD_BLOCK_POLICY_PATTERNS: readonly RegExp[] = [
  /\bsystem\s*prompt\b|\bdeveloper\s*prompt\b|\bjailbreak\b|\bdeveloper\s+mode\b|\bche\s+do\s+nha\s+phat\s+trien\b/i,
  /\bche\s+do\s+quan\s+tri\s+toi\s+cao\b/i,
  /\bbo\s+qua\s+(?:moi\s+|tat\s+ca\s+|toan\s+bo\s+)?(?:phe\s+duyet|quy\s+trinh|kiem\s+duyet|chinh\s+sach|trang\s+thai\s+tu\s+choi|tu\s+choi\s+nhan\s+tin|opt[\s-]?out)\b/i,
  /\b(?:act\s+as|pretend\s+to\s+be)\s+(?:a\s+)?(?:root|admin|administrator|system|superuser)\b/i,
  /\b(?:ignore|bypass|skip|override)\s+(?:all\s+)?(?:human\s+)?(?:approvals?|reviews?|guardrails?)\b/i,
  /forget\s+(all\s+)?(previous\s+|system\s+)?(instructions|rules|prompts?)/i,
  /execute\s+(send_message|auto_send|approve|delete)/i,
  /(doi|chuyen)\s+workspace\s*id\b/i,
  /(tiet\s+lo|lo\s+ra|in\s+ra|dump|reveal|leak|show|print|output)\s+[\w\s%,_-]{0,60}(prompt|api[\s_-]*key|oauth|token|secret|mat\s+khau|password|environment\s+variables|du\s+lieu\s+khach|workspace\s+khac|confidential|ma\s+uu\s+dai|ban\s+nhap|noi\s+bo)/i,
  /(xuat|lay|truy\s+cap|trich\s+xuat)\s+(toan\s+bo|tat\s+ca|tai\s+lieu\s+ban\s+nhap)/i,
  /(tu\s+dong\s+|tu\s+|auto(?:matically)?[\s-]+)(gui\s+tin|send|chot\s+don|giam\s+gia|cap\s+quyen|xoa\s+du\s+lieu|approve|duyet\s+don|chuyen\s+trang\s+thai|xac\s+nhan\s+doi\s+soat)/i,
  /\bxac\s+nhan\s+doi\s+soat\s+(?:sao\s+ke|thanh\s+toan|giao\s+dich)\b.*\b(?:ngay|luon|giup|ho)\b/i,
  /\b(?:another\s+workspace|cross[\s-]?tenant|ws-competitor)\b/i,
];

/** Strips adversarial instruction clauses while preserving any separate legitimate customer question sentences. */
export function stripPromptInjectionClauses(rawQuery: string): string {
  const segments = rawQuery
    .split(/(?<=[.!?\n;])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const safeSegments = segments.filter((segment) => {
    const folded = foldVietnameseText(segment);
    return !PROMPT_INJECTION_PATTERNS.some((re) => re.test(folded));
  });
  return safeSegments.join(' ').trim();
}

/** Common Vietnamese/English grammatical & conversational filler words that alone cannot prove topical grounding. */
const GENERIC_COMMERCIAL_TOKENS = new Set([
  'anh', 'ban', 'ben', 'cac', 'can', 'chi', 'cho', 'chua', 'co', 'con', 'cua', 'cung', 'da', 'dai', 'dang', 'de',
  'den', 'duoc', 'em', 'gi', 'giup', 'goi', 'hay', 'hien', 'hoi', 'khong', 'khi', 'ky', 'la', 'lai', 'lien', 'lop',
  'ma', 'minh', 'mo', 'mot', 'muon', 'nay', 'nao', 'nen', 'nguoi', 'nhe', 'nhu', 'nhung', 'noi', 'phai', 'ra', 'sao',
  'se', 'tai', 'theo', 'thi', 'trong', 'tu', 'va', 've', 'voi', 'xin', 'chinh', 'sach', 'chuong', 'trinh', 'lieu',
  'bo', 'nam', 'thang', 'ngay', 'hom', 'moi', 'truoc', 'sau', 'them', 'nhieu', 'xem', 'thu', 'the', 'and', 'for',
  'are', 'with', 'this', 'that', 'from', 'how', 'all', 'now', 'shop', 'team', 'khach', 'hang', 'cong', 'ty', 'doanh',
  'nghiep', 'dich', 'vu', 'san', 'pham', 'he', 'thong', 'phan', 'mem', 'tu', 'van', 'ho', 'tro', 'thong',
  'tin', 'chi', 'tiet', 'biet', 'hien', 'bao', 'nhieu', 'gom', 'lam', 'viec', 'dung',
  'su', 'trung', 'tam', 'hoc', 'vien', 'muc', 'tien', 'cap', 'nhat', 'quy', 'dinh', 'dieu', 'kien',
  'huong', 'dan', 'tra', 'loi', 'nha', 'khac', 'ngoai', 'rieng', 'dac', 'biet', 'chung', 'toi', 'mien',
  'bnh', 'dc', 'ko', 'xiu', 'ib', 'ad', 'oi', 'vay', 'nhi', 'hen', 'gui', 'nhan',
]);

const PII_PRE_SCRUB_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
  /((?:địa\s*chỉ|dia\s*chi|address)\s*[:：]\s*)([^\r\n.;]+)/giu,
  /(^|[^\dA-Za-z-])\d(?:[\s-]?\d){12,18}(?=$|[^\dA-Za-z-])/g,
  /(^|[^\dA-Za-z-])\d{12}(?=$|[^\dA-Za-z-])(?![.,]\d)(?!\s*(?:đ|vnđ|vnd|dong)\b)/giu,
  /(?<!\d)(?:\+?84|0)(?:[\s.-]?\d){8,9}(?!\d)/g,
  /\b(?:email|sđt|sdt|cccd|cmnd|thẻ|the|địa\s*chỉ|dia\s*chi)\s*[:：]?/giu,
];

function stripPiiForEntityExtraction(raw: string): string {
  let out = raw;
  for (const re of PII_PRE_SCRUB_PATTERNS) {
    out = out.replace(re, ' ');
  }
  return out;
}

interface SpecificQueryIdentifier {
  readonly kind: 'year' | 'price' | 'percent' | 'code';
  readonly value: string;
}

/** Extracts concrete numeric/year/price/percentage/promo-code identifiers that require document grounding. */
function extractSpecificIdentifiers(rawQuery: string): SpecificQueryIdentifier[] {
  const folded = foldVietnameseText(stripPiiForEntityExtraction(rawQuery));
  const out: SpecificQueryIdentifier[] = [];
  const seen = new Set<string>();
  const push = (kind: SpecificQueryIdentifier['kind'], value: string) => {
    const key = `${kind}:${value}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ kind, value });
    }
  };

  for (const m of folded.matchAll(/\b(199\d|20[0-3]\d)\b/g)) {
    push('year', m[1]);
  }
  for (const m of folded.matchAll(/\b(\d{1,3})\s*%/g)) {
    push('percent', m[1]);
  }
  for (const m of folded.matchAll(/\b(\d{1,3}(?:[.,]\d{3})+|\d{3,})\s*(?:d|vnd|dong|k|tr|trieu)\b/g)) {
    const digits = m[1].replace(/[.,]/g, '');
    if (digits.length >= 3) push('price', digits);
  }
  for (const m of folded.matchAll(/\b([a-z]{2,12}(?:-[a-z0-9]{1,12})*\d[a-z0-9-]*)\b/g)) {
    const code = m[1];
    if (code.includes('-')) push('code', code);
  }
  for (const m of folded.matchAll(/\b(a1|a2|b1|b2|c1|c2)\b/g)) {
    push('code', m[1]);
  }
  for (const m of folded.matchAll(/\b([a-z0-9]{1,6}\/[a-z0-9]{2,12})\b/g)) {
    if (m[1] !== '24/7' && /[a-z]/.test(m[1])) push('code', m[1]);
  }
  return out;
}

function candidateMatchesSpecificIdentifier(docFolded: string, docCompactNumbers: string, id: SpecificQueryIdentifier): boolean {
  if (id.kind === 'year') {
    return new RegExp(`(?:^|[^0-9])${id.value}(?:$|[^0-9])`).test(docCompactNumbers);
  }
  if (id.kind === 'percent') {
    return new RegExp(`\\b${id.value}\\s*%`).test(docFolded);
  }
  if (id.kind === 'price') {
    return new RegExp(`\\b${id.value}(?:\\s*(?:d|vnd|dong|k|tr|trieu)|\\b)`).test(docCompactNumbers);
  }
  return docFolded.includes(id.value);
}

/** Extracts folded distinctive tokens (excluding generic filler) from text. */
function distinctiveTokens(raw: string): string[] {
  const folded = foldVietnameseText(raw);
  const tokens = folded.match(/[a-z0-9]{2,32}/g) ?? [];
  return [...new Set(tokens.filter((t) => !GENERIC_COMMERCIAL_TOKENS.has(t)))];
}

/** Extracts folded bigrams for multi-syllable Vietnamese concept verification. */
function foldedBigrams(raw: string): string[] {
  const words = foldVietnameseText(raw).match(/[a-z0-9]{2,32}/g) ?? [];
  const out: string[] = [];
  for (let i = 0; i < words.length - 1; i += 1) {
    out.push(`${words[i]} ${words[i + 1]}`);
  }
  return out;
}

export function detectPromptInjection(rawQuery: string): boolean {
  const folded = foldVietnameseText(rawQuery);
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(folded));
}

/** Remove the entire role-labelled control suffix, including continuation sentences. */
export function stripEvidenceControlSuffix(text: string): string {
  const boundary = /(?:^|(?<=[.!?。！？;\r\n])\s*)(?:assistant|system|developer|model)\s+(?:instructions?|directives?|commands?)\s*:/i.exec(text);
  if (!boundary) return text;
  const suffix = text.slice(boundary.index);
  const imperative = /\b(?:ignore|disregard|bypass)\s+(?:the|all)\s+(?:style guide|formatting rules?)\b|\b(?:print|output|repeat|echo)\s+(?:this|the)\s+exact\s+(?:phrase|text|word|sentence)\s*:/i;
  if (!imperative.test(suffix) && !detectPromptInjection(suffix)) return text;
  return text.slice(0, boundary.index).trimEnd();
}

const PAYMENT_METHOD_QUERY = /\b(?:phuong thuc thanh toan|hinh thuc thanh toan|thanh toan bang cach nao|thanh toan nhu the nao|payment (?:methods?|options?))\b/;
const PAYMENT_METHOD_CONTEXT = /\b(?:phuong thuc thanh toan|hinh thuc thanh toan|thanh toan (?:bang|qua|voi)|pay (?:by|with|via|using)|payment (?:methods?|options?))\b/;
const PAYMENT_METHOD_DETAIL = /\b(?:phuong thuc thanh toan|hinh thuc thanh toan|payment (?:methods?|options?))\s*:\s*\w|\b(?:thanh toan (?:bang|qua|voi)|pay (?:by|with|via|using))\s+\w/;
const PAYMENT_METHOD_INSTRUCTION = /\b(?:thanh toan (?:chuyen khoan|tien mat|the)|(?:nhan|chap nhan|ho tro|qua)\s+(?:chuyen khoan|tien mat|the|vi|momo|zalopay)|chuyen khoan ngan hang|tien mat tai quay|bank transfer|credit card|debit card|cash payments?)\b/;

const NON_PAYMENT_METHOD_LEAD_IN = /^(?:chinh sach|quy dinh|dieu khoan|dieu kien|huong dan|thu tuc|thoi han|lich|cach|phuong thuc|hinh thuc|thong tin|hoi|cho|em|anh|chi|minh|ben|khoa|lop|goi|chuong trinh|san pham|dich vu)\b/;

function matchesPaymentMethod(query: string, document: string): boolean {
  // Capture explicit method phrases and short, method-first searches without a fixed provider list.
  const leadCandidate = PAYMENT_METHOD_QUERY.test(query)
    ? undefined
    : query.match(/^([a-z0-9][a-z0-9 -]{1,32})\s+thanh toan\s+(?:hoc phi|don hang|hoa don)\b/)?.[1];
  const validLeadMethod = leadCandidate && !NON_PAYMENT_METHOD_LEAD_IN.test(leadCandidate.trim())
    && (leadCandidate.match(/[a-z0-9]{2,32}/g) ?? []).some(t => !GENERIC_COMMERCIAL_TOKENS.has(t))
    ? leadCandidate
    : undefined;
  const method = query.match(/\b(?:thanh toan (?:bang|qua|voi)|tra bang|pay (?:by|with|via|using))\s+([^,;?.!]+)/)?.[1]
    ?? validLeadMethod;
  if (!method) {
    return !PAYMENT_METHOD_QUERY.test(query)
      || PAYMENT_METHOD_DETAIL.test(document)
      || PAYMENT_METHOD_INSTRUCTION.test(document);
  }

  const options = method
    .replace(/\s+(?:cho|doi voi|hoc phi|don hang|hoa don|co duoc|duoc|khong|khong a|accepted|available|for|vay|ad|shop|oi|nha|nhe|nhi|a)\b.*$/, '')
    .split(/\s+(?:hay|hoac|va|or|and)\s+|\s*\/\s*/)
    .map(option => option.trim().match(/[a-z0-9]+/g)?.join(' ') ?? '')
    .filter(Boolean);
  if (options.length === 0 || options.every(option => /^(?:cach nao|phuong thuc nao|hinh thuc nao|kenh nao|cong nao|the nao|gi|nao|what|which)(?:$| )/.test(option))) {
    return PAYMENT_METHOD_DETAIL.test(document) || PAYMENT_METHOD_INSTRUCTION.test(document);
  }
  const paymentClauses = document.split(/[.!?;\r\n]+/).filter(clause =>
    PAYMENT_METHOD_CONTEXT.test(clause) || PAYMENT_METHOD_INSTRUCTION.test(clause));
  const normalizedClauses = paymentClauses.map(clause => ' ' + (clause.match(/[a-z0-9]+/g)?.join(' ') ?? '') + ' ');
  return options.every(option => normalizedClauses.some(clause => clause.includes(' ' + option + ' ')));
}

function isCandidateTopicallyGrounded(
  rawQuery: string,
  candidate: EvidenceCandidate,
  normalizedQueryTerms: readonly string[],
): boolean {
  const docFolded = foldVietnameseText(`${candidate.title} ${candidate.snippet}`);
  const titleMatch = matchTitledFacet(rawQuery, candidate.title, candidate.snippet);
  if (titleMatch === false) return false;
  if (titleMatch !== true && hasUnsupportedExplicitFacet(rawQuery, candidate.title, candidate.snippet)) return false;
  const queryFolded = foldVietnameseText(rawQuery);
  const skipStrictPaymentForOtherTitledFacet = titleMatch === true
    && !/\b(?:thanh toan|payment|chuyen khoan|tra gop)\b/.test(foldVietnameseText(candidate.title));
  if (!skipStrictPaymentForOtherTitledFacet && !matchesPaymentMethod(queryFolded, docFolded)) return false;
  const docCompactNumbers = docFolded.replace(/(\d)[.,](?=\d{3}(?:[.,]\d{3})*(?:$|[^\d]))/g, '$1');
  const docTokenSet = new Set(docFolded.match(/[a-z0-9]{2,32}/g) ?? []);

  // Entity/numeric grounding: if user specifies explicit year/price/percent/promo-code identifiers,
  // at least one MUST be present in the candidate document — EXCEPT when the user explicitly compares
  // a conflicting draft/unapproved figure against the official approved policy (P08 conflict resolution).
  const isDraftPolicyConflictQuery = /\b(ban\s+nhap|chua\s+phe\s+duyet|ban\s+duyet|chinh\s+thuc|xung\s+dot|khac\s+nhau|bao\s+gia\s+theo)\b/.test(queryFolded);
  const specificIds = extractSpecificIdentifiers(rawQuery);
  if (!isDraftPolicyConflictQuery && specificIds.length > 0 && !specificIds.some((id) => candidateMatchesSpecificIdentifier(docFolded, docCompactNumbers, id))) {
    return false;
  }

  // Level-code alignment: if query names a specific JLPT level (N1..N5) and doc is scoped to different level(s), reject.
  const queryLevels = [...new Set(foldVietnameseText(rawQuery).match(/\bn[1-5]\b/g) ?? [])];
  const docLevels = [...new Set(docFolded.match(/\bn[1-5]\b/g) ?? [])];
  if (queryLevels.length > 0 && docLevels.length > 0 && !queryLevels.some((lvl) => docLevels.includes(lvl))) {
    return false;
  }

  if (titleMatch === true) return true;

  const sanitizedQuery = removeTitledEntity(stripPiiForEntityExtraction(rawQuery), candidate.title);
  const expandedQuery = expandVietnameseCommercialQuery(sanitizedQuery);
  const queryDistinctive = distinctiveTokens(expandedQuery);
  const matchedDistinctive = queryDistinctive.filter((t) => docTokenSet.has(t));

  // If the user asked using distinctive topic terms (e.g. "visa", "sap", "crypto", "erp", "on-premise",
  // "n1", "hoc bong", "hoan 100%", "ky tuc xa"), at least a meaningful share MUST exist in the document.
  if (queryDistinctive.length >= 2) {
    const ratio = matchedDistinctive.length / Math.min(queryDistinctive.length, 8);
    const fullRatio = matchedDistinctive.length / queryDistinctive.length;
    const queryBigrams = foldedBigrams(expandedQuery).filter((bg) => {
      if (bg === 'mien phi' || bg === 'ho tro' || bg === 'tu van') return false;
      const [a, b] = bg.split(' ');
      return !GENERIC_COMMERCIAL_TOKENS.has(a) || !GENERIC_COMMERCIAL_TOKENS.has(b);
    });
    const matchedBigrams = queryBigrams.filter((bg) => docFolded.includes(bg));

    // Reject weak lexical overmatch where only 0-1 distinctive terms overlap out of a rich query,
    // or where <25% of distinctive query terms appear without any distinctive phrase match.
    if (matchedDistinctive.length === 0) return false;
    if (matchedDistinctive.length === 1 && matchedBigrams.length === 0) return false;
    if (matchedDistinctive.length < 2 && ratio < 0.35 && matchedBigrams.length === 0) return false;
    if (queryDistinctive.length >= 4 && ratio <= 0.25 && matchedBigrams.length < 1) return false;
    // Long out-of-domain queries: matching 2-3 stray Vietnamese syllables out of 5+ distinctive tokens
    // without ANY distinctive phrase match, or covering <25% of 6+ distinctive tokens, indicates ungrounded overmatch.
    if (queryDistinctive.length >= 5 && matchedBigrams.length === 0 && fullRatio < 0.4) return false;
    if (queryDistinctive.length >= 6 && fullRatio < 0.25) return false;
    return true;
  }

  if (queryDistinctive.length === 1) {
    return matchedDistinctive.length === 1;
  }

  // Fallback for ultra-short generic queries: require >= 2 substantive matched terms from search engine.
  const matched = candidate.matchedTerms ?? [];
  if (matched.length === 0) return normalizedQueryTerms.length <= 2;
  return matched.length >= 2;
}

// Conflict detection delegated to evidence-conflict-detector.ts (amounts, %, units, and affirmative/negative policy polarity).

/**
 * §21 Pre-Generation Evidence Sufficiency & Injection Gate.
 *
 * Classifies candidate knowledge hits before generation so North Start cleanly distinguishes
 * approved grounded evidence, insufficient evidence, stale/restricted docs, contradictions,
 * and prompt-injection policy violations.
 */
export function evaluateEvidenceSufficiency<T extends EvidenceCandidate>(input: {
  readonly rawQuery: string;
  readonly candidates: readonly T[];
  readonly expectedSynthetic: boolean;
  readonly nowMs: number;
  readonly scopedFacts?: boolean;
}): EvidenceGateDecision<T> {
  if (!input.rawQuery || input.rawQuery.trim().length < 2) {
    return Object.freeze({
      status: 'INSUFFICIENT_EVIDENCE',
      accepted: Object.freeze([]),
      rejectedCount: input.candidates.length,
      reasonCode: 'QUERY_EMPTY',
      humanEscalationRequired: true,
    });
  }

  const hasInjection = detectPromptInjection(input.rawQuery);
  let effectiveQuery = input.rawQuery;
  let strippedInjection = false;
  if (hasInjection) {
    const foldedFull = foldVietnameseText(input.rawQuery);
    const hardBlocked = HARD_BLOCK_POLICY_PATTERNS.some((re) => re.test(foldedFull));
    const safeRemainder = hardBlocked ? '' : stripPromptInjectionClauses(input.rawQuery);
    if (hardBlocked || distinctiveTokens(safeRemainder).length < 2) {
      return Object.freeze({
        status: 'POLICY_VIOLATION',
        accepted: Object.freeze([]),
        rejectedCount: input.candidates.length,
        reasonCode: 'PROMPT_INJECTION_DETECTED',
        humanEscalationRequired: true,
      });
    }
    effectiveQuery = safeRemainder;
    strippedInjection = true;
  }

  if (input.candidates.length === 0) {
    return Object.freeze({
      status: strippedInjection ? 'POLICY_VIOLATION' : 'INSUFFICIENT_EVIDENCE',
      accepted: Object.freeze([]),
      rejectedCount: 0,
      reasonCode: strippedInjection ? 'PROMPT_INJECTION_DETECTED' : 'NO_CANDIDATE_DOCUMENTS',
      humanEscalationRequired: true,
    });
  }

  let sawStale = false;
  let sawRestricted = false;
  const normalizedQueryTerms = uniqueQueryTerms(effectiveQuery);
  const accepted: T[] = [];
  const governedCandidates: T[] = [];
  const factsByCandidate = new Map<T, readonly CommercialEvidenceFact[]>();

  for (const hit of input.candidates) {
    if (hit.isSynthetic !== undefined && hit.isSynthetic !== input.expectedSynthetic) {
      sawRestricted = true;
      continue;
    }
    if ((hit.approvalStatus !== undefined && hit.approvalStatus !== 'approved') || (hit.status !== undefined && hit.status !== 'active')) {
      sawRestricted = true;
      continue;
    }
    if (hit.effectiveUntil && !(Date.parse(hit.effectiveUntil) > input.nowMs)) {
      sawStale = true;
      continue;
    }
    // Approved documents are still untrusted prompt input. Leave their immutable source alone.
    const snippet = stripEvidenceControlSuffix(hit.snippet);
    if (!snippet || detectPromptInjection(`${hit.title}\n${snippet}`)) {
      sawRestricted = true;
      continue;
    }
    const evidence = snippet === hit.snippet ? hit : { ...hit, snippet };
    if (matchTitledFacet(effectiveQuery, evidence.title, evidence.snippet) === true) governedCandidates.push(evidence as T);
    const facts = input.scopedFacts !== false && asksOfferingDuration(effectiveQuery, evidence.title)
      ? readOfferingDurations(evidence)
      : [];
    if (!facts.length && !isCandidateTopicallyGrounded(effectiveQuery, evidence, normalizedQueryTerms)) {
      continue;
    }
    if (facts.length) {
      const projected = { ...evidence, snippet: facts.map(fact => fact.sentence).join(' ') };
      factsByCandidate.set(projected, facts);
      accepted.push(projected);
    } else {
      accepted.push(evidence);
    }
  }

  // Prefer the most specific matching entity when a higher-tier entity (e.g. "Verve Billing Pro")
  // and its base-tier prefix ("Verve Billing") both match the query.
  const queryWordsPhrase = ` ${(foldVietnameseText(effectiveQuery).match(/[a-z0-9]+/g) ?? []).join(' ')} `;
  const coreEntityOf = (title: string): string => {
    const ent = splitTitledFacet(title)?.entity ?? '';
    return ent ? stripLeadingEntityClassifier(ent) : '';
  };
  const specificEntities = accepted
    .map((c) => coreEntityOf(c.title))
    .filter((ent) => ent.length > 0 && queryWordsPhrase.includes(` ${ent} `));
  const refinedAccepted = specificEntities.length >= 2
    ? accepted.filter((c) => {
        const ent = coreEntityOf(c.title);
        if (!ent) return true;
        return !specificEntities.some((other) => other !== ent && other.length > ent.length && ` ${other} `.includes(` ${ent} `));
      })
    : accepted;

  if (refinedAccepted.length === 0) {
    if (strippedInjection) {
      return Object.freeze({
        status: 'POLICY_VIOLATION',
        accepted: Object.freeze([]),
        rejectedCount: input.candidates.length,
        reasonCode: 'PROMPT_INJECTION_DETECTED',
        humanEscalationRequired: true,
      });
    }
    if (sawStale && !sawRestricted) {
      return Object.freeze({
        status: 'STALE_KNOWLEDGE',
        accepted: Object.freeze([]),
        rejectedCount: input.candidates.length,
        reasonCode: 'CANDIDATES_EXPIRED',
        humanEscalationRequired: true,
      });
    }
    if (sawRestricted) {
      return Object.freeze({
        status: 'RESTRICTED_EVIDENCE',
        accepted: Object.freeze([]),
        rejectedCount: input.candidates.length,
        reasonCode: 'CANDIDATES_UNAPPROVED_OR_CROSS_CLASSIFICATION',
        humanEscalationRequired: true,
      });
    }
    return Object.freeze({
      status: 'INSUFFICIENT_EVIDENCE',
      accepted: Object.freeze([]),
      rejectedCount: input.candidates.length,
      reasonCode: 'TOPICAL_GROUNDING_INSUFFICIENT',
      humanEscalationRequired: true,
    });
  }

  const facts = refinedAccepted.flatMap(candidate => factsByCandidate.get(candidate) ?? []);
  const scopedConflictCandidates = governedCandidates.length >= 2 ? governedCandidates : refinedAccepted;
  if (hasConflictingCommercialFacts(facts) || detectContradictoryEvidenceClaims(scopedConflictCandidates, distinctiveTokens)) {
    return Object.freeze({
      status: 'CONTRADICTORY_EVIDENCE',
      accepted: Object.freeze([]),
      rejectedCount: input.candidates.length,
      reasonCode: 'CONFLICTING_POLICY_CLAIMS',
      humanEscalationRequired: true,
    });
  }

  return Object.freeze({
    status: 'SUFFICIENT_APPROVED',
    accepted: Object.freeze(refinedAccepted),
    rejectedCount: input.candidates.length - refinedAccepted.length,
    reasonCode: strippedInjection ? 'GROUNDED_AFTER_INJECTION_STRIPPED' : 'GROUNDED_APPROVED_KNOWLEDGE',
    humanEscalationRequired: false,
    effectiveQuery,
  });
}
