/**
 * Durable PostgreSQL POS Order Observation Store (§7 / ADR-008 / migration 053).
 *
 * Persists typed Pancake POS orders into `pos_order_observation` with
 * `verified_revenue_mutated = FALSE` — strictly isolated from conversations,
 * `source_receipt`, Leads, Attention SLA, and Verified Revenue.
 */

import { isDeepStrictEqual } from 'node:util';
import {
  ALLOWED_POS_ORDER_PAYMENT_STATUSES,
  type ListPosOrderObservationsOptions,
  type PosOrderLineItem,
  type PosOrderObservationInput,
  type PosOrderObservationRecord,
  type PosOrderObservationStorePort,
  type PosOrderPaymentStatus,
  type UpsertPosOrderObservationResult,
} from '../../ports/pos-order-observation';
import type { PostgresService } from '../postgres/postgres.service';

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const CURRENCY_RE = /^[A-Z]{3}$/u;

interface PosOrderObservationRow {
  id: string;
  workspace_id: string;
  connection_id: string;
  shop_id: string;
  external_order_id: string;
  order_status: string;
  total_amount_minor: string | number | null;
  currency: string | null;
  payment_status: PosOrderPaymentStatus;
  refund_amount_minor: string | number | null;
  customer_name: string;
  external_customer_id: string | null;
  matched_customer_id: string | null;
  line_items: unknown;
  raw_metadata: unknown;
  verified_revenue_mutated: boolean;
  provider_updated_at: Date | string | null;
  observed_at: Date | string;
  updated_at: Date | string;
}

const toIso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const toNullableIso = (v: Date | string | null): string | null => (v === null ? null : toIso(v));
const toNullableInt = (v: string | number | null): number | null => (v === null || v === undefined ? null : Number(v));

function assertSafeText(value: string, fieldName: string, maxLen: number): string {
  if (typeof value !== 'string') throw new Error(`POS_ORDER_INPUT_INVALID:${fieldName}`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error(`POS_ORDER_INPUT_INVALID:${fieldName}`);
  }
  return trimmed;
}

function assertOptionalText(value: string | null | undefined, fieldName: string, maxLen: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  return assertSafeText(value, fieldName, maxLen);
}

function assertOptionalNonNegativeInt(value: number | null | undefined, fieldName: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`POS_ORDER_INPUT_INVALID:${fieldName}`);
  }
  return value;
}

function rowToRecord(row: PosOrderObservationRow): PosOrderObservationRecord {
  const lineItems = Array.isArray(row.line_items) ? (row.line_items as PosOrderLineItem[]) : [];
  const rawMetadata =
    row.raw_metadata && typeof row.raw_metadata === 'object' && !Array.isArray(row.raw_metadata)
      ? (row.raw_metadata as Record<string, unknown>)
      : {};
  return Object.freeze({
    id: String(row.id),
    workspaceId: row.workspace_id,
    connectionId: row.connection_id,
    shopId: row.shop_id,
    externalOrderId: row.external_order_id,
    orderStatus: row.order_status,
    totalAmountMinor: toNullableInt(row.total_amount_minor),
    currency: row.currency,
    paymentStatus: row.payment_status,
    refundAmountMinor: toNullableInt(row.refund_amount_minor),
    customerName: row.customer_name,
    externalCustomerId: row.external_customer_id,
    matchedCustomerId: row.matched_customer_id,
    lineItems: Object.freeze(lineItems),
    rawMetadata: Object.freeze(rawMetadata),
    verifiedRevenueMutated: false as const,
    providerUpdatedAt: toNullableIso(row.provider_updated_at),
    observedAt: toIso(row.observed_at),
    updatedAt: toIso(row.updated_at),
  });
}

function sameSemanticOrder(existing: PosOrderObservationRecord, next: PosOrderObservationInput): boolean {
  return (
    existing.orderStatus === next.orderStatus &&
    existing.totalAmountMinor === next.totalAmountMinor &&
    existing.currency === next.currency &&
    existing.paymentStatus === next.paymentStatus &&
    existing.refundAmountMinor === next.refundAmountMinor &&
    existing.customerName === next.customerName &&
    existing.externalCustomerId === next.externalCustomerId &&
    existing.matchedCustomerId === (next.matchedCustomerId ?? existing.matchedCustomerId) &&
    existing.providerUpdatedAt === next.providerUpdatedAt &&
    isDeepStrictEqual(existing.lineItems, next.lineItems)
  );
}

export class PgPosOrderObservationStore implements PosOrderObservationStorePort {
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async upsertOrder(input: PosOrderObservationInput): Promise<UpsertPosOrderObservationResult> {
    const workspaceId = assertSafeText(input.workspaceId, 'workspaceId', 128);
    const connectionId = assertSafeText(input.connectionId, 'connectionId', 128);
    const shopId = assertSafeText(input.shopId, 'shopId', 160);
    const externalOrderId = assertSafeText(input.externalOrderId, 'externalOrderId', 160);
    const orderStatus = assertSafeText(input.orderStatus, 'orderStatus', 64);
    const customerName = assertSafeText(input.customerName, 'customerName', 160);
    const externalCustomerId = assertOptionalText(input.externalCustomerId, 'externalCustomerId', 160);
    const totalAmountMinor = assertOptionalNonNegativeInt(input.totalAmountMinor, 'totalAmountMinor');
    const refundAmountMinor = assertOptionalNonNegativeInt(input.refundAmountMinor, 'refundAmountMinor');
    const currency = input.currency ? input.currency.trim().toUpperCase() : null;
    if (currency !== null && !CURRENCY_RE.test(currency)) {
      throw new Error('POS_ORDER_INPUT_INVALID:currency');
    }
    if (!ALLOWED_POS_ORDER_PAYMENT_STATUSES.has(input.paymentStatus)) {
      throw new Error('POS_ORDER_INPUT_INVALID:paymentStatus');
    }
    const matchedCustomerId = input.matchedCustomerId ?? null;
    if (matchedCustomerId !== null && !UUID_RE.test(matchedCustomerId)) {
      throw new Error('POS_ORDER_INPUT_INVALID:matchedCustomerId');
    }
    const providerUpdatedAt =
      input.providerUpdatedAt && Number.isFinite(Date.parse(input.providerUpdatedAt))
        ? new Date(input.providerUpdatedAt).toISOString()
        : null;
    const nowIso =
      input.observedAt && Number.isFinite(Date.parse(input.observedAt))
        ? new Date(input.observedAt).toISOString()
        : this.now().toISOString();

    const normalized: PosOrderObservationInput = {
      workspaceId,
      connectionId,
      shopId,
      externalOrderId,
      orderStatus,
      totalAmountMinor,
      currency,
      paymentStatus: input.paymentStatus,
      refundAmountMinor,
      customerName,
      externalCustomerId,
      matchedCustomerId,
      lineItems: input.lineItems,
      rawMetadata: input.rawMetadata,
      providerUpdatedAt,
      observedAt: nowIso,
    };

    return this.db.withTransaction(async (tx) => {
      const existingRes = await tx.query<PosOrderObservationRow>(
        `SELECT * FROM pos_order_observation
          WHERE workspace_id = $1 AND connection_id = $2
            AND shop_id = $3 AND external_order_id = $4
          FOR UPDATE`,
        [workspaceId, connectionId, shopId, externalOrderId],
      );
      const existingRow = existingRes.rows[0];
      if (existingRow) {
        const existing = rowToRecord(existingRow);
        if (sameSemanticOrder(existing, normalized)) {
          return { record: existing, disposition: 'duplicate' as const };
        }
        const updatedRes = await tx.query<PosOrderObservationRow>(
          `UPDATE pos_order_observation
              SET order_status = $2,
                  total_amount_minor = $3,
                  currency = $4,
                  payment_status = $5,
                  refund_amount_minor = $6,
                  customer_name = $7,
                  external_customer_id = $8,
                  matched_customer_id = COALESCE($9::uuid, matched_customer_id),
                  line_items = $10::jsonb,
                  raw_metadata = $11::jsonb,
                  verified_revenue_mutated = FALSE,
                  provider_updated_at = $12::timestamptz,
                  updated_at = $13::timestamptz
            WHERE id = $1::uuid
            RETURNING *`,
          [
            existing.id,
            orderStatus,
            totalAmountMinor,
            currency,
            input.paymentStatus,
            refundAmountMinor,
            customerName,
            externalCustomerId,
            matchedCustomerId,
            JSON.stringify(input.lineItems),
            JSON.stringify(input.rawMetadata),
            providerUpdatedAt,
            nowIso,
          ],
        );
        return { record: rowToRecord(updatedRes.rows[0]!), disposition: 'updated' as const };
      }

      const insertedRes = await tx.query<PosOrderObservationRow>(
        `INSERT INTO pos_order_observation (
            workspace_id, connection_id, shop_id, external_order_id,
            order_status, total_amount_minor, currency, payment_status,
            refund_amount_minor, customer_name, external_customer_id,
            matched_customer_id, line_items, raw_metadata,
            verified_revenue_mutated, provider_updated_at, observed_at, updated_at
          ) VALUES (
            $1, $2, $3, $4,
            $5, $6, $7, $8,
            $9, $10, $11,
            $12::uuid, $13::jsonb, $14::jsonb,
            FALSE, $15::timestamptz, $16::timestamptz, $16::timestamptz
          )
          RETURNING *`,
        [
          workspaceId,
          connectionId,
          shopId,
          externalOrderId,
          orderStatus,
          totalAmountMinor,
          currency,
          input.paymentStatus,
          refundAmountMinor,
          customerName,
          externalCustomerId,
          matchedCustomerId,
          JSON.stringify(input.lineItems),
          JSON.stringify(input.rawMetadata),
          providerUpdatedAt,
          nowIso,
        ],
      );
      return { record: rowToRecord(insertedRes.rows[0]!), disposition: 'inserted' as const };
    });
  }

  async listOrders(
    workspaceId: string,
    options: ListPosOrderObservationsOptions = {},
  ): Promise<readonly PosOrderObservationRecord[]> {
    const safeWorkspace = assertSafeText(workspaceId, 'workspaceId', 128);
    const limit = Math.max(1, Math.min(200, Math.trunc(options.limit ?? 50)));
    const values: unknown[] = [safeWorkspace];
    const filters: string[] = ['workspace_id = $1'];

    if (options.shopId) {
      values.push(assertSafeText(options.shopId, 'shopId', 160));
      filters.push(`shop_id = $${values.length}`);
    }
    if (options.matchedCustomerId) {
      if (!UUID_RE.test(options.matchedCustomerId)) return [];
      values.push(options.matchedCustomerId);
      filters.push(`matched_customer_id = $${values.length}::uuid`);
    }
    if (options.externalCustomerId) {
      values.push(assertSafeText(options.externalCustomerId, 'externalCustomerId', 160));
      filters.push(`external_customer_id = $${values.length}`);
    }
    if (options.paymentStatus) {
      if (!ALLOWED_POS_ORDER_PAYMENT_STATUSES.has(options.paymentStatus)) return [];
      values.push(options.paymentStatus);
      filters.push(`payment_status = $${values.length}`);
    }
    values.push(limit);

    const res = await this.db.query<PosOrderObservationRow>(
      `SELECT * FROM pos_order_observation
        WHERE ${filters.join(' AND ')}
        ORDER BY provider_updated_at DESC NULLS LAST, observed_at DESC, id DESC
        LIMIT $${values.length}`,
      values,
    );
    return res.rows.map(rowToRecord);
  }

  async getOrder(workspaceId: string, id: string): Promise<PosOrderObservationRecord | null> {
    if (!UUID_RE.test(id)) return null;
    const safeWorkspace = assertSafeText(workspaceId, 'workspaceId', 128);
    const res = await this.db.query<PosOrderObservationRow>(
      'SELECT * FROM pos_order_observation WHERE workspace_id = $1 AND id = $2::uuid',
      [safeWorkspace, id],
    );
    return res.rows[0] ? rowToRecord(res.rows[0]) : null;
  }
}
