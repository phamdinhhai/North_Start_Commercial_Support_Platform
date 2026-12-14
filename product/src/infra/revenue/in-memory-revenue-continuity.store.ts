import { randomUUID } from 'node:crypto';
import { assertOrderAssociations, type OrderAssociationReader } from './order-associations';
import {
  buildAttributionDraft,
  computeCurrencyTotals,
  computeFunnelLeakage,
  computeOrderRevenueSummary,
  deriveOrderStatusFromCorroboratedPayments,
  normalizeChannelName,
  resolveIntelligenceCompleteness,
  resolveRoasStatus,
} from '../../domain/revenue/revenue-calculator';
import { computeItemizedTotals, type CatalogProductSnapshotSource } from '../../domain/revenue/revenue-w1';
import {
  ATTRIBUTION_MODEL_VERSION,
  DEFAULT_ATTRIBUTION_WINDOW_DAYS,
  VERIFIED_REVENUE_RULE,
  type AcquisitionToRevenueRow,
  type AttributionRecord,
  type ConvertQuoteResult,
  type CorroboratePaymentResult,
  type CrmOrder,
  type CrmOrderLineItem,
  type CrmPaymentEvidence,
  type CrmQuote,
  type OrderWithPaymentsAndRevenue,
  type RevenueIntelligenceReport,
  type RevenueIntelligenceWindow,
  type StatusOccurrenceRow,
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
import {
  buildInMemoryOrderLines,
  getInMemoryCustomerAccess,
  InMemoryQuoteHelper,
  resolveInMemoryCatalogMap,
} from './in-memory-revenue-w1';
import { assembleOrderWithRevenue } from './pg-revenue-continuity.mappers';

export interface InMemoryRevenueAuditEntry {
  readonly eventType: string;
  readonly workspaceId: string;
  readonly entityId: string;
  readonly actorId: string;
  readonly reason: string | null;
  readonly timestamp: string;
}

/**
 * In-memory RevenueContinuityStore for local/test/sandbox execution.
 * Enforces identical I-05, I-08, and ADR-008 invariants as PgRevenueContinuityStore.
 */
export class InMemoryRevenueContinuityStore implements RevenueContinuityStore {
  private readonly orders = new Map<string, CrmOrder>();
  private readonly orderLines = new Map<string, readonly CrmOrderLineItem[]>();
  private readonly orderIdem = new Map<string, { readonly orderId: string; readonly fingerprint: string | null }>();
  private readonly payments = new Map<string, CrmPaymentEvidence>();
  private readonly paymentIdem = new Map<string, { readonly paymentId: string; readonly orderId: string; readonly fingerprint: string | null }>();
  private readonly attributions: AttributionRecord[] = [];
  private readonly leadChannels = new Map<string, string>();
  private readonly localCatalog = new Map<string, CatalogProductSnapshotSource>();
  private readonly localCustomers = new Map<string, CustomerAccessInfo>();
  private readonly quoteHelper = new InMemoryQuoteHelper();
  private readonly audits: InMemoryRevenueAuditEntry[] = [];

  constructor(private readonly crm?: OrderAssociationReader) {}

  /** Test helper to bind a lead's crm_lead_extension.source_channel in memory. */
  setLeadSourceChannel(workspaceId: string, leadId: string, sourceChannel: string): void {
    this.leadChannels.set(`${workspaceId}:${leadId}`, sourceChannel);
  }

  setCatalogProduct(workspaceId: string, product: CatalogProductSnapshotSource): void {
    this.localCatalog.set(`${workspaceId}:${product.id}`, product);
  }

  setCustomerAccess(workspaceId: string, info: CustomerAccessInfo): void {
    this.localCustomers.set(`${workspaceId}:${info.customerId}`, info);
  }

  getAuditLog(): readonly InMemoryRevenueAuditEntry[] {
    return Object.freeze([...this.audits]);
  }

  private paymentsForOrder(workspaceId: string, orderId: string): CrmPaymentEvidence[] {
    return [...this.payments.values()]
      .filter((p) => p.workspaceId === workspaceId && p.orderId === orderId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  private compareAttributionAsc(a: AttributionRecord, b: AttributionRecord): number {
    const aHasSeq = typeof a.revisionSeq === 'number';
    const bHasSeq = typeof b.revisionSeq === 'number';
    if (aHasSeq !== bHasSeq) return aHasSeq ? 1 : -1;
    if (aHasSeq && bHasSeq && a.revisionSeq !== b.revisionSeq) return a.revisionSeq! - b.revisionSeq!;
    return a.computedAt.localeCompare(b.computedAt);
  }

  private latestAttributionForOrder(workspaceId: string, orderId: string): AttributionRecord | null {
    const matching = this.attributions
      .filter(
        (a) =>
          a.workspaceId === workspaceId &&
          a.orderId === orderId &&
          a.modelVersion === ATTRIBUTION_MODEL_VERSION,
      )
      .sort((a, b) => this.compareAttributionAsc(a, b));
    return matching.length > 0 ? matching[matching.length - 1]! : null;
  }

  async listOrders(
    workspaceId: string,
    query: ListOrdersStoreQuery = {},
  ): Promise<readonly OrderWithPaymentsAndRevenue[]> {
    return [...this.orders.values()]
      .filter(
        (o) =>
          o.workspaceId === workspaceId &&
          (!query.leadId || o.leadId === query.leadId) &&
          (!query.customerId || o.customerId === query.customerId),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map((order) =>
        assembleOrderWithRevenue(
          order,
          this.paymentsForOrder(workspaceId, order.id),
          this.latestAttributionForOrder(workspaceId, order.id),
          this.orderLines.get(order.id) ?? [],
        ),
      );
  }

  async getOrder(
    workspaceId: string,
    orderId: string,
  ): Promise<OrderWithPaymentsAndRevenue | null> {
    const order = this.orders.get(orderId);
    if (!order || order.workspaceId !== workspaceId) return null;
    return assembleOrderWithRevenue(
      order,
      this.paymentsForOrder(workspaceId, order.id),
      this.latestAttributionForOrder(workspaceId, order.id),
      this.orderLines.get(order.id) ?? [],
    );
  }

  async createOrder(input: CreateOrderStoreInput): Promise<OrderWithPaymentsAndRevenue> {
    if (input.idempotencyKey) {
      const idemKey = `${input.workspaceId}:${input.idempotencyKey}`;
      const prior = this.orderIdem.get(idemKey);
      if (prior) {
        if (input.requestFingerprint && prior.fingerprint && prior.fingerprint !== input.requestFingerprint) {
          throw new RevenueContinuityError('IDEMPOTENCY_CONFLICT', 409, 'Idempotency-Key already used with a different order payload');
        }
        return (await this.getOrder(input.workspaceId, prior.orderId))!;
      }
    }

    await assertOrderAssociations(input, this.crm);
    const now = new Date().toISOString();
    let orderModel: 'legacy_gross' | 'itemized_w1' = 'legacy_gross';
    let subtotalMinor: number | null = null;
    let discountMinor = input.discountMinor ?? 0;
    let grossAmountMinor = input.grossAmountMinor ?? 0;
    let currency = input.currency ?? 'VND';
    let computedLines: readonly import('../../domain/revenue/revenue-w1').ComputedLineItemSnapshot[] = [];

    if (input.lines && input.lines.length > 0) {
      const catalogMap = await resolveInMemoryCatalogMap(
        input.workspaceId, input.lines.map((l) => l.productId), this.localCatalog, this.crm,
      );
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
    const order: CrmOrder = Object.freeze({
      id, workspaceId: input.workspaceId, leadId: input.leadId, dealId: input.dealId, customerId: input.customerId,
      externalOrderRef: input.externalOrderRef, sourceSystem: input.sourceSystem, orderStatus: 'confirmed',
      orderModel, subtotalMinor, discountMinor, grossAmountMinor, currency,
      quoteId: input.quoteId ?? null, idempotencyKey: input.idempotencyKey ?? null,
      notes: input.notes, createdBy: input.actorId, createdAt: now, updatedAt: now,
    });
    const lineItems = computedLines.length > 0 ? buildInMemoryOrderLines(input.workspaceId, id, computedLines, now) : [];
    this.orders.set(id, order);
    this.orderLines.set(id, lineItems);
    if (input.idempotencyKey) {
      this.orderIdem.set(`${input.workspaceId}:${input.idempotencyKey}`, {
        orderId: id, fingerprint: input.requestFingerprint ?? null,
      });
    }
    this.audits.push({
      eventType: 'revenue.order.created', workspaceId: input.workspaceId, entityId: id,
      actorId: input.actorId, reason: null, timestamp: now,
    });
    return assembleOrderWithRevenue(order, [], null, lineItems);
  }

  async recordPaymentEvidence(
    input: RecordPaymentStoreInput,
  ): Promise<{ readonly payment: CrmPaymentEvidence; readonly order: OrderWithPaymentsAndRevenue }> {
    const order = this.orders.get(input.orderId);
    if (!order || order.workspaceId !== input.workspaceId) {
      throw new RevenueContinuityError('ORDER_NOT_FOUND', 404, 'Order not found');
    }
    if (input.idempotencyKey) {
      const idemKey = `${input.workspaceId}:${input.idempotencyKey}`;
      const prior = this.paymentIdem.get(idemKey);
      if (prior) {
        if (
          prior.orderId !== input.orderId ||
          (input.requestFingerprint && prior.fingerprint && prior.fingerprint !== input.requestFingerprint)
        ) {
          throw new RevenueContinuityError('IDEMPOTENCY_CONFLICT', 409, 'Idempotency-Key already used with a different payment payload');
        }
        return { payment: this.payments.get(prior.paymentId)!, order: (await this.getOrder(input.workspaceId, order.id))! };
      }
    }
    if (order.orderStatus === 'cancelled') {
      throw new RevenueContinuityError('ORDER_TERMINAL', 409, 'Cannot record payment evidence on a cancelled order');
    }
    if (order.currency !== input.currency) {
      throw new RevenueContinuityError(
        'CURRENCY_MISMATCH', 400, `Payment currency ${input.currency} does not match order currency ${order.currency}`,
      );
    }

    const now = new Date().toISOString();
    const payment: CrmPaymentEvidence = Object.freeze({
      id: randomUUID(), workspaceId: input.workspaceId, orderId: input.orderId, entryKind: input.entryKind,
      amountMinor: input.amountMinor, currency: input.currency, paymentMethod: input.paymentMethod,
      verificationStatus: 'claimed', evidenceRef: input.evidenceRef, recordedBy: input.actorId,
      verifiedBy: null, verifiedAt: null, occurredAt: input.occurredAt, version: 1,
      idempotencyKey: input.idempotencyKey ?? null, createdAt: now,
    });
    this.payments.set(payment.id, payment);
    if (input.idempotencyKey) {
      this.paymentIdem.set(`${input.workspaceId}:${input.idempotencyKey}`, {
        paymentId: payment.id, orderId: input.orderId, fingerprint: input.requestFingerprint ?? null,
      });
    }
    this.audits.push({
      eventType: 'revenue.payment_evidence.recorded', workspaceId: input.workspaceId,
      entityId: payment.id, actorId: input.actorId, reason: null, timestamp: now,
    });
    return { payment, order: (await this.getOrder(input.workspaceId, order.id))! };
  }

  async corroboratePaymentEvidence(
    input: CorroboratePaymentStoreInput,
  ): Promise<CorroboratePaymentResult> {
    const existingPayment = this.payments.get(input.paymentId);
    if (!existingPayment || existingPayment.workspaceId !== input.workspaceId) {
      throw new RevenueContinuityError('PAYMENT_NOT_FOUND', 404, 'Payment evidence not found');
    }
    if (existingPayment.verificationStatus !== 'claimed') {
      throw new RevenueContinuityError(
        'PAYMENT_ALREADY_FINALIZED',
        409,
        `Payment evidence is already ${existingPayment.verificationStatus}`,
      );
    }
    const existingOrder = this.orders.get(existingPayment.orderId);
    if (!existingOrder || existingOrder.workspaceId !== input.workspaceId) {
      throw new RevenueContinuityError('ORDER_NOT_FOUND', 404, 'Order not found');
    }

    const now = new Date().toISOString();
    const updatedPayment: CrmPaymentEvidence = Object.freeze({
      ...existingPayment,
      verificationStatus: 'corroborated',
      evidenceRef: input.evidenceRef,
      verifiedBy: input.actorId,
      verifiedAt: now,
      version: existingPayment.version + 1,
    });
    this.payments.set(updatedPayment.id, updatedPayment);

    const allPayments = this.paymentsForOrder(input.workspaceId, existingOrder.id);
    const nextStatus = deriveOrderStatusFromCorroboratedPayments(
      existingOrder.orderStatus,
      existingOrder.grossAmountMinor,
      existingOrder.currency,
      allPayments,
    );
    const updatedOrder: CrmOrder = Object.freeze({
      ...existingOrder,
      orderStatus: nextStatus,
      updatedAt: now,
    });
    this.orders.set(updatedOrder.id, updatedOrder);

    const summary = computeOrderRevenueSummary(updatedOrder, allPayments);
    const sourceChannel = updatedOrder.leadId
      ? (this.leadChannels.get(`${input.workspaceId}:${updatedOrder.leadId}`) ?? null)
      : null;
    const draft = buildAttributionDraft({
      sourceChannel,
      firstTouchChannel: sourceChannel,
      windowDays: input.windowDays,
      corroboratedRevenueMinor: summary.verifiedRevenueMinor,
      currency: updatedOrder.currency,
      directCustomerOrderWithoutLead: updatedOrder.leadId === null,
    });

    const existingCount = this.attributions.filter(
      (a) => a.workspaceId === input.workspaceId && a.orderId === updatedOrder.id && a.modelVersion === draft.modelVersion,
    );
    const maxSeq = existingCount.reduce((max, row) => Math.max(max, row.revisionSeq ?? 0), 0);
    const revisionSeq = Math.max(maxSeq, existingCount.length) + 1;
    const attribution: AttributionRecord = Object.freeze({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      orderId: updatedOrder.id,
      leadId: updatedOrder.leadId,
      modelVersion: draft.modelVersion,
      lastQualifyingChannel: draft.lastQualifyingChannel,
      firstTouchChannel: draft.firstTouchChannel,
      campaignRef: draft.campaignRef,
      windowDays: draft.windowDays,
      corroboratedRevenueMinor: draft.corroboratedRevenueMinor,
      currency: draft.currency,
      status: draft.status,
      unknownReason: draft.unknownReason,
      revisionSeq,
      computedAt: now,
    });
    this.attributions.push(attribution);

    this.audits.push({
      eventType: 'revenue.payment_evidence.corroborated',
      workspaceId: input.workspaceId,
      entityId: updatedPayment.id,
      actorId: input.actorId,
      reason: input.note,
      timestamp: now,
    });

    return Object.freeze({
      payment: updatedPayment,
      order: assembleOrderWithRevenue(updatedOrder, allPayments, attribution, this.orderLines.get(updatedOrder.id) ?? []),
      attribution,
    });
  }

  async listAttributionRecords(
    workspaceId: string,
    orderId: string,
  ): Promise<readonly AttributionRecord[]> {
    return this.attributions
      .filter((a) => a.workspaceId === workspaceId && a.orderId === orderId)
      .sort((a, b) => this.compareAttributionAsc(a, b));
  }

  async getRevenueIntelligence(
    query: RevenueIntelligenceStoreQuery,
  ): Promise<RevenueIntelligenceReport> {
    const now = query.now ?? new Date();
    const cutoffMs = this.resolveCutoffMs(query.window, now);

    const workspaceOrders = (await this.listOrders(query.workspaceId)).filter((order) =>
      cutoffMs === null ? true : new Date(order.createdAt).getTime() >= cutoffMs,
    );

    const currencyTotals = computeCurrencyTotals(workspaceOrders);

    const channelMap = new Map<
      string,
      {
        leads: Set<string>;
        deals: Set<string>;
        corroboratedOrders: number;
        lastTouchVerifiedByCurrency: Record<string, number>;
        firstTouchVerifiedByCurrency: Record<string, number>;
      }
    >();

    const ensureChannel = (raw: string) => {
      const key = normalizeChannelName(raw);
      let acc = channelMap.get(key);
      if (!acc) {
        acc = {
          leads: new Set<string>(),
          deals: new Set<string>(),
          corroboratedOrders: 0,
          lastTouchVerifiedByCurrency: {},
          firstTouchVerifiedByCurrency: {},
        };
        channelMap.set(key, acc);
      }
      return acc;
    };

    const distinctLeads = new Set<string>();
    const leadsWithDeal = new Set<string>();
    let ordersCorroborated = 0;

    for (const order of workspaceOrders) {
      if (order.leadId) {
        distinctLeads.add(order.leadId);
        if (order.dealId) leadsWithDeal.add(order.leadId);
      }

      const channelFromLead = order.leadId
        ? (this.leadChannels.get(`${query.workspaceId}:${order.leadId}`) ?? 'unknown')
        : 'unknown';
      const baseAcc = ensureChannel(channelFromLead);
      if (order.leadId) baseAcc.leads.add(order.leadId);
      if (order.dealId) baseAcc.deals.add(order.dealId);

      if (order.verifiedRevenueStatus === 'CORROBORATED') {
        ordersCorroborated += 1;
        const lastChannel = normalizeChannelName(
          order.latestAttribution?.lastQualifyingChannel ?? channelFromLead,
        );
        const firstChannel = normalizeChannelName(
          order.latestAttribution?.firstTouchChannel ?? lastChannel,
        );
        const lastAcc = ensureChannel(lastChannel);
        lastAcc.corroboratedOrders += 1;
        lastAcc.lastTouchVerifiedByCurrency[order.currency] =
          (lastAcc.lastTouchVerifiedByCurrency[order.currency] ?? 0) + order.verifiedRevenueMinor;

        const firstAcc = ensureChannel(firstChannel);
        firstAcc.firstTouchVerifiedByCurrency[order.currency] =
          (firstAcc.firstTouchVerifiedByCurrency[order.currency] ?? 0) + order.verifiedRevenueMinor;
      }
    }

    const acquisitionToRevenue: AcquisitionToRevenueRow[] = [...channelMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([channel, acc]) =>
        Object.freeze({
          channel,
          leads: acc.leads.size,
          deals: acc.deals.size,
          wonDeals: 0,
          corroboratedOrders: acc.corroboratedOrders,
          lastTouchVerifiedByCurrency: Object.freeze({ ...acc.lastTouchVerifiedByCurrency }),
          firstTouchVerifiedByCurrency: Object.freeze({ ...acc.firstTouchVerifiedByCurrency }),
          adSpendByCurrency: Object.freeze({}),
          roasStatus: resolveRoasStatus(acc.lastTouchVerifiedByCurrency, {}, false),
        }),
      );

    const funnelLeakage = computeFunnelLeakage({
      totalLeads: distinctLeads.size,
      unassignedLeads: 0,
      leadsWithDeal: leadsWithDeal.size,
      dealsWon: 0,
      ordersCreated: workspaceOrders.length,
      ordersCorroborated,
      leadsWithOrder: distinctLeads.size,
    });

    const statusOccurrence: StatusOccurrenceRow[] = [];

    const completeness = resolveIntelligenceCompleteness({
      ordersCreated: workspaceOrders.length,
      uncorroboratedOrders: workspaceOrders.length - ordersCorroborated,
      hasObservedAdSpend: false,
      hasIncompleteAdSpend: false,
    });

    return Object.freeze({
      window: query.window,
      modelVersion: ATTRIBUTION_MODEL_VERSION,
      attributionWindowDays: DEFAULT_ATTRIBUTION_WINDOW_DAYS,
      generatedAt: now.toISOString(),
      currencyTotals,
      acquisitionToRevenue,
      funnelLeakage,
      statusOccurrence,
      disclosures: Object.freeze({
        completeness,
        revenueRule: VERIFIED_REVENUE_RULE,
        mixedCurrencySummed: false,
      }),
    });
  }

  private resolveCutoffMs(window: RevenueIntelligenceWindow, now: Date): number | null {
    if (window === 'all') return null;
    const days = window === '7d' ? 7 : 30;
    return now.getTime() - days * 24 * 60 * 60 * 1000;
  }

  getCustomerAccessInfo(workspaceId: string, customerId: string): Promise<CustomerAccessInfo | null> {
    return getInMemoryCustomerAccess(workspaceId, customerId, this.localCustomers, this.crm);
  }

  async listQuotes(workspaceId: string, query?: ListQuotesStoreQuery): Promise<readonly CrmQuote[]> {
    return this.quoteHelper.list(workspaceId, query);
  }

  async getQuote(workspaceId: string, quoteId: string): Promise<CrmQuote | null> {
    return this.quoteHelper.get(workspaceId, quoteId);
  }

  createQuote(input: CreateQuoteStoreInput): Promise<CrmQuote> {
    return this.quoteHelper.create(input, this.localCatalog, this.crm);
  }

  async issueQuote(input: QuoteActionStoreInput): Promise<CrmQuote> {
    return this.quoteHelper.transition(input, 'issued');
  }

  async acceptQuote(input: QuoteActionStoreInput): Promise<CrmQuote> {
    return this.quoteHelper.transition(input, 'accepted');
  }

  async convertQuoteToOrder(input: QuoteActionStoreInput): Promise<ConvertQuoteResult> {
    const existing = this.quoteHelper.get(input.workspaceId, input.quoteId);
    if (!existing) throw new RevenueContinuityError('QUOTE_NOT_FOUND', 404, 'Quote not found');
    if (existing.status === 'converted' && existing.convertedOrderId) {
      return Object.freeze({ quote: existing, order: (await this.getOrder(input.workspaceId, existing.convertedOrderId))! });
    }
    if (existing.status !== 'accepted') {
      throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, `Quote must be accepted before converting to an order (current status: ${existing.status})`);
    }
    if (existing.validUntil && Date.parse(existing.validUntil) <= Date.now()) {
      throw new RevenueContinuityError('QUOTE_STATE_INVALID', 409, 'Accepted quote has expired and cannot be converted to an order');
    }
    const now = new Date().toISOString();
    const orderId = randomUUID();
    const conversionKey = `quote-convert:${existing.id}`;
    const order: CrmOrder = Object.freeze({
      id: orderId, workspaceId: input.workspaceId, leadId: existing.leadId, dealId: existing.dealId,
      customerId: existing.customerId, externalOrderRef: null, sourceSystem: 'native_crm', orderStatus: 'confirmed',
      orderModel: 'itemized_w1', subtotalMinor: existing.subtotalMinor, discountMinor: existing.discountMinor,
      grossAmountMinor: existing.totalMinor, currency: existing.currency, quoteId: existing.id,
      idempotencyKey: conversionKey, notes: existing.notes, createdBy: input.actorId, createdAt: now, updatedAt: now,
    });
    const orderLines = buildInMemoryOrderLines(input.workspaceId, orderId, existing.lineItems, now);
    this.orders.set(orderId, order);
    this.orderLines.set(orderId, orderLines);
    this.orderIdem.set(`${input.workspaceId}:${conversionKey}`, { orderId, fingerprint: null });
    const updatedQuote: CrmQuote = Object.freeze({
      ...existing, status: 'converted', convertedOrderId: orderId, conversionIdempotencyKey: conversionKey, updatedAt: now,
    });
    this.quoteHelper.quotes.set(updatedQuote.id, updatedQuote);
    return Object.freeze({ quote: updatedQuote, order: assembleOrderWithRevenue(order, [], null, orderLines) });
  }
}
