/**
 * §15 AI Data Protection Policy Engine.
 *
 * Framework-independent data governance boundary for all AI/model pipelines:
 * - Explicit 5-tier data classification (`synthetic`, `internal_catalog`, `real_commercial`, `sensitive_financial`, `restricted_credential`).
 * - Explicit purpose validation (`draft_reply`, `summarize`, `analytics`, `eval`).
 * - Comprehensive scrubbing for credentials/tokens, bank accounts/cards, tax IDs (MST),
 *   national IDs (CCCD), email, phone, and indirect identifiers (addresses, DOB, social handles).
 * - Workspace-level external model egress allow/deny evaluation (fail-closed by default).
 */

export const AI_DATA_CLASSIFICATIONS = [
  'synthetic',
  'internal_catalog',
  'real_commercial',
  'sensitive_financial',
  'restricted_credential',
] as const;

export type AiDataClassification = (typeof AI_DATA_CLASSIFICATIONS)[number];

export const AI_PROCESSING_PURPOSES = [
  'draft_reply',
  'summarize',
  'analytics',
  'eval',
] as const;

export type AiProcessingPurpose = (typeof AI_PROCESSING_PURPOSES)[number];

export type AiEgressTargetProvider =
  | 'deterministic_local'
  | 'local_ollama'
  | 'openai_compatible'
  | 'anthropic_compatible'
  | 'google_gemini';

export interface SensitiveDataScrubResult {
  readonly scrubbedText: string;
  readonly redactionCounts: Readonly<{
    readonly credentials: number;
    readonly bankAccounts: number;
    readonly taxIds: number;
    readonly nationalIds: number;
    readonly emails: number;
    readonly phones: number;
    readonly indirectIdentifiers: number;
  }>;
  readonly totalRedactions: number;
  readonly containsRestrictedCredential: boolean;
  readonly containsSensitiveFinancial: boolean;
  readonly inferredMinimumClassification: AiDataClassification;
}

export interface AiEgressPolicyInput {
  readonly workspaceId: string;
  readonly dataClassification: AiDataClassification;
  readonly purpose: AiProcessingPurpose;
  readonly targetProvider: AiEgressTargetProvider;
  readonly workspaceAllowExternalForReal?: boolean;
  readonly payloadText?: string;
}

export interface AiEgressDecision {
  readonly allowed: boolean;
  readonly workspaceId: string;
  readonly requestedClassification: AiDataClassification;
  readonly effectiveClassification: AiDataClassification;
  readonly purpose: AiProcessingPurpose;
  readonly targetProvider: AiEgressTargetProvider;
  readonly reasonCode:
    | 'ALLOW_LOCAL_ZERO_EGRESS'
    | 'ALLOW_EXTERNAL_SYNTHETIC'
    | 'ALLOW_EXTERNAL_INTERNAL_CATALOG'
    | 'ALLOW_EXTERNAL_REAL_AUTHORIZED_SCRUBBED'
    | 'DENY_INVALID_POLICY_INPUT'
    | 'DENY_RESTRICTED_CREDENTIAL_EGRESS'
    | 'DENY_SENSITIVE_FINANCIAL_EGRESS'
    | 'DENY_REAL_DATA_EXTERNAL_EVAL_FORBIDDEN'
    | 'DENY_WORKSPACE_EXTERNAL_REAL_DISABLED';
  readonly mustScrubBeforeEgress: boolean;
  readonly recommendedProvider: AiEgressTargetProvider;
  readonly scrubSummary?: Readonly<{
    readonly totalRedactions: number;
    readonly containsRestrictedCredential: boolean;
    readonly containsSensitiveFinancial: boolean;
  }>;
}

const VALID_CLASSIFICATIONS = new Set<string>(AI_DATA_CLASSIFICATIONS);
const VALID_PURPOSES = new Set<string>(AI_PROCESSING_PURPOSES);
const LOCAL_PROVIDERS = new Set<AiEgressTargetProvider>(['deterministic_local', 'local_ollama']);

const CLASSIFICATION_RANK: Record<AiDataClassification, number> = {
  synthetic: 0,
  internal_catalog: 1,
  real_commercial: 2,
  sensitive_financial: 3,
  restricted_credential: 4,
};

const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{12,}\b/g,
  /\b(?:pk_live|sk_live|rk_live)_[A-Za-z0-9]{12,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{12,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /((?:api[\s_-]?key|access[\s_-]?token|oauth[\s_-]?token|secret[\s_-]?key|password|mật\s*khẩu|mat\s*khau)\s*[:=：]\s*)([^\s,;'"\r\n]{4,128})/giu,
];

const LABELED_BANK_ACCOUNT_RE =
  /((?:stk|số\s*tài\s*khoản|so\s*tai\s*khoan|tài\s*khoản\s*ngân\s*hàng|tai\s*khoan\s*ngan\s*hang|bank\s*account|iban)\s*[:#：]?\s*)([A-Z0-9][A-Z0-9\s-]{7,24})/giu;
const CARD_NUMBER_RE = /(^|[^\dA-Za-z-])(\d(?:[\s-]?\d){12,18})(?=$|[^\dA-Za-z-])/g;
const TAX_ID_RE =
  /((?:mst|mã\s*số\s*thuế|ma\s*so\s*thue|tax\s*id|tin)\s*[:#：]?\s*)(\d{10}(?:-\d{3})?)\b/giu;
const LABELED_NATIONAL_ID_RE = /((?:cccd|cmnd|căn\s*cước|can\s*cuoc)\s*[:#：]?\s*)(\d{9,12})\b/giu;
const RAW_VN_CCCD_RE = /(^|[^\dA-Za-z-])(\d{12})(?=$|[^\dA-Za-z-])(?![.,]\d)(?!\s*(?:đ|vnđ|vnd|dong)\b)/giu;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?<!\d)(?:\+?84|0)(?:[\s.-]?\d){8,9}(?!\d)/g;
const INDIRECT_IDENTIFIER_PATTERNS: readonly RegExp[] = [
  /((?:địa\s*chỉ|dia\s*chi|address)\s*[:：]\s*)([^\r\n.;]{3,160})/giu,
  /((?:ngày\s*sinh|ngay\s*sinh|dob|date\s*of\s*birth)\s*[:：]\s*)(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})/giu,
  /((?:zalo\s*id|fb\s*id|facebook\s*profile|telegram)\s*[:：]\s*)([^\s,;'"\r\n]{3,80})/giu,
];

function maxClassification(a: AiDataClassification, b: AiDataClassification): AiDataClassification {
  return CLASSIFICATION_RANK[a] >= CLASSIFICATION_RANK[b] ? a : b;
}

/**
 * Scrubs credentials, financial identifiers, PII, and indirect identifiers from outbound AI text.
 */
export function scrubSensitiveDataForAi(rawText: string): SensitiveDataScrubResult {
  let scrubbed = typeof rawText === 'string' ? rawText : '';
  let credentials = 0;
  let bankAccounts = 0;
  let taxIds = 0;
  let nationalIds = 0;
  let emails = 0;
  let phones = 0;
  let indirectIdentifiers = 0;

  for (const re of CREDENTIAL_PATTERNS) {
    scrubbed = scrubbed.replace(re, (...args) => {
      credentials += 1;
      const prefix = typeof args[1] === 'string' && args.length >= 5 ? args[1] : '';
      return prefix ? `${prefix}[REDACTED_CREDENTIAL]` : '[REDACTED_CREDENTIAL]';
    });
  }

  scrubbed = scrubbed.replace(LABELED_BANK_ACCOUNT_RE, (_full, prefix: string, value: string) => {
    const digits = value.replace(/[^\d]/g, '').length;
    if (digits < 8) return _full;
    bankAccounts += 1;
    return `${prefix}[REDACTED_BANK_ACCOUNT]`;
  });

  scrubbed = scrubbed.replace(CARD_NUMBER_RE, (full, prefix: string, candidate: string) => {
    const digits = candidate.replace(/[^\d]/g, '').length;
    if (digits < 13 || digits > 19) return full;
    bankAccounts += 1;
    return `${prefix}[REDACTED_BANK_ACCOUNT]`;
  });

  scrubbed = scrubbed.replace(TAX_ID_RE, (_full, prefix: string) => {
    taxIds += 1;
    return `${prefix}[REDACTED_TAX_ID]`;
  });

  scrubbed = scrubbed.replace(LABELED_NATIONAL_ID_RE, (_full, prefix: string) => {
    nationalIds += 1;
    return `${prefix}[REDACTED_NATIONAL_ID]`;
  });

  scrubbed = scrubbed.replace(RAW_VN_CCCD_RE, (_full, prefix: string) => {
    nationalIds += 1;
    return `${prefix}[REDACTED_NATIONAL_ID]`;
  });

  scrubbed = scrubbed.replace(EMAIL_RE, () => {
    emails += 1;
    return '[REDACTED_EMAIL]';
  });

  scrubbed = scrubbed.replace(PHONE_RE, () => {
    phones += 1;
    return '[REDACTED_PHONE]';
  });

  for (const re of INDIRECT_IDENTIFIER_PATTERNS) {
    scrubbed = scrubbed.replace(re, (_full, prefix: string) => {
      indirectIdentifiers += 1;
      return `${prefix}[REDACTED_INDIRECT_ID]`;
    });
  }

  const containsRestrictedCredential = credentials > 0;
  const containsSensitiveFinancial = bankAccounts > 0 || taxIds > 0;
  const inferredMinimumClassification: AiDataClassification = containsRestrictedCredential
    ? 'restricted_credential'
    : containsSensitiveFinancial
      ? 'sensitive_financial'
      : nationalIds > 0 || emails > 0 || phones > 0 || indirectIdentifiers > 0
        ? 'real_commercial'
        : 'internal_catalog';

  const totalRedactions =
    credentials + bankAccounts + taxIds + nationalIds + emails + phones + indirectIdentifiers;

  return Object.freeze({
    scrubbedText: scrubbed,
    redactionCounts: Object.freeze({
      credentials,
      bankAccounts,
      taxIds,
      nationalIds,
      emails,
      phones,
      indirectIdentifiers,
    }),
    totalRedactions,
    containsRestrictedCredential,
    containsSensitiveFinancial,
    inferredMinimumClassification,
  });
}

/**
 * Evaluates workspace-level external model egress allow/deny rules with fail-closed classification escalation.
 */
export function evaluateAiEgressPolicy(input: AiEgressPolicyInput): AiEgressDecision {
  if (
    !input.workspaceId?.trim() ||
    !VALID_CLASSIFICATIONS.has(input.dataClassification) ||
    !VALID_PURPOSES.has(input.purpose)
  ) {
    return Object.freeze({
      allowed: false,
      workspaceId: input.workspaceId ?? '',
      requestedClassification: input.dataClassification,
      effectiveClassification: 'restricted_credential',
      purpose: input.purpose,
      targetProvider: input.targetProvider,
      reasonCode: 'DENY_INVALID_POLICY_INPUT',
      mustScrubBeforeEgress: true,
      recommendedProvider: 'deterministic_local',
    });
  }

  const scrub = input.payloadText !== undefined ? scrubSensitiveDataForAi(input.payloadText) : null;
  const effectiveClassification = scrub && scrub.totalRedactions > 0
    ? maxClassification(input.dataClassification, scrub.inferredMinimumClassification)
    : input.dataClassification;

  const scrubSummary = scrub
    ? Object.freeze({
        totalRedactions: scrub.totalRedactions,
        containsRestrictedCredential: scrub.containsRestrictedCredential,
        containsSensitiveFinancial: scrub.containsSensitiveFinancial,
      })
    : undefined;

  const isLocal = LOCAL_PROVIDERS.has(input.targetProvider);

  // Restricted credentials NEVER leave the boundary to external models (and must always be scrubbed locally).
  if (effectiveClassification === 'restricted_credential') {
    if (isLocal) {
      return Object.freeze({
        allowed: true,
        workspaceId: input.workspaceId,
        requestedClassification: input.dataClassification,
        effectiveClassification,
        purpose: input.purpose,
        targetProvider: input.targetProvider,
        reasonCode: 'ALLOW_LOCAL_ZERO_EGRESS',
        mustScrubBeforeEgress: true,
        recommendedProvider: 'deterministic_local',
        ...(scrubSummary ? { scrubSummary } : {}),
      });
    }
    return Object.freeze({
      allowed: false,
      workspaceId: input.workspaceId,
      requestedClassification: input.dataClassification,
      effectiveClassification,
      purpose: input.purpose,
      targetProvider: input.targetProvider,
      reasonCode: 'DENY_RESTRICTED_CREDENTIAL_EGRESS',
      mustScrubBeforeEgress: true,
      recommendedProvider: 'deterministic_local',
      ...(scrubSummary ? { scrubSummary } : {}),
    });
  }

  if (isLocal) {
    return Object.freeze({
      allowed: true,
      workspaceId: input.workspaceId,
      requestedClassification: input.dataClassification,
      effectiveClassification,
      purpose: input.purpose,
      targetProvider: input.targetProvider,
      reasonCode: 'ALLOW_LOCAL_ZERO_EGRESS',
      mustScrubBeforeEgress: true,
      recommendedProvider: input.targetProvider,
      ...(scrubSummary ? { scrubSummary } : {}),
    });
  }

  // External model provider egress checks
  if (effectiveClassification === 'sensitive_financial') {
    return Object.freeze({
      allowed: false,
      workspaceId: input.workspaceId,
      requestedClassification: input.dataClassification,
      effectiveClassification,
      purpose: input.purpose,
      targetProvider: input.targetProvider,
      reasonCode: 'DENY_SENSITIVE_FINANCIAL_EGRESS',
      mustScrubBeforeEgress: true,
      recommendedProvider: 'deterministic_local',
      ...(scrubSummary ? { scrubSummary } : {}),
    });
  }

  if (effectiveClassification === 'real_commercial') {
    if (input.purpose === 'eval') {
      return Object.freeze({
        allowed: false,
        workspaceId: input.workspaceId,
        requestedClassification: input.dataClassification,
        effectiveClassification,
        purpose: input.purpose,
        targetProvider: input.targetProvider,
        reasonCode: 'DENY_REAL_DATA_EXTERNAL_EVAL_FORBIDDEN',
        mustScrubBeforeEgress: true,
        recommendedProvider: 'deterministic_local',
        ...(scrubSummary ? { scrubSummary } : {}),
      });
    }
    if (!input.workspaceAllowExternalForReal) {
      return Object.freeze({
        allowed: false,
        workspaceId: input.workspaceId,
        requestedClassification: input.dataClassification,
        effectiveClassification,
        purpose: input.purpose,
        targetProvider: input.targetProvider,
        reasonCode: 'DENY_WORKSPACE_EXTERNAL_REAL_DISABLED',
        mustScrubBeforeEgress: true,
        recommendedProvider: 'deterministic_local',
        ...(scrubSummary ? { scrubSummary } : {}),
      });
    }
    return Object.freeze({
      allowed: true,
      workspaceId: input.workspaceId,
      requestedClassification: input.dataClassification,
      effectiveClassification,
      purpose: input.purpose,
      targetProvider: input.targetProvider,
      reasonCode: 'ALLOW_EXTERNAL_REAL_AUTHORIZED_SCRUBBED',
      mustScrubBeforeEgress: true,
      recommendedProvider: input.targetProvider,
      ...(scrubSummary ? { scrubSummary } : {}),
    });
  }

  return Object.freeze({
    allowed: true,
    workspaceId: input.workspaceId,
    requestedClassification: input.dataClassification,
    effectiveClassification,
    purpose: input.purpose,
    targetProvider: input.targetProvider,
    reasonCode:
      effectiveClassification === 'synthetic'
        ? 'ALLOW_EXTERNAL_SYNTHETIC'
        : 'ALLOW_EXTERNAL_INTERNAL_CATALOG',
    mustScrubBeforeEgress: true,
    recommendedProvider: input.targetProvider,
    ...(scrubSummary ? { scrubSummary } : {}),
  });
}
