import type { LineItemDraftInput } from '../../domain/revenue/revenue-w1';
import {
  DEFAULT_ATTRIBUTION_WINDOW_DAYS,
  ORDER_SOURCE_SYSTEMS,
  PAYMENT_ENTRY_KINDS,
  PAYMENT_METHODS,
  REVENUE_INTELLIGENCE_WINDOWS,
  type OrderSourceSystem,
  type PaymentEntryKind,
  type PaymentMethod,
  type RevenueIntelligenceWindow,
} from '../../domain/revenue/revenue.types';
import { RevenueContinuityError } from '../../ports/revenue-continuity';
import { parseLineItemInputs, resolveIdempotencyKey } from './revenue-w1-validation';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURRENCY_RE = /^[A-Z]{3}$/;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const SOURCE_SYSTEM_SET = new Set<string>(ORDER_SOURCE_SYSTEMS);
const ENTRY_KIND_SET = new Set<string>(PAYMENT_ENTRY_KINDS);
const PAYMENT_METHOD_SET = new Set<string>(PAYMENT_METHODS);
const WINDOW_SET = new Set<string>(REVENUE_INTELLIGENCE_WINDOWS);

export function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, `${label} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

export function assertRevenueUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, `${field} must be a valid UUID`);
  }
  return value.trim().toLowerCase();
}

export function parseOptionalUuid(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return assertRevenueUuid(value, field);
}

export function parseBoundedText(
  value: unknown,
  field: string,
  opts: { required: boolean; min?: number; max: number; allowNewlines?: boolean },
): string | null {
  if (value === undefined || value === null) {
    if (opts.required) {
      throw new RevenueContinuityError('INPUT_INVALID', 400, `${field} is required`);
    }
    return null;
  }
  if (typeof value !== 'string') {
    throw new RevenueContinuityError('INPUT_INVALID', 400, `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    if (opts.required) {
      throw new RevenueContinuityError('INPUT_INVALID', 400, `${field} must not be empty`);
    }
    return null;
  }
  const min = opts.min ?? 1;
  if (trimmed.length < min || trimmed.length > opts.max) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      `${field} must be between ${min} and ${opts.max} characters`,
    );
  }
  if (!opts.allowNewlines && (CONTROL_CHAR_RE.test(trimmed) || /[\r\n]/.test(trimmed))) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, `${field} contains invalid control characters`);
  }
  if (opts.allowNewlines && CONTROL_CHAR_RE.test(trimmed)) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, `${field} contains invalid control characters`);
  }
  return trimmed;
}

export function parseCurrency(value: unknown, fallback?: string): string {
  if (value === undefined || value === null || value === '') {
    if (fallback) return fallback;
    throw new RevenueContinuityError('INPUT_INVALID', 400, 'currency is required');
  }
  if (typeof value !== 'string') {
    throw new RevenueContinuityError('INPUT_INVALID', 400, 'currency must be a 3-letter ISO code');
  }
  const normalized = value.trim().toUpperCase();
  if (!CURRENCY_RE.test(normalized)) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, 'currency must be a 3-letter ISO code (e.g. VND, USD)');
  }
  return normalized;
}

export function parseNonNegativeSafeInt(value: unknown, field: string, min: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      `${field} must be a safe integer >= ${min}`,
    );
  }
  return value;
}

export function parseOptionalIsoDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new RevenueContinuityError('INPUT_INVALID', 400, `${field} must be an ISO-8601 timestamp string`);
  }
  const parsed = new Date(value.trim());
  if (Number.isNaN(parsed.getTime())) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, `${field} must be a valid ISO-8601 timestamp`);
  }
  return parsed.toISOString();
}

export interface ValidatedCreateOrderBody {
  readonly leadId: string | null;
  readonly dealId: string | null;
  readonly customerId: string | null;
  readonly externalOrderRef: string | null;
  readonly sourceSystem: OrderSourceSystem;
  readonly grossAmountMinor?: number;
  readonly currency: string | null;
  readonly discountMinor: number;
  readonly lines?: readonly LineItemDraftInput[];
  readonly idempotencyKey: string | null;
  readonly notes: string | null;
}

export function validateCreateOrderBody(
  raw: unknown,
  headerIdempotencyKey?: string,
): ValidatedCreateOrderBody {
  const obj = assertRecord(raw, 'request body');
  const leadId = parseOptionalUuid(obj.leadId, 'leadId');
  const dealId = parseOptionalUuid(obj.dealId, 'dealId');
  const customerId = parseOptionalUuid(obj.customerId, 'customerId');

  if (!leadId && !customerId) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      'Either leadId or customerId is required to create an order',
    );
  }
  if (!leadId && dealId) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, 'dealId requires leadId');
  }

  const externalOrderRef = parseBoundedText(obj.externalOrderRef, 'externalOrderRef', {
    required: false,
    max: 256,
  });

  const rawSource = obj.sourceSystem === undefined ? 'native_crm' : obj.sourceSystem;
  if (typeof rawSource !== 'string' || !SOURCE_SYSTEM_SET.has(rawSource)) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      `sourceSystem must be one of: ${ORDER_SOURCE_SYSTEMS.join(', ')}`,
    );
  }

  const lines = parseLineItemInputs(obj.lines, false);
  let grossAmountMinor: number | undefined;
  let currency: string | null;
  let discountMinor = 0;

  if (lines) {
    if (obj.grossAmountMinor !== undefined && obj.grossAmountMinor !== null) {
      throw new RevenueContinuityError(
        'INPUT_INVALID',
        400,
        'grossAmountMinor is computed server-side from catalog line items',
      );
    }
    discountMinor =
      obj.discountMinor === undefined || obj.discountMinor === null
        ? 0
        : parseNonNegativeSafeInt(obj.discountMinor, 'discountMinor', 0);
    currency =
      obj.currency === undefined || obj.currency === null || obj.currency === ''
        ? null
        : parseCurrency(obj.currency);
  } else {
    grossAmountMinor = parseNonNegativeSafeInt(obj.grossAmountMinor, 'grossAmountMinor', 0);
    currency = parseCurrency(obj.currency, 'VND');
    if (obj.discountMinor !== undefined && obj.discountMinor !== null && obj.discountMinor !== 0) {
      throw new RevenueContinuityError(
        'INPUT_INVALID',
        400,
        'discountMinor is only supported on itemized orders with lines',
      );
    }
  }

  const idempotencyKey = resolveIdempotencyKey(headerIdempotencyKey, obj.idempotencyKey);
  const notes = parseBoundedText(obj.notes, 'notes', {
    required: false,
    max: 2000,
    allowNewlines: true,
  });

  return Object.freeze({
    leadId,
    dealId,
    customerId,
    externalOrderRef,
    sourceSystem: rawSource as OrderSourceSystem,
    ...(grossAmountMinor !== undefined ? { grossAmountMinor } : {}),
    currency,
    discountMinor,
    ...(lines ? { lines } : {}),
    idempotencyKey,
    notes,
  });
}

export interface ValidatedRecordPaymentBody {
  readonly entryKind: PaymentEntryKind;
  readonly amountMinor: number;
  readonly currency: string;
  readonly paymentMethod: PaymentMethod;
  readonly evidenceRef: string;
  readonly occurredAt: string | null;
  readonly idempotencyKey: string | null;
}

export function validateRecordPaymentBody(
  raw: unknown,
  headerIdempotencyKey?: string,
): ValidatedRecordPaymentBody {
  const obj = assertRecord(raw, 'request body');

  if (typeof obj.entryKind !== 'string' || !ENTRY_KIND_SET.has(obj.entryKind)) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      `entryKind must be one of: ${PAYMENT_ENTRY_KINDS.join(', ')}`,
    );
  }
  const amountMinor = parseNonNegativeSafeInt(obj.amountMinor, 'amountMinor', 1);
  const currency = parseCurrency(obj.currency);
  if (typeof obj.paymentMethod !== 'string' || !PAYMENT_METHOD_SET.has(obj.paymentMethod)) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}`,
    );
  }
  const evidenceRef = parseBoundedText(obj.evidenceRef, 'evidenceRef', {
    required: true,
    max: 512,
  })!;
  const occurredAt = parseOptionalIsoDate(obj.occurredAt, 'occurredAt');
  const idempotencyKey = resolveIdempotencyKey(headerIdempotencyKey, obj.idempotencyKey);

  return Object.freeze({
    entryKind: obj.entryKind as PaymentEntryKind,
    amountMinor,
    currency,
    paymentMethod: obj.paymentMethod as PaymentMethod,
    evidenceRef,
    occurredAt,
    idempotencyKey,
  });
}

export interface ValidatedCorroboratePaymentBody {
  readonly evidenceRef: string;
  readonly note: string | null;
  readonly windowDays: number;
}

export function validateCorroboratePaymentBody(raw: unknown): ValidatedCorroboratePaymentBody {
  const obj = assertRecord(raw, 'request body');
  const evidenceRef = parseBoundedText(obj.evidenceRef, 'evidenceRef', {
    required: true,
    max: 512,
  })!;
  const note = parseBoundedText(obj.note, 'note', {
    required: false,
    max: 1000,
    allowNewlines: true,
  });

  let windowDays = DEFAULT_ATTRIBUTION_WINDOW_DAYS;
  if (obj.windowDays !== undefined && obj.windowDays !== null) {
    if (
      typeof obj.windowDays !== 'number' ||
      !Number.isInteger(obj.windowDays) ||
      obj.windowDays < 1 ||
      obj.windowDays > 365
    ) {
      throw new RevenueContinuityError(
        'INPUT_INVALID',
        400,
        'windowDays must be an integer between 1 and 365',
      );
    }
    windowDays = obj.windowDays;
  }

  return Object.freeze({ evidenceRef, note, windowDays });
}

export function validateIntelligenceWindow(raw: unknown): RevenueIntelligenceWindow {
  if (raw === undefined || raw === null || raw === '') return '30d';
  if (typeof raw !== 'string' || !WINDOW_SET.has(raw)) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      `window must be one of: ${REVENUE_INTELLIGENCE_WINDOWS.join(', ')}`,
    );
  }
  return raw as RevenueIntelligenceWindow;
}
