export interface W1CatalogProduct {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly priceMinor: number;
  readonly currency: string;
  readonly durationLabel?: string | null;
  readonly active: boolean;
}

export interface W1LineItemRecord {
  readonly id: string;
  readonly lineIndex: number;
  readonly productCodeSnapshot: string;
  readonly productNameSnapshot: string;
  readonly unitLabelSnapshot?: string | null;
  readonly quantity: number;
  readonly unitPriceMinor: number;
  readonly discountMinor: number;
  readonly lineTotalMinor: number;
  readonly currency: string;
}

export interface W1OrderRecord {
  readonly id: string;
  readonly leadId: string | null;
  readonly customerId: string | null;
  readonly orderStatus: string;
  readonly orderModel?: 'legacy_gross' | 'itemized_w1';
  readonly subtotalMinor?: number | null;
  readonly discountMinor?: number;
  readonly grossAmountMinor: number;
  readonly currency: string;
  readonly quoteId?: string | null;
  readonly verifiedRevenueMinor?: number;
  readonly verifiedRevenueStatus?: 'CORROBORATED' | 'UNKNOWN';
  readonly notes?: string | null;
  readonly createdAt: string;
  readonly lineItems?: readonly W1LineItemRecord[];
}

export type W1QuoteStatus = 'draft' | 'issued' | 'accepted' | 'superseded' | 'cancelled' | 'converted';

export interface W1QuoteRecord {
  readonly id: string;
  readonly customerId: string;
  readonly quoteNumber: string;
  readonly versionNo: number;
  readonly status: W1QuoteStatus;
  readonly currency: string;
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly totalMinor: number;
  readonly validUntil: string | null;
  readonly convertedOrderId: string | null;
  readonly notes: string | null;
  readonly createdAt: string;
  readonly lineItems: readonly W1LineItemRecord[];
}

export interface W1DraftLineInput {
  readonly productId: string;
  readonly quantity: number;
  readonly discountMinor: number;
  readonly description?: string;
}

export const ZERO_DECIMAL_CURRENCIES = new Set(['VND', 'JPY', 'KRW']);

export function canManageW1Commerce(role: string | undefined): boolean {
  return role === 'admin' || role === 'manager' || role === 'sales';
}

export function canConvertW1Quote(status: W1QuoteStatus, validUntil: string | null, nowMs = Date.now()): boolean {
  if (status !== 'accepted') return false;
  if (validUntil && Date.parse(validUntil) <= nowMs) return false;
  return true;
}

export function formatW1Money(amountMinor: number, currency: string): string {
  const code = (currency || 'VND').trim().toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) {
    return `${Math.round(amountMinor).toLocaleString('vi-VN')} ${code}`;
  }
  return `${(amountMinor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${code}`;
}

export function buildW1CommercePayload(input: {
  readonly customerId: string;
  readonly lines: readonly W1DraftLineInput[];
  readonly catalogById: ReadonlyMap<string, W1CatalogProduct>;
  readonly orderDiscountMinor: number;
  readonly notes?: string;
  readonly quoteNumber?: string;
}):
  | {
      readonly ok: true;
      readonly currency: string;
      readonly previewTotalMinor: number;
      readonly body: Record<string, unknown>;
    }
  | { readonly ok: false; readonly error: string } {
  const customerId = input.customerId.trim();
  if (!customerId) return { ok: false, error: 'Thiếu mã khách hàng.' };
  if (input.lines.length === 0) return { ok: false, error: 'Vui lòng chọn ít nhất 1 sản phẩm/khóa học.' };
  if (!Number.isSafeInteger(input.orderDiscountMinor) || input.orderDiscountMinor < 0) {
    return { ok: false, error: 'Chiết khấu toàn đơn phải là số nguyên không âm.' };
  }

  let currency: string | null = null;
  let subtotalMinor = 0;
  const serializedLines: Array<Record<string, unknown>> = [];

  for (const line of input.lines) {
    const product = input.catalogById.get(line.productId);
    if (!product) return { ok: false, error: 'Sản phẩm được chọn không tồn tại trong danh mục.' };
    if (!product.active) return { ok: false, error: `Sản phẩm ${product.code} đã ngừng hoạt động.` };
    if (currency === null) currency = product.currency;
    else if (currency !== product.currency) {
      return { ok: false, error: `Không được trộn nhiều loại tiền tệ trong cùng 1 đơn/báo giá (${product.currency} vs ${currency}).` };
    }
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) {
      return { ok: false, error: `Số lượng của ${product.code} phải lớn hơn 0.` };
    }
    if (!Number.isSafeInteger(line.discountMinor) || line.discountMinor < 0) {
      return { ok: false, error: `Chiết khấu dòng của ${product.code} phải không âm.` };
    }
    const gross = line.quantity * product.priceMinor;
    if (line.discountMinor > gross) {
      return { ok: false, error: `Chiết khấu dòng vượt quá thành tiền của ${product.code}.` };
    }
    subtotalMinor += gross - line.discountMinor;
    serializedLines.push({
      productId: product.id,
      quantity: line.quantity,
      discountMinor: line.discountMinor,
      ...(line.description?.trim() ? { description: line.description.trim() } : {}),
    });
  }

  if (input.orderDiscountMinor > subtotalMinor) {
    return { ok: false, error: 'Chiết khấu toàn đơn không được vượt quá tạm tính.' };
  }

  const trimmedNotes = input.notes?.trim();
  const trimmedQuoteNo = input.quoteNumber?.trim();
  return {
    ok: true,
    currency: currency!,
    previewTotalMinor: subtotalMinor - input.orderDiscountMinor,
    body: {
      customerId,
      currency: currency!,
      discountMinor: input.orderDiscountMinor,
      lines: serializedLines,
      ...(trimmedQuoteNo ? { quoteNumber: trimmedQuoteNo } : {}),
      ...(trimmedNotes ? { notes: trimmedNotes } : {}),
    },
  };
}
