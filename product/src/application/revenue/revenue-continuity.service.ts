import type { LeadId } from '../../domain/lead/lead';
import type {
  CorroboratePaymentResult,
  CrmPaymentEvidence,
  OrderWithPaymentsAndRevenue,
  RevenueIntelligenceReport,
} from '../../domain/revenue/revenue.types';
import type { AuthContext } from '../../ports/auth';
import type { LeadAccessPolicy } from '../../ports/rbac';
import { RevenueContinuityError, type RevenueContinuityStore } from '../../ports/revenue-continuity';
import { canViewPilotLead } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import {
  assertRevenueUuid,
  validateCorroboratePaymentBody,
  validateCreateOrderBody,
  validateIntelligenceWindow,
  validateRecordPaymentBody,
} from './revenue-continuity.validation';

/**
 * Closed-Loop Revenue Continuity, Order/Payment Evidence & Multi-Model Attribution Service.
 *
 * Enforces canonical invariants:
 * - ADR-008 / I-01: Commercial Outcome (Won) != Order != Payment Evidence != Verified Revenue
 * - I-08: Only corroborated payments minus corroborated refunds count toward verifiedRevenueMinor;
 *         orders without corroborated payments surface verifiedRevenueStatus: 'UNKNOWN';
 *         mixed currencies are NEVER summed.
 * - I-05: Append-only payment evidence (refunds are separate append-only rows) & attribution records
 *         backed by atomic audit_record writes.
 * - I-09: Lead-scoped RBAC via PilotLoopService + LeadAccessPolicy (404 cross-workspace,
 *         403 unauthorized lead). Corroboration & Revenue Intelligence restricted to admin/manager.
 */
export class RevenueContinuityService {
  constructor(
    private readonly store: RevenueContinuityStore,
    private readonly pilotLoop: PilotLoopService,
    private readonly rbac: LeadAccessPolicy,
    private readonly clock: () => Date = () => new Date(),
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

  async listOrders(
    ctx: AuthContext | null,
    query: { readonly leadId?: string } = {},
  ): Promise<{ readonly items: readonly OrderWithPaymentsAndRevenue[] }> {
    const authed = this.requireAuth(ctx);
    const normalizedLeadId = query.leadId ? assertRevenueUuid(query.leadId, 'leadId') : undefined;
    if (normalizedLeadId) {
      await this.requireAccessibleLead(authed, normalizedLeadId);
    }

    const rawOrders = await this.store.listOrders(authed.workspaceId, {
      ...(normalizedLeadId ? { leadId: normalizedLeadId } : {}),
    });

    if (authed.role === 'admin' || authed.role === 'manager') {
      return Object.freeze({ items: rawOrders });
    }

    const accessCache = new Map<string, boolean>();
    const visible: OrderWithPaymentsAndRevenue[] = [];
    for (const order of rawOrders) {
      let allowed = accessCache.get(order.leadId);
      if (allowed === undefined) {
        const state = await this.pilotLoop.get(order.leadId as LeadId);
        allowed = Boolean(
          state &&
            state.lead.workspaceId === authed.workspaceId &&
            canViewPilotLead(authed, state, this.rbac),
        );
        accessCache.set(order.leadId, allowed);
      }
      if (allowed) visible.push(order);
    }

    return Object.freeze({ items: Object.freeze(visible) });
  }

  async createOrder(
    ctx: AuthContext | null,
    body: unknown,
  ): Promise<{ readonly order: OrderWithPaymentsAndRevenue }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    const validated = validateCreateOrderBody(body);
    await this.requireAccessibleLead(authed, validated.leadId);

    const order = await this.store.createOrder({
      workspaceId: authed.workspaceId,
      leadId: validated.leadId,
      dealId: validated.dealId,
      customerId: validated.customerId,
      externalOrderRef: validated.externalOrderRef,
      sourceSystem: validated.sourceSystem,
      grossAmountMinor: validated.grossAmountMinor,
      currency: validated.currency,
      notes: validated.notes,
      actorId: authed.userId,
    });

    return Object.freeze({ order });
  }

  async recordPaymentEvidence(
    ctx: AuthContext | null,
    orderId: string,
    body: unknown,
  ): Promise<{ readonly payment: CrmPaymentEvidence; readonly order: OrderWithPaymentsAndRevenue }> {
    const authed = this.requireRoles(ctx, ['admin', 'manager', 'sales']);
    const normalizedOrderId = assertRevenueUuid(orderId, 'orderId');
    const validated = validateRecordPaymentBody(body);

    const existingOrder = await this.store.getOrder(authed.workspaceId, normalizedOrderId);
    if (!existingOrder) {
      throw new RevenueContinuityError('ORDER_NOT_FOUND', 404, 'Order not found');
    }
    await this.requireAccessibleLead(authed, existingOrder.leadId);

    return this.store.recordPaymentEvidence({
      workspaceId: authed.workspaceId,
      orderId: normalizedOrderId,
      entryKind: validated.entryKind,
      amountMinor: validated.amountMinor,
      currency: validated.currency,
      paymentMethod: validated.paymentMethod,
      evidenceRef: validated.evidenceRef,
      occurredAt: validated.occurredAt,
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

    return this.store.corroboratePaymentEvidence({
      workspaceId: authed.workspaceId,
      paymentId: normalizedPaymentId,
      evidenceRef: validated.evidenceRef,
      note: validated.note,
      windowDays: validated.windowDays,
      actorId: authed.userId,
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
}
