import { randomUUID } from 'node:crypto';
import {
  buildAttributionDraft,
  computeOrderRevenueSummary,
  deriveOrderStatusFromCorroboratedPayments,
} from '../../domain/revenue/revenue-calculator';
import { computeItemizedTotals } from '../../domain/revenue/revenue-w1';
import { EXACT_ATTRIBUTION_MODEL_VERSION } from '../../domain/revenue/exact-attribution-contract';
import {
  ATTRIBUTION_MODEL_VERSION,
  type AttributionRecord,
  type ConvertQuoteResult,
  type CorroboratePaymentResult,
  type CrmOrderLineItem,
  type CrmPaymentEvidence,
  type CrmQuote,
  type OrderWithPaymentsAndRevenue,
  type RevenueIntelligenceReport,
} from '../../domain/revenue/revenue.types';
import {
  RevenueContinuityError,
  type CorroboratePaymentStoreInput,
  type CreateOrderStoreInput,
  type CreateQuoteStoreInput,
  type CustomerAccessInfo,
  type ListOrdersStoreQuery,
  type ListQuotesStoreQuery,
  type QuoteActionStoreInput,
  type RecordPaymentStoreInput,
  type RevenueContinuityStore,
  type RevenueIntelligenceStoreQuery,
} from '../../ports/revenue-continuity';
import type { TransactionRunner } from '../postgres/migrator';
import { resolvePilotStoreMode, type PostgresService, type SqlExecutor } from '../postgres/postgres.service';
import { InMemoryRevenueContinuityStore } from './in-memory-revenue-continuity.store';
import { assertPgOrderAssociations, type OrderAssociationReader } from './order-associations';
import { queryRevenueIntelligence } from './pg-revenue-continuity.intelligence';
import {
  ATTRIBUTION_CAUSAL_ORDER_ASC,
  ATTRIBUTION_CAUSAL_ORDER_DESC,
  appendRevenueAudit,
  assembleOrderWithRevenue,
  mapAttributionRecord,
  mapOrder,
  mapPaymentEvidence,
  type AttributionRecordRow,
  type CrmOrderRow,
  type CrmPaymentEvidenceRow,
} from './pg-revenue-continuity.mappers';
import {
  convertPgQuoteToOrder,
  createPgQuote,
  getPgCustomerAccessInfo,
  getPgQuote,
  insertPgOrderLineItems,
  listPgQuotes,
  loadPgCatalogSnapshotMap,
  loadPgOrderLineItemsMap,
  salesOrderScopeClause,
  transitionPgQuoteStatus,
} from './pg-revenue-w1';

export class PgRevenueContinuityStore implements RevenueContinuityStore {
  readonly supportsScopedOrderList = true;

  constructor(private readonly db: TransactionRunner & SqlExecutor) {}

  private async loadOrderSnapshot(
    tx: SqlExecutor,
    workspaceId: string,
    orderRow: CrmOrderRow,
  ): Promise<OrderWithPaymentsAndRevenue> {
    const order = mapOrder(orderRow);
    const [payRes, attrRes, linesMap] = await Promise.all([
      tx.query<CrmPaymentEvidenceRow>(
        'SELECT * FROM crm_payment_evidence WHERE workspace_id = $1 AND order_id = $2::uuid ORDER BY created_at ASC, id ASC',
        [workspaceId, order.id],
      ),
      tx.query<AttributionRecordRow>(
        `SELECT * FROM attribution_record WHERE workspace_id = $1 AND order_id = $2::uuid AND model_version IN ($3, $4)
          ORDER BY (model_version = $4) DESC, ${ATTRIBUTION_CAUSAL_ORDER_DESC} LIMIT 1`,
        [workspaceId, order.id, ATTRIBUTION_MODEL_VERSION, EXACT_ATTRIBUTION_MODEL_VERSION],
      ),
      loadPgOrderLineItemsMap(tx, workspaceId, [order.id]),
    ]);
    return assembleOrderWithRevenue(
      order,
      payRes.rows.map(mapPaymentEvidence),
      attrRes.rows[0] ? mapAttributionRecord(attrRes.rows[0]) : null,
      linesMap.get(order.id) ?? [],
    );
  }

  async listOrders(
    workspaceId: string,
    query: ListOrdersStoreQuery = {},
  ): Promise<readonly OrderWithPaymentsAndRevenue[]> {
    const values: unknown[] = [workspaceId];
    const where = ['o.workspace_id = $1'];
    if (query.leadId) {
      values.push(query.leadId);
      where.push(`o.lead_id = $${values.length}::uuid`);
    }
    if (query.customerId) {
      values.push(query.customerId);
      where.push(`o.customer_id = $${values.length}::uuid`);
    }
    if (query.authorizedSalesUserId) {
      values.push(query.authorizedSalesUserId);
      where.push(salesOrderScopeClause('o', `$${values.length}`));
    }
    const orderRes = await this.db.query<CrmOrderRow>(
      `SELECT o.* FROM crm_order o WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC, o.id DESC`,
      values,
    );
    const orders = orderRes.rows.map(mapOrder);
    if (orders.length === 0) return [];
    const orderIds = orders.map((o) => o.id);
    const [payRes, attrRes, linesMap] = await Promise.all([
      this.db.query<CrmPaymentEvidenceRow>(
        'SELECT * FROM crm_payment_evidence WHERE workspace_id = $1 AND order_id = ANY($2::uuid[]) ORDER BY created_at ASC, id ASC',
        [workspaceId, orderIds],
      ),
      this.db.query<AttributionRecordRow>(
        `SELECT DISTINCT ON (order_id) * FROM attribution_record
          WHERE workspace_id = $1 AND order_id = ANY($2::uuid[]) AND model_version IN ($3, $4)
          ORDER BY order_id, (model_version = $4) DESC, ${ATTRIBUTION_CAUSAL_ORDER_DESC}`,
        [workspaceId, orderIds, ATTRIBUTION_MODEL_VERSION, EXACT_ATTRIBUTION_MODEL_VERSION],
      ),
      loadPgOrderLineItemsMap(this.db, workspaceId, orderIds),
    ]);
    const paymentsByOrder = new Map<string, CrmPaymentEvidence[]>();
    for (const row of payRes.rows) {
      const mapped = mapPaymentEvidence(row);
      const list = paymentsByOrder.get(mapped.orderId) ?? [];
      list.push(mapped);
      paymentsByOrder.set(mapped.orderId, list);
    }
    const attrByOrder = new Map<string, AttributionRecord>();
    for (const row of attrRes.rows) {
      const mapped = mapAttributionRecord(row);
      attrByOrder.set(mapped.orderId, mapped);
    }
    return orders.map((order) =>
      assembleOrderWithRevenue(order, paymentsByOrder.get(order.id) ?? [], attrByOrder.get(order.id) ?? null, linesMap.get(order.id) ?? []),
    );
  }

  async getOrder(workspaceId: string, orderId: string): Promise<OrderWithPaymentsAndRevenue | null> {
    const orderRes = await this.db.query<CrmOrderRow>(
      'SELECT * FROM crm_order WHERE workspace_id = $1 AND id = $2::uuid',
      [workspaceId, orderId],
    );
    if (!orderRes.rows[0]) return null;
    return this.loadOrderSnapshot(this.db, workspaceId, orderRes.rows[0]);
  }

  async createOrder(input: CreateOrderStoreInput): Promise<OrderWithPaymentsAndRevenue> {
    return this.db.withTransaction(async (tx) => {
      if (input.idempotencyKey) {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
          `rev-order-idem:${input.workspaceId}`, input.idempotencyKey,
        ]);
        const existing = await tx.query<CrmOrderRow>(
          'SELECT * FROM crm_order WHERE workspace_id = $1 AND idempotency_key = $2',
          [input.workspaceId, input.idempotencyKey],
        );
        if (existing.rows[0]) {
          if (
            input.requestFingerprint &&
            existing.rows[0].request_fingerprint &&
            existing.rows[0].request_fingerprint !== input.requestFingerprint
          ) {
            throw new RevenueContinuityError('IDEMPOTENCY_CONFLICT', 409, 'Idempotency-Key already used with a different order payload');
          }
          return this.loadOrderSnapshot(tx, input.workspaceId, existing.rows[0]);
        }
      }

      await assertPgOrderAssociations(tx, input);

      let orderModel: 'legacy_gross' | 'itemized_w1' = 'legacy_gross';
      let subtotalMinor: number | null = null;
      let discountMinor = input.discountMinor ?? 0;
      let grossAmountMinor = input.grossAmountMinor ?? 0;
      let currency = input.currency ?? 'VND';
      let computedLines: readonly import('../../domain/revenue/revenue-w1').ComputedLineItemSnapshot[] = [];

      if (input.lines && input.lines.length > 0) {
        const catalogMap = await loadPgCatalogSnapshotMap(tx, input.workspaceId, input.lines.map((l) => l.productId));
        const computed = computeItemizedTotals({
          inputs: input.lines, catalogById: catalogMap,
          orderDiscountMinor: discountMinor, expectedCurrency: input.currency ?? null,
        });
        if (!computed.ok) {
          const status = computed.errorCode === 'PRODUCT_NOT_FOUND' ? 404 : computed.errorCode === 'PRODUCT_INACTIVE' ? 409 : 400;
          throw new RevenueContinuityError(computed.errorCode, status, computed.message);
        }
        orderModel = 'itemized_w1';
        subtotalMinor = computed.subtotalMinor;
        discountMinor = computed.discountMinor;
        grossAmountMinor = computed.totalMinor;
        currency = computed.currency;
        computedLines = computed.lines;
      }

      const id = randomUUID();
      const inserted = await tx.query<CrmOrderRow>(
        `INSERT INTO crm_order (
           id, workspace_id, lead_id, deal_id, customer_id, external_order_ref,
           source_system, order_status, order_model, subtotal_minor, discount_minor,
           gross_amount_minor, currency, quote_id, idempotency_key, request_fingerprint, notes, created_by
         ) VALUES (
           $1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6,$7,'confirmed',$8,$9,$10,$11,$12,$13::uuid,$14,$15,$16,$17
         ) RETURNING *`,
        [
          id, input.workspaceId, input.leadId, input.dealId, input.customerId, input.externalOrderRef,
          input.sourceSystem, orderModel, subtotalMinor, discountMinor,
          grossAmountMinor, currency, input.quoteId ?? null, input.idempotencyKey ?? null,
          input.requestFingerprint ?? null, input.notes, input.actorId,
        ],
      );
      const order = mapOrder(inserted.rows[0]!);
      let lineItems: readonly CrmOrderLineItem[] = [];
      if (computedLines.length > 0) {
        lineItems = await insertPgOrderLineItems(tx, input.workspaceId, order.id, computedLines);
      }
      await appendRevenueAudit(tx, {
        entityType: 'revenue-order', entityId: order.id, workspaceId: input.workspaceId, actorId: input.actorId,
        eventType: 'revenue.order.created',
        newValue: {
          orderId: order.id, leadId: order.leadId, customerId: order.customerId, dealId: order.dealId,
          orderModel: order.orderModel, lineCount: lineItems.length, sourceSystem: order.sourceSystem,
          orderStatus: order.orderStatus, grossAmountMinor: order.grossAmountMinor, currency: order.currency,
        },
      });
      return assembleOrderWithRevenue(order, [], null, lineItems);
    });
  }

  async recordPaymentEvidence(
    input: RecordPaymentStoreInput,
  ): Promise<{ readonly payment: CrmPaymentEvidence; readonly order: OrderWithPaymentsAndRevenue }> {
    return this.db.withTransaction(async (tx) => {
      const orderRes = await tx.query<CrmOrderRow>(
        'SELECT * FROM crm_order WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE',
        [input.workspaceId, input.orderId],
      );
      if (!orderRes.rows[0]) {
        throw new RevenueContinuityError('ORDER_NOT_FOUND', 404, 'Order not found');
      }
      if (input.idempotencyKey) {
        const existingPay = await tx.query<CrmPaymentEvidenceRow>(
          'SELECT * FROM crm_payment_evidence WHERE workspace_id = $1 AND idempotency_key = $2',
          [input.workspaceId, input.idempotencyKey],
        );
        if (existingPay.rows[0]) {
          if (
            existingPay.rows[0].order_id !== input.orderId ||
            (input.requestFingerprint &&
              existingPay.rows[0].request_fingerprint &&
              existingPay.rows[0].request_fingerprint !== input.requestFingerprint)
          ) {
            throw new RevenueContinuityError('IDEMPOTENCY_CONFLICT', 409, 'Idempotency-Key already used with a different payment payload');
          }
          return {
            payment: mapPaymentEvidence(existingPay.rows[0]),
            order: await this.loadOrderSnapshot(tx, input.workspaceId, orderRes.rows[0]),
          };
        }
      }
      const order = mapOrder(orderRes.rows[0]);
      if (order.orderStatus === 'cancelled') {
        throw new RevenueContinuityError('ORDER_TERMINAL', 409, 'Cannot record payment evidence on a cancelled order');
      }
      if (order.currency !== input.currency) {
        throw new RevenueContinuityError('CURRENCY_MISMATCH', 400, `Payment currency ${input.currency} does not match order currency ${order.currency}`);
      }
      const paymentId = randomUUID();
      const inserted = await tx.query<CrmPaymentEvidenceRow>(
        `INSERT INTO crm_payment_evidence (
           id, workspace_id, order_id, entry_kind, amount_minor, currency,
           payment_method, verification_status, evidence_ref, recorded_by, occurred_at,
           idempotency_key, request_fingerprint
         ) VALUES ($1::uuid,$2,$3::uuid,$4,$5,$6,$7,'claimed',$8,$9,$10::timestamptz,$11,$12)
         RETURNING *`,
        [
          paymentId, input.workspaceId, input.orderId, input.entryKind, input.amountMinor, input.currency,
          input.paymentMethod, input.evidenceRef, input.actorId, input.occurredAt,
          input.idempotencyKey ?? null, input.requestFingerprint ?? null,
        ],
      );
      const payment = mapPaymentEvidence(inserted.rows[0]!);
      await appendRevenueAudit(tx, {
        entityType: 'revenue-payment-evidence', entityId: payment.id, workspaceId: input.workspaceId, actorId: input.actorId,
        eventType: 'revenue.payment_evidence.recorded',
        newValue: {
          paymentId: payment.id, orderId: payment.orderId, entryKind: payment.entryKind,
          amountMinor: payment.amountMinor, currency: payment.currency, paymentMethod: payment.paymentMethod,
          verificationStatus: payment.verificationStatus, evidenceRef: payment.evidenceRef,
        },
      });
      return { payment, order: await this.loadOrderSnapshot(tx, input.workspaceId, orderRes.rows[0]) };
    });
  }

  async corroboratePaymentEvidence(
    input: CorroboratePaymentStoreInput,
  ): Promise<CorroboratePaymentResult> {
    return this.db.withTransaction(async (tx) => {
      const paymentRes = await tx.query<CrmPaymentEvidenceRow>(
        'SELECT * FROM crm_payment_evidence WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE',
        [input.workspaceId, input.paymentId],
      );
      if (!paymentRes.rows[0]) {
        throw new RevenueContinuityError('PAYMENT_NOT_FOUND', 404, 'Payment evidence not found');
      }
      const existingPayment = mapPaymentEvidence(paymentRes.rows[0]);
      if (existingPayment.verificationStatus !== 'claimed') {
        throw new RevenueContinuityError(
          'PAYMENT_ALREADY_FINALIZED',
          409,
          `Payment evidence is already ${existingPayment.verificationStatus}`,
        );
      }

      const orderRes = await tx.query<CrmOrderRow>(
        'SELECT * FROM crm_order WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE',
        [input.workspaceId, existingPayment.orderId],
      );
      if (!orderRes.rows[0]) {
        throw new RevenueContinuityError('ORDER_NOT_FOUND', 404, 'Order not found');
      }
      const existingOrder = mapOrder(orderRes.rows[0]);

      const updatedPaymentRes = await tx.query<CrmPaymentEvidenceRow>(
        `UPDATE crm_payment_evidence
            SET verification_status = 'corroborated',
                evidence_ref = $3,
                verified_by = $4,
                verified_at = transaction_timestamp(),
                version = version + 1
          WHERE workspace_id = $1
            AND id = $2::uuid
            AND verification_status = 'claimed'
            AND version = $5
          RETURNING *`,
        [
          input.workspaceId,
          input.paymentId,
          input.evidenceRef,
          input.actorId,
          existingPayment.version,
        ],
      );
      if (!updatedPaymentRes.rows[0]) {
        throw new RevenueContinuityError(
          'PAYMENT_ALREADY_FINALIZED',
          409,
          'Concurrent corroboration conflict on payment evidence',
        );
      }
      const payment = mapPaymentEvidence(updatedPaymentRes.rows[0]);

      const allPaymentsRes = await tx.query<CrmPaymentEvidenceRow>(
        `SELECT * FROM crm_payment_evidence
          WHERE workspace_id = $1 AND order_id = $2::uuid
          ORDER BY created_at ASC, id ASC`,
        [input.workspaceId, existingOrder.id],
      );
      const allPayments = allPaymentsRes.rows.map(mapPaymentEvidence);

      const nextStatus = deriveOrderStatusFromCorroboratedPayments(
        existingOrder.orderStatus,
        existingOrder.grossAmountMinor,
        existingOrder.currency,
        allPayments,
      );

      const updatedOrderRes = await tx.query<CrmOrderRow>(
        `UPDATE crm_order
            SET order_status = $3,
                updated_at = transaction_timestamp()
          WHERE workspace_id = $1 AND id = $2::uuid
          RETURNING *`,
        [input.workspaceId, existingOrder.id, nextStatus],
      );
      const updatedOrder = mapOrder(updatedOrderRes.rows[0]!);
      const revenueSummary = computeOrderRevenueSummary(updatedOrder, allPayments);

      let sourceChannel: string | null = null;
      if (updatedOrder.leadId) {
        const extRes = await tx.query<{ source_channel: string }>(
          'SELECT source_channel FROM crm_lead_extension WHERE workspace_id = $1 AND lead_id = $2::uuid',
          [input.workspaceId, updatedOrder.leadId],
        );
        sourceChannel = extRes.rows[0]?.source_channel ?? null;
      }

      const draft = buildAttributionDraft({
        sourceChannel,
        firstTouchChannel: sourceChannel,
        windowDays: input.windowDays,
        corroboratedRevenueMinor: revenueSummary.verifiedRevenueMinor,
        currency: updatedOrder.currency,
        directCustomerOrderWithoutLead: updatedOrder.leadId === null,
      });

      // Allocate aggregate-scoped revision_seq under crm_order FOR UPDATE lock (GR02-F-01 / I-05).
      const seqRes = await tx.query<{ next_seq: number }>(
        `SELECT (GREATEST(COALESCE(MAX(revision_seq), 0), COUNT(*)::int) + 1)::int AS next_seq
           FROM attribution_record
          WHERE workspace_id = $1 AND order_id = $2::uuid AND model_version = $3`,
        [input.workspaceId, updatedOrder.id, draft.modelVersion],
      );
      const revisionSeq = Number(seqRes.rows[0]?.next_seq ?? 1);
      const attrId = randomUUID();
      const attrRes = await tx.query<AttributionRecordRow>(
        `INSERT INTO attribution_record (
           id, workspace_id, order_id, lead_id, model_version,
           last_qualifying_channel, first_touch_channel, campaign_ref,
           window_days, corroborated_revenue_minor, currency, status, unknown_reason, revision_seq
         ) VALUES ($1::uuid,$2,$3::uuid,$4::uuid,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING *`,
        [
          attrId, input.workspaceId, updatedOrder.id, updatedOrder.leadId, draft.modelVersion,
          draft.lastQualifyingChannel, draft.firstTouchChannel, draft.campaignRef,
          draft.windowDays, draft.corroboratedRevenueMinor, draft.currency, draft.status, draft.unknownReason, revisionSeq,
        ],
      );
      const attribution = mapAttributionRecord(attrRes.rows[0]!);

      await appendRevenueAudit(tx, {
        entityType: 'revenue-payment-evidence',
        entityId: payment.id,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        eventType: 'revenue.payment_evidence.corroborated',
        previousValue: {
          verificationStatus: existingPayment.verificationStatus,
          evidenceRef: existingPayment.evidenceRef,
          version: existingPayment.version,
          orderStatus: existingOrder.orderStatus,
        },
        newValue: {
          verificationStatus: payment.verificationStatus,
          evidenceRef: payment.evidenceRef,
          verifiedBy: payment.verifiedBy,
          version: payment.version,
          orderStatus: updatedOrder.orderStatus,
          verifiedRevenueMinor: revenueSummary.verifiedRevenueMinor,
          attributionRecordId: attribution.id,
        },
        reason: input.note,
      });

      const linesMap = await loadPgOrderLineItemsMap(tx, input.workspaceId, [updatedOrder.id]);
      return Object.freeze({
        payment,
        order: assembleOrderWithRevenue(updatedOrder, allPayments, attribution, linesMap.get(updatedOrder.id) ?? []),
        attribution,
      });
    });
  }

  async listAttributionRecords(
    workspaceId: string,
    orderId: string,
  ): Promise<readonly AttributionRecord[]> {
    const res = await this.db.query<AttributionRecordRow>(
      `SELECT * FROM attribution_record
        WHERE workspace_id = $1 AND order_id = $2::uuid
        ORDER BY ${ATTRIBUTION_CAUSAL_ORDER_ASC}`,
      [workspaceId, orderId],
    );
    return res.rows.map(mapAttributionRecord);
  }

  getRevenueIntelligence(query: RevenueIntelligenceStoreQuery): Promise<RevenueIntelligenceReport> {
    return queryRevenueIntelligence(this.db, query);
  }

  getCustomerAccessInfo(workspaceId: string, customerId: string): Promise<CustomerAccessInfo | null> {
    return getPgCustomerAccessInfo(this.db, workspaceId, customerId);
  }

  listQuotes(workspaceId: string, query?: ListQuotesStoreQuery): Promise<readonly CrmQuote[]> {
    return listPgQuotes(this.db, workspaceId, query);
  }

  getQuote(workspaceId: string, quoteId: string): Promise<CrmQuote | null> {
    return getPgQuote(this.db, workspaceId, quoteId);
  }

  createQuote(input: CreateQuoteStoreInput): Promise<CrmQuote> {
    return createPgQuote(this.db, input);
  }

  issueQuote(input: QuoteActionStoreInput): Promise<CrmQuote> {
    return transitionPgQuoteStatus(this.db, input, 'issued');
  }

  acceptQuote(input: QuoteActionStoreInput): Promise<CrmQuote> {
    return transitionPgQuoteStatus(this.db, input, 'accepted');
  }

  convertQuoteToOrder(input: QuoteActionStoreInput): Promise<ConvertQuoteResult> {
    return convertPgQuoteToOrder(this.db, input, async (tx, wsId, orderId) => {
      const res = await tx.query<CrmOrderRow>(
        'SELECT * FROM crm_order WHERE workspace_id = $1 AND id = $2::uuid',
        [wsId, orderId],
      );
      if (!res.rows[0]) throw new RevenueContinuityError('ORDER_NOT_FOUND', 404, 'Converted order not found');
      return this.loadOrderSnapshot(tx, wsId, res.rows[0]);
    });
  }
}

function requiresDurableRevenueStore(
  env: NodeJS.ProcessEnv,
): { readonly required: boolean; readonly label: string } {
  const deployment = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local')
    .trim()
    .toLowerCase();
  const durableDeployment = ['pilot', 'staging', 'stage', 'production', 'prod'].includes(deployment);
  return { required: durableDeployment, label: deployment || 'unknown' };
}

/** Fail-closed factory: PostgreSQL in durable modes; InMemory only in local/test/sandbox. */
export function createRevenueContinuityStore(
  db: PostgresService,
  env: NodeJS.ProcessEnv = process.env,
  crm?: OrderAssociationReader,
): RevenueContinuityStore {
  if (resolvePilotStoreMode(env) === 'postgres') {
    return new PgRevenueContinuityStore(db);
  }
  const check = requiresDurableRevenueStore(env);
  if (check.required) {
    throw new RevenueContinuityError(
      'REVENUE_STORAGE_UNAVAILABLE',
      503,
      `Durable PostgreSQL Revenue Continuity store is required in ${check.label} mode`,
    );
  }
  return new InMemoryRevenueContinuityStore(crm);
}
