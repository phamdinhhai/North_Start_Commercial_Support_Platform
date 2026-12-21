import type { ConvertQuoteResult, CrmQuote } from '../../domain/revenue/revenue.types';
import type { AuthContext } from '../../ports/auth';
import {
  RevenueContinuityError,
  type PricingApprovalGuardPort,
  type RevenueContinuityStore,
} from '../../ports/revenue-continuity';
import { assertRevenueUuid } from './revenue-continuity.validation';
import { validateCreateQuoteBody } from './revenue-w1-validation';

export interface QuoteServiceDeps {
  readonly store: RevenueContinuityStore;
  readonly requireAuth: (ctx: AuthContext | null) => AuthContext;
  readonly requireRoles: (ctx: AuthContext | null, roles: readonly AuthContext['role'][]) => AuthContext;
  readonly requireAccessibleLead: (ctx: AuthContext, leadId: string) => Promise<unknown>;
  readonly requireAccessibleCustomer: (ctx: AuthContext, customerId: string) => Promise<void>;
  readonly pricingGuard?: PricingApprovalGuardPort | null;
  readonly filterVisibleItems: <T extends { readonly leadId: string | null; readonly customerId: string | null; readonly createdBy: string }>(
    authed: AuthContext,
    items: readonly T[],
  ) => Promise<readonly T[]>;
}

async function requireAccessibleQuote(
  deps: QuoteServiceDeps,
  authed: AuthContext,
  quoteId: string,
): Promise<CrmQuote> {
  const normalizedId = assertRevenueUuid(quoteId, 'quoteId');
  const quote = await deps.store.getQuote(authed.workspaceId, normalizedId);
  if (!quote) {
    throw new RevenueContinuityError('QUOTE_NOT_FOUND', 404, 'Quote not found');
  }
  if (authed.role === 'admin' || authed.role === 'manager') {
    return quote;
  }
  if (quote.leadId) {
    await deps.requireAccessibleLead(authed, quote.leadId);
  } else if (quote.createdBy !== authed.userId) {
    await deps.requireAccessibleCustomer(authed, quote.customerId);
  }
  return quote;
}

export async function listQuotesFlow(
  deps: QuoteServiceDeps,
  ctx: AuthContext | null,
  query: { readonly customerId?: string; readonly leadId?: string } = {},
): Promise<{ readonly items: readonly CrmQuote[] }> {
  const authed = deps.requireAuth(ctx);
  const normalizedLeadId = query.leadId ? assertRevenueUuid(query.leadId, 'leadId') : undefined;
  const normalizedCustomerId = query.customerId
    ? assertRevenueUuid(query.customerId, 'customerId')
    : undefined;

  if (normalizedLeadId) {
    await deps.requireAccessibleLead(authed, normalizedLeadId);
  }
  if (normalizedCustomerId) {
    await deps.requireAccessibleCustomer(authed, normalizedCustomerId);
  }

  if (authed.role === 'admin' || authed.role === 'manager') {
    const items = await deps.store.listQuotes(authed.workspaceId, {
      ...(normalizedLeadId ? { leadId: normalizedLeadId } : {}),
      ...(normalizedCustomerId ? { customerId: normalizedCustomerId } : {}),
    });
    return Object.freeze({ items });
  }

  if (authed.role === 'sales' && deps.store.supportsScopedOrderList) {
    const items = await deps.store.listQuotes(authed.workspaceId, {
      ...(normalizedLeadId ? { leadId: normalizedLeadId } : {}),
      ...(normalizedCustomerId ? { customerId: normalizedCustomerId } : {}),
      authorizedSalesUserId: authed.userId,
    });
    return Object.freeze({ items });
  }

  const rawQuotes = await deps.store.listQuotes(authed.workspaceId, {
    ...(normalizedLeadId ? { leadId: normalizedLeadId } : {}),
    ...(normalizedCustomerId ? { customerId: normalizedCustomerId } : {}),
  });
  const visible = await deps.filterVisibleItems(authed, rawQuotes);
  return Object.freeze({ items: visible });
}

export async function createQuoteFlow(
  deps: QuoteServiceDeps,
  ctx: AuthContext | null,
  body: unknown,
): Promise<{ readonly quote: CrmQuote }> {
  const authed = deps.requireRoles(ctx, ['admin', 'manager', 'sales']);
  const validated = validateCreateQuoteBody(body);

  let effectiveCustomerId = validated.customerId;
  let effectiveLeadId = validated.leadId;

  if (validated.parentQuoteId) {
    const parent = await requireAccessibleQuote(deps, authed, validated.parentQuoteId);
    if (effectiveCustomerId && effectiveCustomerId !== parent.customerId) {
      throw new RevenueContinuityError(
        'INPUT_INVALID',
        400,
        'Revised quote customerId must match parent quote customerId',
      );
    }
    effectiveCustomerId = parent.customerId;
    if (effectiveLeadId === null) {
      effectiveLeadId = parent.leadId;
    }
  }

  if (effectiveLeadId) {
    await deps.requireAccessibleLead(authed, effectiveLeadId);
  }
  if (effectiveCustomerId) {
    await deps.requireAccessibleCustomer(authed, effectiveCustomerId);
  }

  await deps.pricingGuard?.enforceSalesDiscountCap(authed, {
    leadId: effectiveLeadId,
    dealId: validated.dealId,
    lines: validated.lines,
    discountMinor: validated.discountMinor,
  });

  const quote = await deps.store.createQuote({
    workspaceId: authed.workspaceId,
    customerId: effectiveCustomerId,
    leadId: effectiveLeadId,
    dealId: validated.dealId,
    quoteNumber: validated.quoteNumber,
    parentQuoteId: validated.parentQuoteId,
    lines: validated.lines,
    discountMinor: validated.discountMinor,
    currency: validated.currency,
    validUntil: validated.validUntil,
    notes: validated.notes,
    actorId: authed.userId,
  });

  return Object.freeze({ quote });
}

export async function issueQuoteFlow(
  deps: QuoteServiceDeps,
  ctx: AuthContext | null,
  quoteId: string,
): Promise<{ readonly quote: CrmQuote }> {
  const authed = deps.requireRoles(ctx, ['admin', 'manager', 'sales']);
  const quote = await requireAccessibleQuote(deps, authed, quoteId);
  // Dimensional fix (P0): include line-level discounts & pre-discount gross subtotal
  // so line discounts are never dropped on issueQuote/convertQuoteToOrder.
  const lineGrossMinor = (quote.lineItems ?? []).reduce((acc, l) => acc + l.quantity * l.unitPriceMinor, 0);
  const lineDiscountMinor = (quote.lineItems ?? []).reduce((acc, l) => acc + Math.max(0, l.discountMinor ?? 0), 0);
  const preDiscountSubtotalMinor = lineGrossMinor > 0 ? lineGrossMinor : quote.subtotalMinor + lineDiscountMinor;
  const totalDiscountMinor = Math.max(lineDiscountMinor + quote.discountMinor, preDiscountSubtotalMinor - quote.totalMinor);
  await deps.pricingGuard?.enforceSalesDiscountCap(authed, {
    leadId: quote.leadId,
    dealId: quote.dealId,
    quoteId: quote.id,
    subtotalOverrideMinor: preDiscountSubtotalMinor,
    discountMinor: totalDiscountMinor,
  });
  const updated = await deps.store.issueQuote({
    workspaceId: authed.workspaceId,
    quoteId: quote.id,
    actorId: authed.userId,
  });
  return Object.freeze({ quote: updated });
}

export async function acceptQuoteFlow(
  deps: QuoteServiceDeps,
  ctx: AuthContext | null,
  quoteId: string,
): Promise<{ readonly quote: CrmQuote }> {
  const authed = deps.requireRoles(ctx, ['admin', 'manager', 'sales']);
  const quote = await requireAccessibleQuote(deps, authed, quoteId);
  const updated = await deps.store.acceptQuote({
    workspaceId: authed.workspaceId,
    quoteId: quote.id,
    actorId: authed.userId,
  });
  return Object.freeze({ quote: updated });
}

export async function convertQuoteToOrderFlow(
  deps: QuoteServiceDeps,
  ctx: AuthContext | null,
  quoteId: string,
): Promise<ConvertQuoteResult> {
  const authed = deps.requireRoles(ctx, ['admin', 'manager', 'sales']);
  const quote = await requireAccessibleQuote(deps, authed, quoteId);
  const lineGrossMinor = (quote.lineItems ?? []).reduce((acc, l) => acc + l.quantity * l.unitPriceMinor, 0);
  const lineDiscountMinor = (quote.lineItems ?? []).reduce((acc, l) => acc + Math.max(0, l.discountMinor ?? 0), 0);
  const preDiscountSubtotalMinor = lineGrossMinor > 0 ? lineGrossMinor : quote.subtotalMinor + lineDiscountMinor;
  const totalDiscountMinor = Math.max(lineDiscountMinor + quote.discountMinor, preDiscountSubtotalMinor - quote.totalMinor);
  await deps.pricingGuard?.enforceSalesDiscountCap(authed, {
    leadId: quote.leadId,
    dealId: quote.dealId,
    quoteId: quote.id,
    subtotalOverrideMinor: preDiscountSubtotalMinor,
    discountMinor: totalDiscountMinor,
  });
  return deps.store.convertQuoteToOrder({
    workspaceId: authed.workspaceId,
    quoteId: quote.id,
    actorId: authed.userId,
  });
}
