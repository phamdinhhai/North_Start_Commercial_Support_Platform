import type { CrmContactPointKind } from './crm.types';

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Normalizes a phone number into E.164-like canonical form for workspace duplicate detection.
 * Handles common Vietnam local formats (`0912 345 678` -> `+84912345678`, `84912345678` -> `+84912345678`).
 */
export function normalizePhone(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return null;
  const cleaned = trimmed.replace(/[\s().-]/g, '');
  if (!/^\+?\d+$/.test(cleaned)) return null;

  let normalized: string;
  if (cleaned.startsWith('+')) {
    normalized = cleaned;
  } else if (cleaned.startsWith('00') && cleaned.length >= 10) {
    normalized = `+${cleaned.slice(2)}`;
  } else if (cleaned.startsWith('0') && cleaned.length >= 9 && cleaned.length <= 11) {
    normalized = `+84${cleaned.slice(1)}`;
  } else if (cleaned.startsWith('84') && cleaned.length >= 10 && cleaned.length <= 12) {
    normalized = `+${cleaned}`;
  } else {
    normalized = `+${cleaned}`;
  }

  const digits = normalized.slice(1);
  if (digits.length < 8 || digits.length > 15) return null;
  return normalized;
}

/** Redacts middle digits of a normalized phone number for safe UI/audit projection. */
export function maskPhone(normalized: string): string {
  if (normalized.length <= 6) {
    return `${normalized.slice(0, 2)}***`;
  }
  const prefix = normalized.slice(0, Math.min(5, normalized.length - 3));
  const suffix = normalized.slice(-3);
  return `${prefix}***${suffix}`;
}

/** Normalizes an email address (trim + lowercase) and validates basic syntax. */
export function normalizeEmail(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 320 || CONTROL_CHAR_RE.test(trimmed)) return null;
  if (!EMAIL_RE.test(trimmed)) return null;
  return trimmed;
}

/** Redacts the local-part of an email address for safe projection. */
export function maskEmail(normalized: string): string {
  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0) return '***';
  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex);
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***${domain}`;
}

export interface NormalizedContactPoint {
  readonly normalizedValue: string;
  readonly maskedValue: string;
}

export function normalizeContactPoint(
  kind: CrmContactPointKind,
  raw: string,
): NormalizedContactPoint | null {
  if (kind === 'phone') {
    const normalizedValue = normalizePhone(raw);
    return normalizedValue ? { normalizedValue, maskedValue: maskPhone(normalizedValue) } : null;
  }
  if (kind === 'email') {
    const normalizedValue = normalizeEmail(raw);
    return normalizedValue ? { normalizedValue, maskedValue: maskEmail(normalizedValue) } : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 320 || CONTROL_CHAR_RE.test(trimmed)) return null;
  const normalizedValue = trimmed.toLowerCase();
  const maskedValue = trimmed.length <= 4
    ? `${trimmed.slice(0, 1)}***`
    : `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
  return { normalizedValue, maskedValue };
}
