import { computeRequestFingerprint, type LineItemDraftInput } from '../../domain/revenue/revenue-w1';
import { RevenueContinuityError } from '../../ports/revenue-continuity';
import {
  assertRecord,
  assertRevenueUuid,
  parseBoundedText,
  parseCurrency,
  parseNonNegativeSafeInt,
  parseOptionalIsoDate,
  parseOptionalUuid,
  type ValidatedCreateOrderBody,
  type ValidatedRecordPaymentBody,
} from './revenue-continuity.validation';

const MAX_LINE_ITEMS = 200;
const MAX_LINE_QUANTITY = 1_000_000;

export function parseIdempotencyKey(value: unknown, field = 'idempotencyKey'): string | null {
  return parseBoundedText(value, field, { required: false, min: 1, max: 128 });
}

export function resolveIdempotencyKey(
  headerValue: string | undefined,
  bodyValue: unknown,
): string | null {
  const fromHeader = parseIdempotencyKey(headerValue, 'Idempotency-Key');
  const fromBody = parseIdempotencyKey(bodyValue, 'idempotencyKey');
  if (fromHeader && fromBody && fromHeader !== fromBody) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      'Idempotency-Key header and request body idempotencyKey must match',
    );
  }
  return fromHeader ?? fromBody;
}

export function parseLineItemInputs(
  raw: unknown,
  required: boolean,
): readonly LineItemDraftInput[] | undefined {
  if (raw === undefined || raw === null) {
    if (required) {
      throw new RevenueContinuityError('INPUT_INVALID', 400, 'lines is required and must be a non-empty array');
    }
    return undefined;
  }
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_LINE_ITEMS) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      `lines must be an array with 1 to ${MAX_LINE_ITEMS} items`,
    );
  }

  const parsed: LineItemDraftInput[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = assertRecord(raw[i], `lines[${i}]`);
    if (item.unitPriceMinor !== undefined || item.lineTotalMinor !== undefined) {
      throw new RevenueContinuityError(
        'INPUT_INVALID',
        400,
        `lines[${i}]: unitPriceMinor and lineTotalMinor are resolved server-side from the product catalog`,
      );
    }
    const productId = assertRevenueUuid(item.productId, `lines[${i}].productId`);
    const quantity = parseNonNegativeSafeInt(item.quantity, `lines[${i}].quantity`, 1);
    if (quantity > MAX_LINE_QUANTITY) {
      throw new RevenueContinuityError(
        'INPUT_INVALID',
        400,
        `lines[${i}].quantity must be <= ${MAX_LINE_QUANTITY}`,
      );
    }
    const discountMinor =
      item.discountMinor === undefined || item.discountMinor === null
        ? 0
        : parseNonNegativeSafeInt(item.discountMinor, `lines[${i}].discountMinor`, 0);
    const description = parseBoundedText(item.description, `lines[${i}].description`, {
      required: false,
      max: 1000,
      allowNewlines: true,
    });
    parsed.push(Object.freeze({ productId, quantity, discountMinor, description }));
  }

  return Object.freeze(parsed);
}

export interface ValidatedCreateQuoteBody {
  readonly customerId: string | null;
  readonly leadId: string | null;
  readonly dealId: string | null;
  readonly quoteNumber: string | null;
  readonly parentQuoteId: string | null;
  readonly lines: readonly LineItemDraftInput[];
  readonly discountMinor: number;
  readonly currency: string | null;
  readonly validUntil: string | null;
  readonly notes: string | null;
}

export function validateCreateQuoteBody(raw: unknown): ValidatedCreateQuoteBody {
  const obj = assertRecord(raw, 'request body');
  const parentQuoteId = parseOptionalUuid(obj.parentQuoteId, 'parentQuoteId');
  const customerId = parseOptionalUuid(obj.customerId, 'customerId');
  const leadId = parseOptionalUuid(obj.leadId, 'leadId');
  const dealId = parseOptionalUuid(obj.dealId, 'dealId');

  if (!parentQuoteId && !customerId) {
    throw new RevenueContinuityError(
      'INPUT_INVALID',
      400,
      'customerId is required when creating a new quote',
    );
  }
  if (!leadId && dealId) {
    throw new RevenueContinuityError('INPUT_INVALID', 400, 'dealId requires leadId');
  }

  const quoteNumber = parseBoundedText(obj.quoteNumber, 'quoteNumber', {
    required: false,
    max: 64,
  });
  const lines = parseLineItemInputs(obj.lines, true)!;
  const discountMinor =
    obj.discountMinor === undefined || obj.discountMinor === null
      ? 0
      : parseNonNegativeSafeInt(obj.discountMinor, 'discountMinor', 0);
  const currency =
    obj.currency === undefined || obj.currency === null || obj.currency === ''
      ? null
      : parseCurrency(obj.currency);
  const validUntil = parseOptionalIsoDate(obj.validUntil, 'validUntil');
  const notes = parseBoundedText(obj.notes, 'notes', {
    required: false,
    max: 2000,
    allowNewlines: true,
  });

  return Object.freeze({
    customerId,
    leadId,
    dealId,
    quoteNumber,
    parentQuoteId,
    lines,
    discountMinor,
    currency,
    validUntil,
    notes,
  });
}

export function computeCreateOrderFingerprint(validated: ValidatedCreateOrderBody): string {
  return computeRequestFingerprint({
    op: 'createOrder',
    leadId: validated.leadId,
    dealId: validated.dealId,
    customerId: validated.customerId,
    externalOrderRef: validated.externalOrderRef,
    sourceSystem: validated.sourceSystem,
    grossAmountMinor: validated.lines ? null : validated.grossAmountMinor ?? null,
    currency: validated.currency ?? null,
    discountMinor: validated.discountMinor,
    notes: validated.notes,
    lines: validated.lines
      ? validated.lines.map((l) => ({
          productId: l.productId,
          quantity: l.quantity,
          discountMinor: l.discountMinor,
          description: l.description,
        }))
      : null,
  });
}

export function computeRecordPaymentFingerprint(
  orderId: string,
  validated: ValidatedRecordPaymentBody,
): string {
  return computeRequestFingerprint({
    op: 'recordPaymentEvidence',
    orderId,
    entryKind: validated.entryKind,
    amountMinor: validated.amountMinor,
    currency: validated.currency,
    paymentMethod: validated.paymentMethod,
    evidenceRef: validated.evidenceRef,
    occurredAt: validated.occurredAt,
  });
}
