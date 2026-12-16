import { createHash } from 'node:crypto';

/**
 * Pure domain helpers for CCX W1 (W1-2 Typed Line Items & Immutable Price Snapshots,
 * W1-3 Versioned Quotes, GR02-F-04 Canonical Request Fingerprinting).
 *
 * Strictly framework-independent and integer minor-unit safe (no floating-point currency math).
 */

export interface CatalogProductSnapshotSource {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly durationLabel: string | null;
  readonly priceMinor: number;
  readonly currency: string;
  readonly active: boolean;
  readonly latestPriceRevisionId: string | null;
}

export interface LineItemDraftInput {
  readonly productId: string;
  readonly quantity: number;
  readonly discountMinor: number;
  readonly description: string | null;
}

export interface ComputedLineItemSnapshot {
  readonly lineIndex: number;
  readonly productId: string | null;
  readonly priceRevisionId: string | null;
  readonly productCodeSnapshot: string;
  readonly productNameSnapshot: string;
  readonly descriptionSnapshot: string | null;
  readonly unitLabelSnapshot: string | null;
  readonly quantity: number;
  readonly unitPriceMinor: number;
  readonly discountMinor: number;
  readonly lineTotalMinor: number;
  readonly currency: string;
}

export type LineItemComputationResult =
  | {
      readonly ok: true;
      readonly currency: string;
      readonly subtotalMinor: number;
      readonly discountMinor: number;
      readonly totalMinor: number;
      readonly lines: readonly ComputedLineItemSnapshot[];
    }
  | {
      readonly ok: false;
      readonly errorCode: 'PRODUCT_NOT_FOUND' | 'PRODUCT_INACTIVE' | 'CURRENCY_MISMATCH' | 'INPUT_INVALID';
      readonly message: string;
    };

/**
 * Computes immutable line snapshots and exact server-side totals from catalog records.
 * Rejects missing/inactive products, mixed currencies, overflow, and excessive discounts.
 */
export function computeItemizedTotals(params: {
  readonly inputs: readonly LineItemDraftInput[];
  readonly catalogById: ReadonlyMap<string, CatalogProductSnapshotSource>;
  readonly orderDiscountMinor: number;
  readonly expectedCurrency?: string | null;
}): LineItemComputationResult {
  if (params.inputs.length === 0) {
    return { ok: false, errorCode: 'INPUT_INVALID', message: 'At least one line item is required' };
  }
  if (!Number.isSafeInteger(params.orderDiscountMinor) || params.orderDiscountMinor < 0) {
    return { ok: false, errorCode: 'INPUT_INVALID', message: 'discountMinor must be a non-negative safe integer' };
  }

  let resolvedCurrency: string | null = params.expectedCurrency ? params.expectedCurrency.toUpperCase() : null;
  let subtotalMinor = 0;
  const lines: ComputedLineItemSnapshot[] = [];

  for (let i = 0; i < params.inputs.length; i += 1) {
    const input = params.inputs[i]!;
    const product = params.catalogById.get(input.productId);
    if (!product) {
      return {
        ok: false,
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Catalog product ${input.productId} not found in workspace`,
      };
    }
    if (!product.active) {
      return {
        ok: false,
        errorCode: 'PRODUCT_INACTIVE',
        message: `Catalog product ${product.code} is inactive and cannot be added to new orders or quotes`,
      };
    }
    if (resolvedCurrency === null) {
      resolvedCurrency = product.currency;
    } else if (product.currency !== resolvedCurrency) {
      return {
        ok: false,
        errorCode: 'CURRENCY_MISMATCH',
        message: `Mixed line item currencies are not allowed (${product.currency} vs ${resolvedCurrency})`,
      };
    }

    if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) {
      return { ok: false, errorCode: 'INPUT_INVALID', message: `lines[${i}].quantity must be a positive integer` };
    }
    if (!Number.isSafeInteger(input.discountMinor) || input.discountMinor < 0) {
      return { ok: false, errorCode: 'INPUT_INVALID', message: `lines[${i}].discountMinor must be a non-negative integer` };
    }

    const lineGross = input.quantity * product.priceMinor;
    if (!Number.isSafeInteger(lineGross)) {
      return { ok: false, errorCode: 'INPUT_INVALID', message: `lines[${i}] gross total exceeds safe integer range` };
    }
    if (input.discountMinor > lineGross) {
      return {
        ok: false,
        errorCode: 'INPUT_INVALID',
        message: `lines[${i}].discountMinor cannot exceed line gross total`,
      };
    }
    const lineTotalMinor = lineGross - input.discountMinor;
    subtotalMinor += lineTotalMinor;
    if (!Number.isSafeInteger(subtotalMinor)) {
      return { ok: false, errorCode: 'INPUT_INVALID', message: 'Order subtotal exceeds safe integer range' };
    }

    lines.push(
      Object.freeze({
        lineIndex: i + 1,
        productId: product.id,
        priceRevisionId: product.latestPriceRevisionId,
        productCodeSnapshot: product.code,
        productNameSnapshot: product.name,
        descriptionSnapshot: input.description,
        unitLabelSnapshot: product.durationLabel,
        quantity: input.quantity,
        unitPriceMinor: product.priceMinor,
        discountMinor: input.discountMinor,
        lineTotalMinor,
        currency: product.currency,
      }),
    );
  }

  if (params.orderDiscountMinor > subtotalMinor) {
    return {
      ok: false,
      errorCode: 'INPUT_INVALID',
      message: 'Order discountMinor cannot exceed subtotalMinor',
    };
  }

  return Object.freeze({
    ok: true,
    currency: resolvedCurrency!,
    subtotalMinor,
    discountMinor: params.orderDiscountMinor,
    totalMinor: subtotalMinor - params.orderDiscountMinor,
    lines: Object.freeze(lines),
  });
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        out[key] = canonicalizeJson(entry);
      }
    }
    return out;
  }
  return value;
}

/** Deterministic SHA-256 hex digest of a canonical JSON command payload (GR02-F-04). */
export function computeRequestFingerprint(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalizeJson(payload))).digest('hex');
}
