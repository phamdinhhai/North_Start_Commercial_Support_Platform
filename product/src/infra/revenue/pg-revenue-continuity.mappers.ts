import { computeOrderRevenueSummary } from '../../domain/revenue/revenue-calculator';
import type {
  AttributionRecord,
  AttributionStatus,
  CrmOrder,
  CrmPaymentEvidence,
  OrderSourceSystem,
  OrderStatus,
  OrderWithPaymentsAndRevenue,
  PaymentEntryKind,
  PaymentMethod,
  PaymentVerificationStatus,
} from '../../domain/revenue/revenue.types';
import type { SqlExecutor } from '../postgres/postgres.service';

export interface CrmOrderRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly lead_id: string;
  readonly deal_id: string | null;
  readonly customer_id: string | null;
  readonly external_order_ref: string | null;
  readonly source_system: OrderSourceSystem;
  readonly order_status: OrderStatus;
  readonly gross_amount_minor: string | number;
  readonly currency: string;
  readonly notes: string | null;
  readonly created_by: string;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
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
  readonly lead_id: string;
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
    leadId: row.lead_id,
    dealId: row.deal_id,
    customerId: row.customer_id,
    externalOrderRef: row.external_order_ref,
    sourceSystem: row.source_system,
    orderStatus: row.order_status,
    grossAmountMinor: Number(row.gross_amount_minor),
    currency: row.currency,
    notes: row.notes,
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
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
): OrderWithPaymentsAndRevenue {
  const summary = computeOrderRevenueSummary(order, payments);
  return Object.freeze({
    ...order,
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
