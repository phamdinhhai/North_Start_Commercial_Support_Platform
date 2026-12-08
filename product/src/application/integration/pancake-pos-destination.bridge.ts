/**
 * Pancake POS Order-Context Destination Bridge (§5 / ADR-008 / W8-A2).
 *
 * Normalizes and persists authorized Pancake POS order observations into the
 * durable `source_receipt` / order-context sink (`SourceIntegrationService.intake`
 * or equivalent `PancakePosReceiptSinkPort`) WITHOUT ever mutating verified
 * revenue state (`revenueStatus: 'UNVERIFIED_ORDER_OBSERVATION'`,
 * `verifiedRevenueMutated: false`, ADR-008).
 *
 * Advances the `updated_at` incremental checkpoint watermark STRICTLY AFTER
 * durable persistence succeeds.
 */

import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ConnectorCheckpointStorePort } from '../../ports/connector-destination';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import {
  canAdvanceSyncCheckpoint,
  classifyConnectorSyncOutcome,
  type ConnectorSyncOutcome,
} from './connector-sync-outcome';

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
  readonly currency: string | null;
  readonly customerId: string | null;
  readonly customerName: string;
  readonly conversationId: string | null;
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
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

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

function safeIsoTimestamp(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  if (typeof raw !== 'string') return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function deterministicPosOrderReceiptId(
  shopId: string,
  orderId: string,
  status: string,
  updatedAt: string | null,
): string {
  const hash = createHash('sha256')
    .update(`${shopId}\0${orderId}\0${status}\0${updatedAt ?? ''}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
  return `pk-pos-ord-${hash}`;
}

export function normalizePancakePosOrder(raw: unknown, shopId: string): PancakePosOrderObservation | null {
  if (!isRecord(raw)) return null;
  const orderId = safeId(raw.id ?? raw.order_id ?? raw.code);
  if (!orderId) return null;

  const customerObj = isRecord(raw.customer) ? raw.customer : null;
  const customerId = safeId(raw.customer_id ?? customerObj?.id);
  const customerName = safeText(
    raw.customer_name ?? raw.bill_full_name ?? customerObj?.name,
    `POS Order ${orderId}`,
  );
  const status = safeText(raw.status_name ?? raw.status, 'unknown', 64);
  const totalAmount = safeAmount(raw.total_price ?? raw.cod ?? raw.total_amount ?? raw.amount);
  const currencyRaw = typeof raw.currency === 'string' ? raw.currency.trim().toUpperCase() : '';
  const currency = /^[A-Z]{3}$/u.test(currencyRaw) ? currencyRaw : null;
  const conversationId = safeId(raw.conversation_id ?? raw.thread_id);
  const updatedAt = safeIsoTimestamp(raw.updated_at ?? raw.updatedAt ?? raw.inserted_at ?? raw.created_at);

  return {
    orderId,
    shopId,
    status,
    totalAmount,
    currency,
    customerId,
    customerName,
    conversationId,
    updatedAt,
    revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS,
    verifiedRevenueMutated: false,
  };
}

function toOrderContextSourceObservation(
  order: PancakePosOrderObservation,
  connection: SourceConnection,
  connectorId: string,
  executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  observedAt: string,
): SourceObservation {
  const amountLabel = order.totalAmount !== null
    ? `${order.totalAmount}${order.currency ? ` ${order.currency}` : ''}`
    : 'UNKNOWN';
  return {
    schemaVersion: 1,
    provider: 'pancake',
    route: connection.route,
    accountId: order.shopId,
    synthetic: executionMode !== 'live',
    sourceAuthority: executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture',
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
    receiptId: deterministicPosOrderReceiptId(order.shopId, order.orderId, order.status, order.updatedAt),
    native: {
      system: 'pancake',
      pageId: order.shopId,
      conversationId: order.conversationId ?? `pos-order:${order.orderId}`,
      messageId: `pos-order:${order.orderId}`,
      eventId: order.updatedAt,
      revision: order.status,
    },
    observedAt,
    occurredAt: order.updatedAt,
    lifecycle: 'upsert-observed',
    displayName: order.customerName,
    rawPayload: {
      utterance: `POS order ${order.orderId} (${order.status}, amount=${amountLabel}, revenueStatus=${PANCAKE_POS_ORDER_REVENUE_STATUS})`,
      speaker: 'unknown',
      original: {
        connector: connectorId,
        objectType: 'pancake_pos_order',
        executionMode,
        shopId: order.shopId,
        orderId: order.orderId,
        orderStatus: order.status,
        totalAmount: order.totalAmount,
        currency: order.currency,
        customerId: order.customerId,
        conversationId: order.conversationId,
        updatedAt: order.updatedAt,
        revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS,
        verifiedRevenueMutated: false,
      },
    },
  };
}

export class PancakePosDestinationBridge {
  constructor(
    private readonly receiptSink: PancakePosReceiptSinkPort | null = null,
    private readonly checkpoints: ConnectorCheckpointStorePort | null = null,
  ) {}

  async readCheckpointWatermark(
    workspaceId: string,
    connectionId: string,
    connectorId: string,
    shopId: string,
  ): Promise<string | null> {
    if (!this.checkpoints) return null;
    const cp = await this.checkpoints.getCheckpoint({
      workspaceId,
      connectionId,
      connectorId,
      resourceScope: shopId,
    });
    return cp?.cursorWatermark ?? null;
  }

  async persistOrderBatch(ctx: PancakePosBridgePersistInput): Promise<PancakePosBridgePersistResult> {
    const ordersFetched = ctx.orders.length;
    const recordsFetched = ordersFetched + ctx.customersCount;

    if (!this.receiptSink) {
      return {
        ordersFetched,
        ordersNormalized: 0,
        customersCount: ctx.customersCount,
        recordsFetched,
        recordsPersisted: 0,
        newlyAdmitted: 0,
        duplicates: 0,
        failedRecords: 0,
        revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS,
        verifiedRevenueMutated: false,
        syncOutcome: classifyConnectorSyncOutcome({
          state: 'COMPLETED',
          destinationConfigured: false,
          recordsFetched,
          recordsPersisted: 0,
          newlyAdmitted: 0,
        }),
        cursorWatermark: null,
        checkpointAdvanced: false,
        destinationConfigured: false,
        receipts: [],
      };
    }

    if (ordersFetched === 0) {
      const prior = await this.readCheckpointWatermark(ctx.actor.workspaceId, ctx.connection.id, ctx.connectorId, ctx.shopId);
      return {
        ordersFetched: 0,
        ordersNormalized: 0,
        customersCount: ctx.customersCount,
        recordsFetched,
        recordsPersisted: 0,
        newlyAdmitted: 0,
        duplicates: 0,
        failedRecords: 0,
        revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS,
        verifiedRevenueMutated: false,
        syncOutcome: ctx.customersCount > 0 ? 'fetch_only' : 'empty_provider_result',
        cursorWatermark: prior,
        checkpointAdvanced: false,
        destinationConfigured: true,
        receipts: [],
      };
    }

    const normalizedOrders = ctx.orders
      .map((item) => normalizePancakePosOrder(item, ctx.shopId))
      .filter((item): item is PancakePosOrderObservation => item !== null);

    const malformedCount = ordersFetched - normalizedOrders.length;
    const receipts: SourceReceipt[] = [];
    let newlyAdmitted = 0;
    let duplicates = 0;
    let failedRecords = malformedCount;
    let maxUpdatedAt: string | null = null;

    for (const order of normalizedOrders) {
      const observation = toOrderContextSourceObservation(
        order,
        ctx.connection,
        ctx.connectorId,
        ctx.executionMode,
        ctx.syncedAt,
      );
      try {
        const receipt = await this.receiptSink.intake(ctx.actor, ctx.connection.id, observation, {
          claimResponsibility: false,
        });
        receipts.push(receipt);
        if (receipt.disposition === 'receipt_duplicate') {
          duplicates += 1;
        } else {
          newlyAdmitted += 1;
        }
        if (order.updatedAt && (maxUpdatedAt === null || order.updatedAt > maxUpdatedAt)) {
          maxUpdatedAt = order.updatedAt;
        }
      } catch {
        failedRecords += 1;
      }
    }

    const recordsPersisted = receipts.length;
    const syncOutcome = classifyConnectorSyncOutcome({
      state: failedRecords > 0 && recordsPersisted > 0 ? 'PARTIAL' : 'COMPLETED',
      destinationConfigured: true,
      recordsFetched: ordersFetched,
      recordsPersisted,
      newlyAdmitted,
      duplicates,
      failedRecords,
    });

    let cursorWatermark: string | null = null;
    let checkpointAdvanced = false;
    if (canAdvanceSyncCheckpoint(syncOutcome) && maxUpdatedAt !== null) {
      cursorWatermark = maxUpdatedAt;
      if (this.checkpoints) {
        await this.checkpoints.advanceCheckpoint(
          {
            workspaceId: ctx.actor.workspaceId,
            connectionId: ctx.connection.id,
            connectorId: ctx.connectorId,
            resourceScope: ctx.shopId,
          },
          {
            cursorWatermark,
            recordsPersistedDelta: newlyAdmitted,
            syncOutcome,
            updatedAt: ctx.syncedAt,
          },
        );
        checkpointAdvanced = true;
      }
    }

    return {
      ordersFetched,
      ordersNormalized: normalizedOrders.length,
      customersCount: ctx.customersCount,
      recordsFetched,
      recordsPersisted,
      newlyAdmitted,
      duplicates,
      failedRecords,
      revenueStatus: PANCAKE_POS_ORDER_REVENUE_STATUS,
      verifiedRevenueMutated: false,
      syncOutcome,
      cursorWatermark,
      checkpointAdvanced,
      destinationConfigured: true,
      receipts,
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
