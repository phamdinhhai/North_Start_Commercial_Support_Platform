import { randomUUID } from 'node:crypto';
import {
  computeItemizedTotals,
  type CatalogProductSnapshotSource,
  type ComputedLineItemSnapshot,
} from '../../domain/revenue/revenue-w1';
import type {
  ConvertQuoteResult,
  CrmOrderLineItem,
  CrmQuote,
  CrmQuoteLineItem,
  OrderWithPaymentsAndRevenue,
} from '../../domain/revenue/revenue.types';
import {
  RevenueContinuityError,
  type CreateQuoteStoreInput,
  type CustomerAccessInfo,
  type ListQuotesStoreQuery,
  type QuoteActionStoreInput,
} from '../../ports/revenue-continuity';
import { SALES_LEAD_ACCESS_EXISTS } from '../crm/pg-native-crm-customers';
import type { TransactionRunner } from '../postgres/migrator';
import type { SqlExecutor } from '../postgres/postgres.service';
import { assertPgOrderAssociations } from './order-associations';
import {
  appendRevenueAudit,
  assembleOrderWithRevenue,
  mapOrder,
  mapOrderLineItem,
  mapQuote,
  mapQuoteLineItem,
  type CrmOrderLineItemRow,
  type CrmOrderRow,
  type CrmQuoteLineItemRow,
  type CrmQuoteRow,
} from './pg-revenue-continuity.mappers';

export function salesOrderScopeClause(orderAlias: string, actorParam: string): string {
  return `(
    (${orderAlias}.lead_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM lead ld
       WHERE ld.workspace_id = ${orderAlias}.workspace_id
         AND ld.id = ${orderAlias}.lead_id
         AND ${SALES_LEAD_ACCESS_EXISTS('ld', `${orderAlias}.workspace_id`, actorParam)}
    ))
    OR (${orderAlias}.lead_id IS NULL AND (
      ${orderAlias}.created_by = ${actorParam}
      OR (${orderAlias}.customer_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM crm_customer c
         WHERE c.workspace_id = ${orderAlias}.workspace_id AND c.id = ${orderAlias}.customer_id
           AND (
             c.created_by = ${actorParam}
             OR EXISTS (
               SELECT 1
                 FROM (
                   SELECT DISTINCT ON (l2.lead_id) l2.lead_id, l2.action
                     FROM crm_customer_lead_link l2
                    WHERE l2.workspace_id = c.workspace_id AND l2.customer_id = c.id
                    ORDER BY l2.lead_id, l2.recorded_at DESC, l2.id DESC
                 ) al
                 JOIN lead ld ON ld.workspace_id = c.workspace_id AND ld.id = al.lead_id
                WHERE al.action = 'link' AND ${SALES_LEAD_ACCESS_EXISTS('ld', 'c.workspace_id', actorParam)}
             )
             OR EXISTS (
               SELECT 1 FROM crm_deal d
                 JOIN lead ld ON ld.workspace_id = d.workspace_id AND ld.id = d.lead_id
                WHERE d.workspace_id = c.workspace_id AND d.customer_id = c.id
                  AND ${SALES_LEAD_ACCESS_EXISTS('ld', 'd.workspace_id', actorParam)}
             )
           )
      ))
    ))
  )`;
}

export async function loadPgCatalogSnapshotMap(
  tx: SqlExecutor,
  workspaceId: string,
  productIds: readonly string[],
): Promise<Map<string, CatalogProductSnapshotSource>> {
  const uniqueIds = [...new Set(productIds)];
  if (uniqueIds.length === 0) return new Map();
  const res = await tx.query<{
    id: string;
    code: string;
    name: string;
    duration_label: string | null;
    price_minor: string | number;
    currency: string;
    active: boolean;
    latest_rev_id: string | null;
  }>(
    `SELECT p.id, p.code, p.name, p.duration_label, p.price_minor, p.currency, p.active,
            rev.id AS latest_rev_id
       FROM crm_product_catalog p
       LEFT JOIN LATERAL (
         SELECT r.id
           FROM crm_product_price_revision r
          WHERE r.workspace_id = p.workspace_id AND r.product_id = p.id
          ORDER BY (r.revision_no IS NULL) ASC, r.revision_no DESC NULLS LAST, r.effective_from DESC, r.id DESC
          LIMIT 1
       ) rev ON true
      WHERE p.workspace_id = $1 AND p.id = ANY($2::uuid[])`,
    [workspaceId, uniqueIds],
  );
  const map = new Map<string, CatalogProductSnapshotSource>();
  for (const row of res.rows) {
    map.set(row.id, {
      id: row.id,
      code: row.code,
      name: row.name,
      durationLabel: row.duration_label,
      priceMinor: Number(row.price_minor),
      currency: row.currency,
      active: Boolean(row.active),
      latestPriceRevisionId: row.latest_rev_id ?? null,
    });
  }
  return map;
}

export async function loadPgOrderLineItemsMap(
  db: SqlExecutor,
  workspaceId: string,
  orderIds: readonly string[],
): Promise<Map<string, CrmOrderLineItem[]>> {
  const map = new Map<string, CrmOrderLineItem[]>();
  if (orderIds.length === 0) return map;
  const res = await db.query<CrmOrderLineItemRow>(
    `SELECT * FROM crm_order_line_item
      WHERE workspace_id = $1 AND order_id = ANY($2::uuid[])
      ORDER BY order_id, line_index ASC`,
    [workspaceId, orderIds],
  );
  for (const row of res.rows) {
    const mapped = mapOrderLineItem(row);
    const list = map.get(mapped.orderId) ?? [];
    list.push(mapped);
    map.set(mapped.orderId, list);
  }
  return map;
}

export async function insertPgOrderLineItems(
  tx: SqlExecutor,
  workspaceId: string,
  orderId: string,
  lines: readonly ComputedLineItemSnapshot[],
): Promise<readonly CrmOrderLineItem[]> {
  const inserted: CrmOrderLineItem[] = [];
  for (const line of lines) {
    const res = await tx.query<CrmOrderLineItemRow>(
      `INSERT INTO crm_order_line_item (
         id, workspace_id, order_id, line_index, product_id, price_revision_id,
         product_code_snapshot, product_name_snapshot, description_snapshot, unit_label_snapshot,
         quantity, unit_price_minor, discount_minor, line_total_minor, currency
       ) VALUES ($1::uuid,$2,$3::uuid,$4,$5::uuid,$6::uuid,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING *`,
      [
        randomUUID(), workspaceId, orderId, line.lineIndex, line.productId, line.priceRevisionId,
        line.productCodeSnapshot, line.productNameSnapshot, line.descriptionSnapshot, line.unitLabelSnapshot,
        line.quantity, line.unitPriceMinor, line.discountMinor, line.lineTotalMinor, line.currency,
      ],
    );
    inserted.push(mapOrderLineItem(res.rows[0]!));
  }
  return Object.freeze(inserted);
}

export async function getPgCustomerAccessInfo(
  db: SqlExecutor,
  workspaceId: string,
  customerId: string,
): Promise<CustomerAccessInfo | null> {
  const custRes = await db.query<{ id: string; created_by: string }>(
    'SELECT id, created_by FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid',
    [workspaceId, customerId],
  );
  if (!custRes.rows[0]) return null;
  const [linkRes, dealRes] = await Promise.all([
    db.query<{ lead_id: string }>(
      `SELECT lead_id FROM (
         SELECT DISTINCT ON (lead_id) lead_id, action
           FROM crm_customer_lead_link
          WHERE workspace_id = $1 AND customer_id = $2::uuid
          ORDER BY lead_id, recorded_at DESC, id DESC
       ) latest WHERE action = 'link'`,
      [workspaceId, customerId],
    ),
    db.query<{ lead_id: string }>(
      'SELECT DISTINCT lead_id FROM crm_deal WHERE workspace_id = $1 AND customer_id = $2::uuid',
      [workspaceId, customerId],
    ),
  ]);
  return Object.freeze({
    customerId: custRes.rows[0].id,
    createdBy: custRes.rows[0].created_by,
    linkedLeadIds: Object.freeze(linkRes.rows.map((r) => r.lead_id)),
    dealLeadIds: Object.freeze(dealRes.rows.map((r) => r.lead_id)),
  });
}

async function loadQuoteLinesMap(
  db: SqlExecutor,
  workspaceId: string,
  quoteIds: readonly string[],
): Promise<Map<string, CrmQuoteLineItem[]>> {
  const map = new Map<string, CrmQuoteLineItem[]>();
  if (quoteIds.length === 0) return map;
  const res = await db.query<CrmQuoteLineItemRow>(
    `SELECT * FROM crm_quote_line_item
      WHERE workspace_id = $1 AND quote_id = ANY($2::uuid[])
      ORDER BY quote_id, line_index ASC`,
    [workspaceId, quoteIds],
  );
  for (const row of res.rows) {
    const mapped = mapQuoteLineItem(row);
    const list = map.get(mapped.quoteId) ?? [];
    list.push(mapped);
    map.set(mapped.quoteId, list);
  }
  return map;
}

export async function listPgQuotes(
  db: SqlExecutor,
  workspaceId: string,
  query: ListQuotesStoreQuery = {},
): Promise<readonly CrmQuote[]> {
  const values: unknown[] = [workspaceId];
  const where = ['q.workspace_id = $1'];
  if (query.customerId) {
    values.push(query.customerId);
    where.push(`q.customer_id = $${values.length}::uuid`);
  }
  if (query.leadId) {
    values.push(query.leadId);
    where.push(`q.lead_id = $${values.length}::uuid`);
  }
  if (query.authorizedSalesUserId) {
    values.push(query.authorizedSalesUserId);
    where.push(salesOrderScopeClause('q', `$${values.length}`));
  }
  const res = await db.query<CrmQuoteRow>(
    `SELECT q.* FROM crm_quote q WHERE ${where.join(' AND ')} ORDER BY q.created_at DESC, q.id DESC`,
    values,
  );
  if (res.rows.length === 0) return [];
  const linesMap = await loadQuoteLinesMap(db, workspaceId, res.rows.map((r) => r.id));
  return res.rows.map((r) => mapQuote(r, linesMap.get(r.id) ?? []));
}

export async function getPgQuote(db: SqlExecutor, workspaceId: string, quoteId: string): Promise<CrmQuote | null> {
  const res = await db.query<CrmQuoteRow>(
    'SELECT * FROM crm_quote WHERE workspace_id = $1 AND id = $2::uuid',
    [workspaceId, quoteId],
  );
  if (!res.rows[0]) return null;
  const linesMap = await loadQuoteLinesMap(db, workspaceId, [quoteId]);
  return mapQuote(res.rows[0], linesMap.get(quoteId) ?? []);
}

export async function createPgQuote(
  db: TransactionRunner & SqlExecutor,
  input: CreateQuoteStoreInput,
): Promise<CrmQuote> {
  return db.withTransaction(async (tx) => {
    let customerId = input.customerId;
    let leadId = input.leadId;
    let dealId = input.dealId;
    let quoteNumber = input.quoteNumber;
    let versionNo = 1;

    if (input.parentQuoteId) {
      const parentRes = await tx.query<CrmQuoteRow>(
        'SELECT * FROM crm_quote WHERE workspace_id = $1 AND id = $2::uuid',
        [input.workspaceId, input.parentQuoteId],
      );
      const parent = parentRes.rows[0];
      if (!parent) throw new RevenueContinuityError('QUOTE_NOT_FOUND', 404, 'Parent quote not found');
      // Serialize all revisions in this quote family under one aggregate advisory lock (W1-3)
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
        `rev-quote-family:${input.workspaceId}`,
        parent.quote_number,
      ]);
      const lockedParentRes = await tx.query<CrmQuoteRow>(
        'SELECT * FROM crm_quote WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE',
        [input.workspaceId, input.parentQuoteId],
      );
      const lockedParent = lockedParentRes.rows[0]!;
      if (lockedParent.status === 'converted' || lockedParent.status === 'cancelled') {
        throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, `Cannot revise quote in status ${lockedParent.status}`);
      }
      customerId = customerId ?? lockedParent.customer_id;
      leadId = leadId ?? lockedParent.lead_id;
      dealId = dealId ?? lockedParent.deal_id;
      quoteNumber = lockedParent.quote_number;
      const maxRes = await tx.query<{ max_ver: number }>(
        'SELECT COALESCE(MAX(version_no), 0)::int AS max_ver FROM crm_quote WHERE workspace_id = $1 AND quote_number = $2',
        [input.workspaceId, quoteNumber],
      );
      versionNo = Number(maxRes.rows[0]?.max_ver ?? lockedParent.version_no) + 1;
      await tx.query(
        `UPDATE crm_quote SET status = 'superseded', updated_at = transaction_timestamp()
          WHERE workspace_id = $1 AND quote_number = $2 AND status IN ('draft', 'issued', 'accepted')`,
        [input.workspaceId, quoteNumber],
      );
    }

    if (!customerId) {
      throw new RevenueContinuityError('INPUT_INVALID', 400, 'customerId is required for a quote');
    }
    await assertPgOrderAssociations(tx, { workspaceId: input.workspaceId, leadId, dealId, customerId });

    const catalogMap = await loadPgCatalogSnapshotMap(tx, input.workspaceId, input.lines.map((l) => l.productId));
    const computed = computeItemizedTotals({
      inputs: input.lines, catalogById: catalogMap,
      orderDiscountMinor: input.discountMinor, expectedCurrency: input.currency,
    });
    if (!computed.ok) {
      const status = computed.errorCode === 'PRODUCT_NOT_FOUND' ? 404 : computed.errorCode === 'PRODUCT_INACTIVE' ? 409 : 400;
      throw new RevenueContinuityError(computed.errorCode, status, computed.message);
    }

    const id = randomUUID();
    const finalNumber = quoteNumber ?? `Q-${id.slice(0, 8).toUpperCase()}`;
    const qRes = await tx.query<CrmQuoteRow>(
      `INSERT INTO crm_quote (
         id, workspace_id, customer_id, lead_id, deal_id, quote_number, version_no, parent_quote_id,
         status, currency, subtotal_minor, discount_minor, total_minor, valid_until, notes, created_by
       ) VALUES ($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6,$7,$8::uuid,'draft',$9,$10,$11,$12,$13::timestamptz,$14,$15)
       RETURNING *`,
      [
        id, input.workspaceId, customerId, leadId, dealId, finalNumber, versionNo, input.parentQuoteId,
        computed.currency, computed.subtotalMinor, computed.discountMinor, computed.totalMinor,
        input.validUntil, input.notes, input.actorId,
      ],
    );
    const lines: CrmQuoteLineItem[] = [];
    for (const line of computed.lines) {
      const lRes = await tx.query<CrmQuoteLineItemRow>(
        `INSERT INTO crm_quote_line_item (
           id, workspace_id, quote_id, line_index, product_id, price_revision_id,
           product_code_snapshot, product_name_snapshot, description_snapshot, unit_label_snapshot,
           quantity, unit_price_minor, discount_minor, line_total_minor, currency
         ) VALUES ($1::uuid,$2,$3::uuid,$4,$5::uuid,$6::uuid,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING *`,
        [
          randomUUID(), input.workspaceId, id, line.lineIndex, line.productId, line.priceRevisionId,
          line.productCodeSnapshot, line.productNameSnapshot, line.descriptionSnapshot, line.unitLabelSnapshot,
          line.quantity, line.unitPriceMinor, line.discountMinor, line.lineTotalMinor, line.currency,
        ],
      );
      lines.push(mapQuoteLineItem(lRes.rows[0]!));
    }
    await appendRevenueAudit(tx, {
      entityType: 'revenue-quote', entityId: id, workspaceId: input.workspaceId, actorId: input.actorId,
      eventType: 'revenue.quote.created',
      newValue: { quoteId: id, quoteNumber: finalNumber, versionNo, totalMinor: computed.totalMinor, currency: computed.currency },
    });
    return mapQuote(qRes.rows[0]!, lines);
  });
}

export async function transitionPgQuoteStatus(
  db: TransactionRunner & SqlExecutor,
  input: QuoteActionStoreInput,
  target: 'issued' | 'accepted',
): Promise<CrmQuote> {
  return db.withTransaction(async (tx) => {
    const res = await tx.query<CrmQuoteRow>(
      'SELECT * FROM crm_quote WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE',
      [input.workspaceId, input.quoteId],
    );
    const existing = res.rows[0];
    if (!existing) throw new RevenueContinuityError('QUOTE_NOT_FOUND', 404, 'Quote not found');
    const expectedFrom = target === 'issued' ? 'draft' : 'issued';
    if (existing.status !== expectedFrom) {
      throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, `Quote must be ${expectedFrom} to transition to ${target}`);
    }
    if (existing.valid_until && new Date(existing.valid_until).getTime() <= Date.now()) {
      throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, 'Quote has expired and can no longer be progressed');
    }
    const sql = target === 'issued'
      ? `UPDATE crm_quote SET status = 'issued', issued_at = transaction_timestamp(), issued_by = $3, updated_at = transaction_timestamp()
          WHERE workspace_id = $1 AND id = $2::uuid RETURNING *`
      : `UPDATE crm_quote SET status = 'accepted', accepted_at = transaction_timestamp(), accepted_by = $3, updated_at = transaction_timestamp()
          WHERE workspace_id = $1 AND id = $2::uuid RETURNING *`;
    const updated = await tx.query<CrmQuoteRow>(sql, [input.workspaceId, input.quoteId, input.actorId]);
    await appendRevenueAudit(tx, {
      entityType: 'revenue-quote', entityId: input.quoteId, workspaceId: input.workspaceId, actorId: input.actorId,
      eventType: target === 'issued' ? 'revenue.quote.issued' : 'revenue.quote.accepted',
      previousValue: { status: existing.status }, newValue: { status: target },
    });
    const linesMap = await loadQuoteLinesMap(tx, input.workspaceId, [input.quoteId]);
    return mapQuote(updated.rows[0]!, linesMap.get(input.quoteId) ?? []);
  });
}

export async function convertPgQuoteToOrder(
  db: TransactionRunner & SqlExecutor,
  input: QuoteActionStoreInput,
  loadOrderById: (tx: SqlExecutor, workspaceId: string, orderId: string) => Promise<OrderWithPaymentsAndRevenue>,
): Promise<ConvertQuoteResult> {
  return db.withTransaction(async (tx) => {
    const res = await tx.query<CrmQuoteRow>(
      'SELECT * FROM crm_quote WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE',
      [input.workspaceId, input.quoteId],
    );
    const existing = res.rows[0];
    if (!existing) throw new RevenueContinuityError('QUOTE_NOT_FOUND', 404, 'Quote not found');
    const linesMap = await loadQuoteLinesMap(tx, input.workspaceId, [input.quoteId]);
    const quoteLines = linesMap.get(input.quoteId) ?? [];

    // Idempotent repeat conversion returns the exact original order without duplicating!
    if (existing.status === 'converted' && existing.converted_order_id) {
      const order = await loadOrderById(tx, input.workspaceId, existing.converted_order_id);
      return Object.freeze({ quote: mapQuote(existing, quoteLines), order });
    }
    // W1-3 safe default: require explicit acceptance before conversion; deny expired/superseded/cancelled/issued quotes.
    if (existing.status !== 'accepted') {
      throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, `Quote must be accepted before converting to an order (current status: ${existing.status})`);
    }
    if (existing.valid_until && new Date(existing.valid_until).getTime() <= Date.now()) {
      throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, 'Accepted quote has expired and cannot be converted to an order');
    }

    const conversionKey = `quote-convert:${existing.id}`;
    const orderId = randomUUID();
    const insertedOrder = await tx.query<CrmOrderRow>(
      `INSERT INTO crm_order (
         id, workspace_id, lead_id, deal_id, customer_id, source_system, order_status,
         order_model, subtotal_minor, discount_minor, gross_amount_minor, currency,
         quote_id, idempotency_key, notes, created_by
       ) VALUES ($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,'native_crm','confirmed','itemized_w1',$6,$7,$8,$9,$10::uuid,$11,$12,$13)
       RETURNING *`,
      [
        orderId, input.workspaceId, existing.lead_id, existing.deal_id, existing.customer_id,
        Number(existing.subtotal_minor), Number(existing.discount_minor), Number(existing.total_minor),
        existing.currency, existing.id, conversionKey, existing.notes, input.actorId,
      ],
    );
    const orderLines = await insertPgOrderLineItems(
      tx, input.workspaceId, orderId,
      quoteLines.map((l) => ({
        lineIndex: l.lineIndex, productId: l.productId, priceRevisionId: l.priceRevisionId,
        productCodeSnapshot: l.productCodeSnapshot, productNameSnapshot: l.productNameSnapshot,
        descriptionSnapshot: l.descriptionSnapshot, unitLabelSnapshot: l.unitLabelSnapshot,
        quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, discountMinor: l.discountMinor,
        lineTotalMinor: l.lineTotalMinor, currency: l.currency,
      })),
    );
    const updatedQuote = await tx.query<CrmQuoteRow>(
      `UPDATE crm_quote
          SET status = 'converted', converted_order_id = $3::uuid, conversion_idempotency_key = $4, updated_at = transaction_timestamp()
        WHERE workspace_id = $1 AND id = $2::uuid
        RETURNING *`,
      [input.workspaceId, existing.id, orderId, conversionKey],
    );
    await appendRevenueAudit(tx, {
      entityType: 'revenue-quote', entityId: existing.id, workspaceId: input.workspaceId, actorId: input.actorId,
      eventType: 'revenue.quote.converted',
      previousValue: { status: existing.status }, newValue: { status: 'converted', convertedOrderId: orderId },
    });
    const order = assembleOrderWithRevenue(mapOrder(insertedOrder.rows[0]!), [], null, orderLines);
    return Object.freeze({ quote: mapQuote(updatedQuote.rows[0]!, quoteLines), order });
  });
}
