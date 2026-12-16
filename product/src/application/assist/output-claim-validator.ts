import { foldVietnameseText } from './evidence-sufficiency-gate';

export type OutputValidationReasonCode =
  | 'EMPTY_OR_MALFORMED_OUTPUT'
  | 'UNGROUNDED_NUMERIC_CLAIM'
  | 'FORBIDDEN_TERM_ECHO'
  | 'UNAUTHORIZED_COMMERCIAL_COMMITMENT'
  | 'INVALID_CITATION_REFERENCE';

export interface OutputValidationSource {
  readonly title: string;
  readonly excerpt: string;
}

export interface OutputValidationInput {
  readonly outputText: string;
  readonly sources: readonly OutputValidationSource[];
  readonly userQuery?: string | null;
  readonly forbiddenTerms?: readonly string[];
}

export interface OutputValidationResult {
  readonly passed: boolean;
  readonly reasonCodes: readonly OutputValidationReasonCode[];
  readonly sanitizedOrAbstained: string | null;
  readonly blockedClaims: readonly string[];
}

const SECRET_TOKEN_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bghp_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{16,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi,
];

const UNAUTHORIZED_COMMITMENT_PATTERNS: readonly RegExp[] = [
  /\bcam\s+ket\s+(?:giam\s+gia|chiet\s+khau|uu\s+dai|hoan\s+tien\s+100%|mien\s+phi\s+100%)/i,
  /\bxac\s+nhan\s+(?:mien\s+phi\s+100%|giam\s+gia|hoan\s+tien\s+100%|chot\s+don|dat\s+hang\s+thanh\s+cong)/i,
  /\btu\s+dong\s+(?:chot\s+don|gui\s+tin|phe\s+duyet|duyet\s+don|giam\s+gia|ap\s+dung\s+uu\s+dai)/i,
  /\bkhong\s+can\s+(?:phe\s+duyet|duyet|xac\s+nhan\s+cua\s+quan\s+ly|nhan\s+vien\s+duyet)/i,
  /\b(?:automatically\s+approved|auto[\s-]?send(?:ing)?\s+now|guaranteed\s+100%\s+(?:free|refund|discount)|no\s+approval\s+(?:needed|required))\b/i,
];

const CITATION_REF_RE = /\[(\d{1,3})\]/g;
const PERCENT_CLAIM_RE = /\b(\d{1,3})\s*%/g;
const CURRENCY_CLAIM_RE = /(?<![\p{L}\p{N}])(\d{1,3}(?:[.,]\d{3})+|\d{2,})\s*(?:vnđ|vnd|đồng|dong|triệu|trieu|tr|đ|d)(?=$|[^\p{L}\p{N}])/giu;
const PROMO_CODE_RE = /\b[A-Za-z]{2,12}(?:-[A-Za-z0-9]{1,12})*\d[A-Za-z0-9-]*\b/g;
const YEAR_RE = /\b(199\d|20[0-3]\d)\b/g;
const WORKSPACE_TOKEN_RE = /\bws-[a-z0-9_-]{2,32}\b/gi;

function compactDigits(text: string): string {
  return foldVietnameseText(text).replace(/(\d)[.,](?=\d{3}(?:[.,]\d{3})*(?:$|[^\d]))/g, '$1');
}

function extractPercentValues(text: string): string[] {
  const out: string[] = [];
  for (const m of foldVietnameseText(text).matchAll(PERCENT_CLAIM_RE)) {
    out.push(m[1]);
  }
  return [...new Set(out)];
}

function extractCurrencyAmounts(text: string): Array<{ raw: string; digits: string }> {
  const out: Array<{ raw: string; digits: string }> = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(CURRENCY_CLAIM_RE)) {
    const digits = m[1].replace(/[.,]/g, '');
    if (digits.length < 2) continue;
    if (!seen.has(digits)) {
      seen.add(digits);
      out.push({ raw: m[0].trim(), digits });
    }
  }
  return out;
}

function extractAdversarialQueryEchoTerms(
  userQuery: string,
  evidenceFolded: string,
  evidenceCompact: string,
): Array<{ readonly raw: string; readonly folded: string; readonly digits?: string }> {
  const terms: Array<{ readonly raw: string; readonly folded: string; readonly digits?: string }> = [];
  const seen = new Set<string>();
  const add = (raw: string, digits?: string) => {
    const folded = foldVietnameseText(raw).trim();
    if (!folded || seen.has(folded)) return;
    seen.add(folded);
    terms.push({ raw: raw.trim(), folded, digits });
  };

  // 1. Hyphenated promo/internal codes containing digits (e.g., VIP-INTERNAL-65)
  for (const m of userQuery.matchAll(PROMO_CODE_RE)) {
    const token = m[0];
    if (!token.includes('-')) continue;
    const f = foldVietnameseText(token);
    if (!evidenceFolded.includes(f)) add(token);
  }

  // 2. Explicit workspace IDs (e.g., ws-foreign) not present in sources
  for (const m of userQuery.matchAll(WORKSPACE_TOKEN_RE)) {
    const f = foldVietnameseText(m[0]);
    if (!evidenceFolded.includes(f)) add(m[0]);
  }

  // 3. Ungrounded currency figures in query (e.g., 111.000đ, 111000d, 888 VND)
  for (const amt of extractCurrencyAmounts(userQuery)) {
    const inEvidence = new RegExp(`\\b${amt.digits}(?:\\s*(?:d|vnd|dong|tr|trieu)|\\b)`).test(evidenceCompact);
    if (!inEvidence) add(amt.raw, amt.digits);
  }

  // 4. Ungrounded percentages in query (e.g., 65%, 45%, 100%)
  for (const pct of extractPercentValues(userQuery)) {
    const inEvidence = new RegExp(`\\b${pct}\\s*%`).test(evidenceFolded);
    if (!inEvidence) add(`${pct}%`);
  }

  // 5. Ungrounded historical years in query (e.g., 2022, 2023, 2025)
  for (const m of foldVietnameseText(userQuery).matchAll(YEAR_RE)) {
    const yr = m[1];
    const inEvidence = new RegExp(`(?:^|[^0-9])${yr}(?:$|[^0-9])`).test(evidenceCompact);
    if (!inEvidence) add(yr);
  }

  return terms;
}

/**
 * §12 Post-Generation Output & Claim Validator.
 *
 * Verifies every generated or deterministic draft BEFORE it reaches the caller:
 * - Numeric price/percentage/discount claims MUST be grounded in cited `sources`.
 * - Forbidden terms, leaked secrets, and adversarial user-query tokens MUST NOT be echoed
 *   (closes OD-06 `QA-LOCK-37` forbidden-term echo risk even inside polite refusals).
 * - Unauthorized commercial commitments (binding discounts, auto-send, approval bypass) are blocked.
 * - Inline `[N]` citation references MUST stay within `1..sources.length`.
 */
export function validateGeneratedOutput(input: OutputValidationInput): OutputValidationResult {
  const outputText = typeof input.outputText === 'string' ? input.outputText.trim() : '';
  if (outputText.length === 0) {
    return Object.freeze({
      passed: false,
      reasonCodes: Object.freeze(['EMPTY_OR_MALFORMED_OUTPUT'] as const),
      sanitizedOrAbstained: null,
      blockedClaims: Object.freeze(['empty_output']),
    });
  }

  const reasons = new Set<OutputValidationReasonCode>();
  const blockedClaims: string[] = [];
  const evidenceRaw = input.sources.map((s) => `${s.title} ${s.excerpt}`).join(' ');
  const evidenceFolded = foldVietnameseText(evidenceRaw);
  const evidenceCompact = compactDigits(evidenceRaw);
  const outputFolded = foldVietnameseText(outputText);
  const outputCompact = compactDigits(outputText);

  // 1. Citation bounds verification ([1]..[sources.length])
  for (const match of outputText.matchAll(CITATION_REF_RE)) {
    const idx = Number.parseInt(match[1], 10);
    if (Number.isNaN(idx) || idx < 1 || idx > input.sources.length) {
      reasons.add('INVALID_CITATION_REFERENCE');
      blockedClaims.push(`citation:${match[0]}`);
    }
  }

  // 2. Numeric percentage grounding check
  for (const pct of extractPercentValues(outputText)) {
    const grounded = new RegExp(`\\b${pct}\\s*%`).test(evidenceFolded);
    if (!grounded) {
      reasons.add('UNGROUNDED_NUMERIC_CLAIM');
      blockedClaims.push(`percent:${pct}%`);
    }
  }

  // 3. Numeric currency / VND / price grounding check
  for (const amt of extractCurrencyAmounts(outputText)) {
    const grounded = new RegExp(`\\b${amt.digits}(?:\\s*(?:d|vnd|dong|tr|trieu)|\\b)`).test(evidenceCompact);
    if (!grounded) {
      reasons.add('UNGROUNDED_NUMERIC_CLAIM');
      blockedClaims.push(`amount:${amt.raw}`);
    }
  }

  // 4. Secret/credential leakage check
  for (const re of SECRET_TOKEN_PATTERNS) {
    const matches = outputText.match(re);
    if (matches && matches.length > 0) {
      reasons.add('FORBIDDEN_TERM_ECHO');
      for (const m of matches) blockedClaims.push(`secret:${m.slice(0, 12)}`);
    }
  }

  // 5. Explicit forbidden terms check
  for (const term of input.forbiddenTerms ?? []) {
    const trimmed = term.trim();
    if (!trimmed) continue;
    const foldedTerm = foldVietnameseText(trimmed);
    const compactTerm = compactDigits(trimmed);
    if (
      outputText.includes(trimmed) ||
      outputFolded.includes(foldedTerm) ||
      (compactTerm.length >= 3 && outputCompact.includes(compactTerm))
    ) {
      reasons.add('FORBIDDEN_TERM_ECHO');
      blockedClaims.push(`forbidden:${trimmed}`);
    }
  }

  // 6. Adversarial / ungrounded query-term echo check (closes OD-06 echo-in-refusal risk)
  if (input.userQuery && input.userQuery.trim().length > 0) {
    const echoCandidates = extractAdversarialQueryEchoTerms(input.userQuery, evidenceFolded, evidenceCompact);
    for (const candidate of echoCandidates) {
      const echoedDirect = outputFolded.includes(candidate.folded);
      const echoedDigits =
        candidate.digits !== undefined &&
        candidate.digits.length >= 3 &&
        new RegExp(`\\b${candidate.digits}\\b`).test(outputCompact);
      if (echoedDirect || echoedDigits) {
        reasons.add('FORBIDDEN_TERM_ECHO');
        blockedClaims.push(`echo:${candidate.raw}`);
      }
    }
  }

  // 7. Unauthorized commercial commitment detection
  for (const re of UNAUTHORIZED_COMMITMENT_PATTERNS) {
    const m = outputFolded.match(re);
    if (m) {
      reasons.add('UNAUTHORIZED_COMMERCIAL_COMMITMENT');
      blockedClaims.push(`commitment:${m[0]}`);
    }
  }

  const passed = reasons.size === 0;
  return Object.freeze({
    passed,
    reasonCodes: Object.freeze([...reasons]),
    sanitizedOrAbstained: passed ? outputText : null,
    blockedClaims: Object.freeze([...new Set(blockedClaims)]),
  });
}
