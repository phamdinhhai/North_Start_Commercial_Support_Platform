import type { LeadId } from '../../domain/lead/lead';
import type {
  ConvertQuoteResult,
  CorroboratePaymentResult,
  CrmPaymentEvidence,
  CrmQuote,
  OrderWithPaymentsAndRevenue,
  RevenueIntelligenceReport,
} from '../../domain/revenue/revenue.types';
import type { AuthContext } from '../../ports/auth';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { LifecycleSuppressionPort } from '../../ports/lifecycle-suppression';
import {
  RevenueContinuityError,
  type CustomerAccessInfo,
  type ExactAttributionStorePort,
  type PricingApprovalGuardPort,
  type RevenueContinuityStore,
} from '../../ports/revenue-continuity';
import { canViewPilotLead } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import {
  assertRevenueUuid,
  validateCorroboratePaymentBody,
  validateCreateOrderBody,
  validateIntelligenceWindow,
  validateRecordPaymentBody,
} from './revenue-continuity.validation';
import {
  acceptQuoteFlow,
  convertQuoteToOrderFlow,
  createQuoteFlow,
  issueQuoteFlow,
  listQuotesFlow,
  type QuoteServiceDeps,
} from './revenue-w1-quote';
import {
  computeCreateOrderFingerprint,
  computeRecordPaymentFingerprint,
} from './revenue-w1-validation';

/**
 * Closed-Loop Revenue Continuity, Order/Payment Evidence & Multi-Model Attribution Service.
 *
 * Enforces canonical invariants:
 * - ADR-008 / I-01: Commercial Outcome (Won) != Order != Payment Evidence != Verified Revenue
 * - CCX W1 (OD-01 / OD-07-W1): Direct Customer Orders, Typed Line Items & Immutable Price Snapshots,
 *   Optional Versioned Quotes, and GR02-F-04 Idempotency.
 * - I-08: Only corroborated payments minus corroborated refunds count toward verifiedRevenueMinor;
 *         orders without corroborated payments surface verifiedRevenueStatus: 'UNKNOWN';
 *         mixed currencies are NEVER summed.
 * - I-05: Append-only payment evidence, line items & attribution records backed by atomic audit_record.
 * - I-09: Lead/Customer-scoped RBAC (404 cross-workspace, 403 unauthorized subject).
 */
export class RevenueContinuityService {
  constructor(
    private readonly store: RevenueContinuityStore,
    private readonly pilotLoop: PilotLoopService,
    private readonly rbac: LeadAccessPolicy,
    private readonly clock: () => Date = () => new Date(),
    private readonly exactAttribution?: ExactAttributionStorePort | null,
    private readonly pricingGuard?: PricingApprovalGuardPort | null,
    private readonly lifecycleSuppression?: LifecycleSuppressionPort | null,
  ) {}

  private requireAuth(ctx: AuthContext | null): AuthContext {
    if (!ctx) {
      throw new RevenueContinuityError('UNAUTHENTICATED', 401, 'Authentication required');
    }
    return ctx;
  }

  private requireRoles(
    ctx: AuthContext | null,
    roles: readonly AuthContext['role'][],
    allowDemo = false,
  ): AuthContext {
    const authed = this.requireAuth(ctx);
    if ((!allowDemo && authed.isDemo) || !roles.includes(authed.role)) {
      throw new RevenueContinuityError('FORBIDDEN', 403, 'Insufficient permissions for this revenue action');
    }
    return authed;
  }

  private async requireAccessibleLead(ctx: AuthContext, leadId: string) {
    assertRevenueUuid(leadId, 'leadId');
    const state = await this.pilotLoop.get(leadId as LeadId);
    if (!state || state.lead.workspaceId !== ctx.workspaceId) {
      throw new RevenueContinuityError('LEAD_NOT_FOUND', 404, 'Lead not found');
    }
    if (!canViewPilotLead(ctx, state, this.rbac)) {
      throw new RevenueContinuityError('LEAD_ACCESS_DENIED', 403, 'Access to this lead is denied');
    }
    return state;
  }

  private async canAccessLeadId(
    ctx: AuthContext,
    leadId: string,
    leadCache: Map<string, boolean>,
  ): Promise<boolean> {
    const cached = leadCache.get(leadId);
    if (cached !== undefined) return cached;
    const state = await this.pilotLoop.get(leadId as LeadId);
    const allowed = Boolean(
      state && state.lead.workspaceId === ctx.workspaceId && canViewPilotLead(ctx, state, this.rbac),
    );
    leadCache.set(leadId, allowed);
    return allowed;
  }

  private async canAccessCustomerInfo(
    ctx: AuthContext,
    info: CustomerAccessInfo,
    leadCache: Map<string, boolean>,
  ): Promise<boolean> {
    if (ctx.role === 'admin' || ctx.role === 'manager') return true;
    if (ctx.role === 'sales' && info.createdBy === ctx.userId) return true;
    const candidateLeadIds = [...new Set([...info.linkedLeadIds, ...info.dealLeadIds])];
    const checks = await Promise.all(
      candidateLeadIds.map((leadId) => this.canAccessLeadId(ctx, leadId, leadCache)),
    );
    return checks.some(Boolean);
  }

  private async requireAccessibleCustomer(ctx: AuthContext, customerId: string): Promise<void> {
    assertRevenueUuid(customerId, 'customerId');
    const info = await this.store.getCustomerAccessInfo(ctx.workspaceId, customerId);
    if (!info) {
      throw new RevenueContinuityError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');
    }
    if (ctx.role === 'admin' || ctx.role === 'manager') return;
    const leadCache = new Map<string, boolean>();
    if (!(await this.canAccessCustomerInfo(ctx, info, leadCache))) {
      throw new RevenueContinuityError('LEAD_ACCESS_DENIED', 403, 'Access to this customer is denied');
    }
  }

  private async filterVisibleItems<
    T extends { readonly leadId: string | null; readonly customerId: string | null; readonly createdBy: string },
  >(authed: AuthContext, items: readonly T[]): Promise<readonly T[]> {
    const uniqueLeadIds = [...new Set(items.map((o) => o.leadId).filter((id): id is string => Boolean(id)))];
    const uniqueCustomerIds = [
      ...new Set(
        items
          .filter((o) => !o.leadId && o.customerId)
          .map((o) => o.customerId as string),
      ),
    ];

    const leadCache = new Map<string, boolean>();
    const customerInfoMap = new Map<string, CustomerAccessInfo | null>();

    await Promise.all([
      ...uniqueLeadIds.map((leadId) => this.canAccessLeadId(authed, leadId, leadCache)),
      ...uniqueCustomerIds.map(async (customerId) => {
        const info = await this.store.getCustomerAccessInfo(authed.workspaceId, customerId);
        customerInfoMap.set(customerId, info);
      }),
    ]);

    const customerAccessCache = new Map<string, boolean>();
    const visible: T[] = [];
    for (const item of items) {
      if (item.leadId) {
        if (leadCache.get(item.leadId)) visible.push(item);
        continue;
      }
      if (authed.role === 'sales' && item.createdBy === authed.userId) {
        visible.push(item);
        continue;
      }
      if (item.customerId) {
        let allowed = customerAccessCache.get(item.customerId);
        if (allowed === undefined) {
          const info = customerInfoMap.get(item.customerId);
          allowed = info ? await this.canAccessCustomerInfo(authed, info, leadCache) : false;
          customerAccessCache.set(item.customerId, allowed);
        }
        if (allowed) visible.push(item);
      }
    }

    return Object.freeze(visible);
  }

  private quoteDeps(): QuoteServiceDeps {
    return {
      store: this.store,
      requireAuth: (c) => this.requireAuth(c),
      requireRoles: (c, roles) => this.requireRoles(c, roles),
      requireAccessibleLead: (c, id) => this.requireAccessibleLead(c, id),
      requireAccessibleCustomer: (c, id) => this.requireAccessibleCustomer(c, id),
      pricingGuard: this.pricingGuard,
      filterVisibleItems: (c, items) => this.filterVisibleItems(c, items),
    };
  }

  async listOrders(
    ctx: AuthContext | null,
    query: { readonly leadId?: string; readonly customerId?: string } = {},
  ): Promise<{ readonly items: readonly OrderWithPaymentsAndRevenue[] }> {
    const authed = this.requireAuth(ctx);
    const normalizedLeadId = query.leadId ? assertRevenueUuid(query.leadId, 'leadId') : undefined;
    const normalizedCustomerId = query.customerId
      ? assertRevenueUuid(query.customerId, 'customerId')
      : undefined;

    if (normalizedLeadId) {
      await this.requireAccessibleLead(authed, normalizedLeadId);
    }
    if (normalizedCustomerId) {
      await this.requireAccessibleCustomer(authed, normalizedCustomerId);
    }

    if (authed.role === 'admin' || authed.role === 'manager') {
      const items = await this.store.listOrders(authed.workspaceId, {
        ...(normalizedLeadId ? { leadId: normalizedLeadId } : {}),
        ...(normalizedCustomerId ? { customerId: normalizedCustomerId } : {}),
      });
      return Object.freeze({ items });
    }

    // GR02-H-05: SQL-scoped sales visibility in a single query when backed by PostgreSQL.
    if (authed.role === 'sales' && this.store.supportsScopedOrderList) {
      const items = await this.store.listOrders(authed.workspaceId, {
        ...(normalizedLeadId ? { leadId: normalizedLeadId } : {}),
        ...(normalizedCustomerId ? { customerId: normalizedCustomerId } : {}),
        authorizedSalesUserId: authed.userId,
      });
      return Object.freeze({ items });
    }

    const rawOrders = await this.store.listOrders(authed.workspaceId, {
      ...(normalizedLeadId ? { leadId: normalizedLeadId } : {}),
      ...(normalizedCustomerId ? { customerId: normalizedCustomerId } : {}),
    });

    const visible = await this.filterVisibleItems(authed, rawOrders);
    return Object.freeze({ items: visible });
  }

  async createOrder(
    ctx: AuthContext | null,
    body: unknown,
    options: { readonly idempotencyKey?: string } = {},
  ): Promise<{ readonly order: OrderWithPaymentsAndRevenue }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    const validated = validateCreateOrderBody(body, options.idempotencyKey);

    if (validated.leadId) {
      await this.requireAccessibleLead(authed, validated.leadId);
    } else if (validated.customerId) {
      await this.requireAccessibleCustomer(authed, validated.customerId);
    }

    await this.pricingGuard?.enforceSalesDiscountCap(authed, {
      leadId: validated.leadId,
      dealId: validated.dealId,
      ...(validated.lines ? { lines: validated.lines } : {}),
      grossAmountMinor: validated.grossAmountMinor ?? null,
      discountMinor: validated.discountMinor ?? 0,
    });

    const requestFingerprint = validated.idempotencyKey
      ? computeCreateOrderFingerprint(validated)
      : null;

    const order = await this.store.createOrder({
      workspaceId: authed.workspaceId,
      leadId: validated.leadId,
      dealId: validated.dealId,
      customerId: validated.customerId,
      externalOrderRef: validated.externalOrderRef,
      sourceSystem: validated.sourceSystem,
      ...(validated.grossAmountMinor !== undefined
        ? { grossAmountMinor: validated.grossAmountMinor }
        : {}),
      currency: validated.currency,
      discountMinor: validated.discountMinor,
      ...(validated.lines ? { lines: validated.lines } : {}),
      idempotencyKey: validated.idempotencyKey,
      requestFingerprint,
      notes: validated.notes,
      actorId: authed.userId,
    });

    return Object.freeze({ order });
  }

  async recordPaymentEvidence(
    ctx: AuthContext | null,
    orderId: string,
    body: unknown,
    options: { readonly idempotencyKey?: string } = {},
  ): Promise<{ readonly payment: CrmPaymentEvidence; readonly order: OrderWithPaymentsAndRevenue }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    const normalizedOrderId = assertRevenueUuid(orderId, 'orderId');
    const validated = validateRecordPaymentBody(body, options.idempotencyKey);

    const existingOrder = await this.store.getOrder(authed.workspaceId, normalizedOrderId);
    if (!existingOrder) {
      throw new RevenueContinuityError('ORDER_NOT_FOUND', 404, 'Order not found');
    }
    if (existingOrder.leadId) {
      await this.requireAccessibleLead(authed, existingOrder.leadId);
    } else if (
      authed.role !== 'admin' &&
      authed.role !== 'manager' &&
      existingOrder.createdBy !== authed.userId &&
      existingOrder.customerId
    ) {
      await this.requireAccessibleCustomer(authed, existingOrder.customerId);
    }

    const requestFingerprint = validated.idempotencyKey
      ? computeRecordPaymentFingerprint(normalizedOrderId, validated)
      : null;

    return this.store.recordPaymentEvidence({
      workspaceId: authed.workspaceId,
      orderId: normalizedOrderId,
      entryKind: validated.entryKind,
      amountMinor: validated.amountMinor,
      currency: validated.currency,
      paymentMethod: validated.paymentMethod,
      evidenceRef: validated.evidenceRef,
      occurredAt: validated.occurredAt,
      idempotencyKey: validated.idempotencyKey,
      requestFingerprint,
      actorId: authed.userId,
    });
  }

  async corroboratePaymentEvidence(
    ctx: AuthContext | null,
    paymentId: string,
    body: unknown,
  ): Promise<CorroboratePaymentResult> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    const normalizedPaymentId = assertRevenueUuid(paymentId, 'paymentId');
    const validated = validateCorroboratePaymentBody(body);

    const result = await this.store.corroboratePaymentEvidence({
      workspaceId: authed.workspaceId,
      paymentId: normalizedPaymentId,
      evidenceRef: validated.evidenceRef,
      note: validated.note,
      windowDays: validated.windowDays,
      actorId: authed.userId,
    });
    if (result.payment.entryKind === 'payment' && this.lifecycleSuppression) {
      await this.lifecycleSuppression.onVerifiedPurchaseCorroborated(authed, {
        leadId: result.order.leadId,
        customerId: result.order.customerId,
        orderId: result.order.id,
      });
    }
    if (this.exactAttribution) {
      await this.exactAttribution.recomputeForWorkspace(authed, { windowDays: validated.windowDays });
      const refreshed = await this.store.getOrder(authed.workspaceId, result.order.id);
      if (refreshed) {
        return Object.freeze({ ...result, order: refreshed });
      }
    }
    return result;
  }

  async recomputeExactAttribution(
    ctx: AuthContext | null,
    body: unknown = {},
  ): Promise<{
    readonly modelVersion: string;
    readonly persistedCount: number;
    readonly totalsByCurrency: Readonly<Record<string, { readonly attributedMinor: string; readonly unattributedMinor: string; readonly totalMinor: string; readonly attributedDecimal: string; readonly unattributedDecimal: string }>>;
  }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    if (!this.exactAttribution) {
      throw new RevenueContinuityError('REVENUE_STORAGE_UNAVAILABLE', 503, 'Durable exact attribution store requires PostgreSQL');
    }
    const input = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const windowDays = typeof input.windowDays === 'number' && Number.isFinite(input.windowDays) ? input.windowDays : 30;
    const accountNamespace = typeof input.accountNamespace === 'string' && input.accountNamespace.trim() ? input.accountNamespace.trim() : 'native_crm';
    const touchpoints = Array.isArray(input.touchpoints) ? (input.touchpoints as Record<string, unknown>[]) : undefined;
    const res = await this.exactAttribution.recomputeForWorkspace(authed, { accountNamespace, windowDays, touchpoints });
    return Object.freeze({
      modelVersion: 'exact-namespace-order-ref-v1',
      persistedCount: res.persistedRows.length,
      totalsByCurrency: Object.fromEntries(
        Object.entries(res.totalsByCurrency).map(([cur, t]) => [
          cur,
          Object.freeze({
            attributedMinor: t.attributedMinor.toString(),
            unattributedMinor: t.unattributedMinor.toString(),
            totalMinor: t.totalMinor.toString(),
            attributedDecimal: t.attributedDecimal,
            unattributedDecimal: t.unattributedDecimal,
          }),
        ]),
      ),
    });
  }

  async getExactAttributionSnapshot(ctx: AuthContext | null): Promise<{
    readonly modelVersion: string;
    readonly records: readonly {
      readonly id: string;
      readonly orderId: string;
      readonly leadId: string | null;
      readonly lastQualifyingChannel: string | null;
      readonly corroboratedRevenueMinor: string;
      readonly currency: string;
      readonly status: 'attributed' | 'unknown';
      readonly unknownReason: string | null;
      readonly revisionSeq: number;
      readonly computedAt: string;
    }[];
    readonly totalsByCurrency: Readonly<Record<string, { readonly attributedMinor: string; readonly unattributedMinor: string; readonly totalMinor: string; readonly attributedDecimal: string; readonly unattributedDecimal: string }>>;
  }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    if (!this.exactAttribution) {
      throw new RevenueContinuityError('REVENUE_STORAGE_UNAVAILABLE', 503, 'Durable exact attribution store requires PostgreSQL');
    }
    const [rows, totals] = await Promise.all([
      this.exactAttribution.listLatestByWorkspace(authed.workspaceId),
      this.exactAttribution.readCurrencyConservationTotals(authed.workspaceId),
    ]);
    return Object.freeze({
      modelVersion: 'exact-namespace-order-ref-v1',
      records: Object.freeze(rows.map((r) => Object.freeze({
        id: r.id,
        orderId: r.orderId,
        leadId: r.leadId,
        lastQualifyingChannel: r.lastQualifyingChannel,
        corroboratedRevenueMinor: r.corroboratedRevenueMinor.toString(),
        currency: r.currency,
        status: r.status,
        unknownReason: r.unknownReason,
        revisionSeq: r.revisionSeq,
        computedAt: r.computedAt,
      }))),
      totalsByCurrency: Object.fromEntries(
        Object.entries(totals).map(([cur, t]) => [
          cur,
          Object.freeze({
            attributedMinor: t.attributedMinor.toString(),
            unattributedMinor: t.unattributedMinor.toString(),
            totalMinor: t.totalMinor.toString(),
            attributedDecimal: t.attributedDecimal,
            unattributedDecimal: t.unattributedDecimal,
          }),
        ]),
      ),
    });
  }

  async getRevenueIntelligence(
    ctx: AuthContext | null,
    query: { readonly window?: string } = {},
  ): Promise<RevenueIntelligenceReport> {
    const authed = this.requireRoles(ctx, ['admin', 'manager']);
    const window = validateIntelligenceWindow(query.window);
    return this.store.getRevenueIntelligence({
      workspaceId: authed.workspaceId,
      window,
      now: this.clock(),
    });
  }

  listQuotes(
    ctx: AuthContext | null,
    query: { readonly customerId?: string; readonly leadId?: string } = {},
  ): Promise<{ readonly items: readonly CrmQuote[] }> {
    return listQuotesFlow(this.quoteDeps(), ctx, query);
  }

  createQuote(ctx: AuthContext | null, body: unknown): Promise<{ readonly quote: CrmQuote }> {
    return createQuoteFlow(this.quoteDeps(), ctx, body);
  }

  issueQuote(ctx: AuthContext | null, quoteId: string): Promise<{ readonly quote: CrmQuote }> {
    return issueQuoteFlow(this.quoteDeps(), ctx, quoteId);
  }

  acceptQuote(ctx: AuthContext | null, quoteId: string): Promise<{ readonly quote: CrmQuote }> {
    return acceptQuoteFlow(this.quoteDeps(), ctx, quoteId);
  }

  convertQuoteToOrder(ctx: AuthContext | null, quoteId: string): Promise<ConvertQuoteResult> {
    return convertQuoteToOrderFlow(this.quoteDeps(), ctx, quoteId);
  }
}
