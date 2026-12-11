import { Controller, Get, Header, Headers, HttpException, Inject, Query } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  ALLOWED_POS_ORDER_PAYMENT_STATUSES,
  POS_ORDER_OBSERVATION_STORE,
  POS_ORDER_REVENUE_TRUTH_NOTICE,
  type ListPosOrderObservationsOptions,
  type PosOrderObservationStorePort,
  type PosOrderPaymentStatus,
} from '../ports/pos-order-observation';

// I-09: Unfiltered workspace-wide POS order observations are restricted to admin/manager
// until customer-scoped POS projection lands in CCX W1.
const ALLOWED_ROLES: ReadonlySet<AuthContext['role']> = new Set(['admin', 'manager']);
const ALLOWED_QUERY_KEYS: ReadonlySet<string> = new Set([
  'shopId',
  'matchedCustomerId',
  'externalCustomerId',
  'paymentStatus',
  'limit',
]);
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

function validateSafeQueryString(raw: unknown, fieldName: string, maxLen: number): string {
  if (typeof raw !== 'string') {
    throw new HttpException({ code: 'INPUT_INVALID', message: `${fieldName} must be a string` }, 400);
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new HttpException({ code: 'INPUT_INVALID', message: `${fieldName} format is invalid` }, 400);
  }
  return trimmed;
}

function parseQuery(rawQuery: Record<string, unknown> | undefined): ListPosOrderObservationsOptions {
  if (!rawQuery || typeof rawQuery !== 'object' || Array.isArray(rawQuery)) return {};
  for (const key of Object.keys(rawQuery)) {
    if (!ALLOWED_QUERY_KEYS.has(key)) {
      throw new HttpException({ code: 'INPUT_INVALID', message: `Unsupported query parameter: ${key}` }, 400);
    }
  }

  let shopId: string | undefined;
  let matchedCustomerId: string | undefined;
  let externalCustomerId: string | undefined;
  let paymentStatus: PosOrderPaymentStatus | undefined;
  let limit: number | undefined;

  if (rawQuery.shopId !== undefined && rawQuery.shopId !== '') {
    shopId = validateSafeQueryString(rawQuery.shopId, 'shopId', 160);
  }
  if (rawQuery.matchedCustomerId !== undefined && rawQuery.matchedCustomerId !== '') {
    const id = validateSafeQueryString(rawQuery.matchedCustomerId, 'matchedCustomerId', 64);
    if (!UUID_RE.test(id)) {
      throw new HttpException({ code: 'INPUT_INVALID', message: 'matchedCustomerId must be a valid UUID' }, 400);
    }
    matchedCustomerId = id;
  }
  if (rawQuery.externalCustomerId !== undefined && rawQuery.externalCustomerId !== '') {
    externalCustomerId = validateSafeQueryString(rawQuery.externalCustomerId, 'externalCustomerId', 160);
  }
  if (rawQuery.paymentStatus !== undefined && rawQuery.paymentStatus !== '') {
    const status = validateSafeQueryString(rawQuery.paymentStatus, 'paymentStatus', 64) as PosOrderPaymentStatus;
    if (!ALLOWED_POS_ORDER_PAYMENT_STATUSES.has(status)) {
      throw new HttpException({ code: 'INPUT_INVALID', message: 'Unsupported paymentStatus filter' }, 400);
    }
    paymentStatus = status;
  }
  if (rawQuery.limit !== undefined && rawQuery.limit !== '') {
    const parsed = Number(rawQuery.limit);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 200) {
      throw new HttpException({ code: 'INPUT_INVALID', message: 'limit must be an integer between 1 and 200' }, 400);
    }
    limit = parsed;
  }

  return {
    ...(shopId ? { shopId } : {}),
    ...(matchedCustomerId ? { matchedCustomerId } : {}),
    ...(externalCustomerId ? { externalCustomerId } : {}),
    ...(paymentStatus ? { paymentStatus } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

/**
 * Read-only Pancake POS Order Observation Context Controller (`GET /v1/crm/pos-orders`).
 *
 * Surfaces typed POS orders as unverified operational context (ADR-008) —
 * NEVER Verified Revenue, NEVER synthetic conversations, NEVER Attention SLA triggers.
 */
@Controller('crm/pos-orders')
export class PosOrderContextController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(POS_ORDER_OBSERVATION_STORE) private readonly store: PosOrderObservationStorePort,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async listOrders(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown> = {},
  ) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx?.workspaceId || !ctx.userId) {
      throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    }
    if (ctx.isDemo || !ALLOWED_ROLES.has(ctx.role)) {
      throw new HttpException({ code: 'FORBIDDEN' }, 403);
    }
    const options = parseQuery(query);
    const items = await this.store.listOrders(ctx.workspaceId, options);
    return {
      workspaceId: ctx.workspaceId,
      items,
      revenueTruthNotice: POS_ORDER_REVENUE_TRUTH_NOTICE,
      verifiedRevenueMutated: false as const,
    };
  }
}
