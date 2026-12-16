import { randomUUID } from 'node:crypto';
import {
  computeItemizedTotals,
  type CatalogProductSnapshotSource,
  type ComputedLineItemSnapshot,
} from '../../domain/revenue/revenue-w1';
import type {
  CrmOrderLineItem,
  CrmQuote,
  CrmQuoteLineItem,
} from '../../domain/revenue/revenue.types';
import {
  RevenueContinuityError,
  type CreateQuoteStoreInput,
  type CustomerAccessInfo,
  type ListQuotesStoreQuery,
  type QuoteActionStoreInput,
} from '../../ports/revenue-continuity';
import { assertOrderAssociations, type OrderAssociationReader } from './order-associations';

export async function resolveInMemoryCatalogMap(
  workspaceId: string,
  productIds: readonly string[],
  localCatalog: ReadonlyMap<string, CatalogProductSnapshotSource>,
  crm?: OrderAssociationReader,
): Promise<Map<string, CatalogProductSnapshotSource>> {
  const map = new Map<string, CatalogProductSnapshotSource>();
  for (const pid of new Set(productIds)) {
    const local = localCatalog.get(`${workspaceId}:${pid}`);
    if (local) {
      map.set(pid, local);
      continue;
    }
    if (crm?.getCatalogItem) {
      const item = await crm.getCatalogItem(workspaceId, pid);
      if (item) {
        const history = crm.listCatalogPriceHistory ? await crm.listCatalogPriceHistory(workspaceId, pid) : [];
        const latestRev = history.length > 0 ? history[history.length - 1]!.id : null;
        map.set(pid, {
          id: item.id,
          code: item.code,
          name: item.name,
          durationLabel: item.durationLabel,
          priceMinor: item.priceMinor,
          currency: item.currency,
          active: item.active,
          latestPriceRevisionId: latestRev,
        });
      }
    }
  }
  return map;
}

export function buildInMemoryOrderLines(
  workspaceId: string,
  orderId: string,
  lines: readonly ComputedLineItemSnapshot[],
  now: string,
): readonly CrmOrderLineItem[] {
  return Object.freeze(
    lines.map((line) =>
      Object.freeze({
        id: randomUUID(),
        workspaceId,
        orderId,
        lineIndex: line.lineIndex,
        productId: line.productId,
        priceRevisionId: line.priceRevisionId,
        productCodeSnapshot: line.productCodeSnapshot,
        productNameSnapshot: line.productNameSnapshot,
        descriptionSnapshot: line.descriptionSnapshot,
        unitLabelSnapshot: line.unitLabelSnapshot,
        quantity: line.quantity,
        unitPriceMinor: line.unitPriceMinor,
        discountMinor: line.discountMinor,
        lineTotalMinor: line.lineTotalMinor,
        currency: line.currency,
        createdAt: now,
      }),
    ),
  );
}

export async function getInMemoryCustomerAccess(
  workspaceId: string,
  customerId: string,
  localCustomers: ReadonlyMap<string, CustomerAccessInfo>,
  crm?: OrderAssociationReader,
): Promise<CustomerAccessInfo | null> {
  const direct = localCustomers.get(`${workspaceId}:${customerId}`);
  if (direct) return direct;
  if (crm?.getCustomerDetail) {
    const detail = await crm.getCustomerDetail(workspaceId, customerId);
    if (!detail) return null;
    return Object.freeze({
      customerId: detail.customer.id,
      createdBy: detail.customer.createdBy,
      linkedLeadIds: Object.freeze([...(detail.customer.linkedLeadIds ?? [])]),
      dealLeadIds: Object.freeze(detail.deals.map((d) => d.leadId)),
    });
  }
  return null;
}

export class InMemoryQuoteHelper {
  readonly quotes = new Map<string, CrmQuote>();

  list(workspaceId: string, query: ListQuotesStoreQuery = {}): readonly CrmQuote[] {
    return [...this.quotes.values()]
      .filter(
        (q) =>
          q.workspaceId === workspaceId &&
          (!query.customerId || q.customerId === query.customerId) &&
          (!query.leadId || q.leadId === query.leadId),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  get(workspaceId: string, quoteId: string): CrmQuote | null {
    const q = this.quotes.get(quoteId);
    return q && q.workspaceId === workspaceId ? q : null;
  }

  async create(
    input: CreateQuoteStoreInput,
    localCatalog: ReadonlyMap<string, CatalogProductSnapshotSource>,
    crm?: OrderAssociationReader,
  ): Promise<CrmQuote> {
    let customerId = input.customerId;
    let leadId = input.leadId;
    let dealId = input.dealId;
    let quoteNumber = input.quoteNumber;
    let versionNo = 1;
    const now = new Date().toISOString();

    if (input.parentQuoteId) {
      const parent = this.get(input.workspaceId, input.parentQuoteId);
      if (!parent) throw new RevenueContinuityError('QUOTE_NOT_FOUND', 404, 'Parent quote not found');
      if (parent.status === 'converted' || parent.status === 'cancelled') {
        throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, `Cannot revise quote in status ${parent.status}`);
      }
      customerId = customerId ?? parent.customerId;
      leadId = leadId ?? parent.leadId;
      dealId = dealId ?? parent.dealId;
      quoteNumber = parent.quoteNumber;
      const sameNum = [...this.quotes.values()].filter(
        (q) => q.workspaceId === input.workspaceId && q.quoteNumber === quoteNumber,
      );
      versionNo = sameNum.reduce((m, q) => Math.max(m, q.versionNo), 0) + 1;
      for (const prior of sameNum) {
        if (prior.status === 'draft' || prior.status === 'issued' || prior.status === 'accepted') {
          this.quotes.set(prior.id, Object.freeze({ ...prior, status: 'superseded', updatedAt: now }));
        }
      }
    }

    if (!customerId) throw new RevenueContinuityError('INPUT_INVALID', 400, 'customerId is required for a quote');
    await assertOrderAssociations({ workspaceId: input.workspaceId, leadId, dealId, customerId }, crm);

    const catalogMap = await resolveInMemoryCatalogMap(
      input.workspaceId,
      input.lines.map((l) => l.productId),
      localCatalog,
      crm,
    );
    const computed = computeItemizedTotals({
      inputs: input.lines,
      catalogById: catalogMap,
      orderDiscountMinor: input.discountMinor,
      expectedCurrency: input.currency,
    });
    if (!computed.ok) {
      const status = computed.errorCode === 'PRODUCT_NOT_FOUND' ? 404 : computed.errorCode === 'PRODUCT_INACTIVE' ? 409 : 400;
      throw new RevenueContinuityError(computed.errorCode, status, computed.message);
    }

    const id = randomUUID();
    const lineItems: CrmQuoteLineItem[] = computed.lines.map((l) =>
      Object.freeze({
        id: randomUUID(), workspaceId: input.workspaceId, quoteId: id, lineIndex: l.lineIndex,
        productId: l.productId, priceRevisionId: l.priceRevisionId,
        productCodeSnapshot: l.productCodeSnapshot, productNameSnapshot: l.productNameSnapshot,
        descriptionSnapshot: l.descriptionSnapshot, unitLabelSnapshot: l.unitLabelSnapshot,
        quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, discountMinor: l.discountMinor,
        lineTotalMinor: l.lineTotalMinor, currency: l.currency, createdAt: now,
      }),
    );
    const quote: CrmQuote = Object.freeze({
      id, workspaceId: input.workspaceId, customerId, leadId, dealId,
      quoteNumber: quoteNumber ?? `Q-${id.slice(0, 8).toUpperCase()}`,
      versionNo, parentQuoteId: input.parentQuoteId, status: 'draft',
      currency: computed.currency, subtotalMinor: computed.subtotalMinor,
      discountMinor: computed.discountMinor, totalMinor: computed.totalMinor,
      validUntil: input.validUntil, notes: input.notes,
      issuedAt: null, issuedBy: null, acceptedAt: null, acceptedBy: null,
      convertedOrderId: null, conversionIdempotencyKey: null,
      createdBy: input.actorId, createdAt: now, updatedAt: now,
      lineItems: Object.freeze(lineItems),
    });
    this.quotes.set(id, quote);
    return quote;
  }

  transition(input: QuoteActionStoreInput, target: 'issued' | 'accepted'): CrmQuote {
    const existing = this.get(input.workspaceId, input.quoteId);
    if (!existing) throw new RevenueContinuityError('QUOTE_NOT_FOUND', 404, 'Quote not found');
    const expectedFrom = target === 'issued' ? 'draft' : 'issued';
    if (existing.status !== expectedFrom) {
      throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, `Quote must be ${expectedFrom} to transition to ${target}`);
    }
    if (existing.validUntil && Date.parse(existing.validUntil) <= Date.now()) {
      throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, 'Quote has expired and can no longer be progressed');
    }
    const now = new Date().toISOString();
    const updated: CrmQuote = Object.freeze({
      ...existing,
      status: target,
      ...(target === 'issued' ? { issuedAt: now, issuedBy: input.actorId } : { acceptedAt: now, acceptedBy: input.actorId }),
      updatedAt: now,
    });
    this.quotes.set(updated.id, updated);
    return updated;
  }
}
