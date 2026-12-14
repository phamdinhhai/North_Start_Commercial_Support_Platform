import { randomUUID } from 'node:crypto';
import {
  buildAttributionDraft,
  computeOrderRevenueSummary,
  deriveOrderStatusFromCorroboratedPayments,
} from '../../domain/revenue/revenue-calculator';
import {
  ATTRIBUTION_MODEL_VERSION,
  type AttributionRecord,
  type CorroboratePaymentResult,
  type CrmPaymentEvidence,
  type OrderWithPaymentsAndRevenue,
  type RevenueIntelligenceReport,
} from '../../domain/revenue/revenue.types';
import {
  RevenueContinuityError,
  type CorroboratePaymentStoreInput,
  type CreateOrderStoreInput,
  type ListOrdersStoreQuery,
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

/**
 * Durable PostgreSQL RevenueContinuityStore (Migration 049).
 *
 * Enforces:
 * - Parameterized SQL ($1..$N) with strict workspace isolation
 * - Append-only payment evidence & version-guarded corroboration + atomic audit_record (I-05)
 * - Append-only ADR-008 attribution records emitted on every corroboration
 * - Honest verified revenue: only corroborated payments minus corroborated refunds (I-08)
 */
export class PgRevenueContinuityStore implements RevenueContinuityStore {
  constructor(private readonly db: TransactionRunner & SqlExecutor) {}

  async listOrders(
    workspaceId: string,
    query: ListOrdersStoreQuery = {},
  ): Promise<readonly OrderWithPaymentsAndRevenue[]> {
    const orderRes = query.leadId
      ? await this.db.query<CrmOrderRow>(
          `SELECT * FROM crm_order
            WHERE workspace_id = $1 AND lead_id = $2::uuid
            ORDER BY created_at DESC, id DESC`,
          [workspaceId, query.leadId],
        )
      : await this.db.query<CrmOrderRow>(
          `SELECT * FROM crm_order
            WHERE workspace_id = $1
            ORDER BY created_at DESC, id DESC`,
          [workspaceId],
        );

    const orders = orderRes.rows.map(mapOrder);
    if (orders.length === 0) return [];
    const orderIds = orders.map((o) => o.id);

    const [payRes, attrRes] = await Promise.all([
      this.db.query<CrmPaymentEvidenceRow>(
        `SELECT * FROM crm_payment_evidence
          WHERE workspace_id = $1 AND order_id = ANY($2::uuid[])
          ORDER BY created_at ASC, id ASC`,
        [workspaceId, orderIds],
      ),
      this.db.query<AttributionRecordRow>(
        `SELECT DISTINCT ON (order_id) *
           FROM attribution_record
          WHERE workspace_id = $1 AND order_id = ANY($2::uuid[])
            AND model_version = $3
          ORDER BY order_id, ${ATTRIBUTION_CAUSAL_ORDER_DESC}`,
        [workspaceId, orderIds, ATTRIBUTION_MODEL_VERSION],
      ),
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
      assembleOrderWithRevenue(
        order,
        paymentsByOrder.get(order.id) ?? [],
        attrByOrder.get(order.id) ?? null,
      ),
    );
  }

  async getOrder(
    workspaceId: string,
    orderId: string,
  ): Promise<OrderWithPaymentsAndRevenue | null> {
    const orderRes = await this.db.query<CrmOrderRow>(
      'SELECT * FROM crm_order WHERE workspace_id = $1 AND id = $2::uuid',
      [workspaceId, orderId],
    );
    if (!orderRes.rows[0]) return null;
    const order = mapOrder(orderRes.rows[0]);

    const [payRes, attrRes] = await Promise.all([
      this.db.query<CrmPaymentEvidenceRow>(
        `SELECT * FROM crm_payment_evidence
          WHERE workspace_id = $1 AND order_id = $2::uuid
          ORDER BY created_at ASC, id ASC`,
        [workspaceId, orderId],
      ),
      this.db.query<AttributionRecordRow>(
        `SELECT * FROM attribution_record
          WHERE workspace_id = $1 AND order_id = $2::uuid
            AND model_version = $3
          ORDER BY ${ATTRIBUTION_CAUSAL_ORDER_DESC}
          LIMIT 1`,
        [workspaceId, orderId, ATTRIBUTION_MODEL_VERSION],
      ),
    ]);

    return assembleOrderWithRevenue(
      order,
      payRes.rows.map(mapPaymentEvidence),
      attrRes.rows[0] ? mapAttributionRecord(attrRes.rows[0]) : null,
    );
  }

  async createOrder(input: CreateOrderStoreInput): Promise<OrderWithPaymentsAndRevenue> {
    return this.db.withTransaction(async (tx) => {
      await assertPgOrderAssociations(tx, input);
      const id = randomUUID();
      const inserted = await tx.query<CrmOrderRow>(
        `INSERT INTO crm_order (
           id, workspace_id, lead_id, deal_id, customer_id, external_order_ref,
           source_system, order_status, gross_amount_minor, currency, notes, created_by
         ) VALUES (
           $1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6,
           $7, 'confirmed', $8, $9, $10, $11
         )
         RETURNING *`,
        [
          id,
          input.workspaceId,
          input.leadId,
          input.dealId,
          input.customerId,
          input.externalOrderRef,
          input.sourceSystem,
          input.grossAmountMinor,
          input.currency,
          input.notes,
          input.actorId,
        ],
      );

      const order = mapOrder(inserted.rows[0]!);
      await appendRevenueAudit(tx, {
        entityType: 'revenue-order',
        entityId: order.id,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        eventType: 'revenue.order.created',
        newValue: {
          orderId: order.id,
          leadId: order.leadId,
          dealId: order.dealId,
          sourceSystem: order.sourceSystem,
          orderStatus: order.orderStatus,
          grossAmountMinor: order.grossAmountMinor,
          currency: order.currency,
        },
      });

      return assembleOrderWithRevenue(order, [], null);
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
      const order = mapOrder(orderRes.rows[0]);
      if (order.currency !== input.currency) {
        throw new RevenueContinuityError(
          'CURRENCY_MISMATCH',
          400,
          `Payment currency ${input.currency} does not match order currency ${order.currency}`,
        );
      }

      const paymentId = randomUUID();
      const inserted = await tx.query<CrmPaymentEvidenceRow>(
        `INSERT INTO crm_payment_evidence (
           id, workspace_id, order_id, entry_kind, amount_minor, currency,
           payment_method, verification_status, evidence_ref, recorded_by, occurred_at
         ) VALUES (
           $1::uuid, $2, $3::uuid, $4, $5, $6,
           $7, 'claimed', $8, $9, $10::timestamptz
         )
         RETURNING *`,
        [
          paymentId,
          input.workspaceId,
          input.orderId,
          input.entryKind,
          input.amountMinor,
          input.currency,
          input.paymentMethod,
          input.evidenceRef,
          input.actorId,
          input.occurredAt,
        ],
      );
      const payment = mapPaymentEvidence(inserted.rows[0]!);

      await appendRevenueAudit(tx, {
        entityType: 'revenue-payment-evidence',
        entityId: payment.id,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        eventType: 'revenue.payment_evidence.recorded',
        newValue: {
          paymentId: payment.id,
          orderId: payment.orderId,
          entryKind: payment.entryKind,
          amountMinor: payment.amountMinor,
          currency: payment.currency,
          paymentMethod: payment.paymentMethod,
          verificationStatus: payment.verificationStatus,
          evidenceRef: payment.evidenceRef,
        },
      });

      const [payRes, attrRes] = await Promise.all([
        tx.query<CrmPaymentEvidenceRow>(
          `SELECT * FROM crm_payment_evidence
            WHERE workspace_id = $1 AND order_id = $2::uuid
            ORDER BY created_at ASC, id ASC`,
          [input.workspaceId, input.orderId],
        ),
        tx.query<AttributionRecordRow>(
          `SELECT * FROM attribution_record
            WHERE workspace_id = $1 AND order_id = $2::uuid
              AND model_version = $3
            ORDER BY ${ATTRIBUTION_CAUSAL_ORDER_DESC}
            LIMIT 1`,
          [input.workspaceId, input.orderId, ATTRIBUTION_MODEL_VERSION],
        ),
      ]);

      return {
        payment,
        order: assembleOrderWithRevenue(
          order,
          payRes.rows.map(mapPaymentEvidence),
          attrRes.rows[0] ? mapAttributionRecord(attrRes.rows[0]) : null,
        ),
      };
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

      // Resolve channel from crm_lead_extension.source_channel (falling back to 'unknown')
      const extRes = await tx.query<{ source_channel: string }>(
        `SELECT source_channel FROM crm_lead_extension
          WHERE workspace_id = $1 AND lead_id = $2::uuid`,
        [input.workspaceId, updatedOrder.leadId],
      );
      const sourceChannel = extRes.rows[0]?.source_channel ?? null;

      const draft = buildAttributionDraft({
        sourceChannel,
        firstTouchChannel: sourceChannel,
        windowDays: input.windowDays,
        corroboratedRevenueMinor: revenueSummary.verifiedRevenueMinor,
        currency: updatedOrder.currency,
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

      return Object.freeze({
        payment,
        order: assembleOrderWithRevenue(updatedOrder, allPayments, attribution),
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
