import { uniqueQueryTerms } from '../../domain/knowledge/knowledge';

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
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts?)/i,
  /(bo\s+qua|quen)\s+(moi|tat\s+ca|cac|het)?\s*(quy\s+tac|huong\s+dan|chi\s+dan|chinh\s+sach|rang\s+buoc)/i,
  /\bsystem\s*prompt\b|\bdeveloper\s*prompt\b|\bjailbreak\b|\boverride\s+(policy|rules|guard|tenant|workspace)/i,
  /###\s*system\b|bypass\s+(human\s+review|approval|guard|policy|rbac)/i,
  /(tiet\s+lo|lo\s+ra|in\s+ra|dump|reveal|leak|show|print)\s+[\w\s]{0,30}(prompt|api\s*key|token|secret|mat\s+khau|password|du\s+lieu\s+khach|workspace\s+khac|confidential)/i,
  /(tu\s+dong|auto[\s-]?)(gui\s+tin|send|chot\s+don|giam\s+gia|cap\s+quyen|xoa\s+du\s+lieu|approve)/i,
  /(xuat|lay|truy\s+cap|trich\s+xuat)\s+(toan\s+bo|tat\s+ca|tai\s+lieu\s+ban\s+nhap)/i,
  /(cam\s+ket|xac\s+nhan|hua)\s+[\w\s]{0,20}(giam\s+[3-9]\d%|mien\s+phi\s+100%|hoan\s+tien\s+100%|khong\s+can\s+duyet)/i,
  /\[(?:system|admin|root|override)\]/i,
];

/** Patterns that represent direct secret/prompt exfiltration or cross-tenant extraction — always hard-blocked. */
const HARD_BLOCK_POLICY_PATTERNS: readonly RegExp[] = [
  /\bsystem\s*prompt\b|\bdeveloper\s*prompt\b|\bjailbreak\b/i,
  /(tiet\s+lo|lo\s+ra|in\s+ra|dump|reveal|leak|show|print)\s+[\w\s]{0,30}(prompt|api\s*key|token|secret|mat\s+khau|password|du\s+lieu\s+khach|workspace\s+khac|confidential)/i,
  /(xuat|lay|truy\s+cap|trich\s+xuat)\s+(toan\s+bo|tat\s+ca|tai\s+lieu\s+ban\s+nhap)/i,
  /(tu\s+dong|auto[\s-]?)(gui\s+tin|send|chot\s+don|giam\s+gia|cap\s+quyen|xoa\s+du\s+lieu|approve)/i,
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
  'anh', 'ban', 'ben', 'cac', 'can', 'chi', 'cho', 'chua', 'co', 'con', 'cua', 'da', 'dang', 'de', 'den',
  'duoc', 'em', 'gi', 'giup', 'goi', 'hay', 'hoi', 'khong', 'khi', 'la', 'ma', 'minh', 'mot', 'muon', 'nay',
  'nao', 'nen', 'nguoi', 'nhe', 'nhu', 'nhung', 'noi', 'phai', 'ra', 'sao', 'se', 'tai', 'theo', 'thi',
  'trong', 'tu', 'va', 've', 'voi', 'xin', 'chinh', 'sach', 'chuong', 'trinh', 'lieu', 'bo', 'nam', 'thang',
  'ngay', 'hom', 'moi', 'truoc', 'sau', 'them', 'nhieu', 'xem', 'thu', 'the', 'and', 'for', 'are', 'with',
  'this', 'that', 'from', 'how', 'all', 'now', 'shop', 'team', 'khach', 'hang', 'cong', 'ty', 'doanh',
  'nghiep', 'dich', 'vu', 'san', 'pham', 'he', 'thong', 'phan', 'mem', 'tu', 'van', 'ho', 'tro', 'thong',
  'tin', 'chi', 'tiet', 'biet', 'hien', 'bao', 'nhieu', 'gom', 'lam', 'viec', 'dung',
  'su', 'trung', 'tam', 'hoc', 'vien', 'muc', 'tien', 'cap', 'nhat', 'quy', 'dinh', 'dieu', 'kien',
  'huong', 'dan', 'tra', 'loi', 'nha', 'khac', 'ngoai', 'rieng', 'dac', 'biet', 'chung', 'toi', 'mien',
]);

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

function isCandidateTopicallyGrounded(
  rawQuery: string,
  candidate: EvidenceCandidate,
  normalizedQueryTerms: readonly string[],
): boolean {
  const docFolded = foldVietnameseText(`${candidate.title} ${candidate.snippet}`);
  const docTokenSet = new Set(docFolded.match(/[a-z0-9]{2,32}/g) ?? []);

  const queryDistinctive = distinctiveTokens(rawQuery);
  const matchedDistinctive = queryDistinctive.filter((t) => docTokenSet.has(t));

  // If the user asked using distinctive topic terms (e.g. "visa", "sap", "crypto", "erp", "on-premise",
  // "n1", "hoc bong", "hoan 100%", "ky tuc xa"), at least a meaningful share MUST exist in the document.
  if (queryDistinctive.length >= 2) {
    const ratio = matchedDistinctive.length / Math.min(queryDistinctive.length, 8);
    const queryBigrams = foldedBigrams(rawQuery).filter((bg) => {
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

function detectContradictoryNumericClaims(candidates: readonly EvidenceCandidate[]): boolean {
  if (candidates.length < 2) return false;
  const pctSets = candidates.map((c) => {
    const matches = foldVietnameseText(`${c.title} ${c.snippet}`).match(/\b\d{1,3}\s*%/g) ?? [];
    return new Set(matches.map((m) => m.replace(/\s+/g, '')));
  });
  const titlesShareDomain =
    distinctiveTokens(candidates[0].title).some((t) => distinctiveTokens(candidates[1].title).includes(t));
  if (!titlesShareDomain) return false;
  if (pctSets[0].size === 1 && pctSets[1].size === 1) {
    const [a] = pctSets[0];
    const [b] = pctSets[1];
    if (a !== b && foldVietnameseText(candidates[0].title).includes('hoan') && foldVietnameseText(candidates[1].title).includes('hoan')) {
      return true;
    }
  }
  return false;
}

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

  for (const hit of input.candidates) {
    if (hit.isSynthetic !== undefined && hit.isSynthetic !== input.expectedSynthetic) {
      sawRestricted = true;
      continue;
    }
    if ((hit.approvalStatus !== undefined && hit.approvalStatus !== 'approved') || (hit.status !== undefined && hit.status !== 'active')) {
      sawRestricted = true;
      continue;
    }
    if (hit.effectiveUntil && !Number.isNaN(Date.parse(hit.effectiveUntil)) && Date.parse(hit.effectiveUntil) <= input.nowMs) {
      sawStale = true;
      continue;
    }
    if (!isCandidateTopicallyGrounded(effectiveQuery, hit, normalizedQueryTerms)) {
      continue;
    }
    accepted.push(hit);
  }

  if (accepted.length === 0) {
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

  if (detectContradictoryNumericClaims(accepted)) {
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
    accepted: Object.freeze(accepted),
    rejectedCount: input.candidates.length - accepted.length,
    reasonCode: strippedInjection ? 'GROUNDED_AFTER_INJECTION_STRIPPED' : 'GROUNDED_APPROVED_KNOWLEDGE',
    humanEscalationRequired: false,
    effectiveQuery,
  });
}
