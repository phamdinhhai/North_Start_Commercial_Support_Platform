import { computeOrderRevenueSummary } from '../../domain/revenue/revenue-calculator';
import type {
  AttributionRecord,
  AttributionStatus,
  CrmOrder,
  CrmOrderLineItem,
  CrmPaymentEvidence,
  CrmQuote,
  CrmQuoteLineItem,
  OrderModel,
  OrderSourceSystem,
  OrderStatus,
  OrderWithPaymentsAndRevenue,
  PaymentEntryKind,
  PaymentMethod,
  PaymentVerificationStatus,
  QuoteStatus,
} from '../../domain/revenue/revenue.types';
import type { SqlExecutor } from '../postgres/postgres.service';

export interface CrmOrderRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly lead_id: string | null;
  readonly deal_id: string | null;
  readonly customer_id: string | null;
  readonly external_order_ref: string | null;
  readonly source_system: OrderSourceSystem;
  readonly order_status: OrderStatus;
  readonly order_model?: OrderModel;
  readonly subtotal_minor?: string | number | null;
  readonly discount_minor?: string | number;
  readonly gross_amount_minor: string | number;
  readonly currency: string;
  readonly quote_id?: string | null;
  readonly idempotency_key?: string | null;
  readonly request_fingerprint?: string | null;
  readonly notes: string | null;
  readonly created_by: string;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}

export interface CrmOrderLineItemRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly order_id: string;
  readonly line_index: number | string;
  readonly product_id: string | null;
  readonly price_revision_id: string | null;
  readonly product_code_snapshot: string;
  readonly product_name_snapshot: string;
  readonly description_snapshot: string | null;
  readonly unit_label_snapshot: string | null;
  readonly quantity: number | string;
  readonly unit_price_minor: string | number;
  readonly discount_minor: string | number;
  readonly line_total_minor: string | number;
  readonly currency: string;
  readonly created_at: Date | string;
}

export interface CrmQuoteRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly customer_id: string;
  readonly lead_id: string | null;
  readonly deal_id: string | null;
  readonly quote_number: string;
  readonly version_no: number | string;
  readonly parent_quote_id: string | null;
  readonly status: QuoteStatus;
  readonly currency: string;
  readonly subtotal_minor: string | number;
  readonly discount_minor: string | number;
  readonly total_minor: string | number;
  readonly valid_until: Date | string | null;
  readonly notes: string | null;
  readonly issued_at: Date | string | null;
  readonly issued_by: string | null;
  readonly accepted_at: Date | string | null;
  readonly accepted_by: string | null;
  readonly converted_order_id: string | null;
  readonly conversion_idempotency_key: string | null;
  readonly created_by: string;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}

export interface CrmQuoteLineItemRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly quote_id: string;
  readonly line_index: number | string;
  readonly product_id: string | null;
  readonly price_revision_id: string | null;
  readonly product_code_snapshot: string;
  readonly product_name_snapshot: string;
  readonly description_snapshot: string | null;
  readonly unit_label_snapshot: string | null;
  readonly quantity: number | string;
  readonly unit_price_minor: string | number;
  readonly discount_minor: string | number;
  readonly line_total_minor: string | number;
  readonly currency: string;
  readonly created_at: Date | string;
}

export interface CrmPaymentEvidenceRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly order_id: string;
  readonly entry_kind: PaymentEntryKind;
  readonly amount_minor: string | number;
  readonly currency: string;
  readonly payment_method: PaymentMethod;
  readonly verification_status: PaymentVerificationStatus;
  readonly evidence_ref: string;
  readonly recorded_by: string;
  readonly verified_by: string | null;
  readonly verified_at: Date | string | null;
  readonly occurred_at: Date | string | null;
  readonly version: number | string;
  readonly idempotency_key?: string | null;
  readonly request_fingerprint?: string | null;
  readonly created_at: Date | string;
}

export const ATTRIBUTION_CAUSAL_ORDER_DESC =
  '(revision_seq IS NULL) ASC, revision_seq DESC NULLS LAST, computed_at DESC, id DESC';
export const ATTRIBUTION_CAUSAL_ORDER_ASC =
  '(revision_seq IS NULL) DESC, revision_seq ASC NULLS FIRST, computed_at ASC, id ASC';

export interface AttributionRecordRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly order_id: string;
  readonly lead_id: string | null;
  readonly model_version: string;
  readonly last_qualifying_channel: string;
  readonly first_touch_channel: string;
  readonly campaign_ref: string | null;
  readonly window_days: number | string;
  readonly corroborated_revenue_minor: string | number;
  readonly currency: string;
  readonly status: AttributionStatus;
  readonly unknown_reason: string | null;
  readonly revision_seq?: number | string | null;
  readonly computed_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

export function mapOrder(row: CrmOrderRow): CrmOrder {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    leadId: row.lead_id ?? null,
    dealId: row.deal_id,
    customerId: row.customer_id,
    externalOrderRef: row.external_order_ref,
    sourceSystem: row.source_system,
    orderStatus: row.order_status,
    orderModel: row.order_model ?? 'legacy_gross',
    subtotalMinor: row.subtotal_minor === null || row.subtotal_minor === undefined ? null : Number(row.subtotal_minor),
    discountMinor: Number(row.discount_minor ?? 0),
    grossAmountMinor: Number(row.gross_amount_minor),
    currency: row.currency,
    quoteId: row.quote_id ?? null,
    ...(row.idempotency_key !== undefined ? { idempotencyKey: row.idempotency_key } : {}),
    notes: row.notes,
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

export function mapOrderLineItem(row: CrmOrderLineItemRow): CrmOrderLineItem {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    orderId: row.order_id,
    lineIndex: Number(row.line_index),
    productId: row.product_id,
    priceRevisionId: row.price_revision_id,
    productCodeSnapshot: row.product_code_snapshot,
    productNameSnapshot: row.product_name_snapshot,
    descriptionSnapshot: row.description_snapshot,
    unitLabelSnapshot: row.unit_label_snapshot,
    quantity: Number(row.quantity),
    unitPriceMinor: Number(row.unit_price_minor),
    discountMinor: Number(row.discount_minor),
    lineTotalMinor: Number(row.line_total_minor),
    currency: row.currency,
    createdAt: toIso(row.created_at),
  });
}

export function mapQuoteLineItem(row: CrmQuoteLineItemRow): CrmQuoteLineItem {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    quoteId: row.quote_id,
    lineIndex: Number(row.line_index),
    productId: row.product_id,
    priceRevisionId: row.price_revision_id,
    productCodeSnapshot: row.product_code_snapshot,
    productNameSnapshot: row.product_name_snapshot,
    descriptionSnapshot: row.description_snapshot,
    unitLabelSnapshot: row.unit_label_snapshot,
    quantity: Number(row.quantity),
    unitPriceMinor: Number(row.unit_price_minor),
    discountMinor: Number(row.discount_minor),
    lineTotalMinor: Number(row.line_total_minor),
    currency: row.currency,
    createdAt: toIso(row.created_at),
  });
}

export function mapQuote(row: CrmQuoteRow, lineItems: readonly CrmQuoteLineItem[]): CrmQuote {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    customerId: row.customer_id,
    leadId: row.lead_id,
    dealId: row.deal_id,
    quoteNumber: row.quote_number,
    versionNo: Number(row.version_no),
    parentQuoteId: row.parent_quote_id,
    status: row.status,
    currency: row.currency,
    subtotalMinor: Number(row.subtotal_minor),
    discountMinor: Number(row.discount_minor),
    totalMinor: Number(row.total_minor),
    validUntil: toNullableIso(row.valid_until),
    notes: row.notes,
    issuedAt: toNullableIso(row.issued_at),
    issuedBy: row.issued_by,
    acceptedAt: toNullableIso(row.accepted_at),
    acceptedBy: row.accepted_by,
    convertedOrderId: row.converted_order_id,
    conversionIdempotencyKey: row.conversion_idempotency_key,
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    lineItems: Object.freeze([...lineItems]),
  });
}

export function mapPaymentEvidence(row: CrmPaymentEvidenceRow): CrmPaymentEvidence {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    orderId: row.order_id,
    entryKind: row.entry_kind,
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    paymentMethod: row.payment_method,
    verificationStatus: row.verification_status,
    evidenceRef: row.evidence_ref,
    recordedBy: row.recorded_by,
    verifiedBy: row.verified_by,
    verifiedAt: toNullableIso(row.verified_at),
    occurredAt: toNullableIso(row.occurred_at),
    version: Number(row.version),
    ...(row.idempotency_key !== undefined ? { idempotencyKey: row.idempotency_key } : {}),
    createdAt: toIso(row.created_at),
  });
}

export function mapAttributionRecord(row: AttributionRecordRow): AttributionRecord {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    orderId: row.order_id,
    leadId: row.lead_id,
    modelVersion: row.model_version,
    lastQualifyingChannel: row.last_qualifying_channel,
    firstTouchChannel: row.first_touch_channel,
    campaignRef: row.campaign_ref,
    windowDays: Number(row.window_days),
    corroboratedRevenueMinor: Number(row.corroborated_revenue_minor),
    currency: row.currency,
    status: row.status,
    unknownReason: row.unknown_reason,
    revisionSeq: row.revision_seq === null || row.revision_seq === undefined ? null : Number(row.revision_seq),
    computedAt: toIso(row.computed_at),
  });
}

export function assembleOrderWithRevenue(
  order: CrmOrder,
  payments: readonly CrmPaymentEvidence[],
  latestAttribution: AttributionRecord | null,
  lineItems: readonly CrmOrderLineItem[] = [],
): OrderWithPaymentsAndRevenue {
  const summary = computeOrderRevenueSummary(order, payments);
  return Object.freeze({
    ...order,
    lineItems: Object.freeze([...lineItems]),
    payments: Object.freeze([...payments]),
    ...summary,
    latestAttribution,
  });
}

export async function appendRevenueAudit(
  tx: SqlExecutor,
  params: {
    readonly entityType: string;
    readonly entityId: string;
    readonly workspaceId: string;
    readonly actorId: string;
    readonly eventType: string;
    readonly previousValue?: unknown;
    readonly newValue: unknown;
    readonly reason?: string | null;
    readonly supersedesRecordId?: string | null;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_record (
       entity_type, entity_id, workspace_id, actor, previous_value, new_value,
       event_type, reason, supersedes_record_id
     ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)`,
    [
      params.entityType,
      params.entityId,
      params.workspaceId,
      params.actorId,
      params.previousValue === undefined ? null : JSON.stringify(params.previousValue),
      JSON.stringify(params.newValue),
      params.eventType,
      params.reason ?? null,
      params.supersedesRecordId ?? null,
    ],
  );
}
