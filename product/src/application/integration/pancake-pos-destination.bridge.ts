/**
 * Pancake POS Order-Context Destination Bridge (§7 / ADR-008 / W8-B3).
 *
 * Normalizes and persists authorized Pancake POS orders directly into the typed
 * `PosOrderObservationStorePort` (`pos_order_observation`, migration 053)
 * WITHOUT creating synthetic conversation/message rows in `source_receipt`,
 * WITHOUT creating Leads/Attention SLA, and WITHOUT mutating Verified Revenue.
 * Advances `updated_at_watermark` ONLY when `failedRecords === 0`.
 */

import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  ConnectorCheckpointKey,
  ConnectorCheckpointLease,
  ConnectorCheckpointStorePort,
} from '../../ports/connector-destination';
import {
  readIncrementalWindow,
  withCheckpointLease,
  type IncrementalWindow,
} from './connector-checkpoint-window';
import type {
  PosOrderLineItem,
  PosOrderObservationRecord,
  PosOrderObservationStorePort,
  PosOrderPaymentStatus,
} from '../../ports/pos-order-observation';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { canAdvanceSyncCheckpoint, classifyConnectorSyncOutcome, type ConnectorSyncOutcome } from './connector-sync-outcome';

export const PANCAKE_POS_ORDER_REVENUE_STATUS = 'UNVERIFIED_ORDER_OBSERVATION' as const;

export interface PancakePosReceiptSinkPort {
  intake(
    ctx: AuthContext,
    connectionId: string,
    observation: SourceObservation,
    options?: { readonly claimResponsibility: boolean },
  ): Promise<SourceReceipt>;
}

export interface PancakePosOrderObservation {
  readonly orderId: string;
  readonly shopId: string;
  readonly status: string;
  readonly totalAmount: number | null;
  readonly totalAmountMinor: number | null;
  readonly currency: string | null;
  readonly paymentStatus: PosOrderPaymentStatus;
  readonly refundAmountMinor: number | null;
  readonly customerId: string | null;
  readonly customerName: string;
  readonly conversationId: string | null;
  readonly lineItems: readonly PosOrderLineItem[];
  readonly updatedAt: string | null;
  readonly revenueStatus: typeof PANCAKE_POS_ORDER_REVENUE_STATUS;
  readonly verifiedRevenueMutated: false;
}

export interface PancakePosBridgePersistInput {
  readonly actor: AuthContext;
  readonly connection: SourceConnection;
  readonly connectorId: string;
  readonly shopId: string;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly orders: readonly unknown[];
  readonly customersCount: number;
  readonly syncedAt: string;
  readonly checkpointLease?: ConnectorCheckpointLease | null;
}

export interface PancakePosBridgePersistResult {
  readonly ordersFetched: number;
  readonly ordersNormalized: number;
  readonly customersCount: number;
  readonly recordsFetched: number;
  readonly recordsPersisted: number;
  readonly newlyAdmitted: number;
  readonly duplicates: number;
  readonly failedRecords: number;
  readonly revenueStatus: typeof PANCAKE_POS_ORDER_REVENUE_STATUS;
  readonly verifiedRevenueMutated: false;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
  readonly checkpointAdvanced: boolean;
  readonly destinationConfigured: boolean;
  readonly receipts: readonly SourceReceipt[];
  readonly persistedOrders?: readonly PosOrderObservationRecord[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isPosOrderStore = (v: unknown): v is PosOrderObservationStorePort =>
  isRecord(v) && typeof v.upsertOrder === 'function' && typeof v.listOrders === 'function';

function safeId(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) return String(raw);
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return !trimmed || trimmed.length > 160 || /[\x00-\x1f\x7f]/.test(trimmed) ? null : trimmed;
}

function safeText(raw: unknown, fallback: string, maxLen = 128): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function safeAmount(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function toMinorInt(explicitMinor: unknown, fallbackAmount: unknown): number | null {
  const minor = safeAmount(explicitMinor);
  if (minor !== null) return Math.round(minor);
  const amount = safeAmount(fallbackAmount);
  if (amount === null) return null;
  return Number.isInteger(amount) ? amount : Math.round(amount * 100);
}

function safeIsoTimestamp(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const d = new Date(raw > 1e12 ? raw : raw * 1000);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  if (typeof raw !== 'string') return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function resolvePaymentStatus(raw: Record<string, unknown>, orderStatus: string, refundAmountMinor: number | null): PosOrderPaymentStatus {
  const rawPay = typeof raw.payment_status === 'string' ? raw.payment_status.trim() : '';
  if ((refundAmountMinor !== null && refundAmountMinor > 0) || rawPay === 'UNVERIFIED_REFUND_OBSERVATION' || /refund|return/i.test(rawPay) || /refund|returned/i.test(orderStatus)) {
    return 'UNVERIFIED_REFUND_OBSERVATION';
  }
  const paidAmount = safeAmount(raw.paid_amount ?? raw.prepaid);
  if (rawPay === 'UNVERIFIED_PAYMENT_OBSERVATION' || rawPay.toLowerCase() === 'paid' || raw.is_paid === true || (paidAmount !== null && paidAmount > 0)) {
    return 'UNVERIFIED_PAYMENT_OBSERVATION';
  }
  return 'UNVERIFIED_ORDER_OBSERVATION';
}

function normalizeLineItems(raw: Record<string, unknown>): readonly PosOrderLineItem[] {
  const list = Array.isArray(raw.line_items) ? raw.line_items : Array.isArray(raw.items) ? raw.items : [];
  const items: PosOrderLineItem[] = [];
  for (const entry of list.slice(0, 100)) {
    if (!isRecord(entry)) continue;
    const variation = isRecord(entry.variation_info) ? entry.variation_info : null;
    const productName = safeText(entry.productName ?? entry.product_name ?? entry.name ?? variation?.name, 'Unnamed Item', 160);
    const qtyRaw = safeAmount(entry.quantity ?? entry.qty);
    const quantity = qtyRaw !== null && qtyRaw > 0 ? Math.trunc(qtyRaw) : 1;
    const sku = safeId(entry.sku ?? entry.product_id ?? variation?.display_id);
    const unitPriceMinor = toMinorInt(entry.unitPriceMinor ?? entry.unit_price_minor, entry.unit_price ?? entry.retail_price ?? entry.price ?? variation?.retail_price);
    items.push({ sku, productName, quantity, unitPriceMinor });
  }
  return items;
}

function deterministicPosOrderReceiptId(shopId: string, orderId: string, status: string, updatedAt: string | null): string {
  const hash = createHash('sha256').update(`${shopId}\0${orderId}\0${status}\0${updatedAt ?? ''}`, 'utf8').digest('hex').slice(0, 32);
  return `pk-pos-ord-${hash}`;
}

export function normalizePancakePosOrder(raw: unknown, shopId: string): PancakePosOrderObservation | null {
  if (!isRecord(raw)) return null;
  const orderId = safeId(raw.id ?? raw.order_id ?? raw.code);
  if (!orderId) return null;

  const customerObj = isRecord(raw.customer) ? raw.customer : null;
  const customerId = safeId(raw.customer_id ?? customerObj?.id);
  const customerName = safeText(raw.customer_name ?? raw.bill_full_name ?? customerObj?.name, `POS Order ${orderId}`, 160);
  const status = safeText(raw.status_name ?? raw.status, 'unknown', 64);
  const totalAmount = safeAmount(raw.total_price ?? raw.cod ?? raw.total_amount ?? raw.amount);
  const totalAmountMinor = toMinorInt(raw.total_amount_minor, totalAmount);
  const refundAmountMinor = toMinorInt(raw.refund_amount_minor, raw.refund_amount ?? raw.returned_amount);
  const paymentStatus = resolvePaymentStatus(raw, status, refundAmountMinor);
  const currencyRaw = typeof raw.currency === 'string' ? raw.currency.trim().toUpperCase() : '';
  const currency = /^[A-Z]{3}$/u.test(currencyRaw) ? currencyRaw : null;
  const conversationId = safeId(raw.conversation_id ?? raw.thread_id);
  const lineItems = normalizeLineItems(raw);
  const updatedAt = safeIsoTimestamp(raw.updated_at ?? raw.updatedAt ?? raw.inserted_at ?? raw.created_at);

  return {
    orderId, shopId, status, totalAmount, totalAmountMinor, currency, paymentStatus, refundAmountMinor,
    customerId, customerName, conversationId, lineItems, updatedAt,
    revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS, verifiedRevenueMutated: false,
  };
}

function toLegacyReceiptObservation(
  order: PancakePosOrderObservation,
  connection: SourceConnection,
  connectorId: string,
  executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  observedAt: string,
): SourceObservation {
  const amountLabel = order.totalAmount !== null ? `${order.totalAmount}${order.currency ? ` ${order.currency}` : ''}` : 'UNKNOWN';
  return {
    schemaVersion: 1, provider: 'pancake', route: connection.route, accountId: order.shopId,
    synthetic: executionMode !== 'live',
    sourceAuthority: executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture',
    completeness: 'UNKNOWN', verification: 'UNVERIFIED',
    receiptId: deterministicPosOrderReceiptId(order.shopId, order.orderId, order.status, order.updatedAt),
    native: {
      system: 'pancake', pageId: order.shopId,
      conversationId: order.conversationId ?? `pos-order:${order.orderId}`,
      messageId: `pos-order:${order.orderId}`, eventId: order.updatedAt, revision: order.status,
    },
    observedAt, occurredAt: order.updatedAt, lifecycle: 'upsert-observed', displayName: order.customerName,
    rawPayload: {
      utterance: `POS order ${order.orderId} (${order.status}, amount=${amountLabel}, revenueStatus=${PANCAKE_POS_ORDER_REVENUE_STATUS})`,
      speaker: 'unknown',
      original: {
        connector: connectorId, objectType: 'pancake_pos_order', executionMode,
        shopId: order.shopId, orderId: order.orderId, orderStatus: order.status,
        totalAmount: order.totalAmount, currency: order.currency, customerId: order.customerId,
        conversationId: order.conversationId, updatedAt: order.updatedAt,
        revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS, verifiedRevenueMutated: false,
      },
    },
  };
}

function emptyPosResult(
  ordersFetched: number,
  customersCount: number,
  recordsFetched: number,
  syncOutcome: ConnectorSyncOutcome,
  cursorWatermark: string | null,
  destinationConfigured: boolean,
): PancakePosBridgePersistResult {
  return {
    ordersFetched, ordersNormalized: 0, customersCount, recordsFetched,
    recordsPersisted: 0, newlyAdmitted: 0, duplicates: 0, failedRecords: 0,
    revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS, verifiedRevenueMutated: false,
    syncOutcome, cursorWatermark, checkpointAdvanced: false, destinationConfigured,
    receipts: [], persistedOrders: [],
  };
}

export class PancakePosDestinationBridge {
  private readonly receiptSink: PancakePosReceiptSinkPort | null;
  private readonly posOrderStore: PosOrderObservationStorePort | null;

  constructor(
    destinationOrLegacySink: PosOrderObservationStorePort | PancakePosReceiptSinkPort | null = null,
    private readonly checkpoints: ConnectorCheckpointStorePort | null = null,
    posOrderStore: PosOrderObservationStorePort | null = null,
  ) {
    if (posOrderStore) {
      this.posOrderStore = posOrderStore;
      this.receiptSink = null;
    } else if (isPosOrderStore(destinationOrLegacySink)) {
      this.posOrderStore = destinationOrLegacySink;
      this.receiptSink = null;
    } else {
      this.posOrderStore = null;
      this.receiptSink = destinationOrLegacySink;
    }
  }

  async readCheckpointWatermark(workspaceId: string, connectionId: string, connectorId: string, shopId: string): Promise<string | null> {
    if (!this.checkpoints) return null;
    const cp = await this.checkpoints.getCheckpoint({ workspaceId, connectionId, connectorId, resourceScope: shopId });
    return cp?.cursorWatermark ?? null;
  }

  async readIncrementalWindow(
    key: ConnectorCheckpointKey,
    options: { readonly now?: Date } = {},
  ): Promise<IncrementalWindow> {
    return readIncrementalWindow(this.checkpoints, key, {
      strategy: 'updated_at_watermark',
      ...(options.now ? { now: options.now } : {}),
    });
  }

  async withCheckpointLease<T>(
    key: ConnectorCheckpointKey,
    owner: string,
    ttlMs: number,
    fn: (lease: ConnectorCheckpointLease | null) => Promise<T>,
    now?: Date,
  ): Promise<T> {
    return withCheckpointLease(this.checkpoints, key, owner, ttlMs, fn, now);
  }

  async persistOrderBatch(ctx: PancakePosBridgePersistInput): Promise<PancakePosBridgePersistResult> {
    const ordersFetched = ctx.orders.length;
    const recordsFetched = ordersFetched + ctx.customersCount;

    if (!this.posOrderStore && !this.receiptSink) {
      return emptyPosResult(
        ordersFetched, ctx.customersCount, recordsFetched,
        classifyConnectorSyncOutcome({ state: 'COMPLETED', destinationConfigured: false, recordsFetched, recordsPersisted: 0, newlyAdmitted: 0 }),
        null, false,
      );
    }

    if (ordersFetched === 0) {
      const prior = await this.readCheckpointWatermark(ctx.actor.workspaceId, ctx.connection.id, ctx.connectorId, ctx.shopId);
      return emptyPosResult(0, ctx.customersCount, recordsFetched, ctx.customersCount > 0 ? 'fetch_only' : 'empty_provider_result', prior, true);
    }

    const normalizedOrders = ctx.orders
      .map((item) => normalizePancakePosOrder(item, ctx.shopId))
      .filter((item): item is PancakePosOrderObservation => item !== null);

    const receipts: SourceReceipt[] = [];
    const persistedOrders: PosOrderObservationRecord[] = [];
    let newlyAdmitted = 0;
    let duplicates = 0;
    let failedRecords = ordersFetched - normalizedOrders.length;
    let maxUpdatedAt: string | null = null;

    if (this.posOrderStore) {
      for (const order of normalizedOrders) {
        try {
          const result = await this.posOrderStore.upsertOrder({
            workspaceId: ctx.actor.workspaceId, connectionId: ctx.connection.id,
            shopId: order.shopId, externalOrderId: order.orderId, orderStatus: order.status,
            totalAmountMinor: order.totalAmountMinor, currency: order.currency,
            paymentStatus: order.paymentStatus, refundAmountMinor: order.refundAmountMinor,
            customerName: order.customerName, externalCustomerId: order.customerId,
            lineItems: order.lineItems,
            rawMetadata: {
              connectorId: ctx.connectorId, executionMode: ctx.executionMode,
              conversationId: order.conversationId, revenueStatus: order.paymentStatus, verifiedRevenueMutated: false,
            },
            providerUpdatedAt: order.updatedAt, observedAt: ctx.syncedAt,
          });
          persistedOrders.push(result.record);
          if (result.disposition === 'duplicate') duplicates += 1;
          else newlyAdmitted += 1;
          if (order.updatedAt && (maxUpdatedAt === null || order.updatedAt > maxUpdatedAt)) maxUpdatedAt = order.updatedAt;
        } catch {
          failedRecords += 1;
        }
      }
    } else if (this.receiptSink) {
      for (const order of normalizedOrders) {
        const obs = toLegacyReceiptObservation(order, ctx.connection, ctx.connectorId, ctx.executionMode, ctx.syncedAt);
        try {
          const receipt = await this.receiptSink.intake(ctx.actor, ctx.connection.id, obs, { claimResponsibility: false });
          receipts.push(receipt);
          if (receipt.disposition === 'receipt_duplicate') duplicates += 1;
          else newlyAdmitted += 1;
          if (order.updatedAt && (maxUpdatedAt === null || order.updatedAt > maxUpdatedAt)) maxUpdatedAt = order.updatedAt;
        } catch {
          failedRecords += 1;
        }
      }
    }

    const recordsPersisted = this.posOrderStore ? persistedOrders.length : receipts.length;
    const syncOutcome = classifyConnectorSyncOutcome({
      state: failedRecords > 0 && recordsPersisted > 0 ? 'PARTIAL' : 'COMPLETED',
      destinationConfigured: true, recordsFetched: ordersFetched, recordsPersisted, newlyAdmitted, duplicates, failedRecords,
    });

    let cursorWatermark: string | null = null;
    let checkpointAdvanced = false;
    if (failedRecords === 0 && canAdvanceSyncCheckpoint(syncOutcome) && maxUpdatedAt !== null) {
      cursorWatermark = maxUpdatedAt;
      if (this.checkpoints) {
        await this.checkpoints.advanceCheckpoint(
          { workspaceId: ctx.actor.workspaceId, connectionId: ctx.connection.id, connectorId: ctx.connectorId, resourceScope: ctx.shopId },
          {
            cursorWatermark,
            cursorStrategy: 'updated_at_watermark',
            recordsPersistedDelta: newlyAdmitted,
            syncOutcome,
            leaseOwner: ctx.checkpointLease?.leaseOwner ?? null,
            leaseToken: ctx.checkpointLease?.leaseToken ?? null,
            updatedAt: ctx.syncedAt,
          },
        );
        checkpointAdvanced = true;
      }
    }

    return {
      ordersFetched, ordersNormalized: normalizedOrders.length, customersCount: ctx.customersCount,
      recordsFetched, recordsPersisted, newlyAdmitted, duplicates, failedRecords,
      revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS, verifiedRevenueMutated: false,
      syncOutcome, cursorWatermark, checkpointAdvanced, destinationConfigured: true, receipts, persistedOrders,
    };
  }
}

export function formatPancakePosSyncNextAction(result: PancakePosBridgePersistResult): string {
  if (!result.destinationConfigured) {
    return `Chỉ đọc/đếm (chưa lưu DB đích, recordsPersisted=0/${result.recordsFetched}, outcome=${result.syncOutcome}): đã đọc ${result.ordersFetched} đơn hàng và ${result.customersCount} khách hàng từ Pancake POS (không tự xác thực doanh thu, ADR-008); độ đầy đủ là UNKNOWN.`;
  }
  if (result.syncOutcome === 'persisted_new_records') {
    return `Đã lưu bền vững ${result.newlyAdmitted} quan sát đơn hàng Pancake POS mới (${result.duplicates} trùng, recordsPersisted=${result.recordsPersisted}/${result.recordsFetched}, revenueStatus=${PANCAKE_POS_ORDER_REVENUE_STATUS}, verifiedRevenueMutated=false); độ đầy đủ là UNKNOWN.`;
  }
  if (result.syncOutcome === 'replayed_no_new_records') {
    return `Không có đơn hàng Pancake POS mới (${result.duplicates} bản ghi trùng đã đối chiếu, recordsPersisted=${result.recordsPersisted}/${result.recordsFetched}, revenueStatus=${PANCAKE_POS_ORDER_REVENUE_STATUS}); độ đầy đủ là UNKNOWN.`;
  }
  return `Đồng bộ Pancake POS kết thúc với outcome=${result.syncOutcome} (recordsPersisted=${result.recordsPersisted}/${result.recordsFetched}, failed=${result.failedRecords}, verifiedRevenueMutated=false); độ đầy đủ là UNKNOWN.`;
}
