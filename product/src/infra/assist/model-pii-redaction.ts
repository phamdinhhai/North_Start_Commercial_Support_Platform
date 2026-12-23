export const UNTRUSTED_CONTEXT_START = '<<<UNTRUSTED_CONVERSATION_CONTEXT>>>';
export const UNTRUSTED_CONTEXT_END = '<<<END_UNTRUSTED_CONVERSATION_CONTEXT>>>';

const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*\b/g;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const API_TOKEN_RE =
  /\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{12,}|gh[pou]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|EAAG[A-Za-z0-9]{12,}|EAA[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const LABELED_ADDRESS_RE =
  /((?:địa\s*chỉ|dia\s*chi|address)\s*[:：]\s*)([^\r\n]+)/giu;
const BANK_CARD_CANDIDATE_RE =
  /(^|[^\dA-Za-z-])(\d(?:[\s-]?\d){12,18})(?=$|[^\dA-Za-z-])/g;
const VN_PHONE_RE =
  /(^|[^\dA-Za-z-])((?:\+?84(?:[\s.-]?\d){9}|0(?:[\s.-]?\d){9}))(?=$|[^\dA-Za-z-])/g;
const INTL_PHONE_RE =
  /(^|[^\dA-Za-z-])(\+[1-9]\d{1,2}(?:[\s.-]?\d){7,12})(?=$|[^\dA-Za-z-])/g;
const PAREN_PHONE_RE =
  /(^|[^\dA-Za-z-])(\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4})(?=$|[^\dA-Za-z-])/g;
const VN_NATIONAL_ID_RE =
  /(^|[^\dA-Za-z-])(\d{12}|\d{9})(?=$|[^\dA-Za-z-])(?![.,]\d)(?!\s*(?:đ|vnđ|vnd)\b)/giu;

/**
 * Defense-in-depth data minimization before any external model call (§15).
 *
 * Strips:
 * - JWTs, Bearer tokens, and common vendor API keys (`sk-`, `ghp_`, `EAAG`, etc.)
 * - Raw email addresses
 * - Labeled street-address lines (`Địa chỉ: ...` / `Address: ...`)
 * - Bank/card numbers (13–19 digits with optional spaces or dashes)
 * - Vietnam and international phone numbers
 * - Vietnam national ID / CCCD (12 digits) and CMND (9 digits) standalone numbers
 *
 * Note: Regex minimization reduces PII exposure but does not replace legal DPA,
 * scope exclusions, or provider zero-retention/no-training controls.
 */
const NATIVE_PLATFORM_ID_PREFIX_RE = /(?:ad_id|adid|campaign_id|campaignid|adgroup_id|adset_id|entity_id|page_id|post_id|conversation_id|advertiser_id|account_id|psid|act_|ttm_|#)\s*[:=#]?\s*$/i;

function isSafePlatformNumericId(fullText: string, offset: number): boolean {
  const before = fullText.slice(Math.max(0, offset - 32), offset);
  return NATIVE_PLATFORM_ID_PREFIX_RE.test(before);
}

export function redactPiiForModel(input: string): string {
  return input
    .replace(CONTROL_CHAR_RE, ' ')
    .replace(JWT_RE, '[REDACTED_TOKEN]')
    .replace(BEARER_TOKEN_RE, 'Bearer [REDACTED_TOKEN]')
    .replace(API_TOKEN_RE, '[REDACTED_TOKEN]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(LABELED_ADDRESS_RE, '$1[REDACTED_ADDRESS]')
    .replace(BANK_CARD_CANDIDATE_RE, (full, prefix: string, candidate: string, offset: number, source: string) => {
      const digitCount = candidate.replace(/[^\d]/g, '').length;
      if (digitCount < 13 || digitCount > 19) return full;
      if (isSafePlatformNumericId(source, offset + prefix.length)) return full;
      return `${prefix}[REDACTED_CARD_OR_ACCOUNT]`;
    })
    .replace(VN_PHONE_RE, '$1[REDACTED_PHONE]')
    .replace(INTL_PHONE_RE, '$1[REDACTED_PHONE]')
    .replace(PAREN_PHONE_RE, '$1[REDACTED_PHONE]')
    .replace(VN_NATIONAL_ID_RE, '$1[REDACTED_NATIONAL_ID]');
}

/**
 * Wraps untrusted conversation content inside prompt-injection delimiter fences after PII redaction.
 * Delimiter wrapping is defense-in-depth only; strict JSON schema validation + authorized
 * evidence citation verification remain the authoritative enforcement gates.
 */
export function fenceUntrustedContext(rawContent: string): string {
  const withoutMarkers = rawContent
    .replaceAll(UNTRUSTED_CONTEXT_START, '[STRIPPED_DELIMITER]')
    .replaceAll(UNTRUSTED_CONTEXT_END, '[STRIPPED_DELIMITER]');
  const minimized = redactPiiForModel(withoutMarkers).trim();
  return `${UNTRUSTED_CONTEXT_START}\n${minimized}\n${UNTRUSTED_CONTEXT_END}`;
}
