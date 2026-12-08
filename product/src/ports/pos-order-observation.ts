/**
 * Typed Pancake POS Order Observation Port (§7 / ADR-008 / migration 053).
 *
 * Stores POS orders, payment observations, and refund observations strictly as
 * unverified operational CRM context — NEVER synthetic conversations/messages,
 * NEVER Leads/Attention SLA triggers, and NEVER Verified Revenue.
 */

import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export type PosOrderPaymentStatus =
  | 'UNVERIFIED_ORDER_OBSERVATION'
  | 'UNVERIFIED_PAYMENT_OBSERVATION'
  | 'UNVERIFIED_REFUND_OBSERVATION';

export const ALLOWED_POS_ORDER_PAYMENT_STATUSES: ReadonlySet<PosOrderPaymentStatus> = new Set([
  'UNVERIFIED_ORDER_OBSERVATION',
  'UNVERIFIED_PAYMENT_OBSERVATION',
  'UNVERIFIED_REFUND_OBSERVATION',
]);

export const POS_ORDER_REVENUE_TRUTH_NOTICE =
  'ADR-008: Pancake POS order, payment, and refund observations are unverified operational context only and are NEVER Verified Revenue.' as const;

export interface PosOrderLineItem {
  readonly sku?: string | null;
  readonly productName: string;
  readonly quantity: number;
  readonly unitPriceMinor: number | null;
}

export interface PosOrderObservationInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly shopId: string;
  readonly externalOrderId: string;
  readonly orderStatus: string;
  readonly totalAmountMinor: number | null;
  readonly currency: string | null;
  readonly paymentStatus: PosOrderPaymentStatus;
  readonly refundAmountMinor: number | null;
  readonly customerName: string;
  readonly externalCustomerId: string | null;
  readonly matchedCustomerId?: string | null;
  readonly lineItems: readonly PosOrderLineItem[];
  readonly rawMetadata: Record<string, unknown>;
  readonly providerUpdatedAt: string | null;
  readonly observedAt?: string;
}

export interface PosOrderObservationRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly shopId: string;
  readonly externalOrderId: string;
  readonly orderStatus: string;
  readonly totalAmountMinor: number | null;
  readonly currency: string | null;
  readonly paymentStatus: PosOrderPaymentStatus;
  readonly refundAmountMinor: number | null;
  readonly customerName: string;
  readonly externalCustomerId: string | null;
  readonly matchedCustomerId: string | null;
  readonly lineItems: readonly PosOrderLineItem[];
  readonly rawMetadata: Record<string, unknown>;
  readonly verifiedRevenueMutated: false;
  readonly providerUpdatedAt: string | null;
  readonly observedAt: string;
  readonly updatedAt: string;
}

export interface UpsertPosOrderObservationResult {
  readonly record: PosOrderObservationRecord;
  readonly disposition: 'inserted' | 'updated' | 'duplicate';
}

export interface ListPosOrderObservationsOptions {
  readonly shopId?: string;
  readonly matchedCustomerId?: string;
  readonly externalCustomerId?: string;
  readonly paymentStatus?: PosOrderPaymentStatus;
  readonly limit?: number;
}

export interface PosOrderObservationStorePort {
  upsertOrder(input: PosOrderObservationInput): Promise<UpsertPosOrderObservationResult>;
  listOrders(
    workspaceId: string,
    options?: ListPosOrderObservationsOptions,
  ): Promise<readonly PosOrderObservationRecord[]>;
  getOrder(workspaceId: string, id: string): Promise<PosOrderObservationRecord | null>;
}

const orderKey = (workspaceId: string, connectionId: string, shopId: string, externalOrderId: string): string =>
  `${workspaceId}\0${connectionId}\0${shopId}\0${externalOrderId}`;

function isSameOrderPayload(existing: PosOrderObservationRecord, input: PosOrderObservationInput): boolean {
  return (
    existing.orderStatus === input.orderStatus &&
    existing.totalAmountMinor === input.totalAmountMinor &&
    existing.currency === input.currency &&
    existing.paymentStatus === input.paymentStatus &&
    existing.refundAmountMinor === input.refundAmountMinor &&
    existing.customerName === input.customerName &&
    existing.externalCustomerId === input.externalCustomerId &&
    existing.matchedCustomerId === (input.matchedCustomerId ?? null) &&
    existing.providerUpdatedAt === input.providerUpdatedAt &&
    isDeepStrictEqual(existing.lineItems, input.lineItems)
  );
}

/**
 * In-memory PosOrderObservationStorePort for unit tests and non-durable dev/test setups.
 */
export class InMemoryPosOrderObservationStore implements PosOrderObservationStorePort {
  private readonly byKey = new Map<string, PosOrderObservationRecord>();
  private readonly byId = new Map<string, PosOrderObservationRecord>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  async upsertOrder(input: PosOrderObservationInput): Promise<UpsertPosOrderObservationResult> {
    const key = orderKey(input.workspaceId, input.connectionId, input.shopId, input.externalOrderId);
    const existing = this.byKey.get(key);
    const nowIso = input.observedAt ?? this.now().toISOString();

    if (existing) {
      if (isSameOrderPayload(existing, input)) {
        return { record: existing, disposition: 'duplicate' };
      }
      const updated: PosOrderObservationRecord = Object.freeze({
        ...existing,
        orderStatus: input.orderStatus,
        totalAmountMinor: input.totalAmountMinor,
        currency: input.currency,
        paymentStatus: input.paymentStatus,
        refundAmountMinor: input.refundAmountMinor,
        customerName: input.customerName,
        externalCustomerId: input.externalCustomerId,
        matchedCustomerId: input.matchedCustomerId ?? existing.matchedCustomerId,
        lineItems: Object.freeze(input.lineItems.map((item) => Object.freeze({ ...item }))),
        rawMetadata: Object.freeze({ ...input.rawMetadata }),
        verifiedRevenueMutated: false,
        providerUpdatedAt: input.providerUpdatedAt,
        updatedAt: nowIso,
      });
      this.byKey.set(key, updated);
      this.byId.set(updated.id, updated);
      return { record: updated, disposition: 'updated' };
    }

    const created: PosOrderObservationRecord = Object.freeze({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      connectionId: input.connectionId,
      shopId: input.shopId,
      externalOrderId: input.externalOrderId,
      orderStatus: input.orderStatus,
      totalAmountMinor: input.totalAmountMinor,
      currency: input.currency,
      paymentStatus: input.paymentStatus,
      refundAmountMinor: input.refundAmountMinor,
      customerName: input.customerName,
      externalCustomerId: input.externalCustomerId,
      matchedCustomerId: input.matchedCustomerId ?? null,
      lineItems: Object.freeze(input.lineItems.map((item) => Object.freeze({ ...item }))),
      rawMetadata: Object.freeze({ ...input.rawMetadata }),
      verifiedRevenueMutated: false,
      providerUpdatedAt: input.providerUpdatedAt,
      observedAt: nowIso,
      updatedAt: nowIso,
    });
    this.byKey.set(key, created);
    this.byId.set(created.id, created);
    return { record: created, disposition: 'inserted' };
  }

  async listOrders(
    workspaceId: string,
    options: ListPosOrderObservationsOptions = {},
  ): Promise<readonly PosOrderObservationRecord[]> {
    const limit = Math.max(1, Math.min(200, Math.trunc(options.limit ?? 50)));
    const matching = [...this.byKey.values()]
      .filter((row) => {
        if (row.workspaceId !== workspaceId) return false;
        if (options.shopId && row.shopId !== options.shopId) return false;
        if (options.matchedCustomerId && row.matchedCustomerId !== options.matchedCustomerId) return false;
        if (options.externalCustomerId && row.externalCustomerId !== options.externalCustomerId) return false;
        if (options.paymentStatus && row.paymentStatus !== options.paymentStatus) return false;
        return true;
      })
      .sort((a, b) => {
        const aProv = a.providerUpdatedAt ? Date.parse(a.providerUpdatedAt) : -1;
        const bProv = b.providerUpdatedAt ? Date.parse(b.providerUpdatedAt) : -1;
        if (bProv !== aProv) return bProv - aProv;
        return Date.parse(b.observedAt) - Date.parse(a.observedAt);
      });
    return matching.slice(0, limit);
  }

  async getOrder(workspaceId: string, id: string): Promise<PosOrderObservationRecord | null> {
    const found = this.byId.get(id);
    return found && found.workspaceId === workspaceId ? found : null;
  }
}

export const POS_ORDER_OBSERVATION_STORE = Symbol('POS_ORDER_OBSERVATION_STORE');
