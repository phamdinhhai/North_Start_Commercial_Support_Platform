import { createHmac } from 'node:crypto';
import { normalizeEmail, normalizePhone } from './contact-normalization';

export type ContactOwnerRelation =
  | 'self'
  | 'guardian'
  | 'third_party'
  | 'shared_household'
  | 'corporate'
  | 'unknown';

export interface ContactExtractionEvaluation {
  readonly acceptedAsSelfContact: boolean;
  readonly ownerRelation: ContactOwnerRelation;
  readonly rejectionReason: 'ORDER_CODE' | 'STAFF_HOTLINE' | 'THIRD_PARTY_MENTION' | 'INVALID_FORMAT' | null;
  readonly normalizedValue: string | null;
}

const THIRD_PARTY_PATTERNS: readonly RegExp[] = [
  /(số\s+của|sdt\s+của|sđt\s+của|phone\s+of|number\s+of)\s+(mẹ|bố|ba|má|chồng|vợ|anh|chị|em|bạn|phụ\s+huynh|người\s+nhà|công\s+ty)/iu,
  /(phụ\s+huynh|người\s+nhà|bạn\s+em|bạn\s+mình|mẹ\s+bé|bố\s+bé|guardian|parent|colleague|friend's)/iu,
  /(không\s+phải\s+số\s+(của\s+)?(em|mình|tôi)|not\s+my\s+number)/iu,
];

const ORDER_CODE_PATTERNS: readonly RegExp[] = [
  /(mã\s+đơn|đơn\s+hàng|order\s*(id|code|#|no)|invoice|vận\s+đơn|tracking)\s*[:#-]?\s*[A-Za-z0-9_-]*\d{6,}/iu,
  /\b(ORD|DH|INV|PO|SO)[-_]?\d{6,}\b/i,
];

function resolveWorkspaceHmacPepper(): string {
  const configured = process.env.NORTH_START_CONTACT_HMAC_KEY?.trim();
  const mode = (process.env.DEPLOYMENT_MODE ?? process.env.APP_MODE ?? process.env.NODE_ENV ?? 'local').trim().toLowerCase();
  const isProd = mode === 'production' || mode === 'prod' || (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  if (isProd) {
    if (!configured || configured.length < 16 || configured === 'north-start-local-contact-hmac-v1') {
      throw new Error('NORTH_START_CONTACT_HMAC_KEY_REQUIRED_IN_PRODUCTION');
    }
    return configured;
  }
  return configured || 'north-start-local-contact-hmac-v1';
}

/**
 * Computes a deterministic, tenant-isolated HMAC-SHA256 digest for exact
 * contact-point matching within a single workspace without enabling
 * cross-tenant correlation (BG-02, BG-30, BD-J08, BD-J62).
 */
export function computeWorkspaceContactHmac(
  workspaceId: string,
  kind: 'phone' | 'email',
  normalizedValue: string,
): string {
  const ws = workspaceId.trim();
  const val = normalizedValue.trim().toLowerCase();
  if (!ws || !val) {
    throw new Error('workspaceId and normalizedValue are required for contact HMAC');
  }
  return createHmac('sha256', resolveWorkspaceHmacPepper())
    .update(`${ws}\u001f${kind}\u001f${val}`)
    .digest('hex');
}

/**
 * Guards free-text contact extraction so order IDs, staff hotlines, and
 * explicitly third-party/guardian numbers are never silently attached as a
 * customer's `self` contact point (BG-02, BG-30, BD-J12).
 */
export function evaluateExtractedContactCandidate(input: {
  readonly kind: 'phone' | 'email';
  readonly rawCandidate: string;
  readonly surroundingText?: string | null;
  readonly staffHotlines?: readonly string[];
}): ContactExtractionEvaluation {
  const normalized = input.kind === 'phone'
    ? normalizePhone(input.rawCandidate)
    : normalizeEmail(input.rawCandidate);
  if (!normalized) {
    return Object.freeze({
      acceptedAsSelfContact: false,
      ownerRelation: 'unknown',
      rejectionReason: 'INVALID_FORMAT',
      normalizedValue: null,
    });
  }

  const context = (input.surroundingText ?? '').trim();
  const digits = normalized.replace(/\D/g, '');

  if (input.kind === 'phone' && Array.isArray(input.staffHotlines) && input.staffHotlines.length > 0) {
    const normalizedHotlines = new Set(
      input.staffHotlines.map((h) => normalizePhone(h) ?? h.replace(/\D/g, '')).filter(Boolean),
    );
    if (normalizedHotlines.has(normalized) || normalizedHotlines.has(digits)) {
      return Object.freeze({
        acceptedAsSelfContact: false,
        ownerRelation: 'corporate',
        rejectionReason: 'STAFF_HOTLINE',
        normalizedValue: normalized,
      });
    }
  }

  if (input.kind === 'phone' && context) {
    for (const re of ORDER_CODE_PATTERNS) {
      const m = context.match(re);
      if (m && m[0].replace(/\D/g, '').includes(digits.slice(-6))) {
        return Object.freeze({
          acceptedAsSelfContact: false,
          ownerRelation: 'unknown',
          rejectionReason: 'ORDER_CODE',
          normalizedValue: null,
        });
      }
    }
  }

  if (context) {
    for (const re of THIRD_PARTY_PATTERNS) {
      if (re.test(context)) {
        const isGuardian = /(mẹ|bố|ba|má|phụ\s+huynh|guardian|parent)/iu.test(context);
        return Object.freeze({
          acceptedAsSelfContact: false,
          ownerRelation: isGuardian ? 'guardian' : 'third_party',
          rejectionReason: 'THIRD_PARTY_MENTION',
          normalizedValue: normalized,
        });
      }
    }
  }

  return Object.freeze({
    acceptedAsSelfContact: true,
    ownerRelation: 'self',
    rejectionReason: null,
    normalizedValue: normalized,
  });
}
