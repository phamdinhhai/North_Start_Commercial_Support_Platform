import type { AuthContext } from '../../ports/auth';
import type { LifecycleSuppressionPort } from '../../ports/lifecycle-suppression';
import {
  CommercialDepthError,
  type CommercialDepthStore,
  type ServiceCaseRecord,
  type ServiceCaseSeverity,
  type ServiceCaseStatus,
} from '../../ports/commercial-depth';
import {
  evaluateNurtureStopTrigger,
  evaluateReclaimEligibility,
} from '../../domain/operations/wave-bc-commercial-lifecycle';
import {
  applyServiceCaseEvent,
  computeConservedAttributionByCurrency,
  computeOrderCohortAndCashPeriodRevenue,
  computeScopedPipelineForecast,
  evaluateDeterministicPricing,
  type ServiceCaseState,
} from '../../domain/revenue/wave-de-commerce-analytics';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SEVERITIES: readonly ServiceCaseSeverity[] = ['low', 'normal', 'high', 'critical'];
const SEGMENTS = ['new_buyer', 'former_buyer', 'vip', 'b2b'] as const;
const ATTRIBUTION_MODELS = ['first_touch', 'last_touch', 'linear'] as const;
const CASE_EVENTS = ['link_verified_conversation', 'human_first_reply', 'resolve_issue', 'reopen_after_failed_fix'] as const;

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const bad = (code: string, message?: string): never => {
  throw new CommercialDepthError(code, 400, message);
};
const str = (v: unknown, field: string, min = 1, max = 300): string => {
  if (typeof v !== 'string' || v.trim().length < min || v.trim().length > max) return bad('INPUT_INVALID', `${field} invalid`);
  return v.trim();
};
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], field: string): T => {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) return bad('INPUT_INVALID', `${field} invalid`);
  return v as T;
};
const isoOrNull = (v: unknown, field: string): string | null => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) return bad('INPUT_INVALID', `${field} must be ISO-8601`);
  return new Date(v).toISOString();
};

/**
 * Waves B/D/E Commercial Depth Application Service:
 * Wires BG-07, BG-09, BG-17, BG-18, BG-20, BG-22, BG-25, BG-26 pure domain engines to durable PostgreSQL stores.
 * Never mixes currencies, never fabricates verified revenue, and never authorizes external dispatch (O-ACTIONS HOLD).
 */
export class CommercialDepthService {
  private readonly clock: () => Date;

  constructor(
    private readonly store: CommercialDepthStore,
    clock?: () => Date,
    private readonly lifecycleSuppression?: LifecycleSuppressionPort | null,
  ) {
    this.clock = clock ?? (() => new Date());
  }

  private authed(ctx: AuthContext | null, roles: readonly AuthContext['role'][]): AuthContext {
    if (!ctx) throw new CommercialDepthError('UNAUTHENTICATED', 401);
    if (ctx.isDemo || !roles.includes(ctx.role)) throw new CommercialDepthError('FORBIDDEN', 403);
    return ctx;
  }

  // ---------------------------------------------------------------- BG-22 Service Cases
  async createServiceCase(ctx: AuthContext | null, body: unknown): Promise<{ readonly serviceCase: ServiceCaseRecord }> {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const customerId = str(body.customerId, 'customerId', 36, 36);
    if (!UUID_RE.test(customerId)) return bad('INPUT_INVALID', 'customerId');
    const orderId = body.orderId === undefined || body.orderId === null ? null : str(body.orderId, 'orderId', 36, 36);
    if (orderId && !UUID_RE.test(orderId)) return bad('INPUT_INVALID', 'orderId');
    const convs = Array.isArray(body.linkedConversationIds) ? body.linkedConversationIds : [];
    if (convs.length > 20 || convs.some((c) => typeof c !== 'string' || !c.trim() || c.length > 128)) {
      return bad('INPUT_INVALID', 'linkedConversationIds');
    }
    const serviceCase = await this.store.createServiceCase(a, {
      customerId,
      orderId,
      title: str(body.title, 'title', 1, 300),
      category: body.category === undefined ? 'general_support' : str(body.category, 'category', 1, 80),
      severity: body.severity === undefined ? 'normal' : oneOf(body.severity, SEVERITIES, 'severity'),
      ownerUserId: a.role === 'sales'
        ? a.userId
        : (body.ownerUserId === undefined || body.ownerUserId === null ? a.userId : str(body.ownerUserId, 'ownerUserId', 1, 128)),
      linkedConversationIds: convs.map((c) => String(c).trim()),
      responseSlaDueAt: isoOrNull(body.responseSlaDueAt, 'responseSlaDueAt'),
      resolutionSlaDueAt: isoOrNull(body.resolutionSlaDueAt, 'resolutionSlaDueAt'),
    });
    await this.lifecycleSuppression?.onServiceCaseOpenedOrReopened(a, {
      customerId,
      caseId: serviceCase.id,
    });
    return Object.freeze({ serviceCase });
  }

  async listServiceCases(
    ctx: AuthContext | null,
    query: { customerId?: string; status?: string; limit?: number },
  ): Promise<{ readonly items: readonly ServiceCaseRecord[] }> {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (query.customerId && !UUID_RE.test(query.customerId)) return bad('INPUT_INVALID', 'customerId');
    const status = query.status === undefined
      ? undefined
      : oneOf(
          query.status,
          ['new', 'assigned', 'in_progress', 'waiting_customer', 'waiting_internal', 'escalated', 'resolved', 'closed', 'reopened'] as const,
          'status',
        );
    const items = await this.store.listServiceCases(a.workspaceId, {
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(status ? { status } : {}),
      ...(a.role === 'sales' ? { scopedSalesUserId: a.userId } : {}),
      limit: Math.min(Math.max(Math.trunc(query.limit ?? 50), 1), 200),
    });
    return Object.freeze({ items });
  }

  async applyServiceCaseEvent(ctx: AuthContext | null, caseId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!UUID_RE.test(caseId)) return bad('INPUT_INVALID', 'caseId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const eventType = oneOf(body.type, CASE_EVENTS, 'type');
    const existing = await this.store.getServiceCase(a.workspaceId, caseId);
    if (!existing) throw new CommercialDepthError('SERVICE_CASE_NOT_FOUND', 404);
    // QA P1-2 (I-09): Sales can only mutate their own service cases.
    if (a.role === 'sales' && existing.ownerUserId !== a.userId && existing.createdBy !== a.userId) {
      throw new CommercialDepthError('FORBIDDEN', 403);
    }

    const state: ServiceCaseState = {
      caseId: existing.id,
      linkedConversationIds: existing.linkedConversationIds,
      status: existing.status === 'waiting_internal' || existing.status === 'escalated' ? 'in_progress' : existing.status,
      responseSlaSatisfied: Boolean(existing.responseSlaSatisfiedAt),
      resolutionSlaSatisfied: Boolean(existing.resolvedAt && existing.status === 'resolved'),
      reopenCount: existing.reopenCount,
    };

    const next = eventType === 'link_verified_conversation'
      ? applyServiceCaseEvent(state, { type: 'link_verified_conversation', conversationId: str(body.conversationId, 'conversationId', 1, 128) })
      : applyServiceCaseEvent(state, { type: eventType });

    const nowIso = this.clock().toISOString();
    const responseSlaSatisfiedAt = next.responseSlaSatisfied ? (existing.responseSlaSatisfiedAt ?? nowIso) : null;
    const resolvedAt = next.resolutionSlaSatisfied ? (existing.resolvedAt ?? nowIso) : null;
    const resolutionNote = eventType === 'resolve_issue' && typeof body.resolutionNote === 'string' && body.resolutionNote.trim()
      ? body.resolutionNote.trim().slice(0, 1000)
      : existing.resolutionNote;

    const updated = await this.store.updateServiceCase(a, {
      caseId,
      status: next.status as ServiceCaseStatus,
      linkedConversationIds: next.linkedConversationIds,
      responseSlaSatisfiedAt,
      resolvedAt,
      resolutionNote,
      reopenCount: next.reopenCount,
      auditEventType: `service_case.${eventType}`,
    });
    if (!updated) throw new CommercialDepthError('SERVICE_CASE_NOT_FOUND', 404);
    if (eventType === 'reopen_after_failed_fix') {
      await this.lifecycleSuppression?.onServiceCaseOpenedOrReopened(a, {
        customerId: updated.customerId,
        caseId: updated.id,
        reason: 'REOPENED_SERVICE_CASE_SUPPRESSES_SALES_PUSH',
      });
    }
    return Object.freeze({
      serviceCase: updated,
      responseSlaSatisfied: next.responseSlaSatisfied,
      resolutionSlaSatisfied: next.resolutionSlaSatisfied,
    });
  }

  // ---------------------------------------------------------------- BG-18 / BG-26 Scoped Forecast
  async getScopedForecast(ctx: AuthContext | null, query: { periodStartDate?: string; periodEndDate?: string }) {
    const a = this.authed(ctx, ['admin', 'manager']);
    const today = this.clock().toISOString().slice(0, 10);
    const periodStartDate = query.periodStartDate ?? `${today.slice(0, 7)}-01`;
    const periodEndDate = query.periodEndDate ?? `${today.slice(0, 7)}-31`;
    if (!DATE_RE.test(periodStartDate) || !DATE_RE.test(periodEndDate) || periodStartDate > periodEndDate) {
      return bad('INPUT_INVALID', 'periodStartDate/periodEndDate must be valid YYYY-MM-DD range');
    }
    const deals = await this.store.listForecastDeals(a.workspaceId);
    const byCurrency = computeScopedPipelineForecast({ deals, periodStartDate, periodEndDate });
    return Object.freeze({
      workspaceId: a.workspaceId,
      periodStartDate,
      periodEndDate,
      byCurrency,
      mixedCurrencySummed: false as const,
      isVerifiedRevenue: false as const,
    });
  }

  // ---------------------------------------------------------------- BG-20 Order Cohort vs Cash Period
  async getRevenuePeriods(ctx: AuthContext | null, query: { asOfIso?: string }) {
    const a = this.authed(ctx, ['admin', 'manager']);
    const asOfIso = isoOrNull(query.asOfIso, 'asOfIso') ?? this.clock().toISOString();
    const { orders, paymentEvents } = await this.store.listRevenueOrdersAndPayments(a.workspaceId);
    const byCurrency = computeOrderCohortAndCashPeriodRevenue({ orders, paymentEvents, asOfIso });
    return Object.freeze({
      workspaceId: a.workspaceId,
      asOfIso,
      byCurrency,
      mixedCurrencySummed: false as const,
      disclosure: 'Order cohort (order creation month) and verified cash period (payment/refund event month) are reported separately per currency.',
    });
  }

  // ---------------------------------------------------------------- BG-25 Attribution Conservation
  async getConservedAttribution(ctx: AuthContext | null, query: { model?: string }) {
    const a = this.authed(ctx, ['admin', 'manager']);
    const model = query.model === undefined ? 'last_touch' : oneOf(query.model, ATTRIBUTION_MODELS, 'model');
    const orders = await this.store.listAttributionOrders(a.workspaceId);
    const byCurrency = computeConservedAttributionByCurrency({ orders, model });
    return Object.freeze({
      workspaceId: a.workspaceId,
      model,
      byCurrency,
      causalAttributionClaimed: false as const,
    });
  }

  // ---------------------------------------------------------------- BG-17 Deterministic Pricing
  async evaluatePricing(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const productId = str(body.productId, 'productId', 36, 36);
    if (!UUID_RE.test(productId)) return bad('INPUT_INVALID', 'productId');
    const quantity = Number(body.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) return bad('INPUT_INVALID', 'quantity');
    const customerSegment = oneOf(body.customerSegment ?? 'new_buyer', SEGMENTS, 'customerSegment');
    const requestedManualDiscountPct = body.requestedManualDiscountPct === undefined ? 0 : Number(body.requestedManualDiscountPct);
    if (!Number.isFinite(requestedManualDiscountPct) || requestedManualDiscountPct < 0 || requestedManualDiscountPct > 100) {
      return bad('INPUT_INVALID', 'requestedManualDiscountPct');
    }
    const snapshot = await this.store.loadCatalogPricingSnapshot(a.workspaceId, productId);
    if (!snapshot) throw new CommercialDepthError('PRODUCT_NOT_FOUND', 404);
    return evaluateDeterministicPricing({
      catalogUnitPriceMinor: snapshot.unitPriceMinor,
      quantity,
      currency: snapshot.currency,
      customerSegment,
      asOfIso: this.clock().toISOString(),
      promotions: snapshot.promotions,
      requestedManualDiscountPct,
      salesMaxDiscountPct: snapshot.salesMaxDiscountPct,
    });
  }

  // ---------------------------------------------------------------- BG-07 / BG-09 Policy Evaluators
  async evaluateReclaimPolicy(ctx: AuthContext | null, body: unknown) {
    this.authed(ctx, ['admin', 'manager']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const lastActivityAtIso = isoOrNull(body.lastActivityAtIso, 'lastActivityAtIso');
    if (!lastActivityAtIso) return bad('INPUT_INVALID', 'lastActivityAtIso required');
    const inactivityThresholdHours = Number(body.inactivityThresholdHours ?? 24);
    if (!Number.isFinite(inactivityThresholdHours) || inactivityThresholdHours <= 0 || inactivityThresholdHours > 8760) {
      return bad('INPUT_INVALID', 'inactivityThresholdHours');
    }
    return evaluateReclaimEligibility({
      nowIso: this.clock().toISOString(),
      lastActivityAtIso,
      inactivityThresholdHours,
      acceptedByOwner: Boolean(body.acceptedByOwner),
      nextValidAppointmentIso: isoOrNull(body.nextValidAppointmentIso, 'nextValidAppointmentIso'),
      nurtureRevisitAtIso: isoOrNull(body.nurtureRevisitAtIso, 'nurtureRevisitAtIso'),
      protectedRelationship: Boolean(body.protectedRelationship),
    });
  }

  async evaluateNurturePolicy(ctx: AuthContext | null, body: unknown) {
    this.authed(ctx, ['admin', 'manager']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const currentStatus = oneOf(
      body.currentStatus ?? 'nurture_active',
      ['nurture_active', 'delayed_demand', 'revisit_scheduled', 'paused'] as const,
      'currentStatus',
    );
    // O-ACTIONS HOLD: externalSendGrantActive is ALWAYS forced false until Owner lifts O-ACTIONS.
    return evaluateNurtureStopTrigger({
      currentStatus,
      customerOptedOut: Boolean(body.customerOptedOut),
      customerReplied: Boolean(body.customerReplied),
      hasVerifiedPurchaseOrWon: Boolean(body.hasVerifiedPurchaseOrWon),
      hasOpenComplaintOrCase: Boolean(body.hasOpenComplaintOrCase),
      externalSendGrantActive: false,
    });
  }
}
