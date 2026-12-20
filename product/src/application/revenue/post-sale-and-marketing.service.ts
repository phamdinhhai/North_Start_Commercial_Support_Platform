import type { AuthContext } from '../../ports/auth';
import {
  PostSaleMarketingError,
  type ExperimentDecision,
  type InitiativeStatus,
  type OnboardingHandoffStatus,
  type OnboardingStepStatus,
  type PostSaleAndMarketingStore,
  type PricingPolicyKind,
  type PricingSegment,
  type RetentionHealthStatus,
} from '../../ports/post-sale-and-marketing';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const POLICY_KINDS: readonly PricingPolicyKind[] = ['sales_discount_cap', 'promotion', 'segment_price_book'];
const SEGMENTS: readonly PricingSegment[] = ['all', 'new_buyer', 'former_buyer', 'vip', 'b2b'];
const HANDOFF_STATUSES: readonly OnboardingHandoffStatus[] = ['accepted', 'rejected', 'in_progress', 'completed', 'blocked'];
const STEP_STATUSES: readonly OnboardingStepStatus[] = ['pending', 'in_progress', 'completed', 'blocked'];
const HEALTH_STATUSES: readonly RetentionHealthStatus[] = ['healthy', 'watch', 'at_risk', 'unknown'];
const INIT_STATUSES: readonly InitiativeStatus[] = ['draft', 'active', 'paused', 'completed', 'archived'];
const EXP_DECISIONS: readonly ExperimentDecision[] = ['accepted_manual_applied', 'rejected', 'held'];

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const bad = (code: string, msg?: string): never => { throw new PostSaleMarketingError(code, 400, msg); };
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
const uuidOrNull = (v: unknown, field: string): string | null => {
  if (v === undefined || v === null || v === '') return null;
  const s = str(v, field, 36, 36);
  if (!UUID_RE.test(s)) return bad('INPUT_INVALID', field);
  return s;
};
const strArr = (v: unknown, maxItems = 25): string[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > maxItems || v.some((x) => typeof x !== 'string' || !x.trim() || x.length > 250)) {
    return bad('INPUT_INVALID', 'invalid string array');
  }
  return v.map((x) => String(x).trim());
};

/**
 * Persistent Waves D & E service (BG-17, BG-21, BG-23, BG-24, BG-28).
 * Enforces RBAC/tenant boundaries (I-09), retention suppression on open service case/opt-out,
 * and O-ACTIONS HOLD (`externalPlatformMutated: false`).
 */
export class PostSaleAndMarketingService {
  constructor(
    private readonly store: PostSaleAndMarketingStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private authed(ctx: AuthContext | null, roles: readonly AuthContext['role'][]): AuthContext {
    if (!ctx) throw new PostSaleMarketingError('UNAUTHENTICATED', 401);
    if (ctx.isDemo || !roles.includes(ctx.role)) throw new PostSaleMarketingError('FORBIDDEN', 403);
    return ctx;
  }

  private async assertCustomerAccess(actor: AuthContext, customerId: string): Promise<void> {
    const verdict = await this.store.checkCustomerSalesAccess(actor, customerId);
    if (verdict === 'not_found') throw new PostSaleMarketingError('CUSTOMER_NOT_FOUND', 404);
    if (verdict === 'forbidden') throw new PostSaleMarketingError('FORBIDDEN', 403);
  }

  // ---------------------------------------------------------------- BG-17 Pricing Policies
  async createPricingPolicy(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const discountPct = Number(body.discountPct ?? 0);
    if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100) return bad('INPUT_INVALID', 'discountPct');
    const maxCapRaw = body.maxSalesDiscountPct === undefined || body.maxSalesDiscountPct === null ? null : Number(body.maxSalesDiscountPct);
    if (maxCapRaw !== null && (!Number.isFinite(maxCapRaw) || maxCapRaw < 0 || maxCapRaw > 100)) return bad('INPUT_INVALID', 'maxSalesDiscountPct');
    const policy = await this.store.createPricingPolicy(a, {
      policyCode: str(body.policyCode, 'policyCode', 1, 128),
      displayName: str(body.displayName, 'displayName', 1, 200),
      policyKind: oneOf(body.policyKind, POLICY_KINDS, 'policyKind'),
      eligibleSegment: body.eligibleSegment === undefined ? 'all' : oneOf(body.eligibleSegment, SEGMENTS, 'eligibleSegment'),
      discountPct,
      maxSalesDiscountPct: maxCapRaw,
      allowStacking: Boolean(body.allowStacking),
      effectiveFrom: isoOrNull(body.effectiveFrom, 'effectiveFrom') ?? this.clock().toISOString(),
      effectiveUntil: isoOrNull(body.effectiveUntil, 'effectiveUntil'),
    });
    return Object.freeze({ policy });
  }

  async listPricingPolicies(ctx: AuthContext | null) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    return Object.freeze({ items: await this.store.listPricingPolicies(a.workspaceId) });
  }

  // ---------------------------------------------------------------- BG-21 Customer Onboarding
  async createOnboardingPlan(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const customerId = str(body.customerId, 'customerId', 36, 36);
    if (!UUID_RE.test(customerId)) return bad('INPUT_INVALID', 'customerId');
    await this.assertCustomerAccess(a, customerId);
    const stepTitles = strArr(body.stepTitles, 20);
    const plan = await this.store.createOnboardingPlan(a, {
      customerId,
      orderId: uuidOrNull(body.orderId, 'orderId'),
      dealId: uuidOrNull(body.dealId, 'dealId'),
      ownerUserId: a.role === 'sales' ? a.userId : (typeof body.ownerUserId === 'string' && body.ownerUserId.trim() ? body.ownerUserId.trim() : a.userId),
      dueAt: isoOrNull(body.dueAt, 'dueAt'),
      stepTitles: stepTitles.length > 0 ? stepTitles : ['Xác nhận bàn giao triển khai', 'Kích hoạt tài khoản / dịch vụ', 'Kiểm tra chất lượng ban đầu'],
    });
    return Object.freeze({ plan });
  }

  async listOnboardingPlans(ctx: AuthContext | null, query: { customerId?: string; limit?: number }) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (query.customerId && !UUID_RE.test(query.customerId)) return bad('INPUT_INVALID', 'customerId');
    if (a.role === 'sales' && query.customerId) {
      await this.assertCustomerAccess(a, query.customerId);
    }
    const items = await this.store.listOnboardingPlans(a.workspaceId, {
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(a.role === 'sales' ? { scopedSalesUserId: a.userId } : {}),
      limit: Math.min(Math.max(Math.trunc(query.limit ?? 50), 1), 200),
    });
    return Object.freeze({ items });
  }

  async transitionOnboardingHandoff(ctx: AuthContext | null, planId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!UUID_RE.test(planId)) return bad('INPUT_INVALID', 'planId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const existing = await this.store.getOnboardingPlan(a.workspaceId, planId);
    if (!existing) throw new PostSaleMarketingError('ONBOARDING_PLAN_NOT_FOUND', 404);
    if (a.role === 'sales' && existing.ownerUserId !== a.userId && existing.createdBy !== a.userId) {
      throw new PostSaleMarketingError('FORBIDDEN', 403);
    }
    const handoffStatus = oneOf(body.handoffStatus, HANDOFF_STATUSES, 'handoffStatus');
    const rejectionReason = handoffStatus === 'rejected' ? str(body.rejectionReason, 'rejectionReason', 1, 500) : null;
    const plan = await this.store.updateOnboardingHandoff(a, { planId, handoffStatus, rejectionReason });
    if (!plan) throw new PostSaleMarketingError('ONBOARDING_PLAN_NOT_FOUND', 404);
    return Object.freeze({ plan });
  }

  async updateOnboardingStep(ctx: AuthContext | null, planId: string, stepId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!UUID_RE.test(planId) || !UUID_RE.test(stepId)) return bad('INPUT_INVALID', 'planId/stepId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const existing = await this.store.getOnboardingPlan(a.workspaceId, planId);
    if (!existing) throw new PostSaleMarketingError('ONBOARDING_PLAN_NOT_FOUND', 404);
    if (a.role === 'sales' && existing.ownerUserId !== a.userId && existing.createdBy !== a.userId) {
      throw new PostSaleMarketingError('FORBIDDEN', 403);
    }
    const status = oneOf(body.status, STEP_STATUSES, 'status');
    const evidenceRef = body.evidenceRef === undefined || body.evidenceRef === null ? null : str(body.evidenceRef, 'evidenceRef', 1, 256);
    const plan = await this.store.updateOnboardingStep(a, { planId, stepId, status, evidenceRef });
    if (!plan) throw new PostSaleMarketingError('ONBOARDING_STEP_NOT_FOUND', 404);
    return Object.freeze({ plan });
  }

  // ---------------------------------------------------------------- BG-23 Retention & Renewal Schedules
  async createRetentionSchedule(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const customerId = str(body.customerId, 'customerId', 36, 36);
    if (!UUID_RE.test(customerId)) return bad('INPUT_INVALID', 'customerId');
    await this.assertCustomerAccess(a, customerId);
    const renewalDueAt = isoOrNull(body.renewalDueAt, 'renewalDueAt');
    if (!renewalDueAt) return bad('INPUT_INVALID', 'renewalDueAt required');
    const suppressedReason = await this.store.detectRetentionSuppression(a.workspaceId, customerId);
    const healthStatus = suppressedReason
      ? 'at_risk'
      : (body.healthStatus === undefined ? 'unknown' : oneOf(body.healthStatus, HEALTH_STATUSES, 'healthStatus'));
    const schedule = await this.store.createRetentionSchedule(a, {
      customerId,
      parentOrderId: uuidOrNull(body.parentOrderId, 'parentOrderId'),
      parentDealId: uuidOrNull(body.parentDealId, 'parentDealId'),
      renewalDueAt,
      healthStatus,
      suppressedReason,
    });
    return Object.freeze({
      schedule,
      salesPushSuppressed: Boolean(suppressedReason),
      canDispatchExternalMessage: false as const,
    });
  }

  async listRetentionSchedules(ctx: AuthContext | null, query: { customerId?: string; limit?: number }) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (query.customerId && !UUID_RE.test(query.customerId)) return bad('INPUT_INVALID', 'customerId');
    if (a.role === 'sales' && query.customerId) {
      await this.assertCustomerAccess(a, query.customerId);
    }
    const items = await this.store.listRetentionSchedules(a.workspaceId, {
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(a.role === 'sales' ? { scopedSalesUserId: a.userId } : {}),
      limit: Math.min(Math.max(Math.trunc(query.limit ?? 50), 1), 200),
    });
    return Object.freeze({ items });
  }

  // ---------------------------------------------------------------- BG-24 Marketing Initiatives
  async createInitiative(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const budgetMinor = body.budgetMinor === undefined || body.budgetMinor === null ? null : Number(body.budgetMinor);
    if (budgetMinor !== null && (!Number.isInteger(budgetMinor) || budgetMinor < 0)) return bad('INPUT_INVALID', 'budgetMinor');
    const currency = body.currency === undefined || body.currency === null ? null : str(body.currency, 'currency', 3, 3).toUpperCase();
    if (currency && !CURRENCY_RE.test(currency)) return bad('INPUT_INVALID', 'currency');
    const startDate = body.startDate === undefined || body.startDate === null ? null : str(body.startDate, 'startDate', 10, 10);
    const endDate = body.endDate === undefined || body.endDate === null ? null : str(body.endDate, 'endDate', 10, 10);
    if ((startDate && !DATE_RE.test(startDate)) || (endDate && !DATE_RE.test(endDate))) return bad('INPUT_INVALID', 'startDate/endDate');
    const initiative = await this.store.createInitiative(a, {
      code: str(body.code, 'code', 1, 128),
      displayName: str(body.displayName, 'displayName', 1, 200),
      goalDescription: typeof body.goalDescription === 'string' && body.goalDescription.trim() ? body.goalDescription.trim().slice(0, 1000) : null,
      productCode: typeof body.productCode === 'string' && body.productCode.trim() ? body.productCode.trim().slice(0, 80) : null,
      budgetMinor,
      currency,
      linkedCampaignRefs: strArr(body.linkedCampaignRefs, 30),
      startDate,
      endDate,
      status: body.status === undefined ? 'active' : oneOf(body.status, INIT_STATUSES, 'status'),
    });
    return Object.freeze({ initiative });
  }

  async listInitiatives(ctx: AuthContext | null, limit?: number) {
    const a = this.authed(ctx, ['admin', 'manager']);
    return Object.freeze({ items: await this.store.listInitiatives(a.workspaceId, Math.min(Math.max(Math.trunc(limit ?? 50), 1), 200)) });
  }

  // ---------------------------------------------------------------- BG-28 Optimization Experiments
  async createExperiment(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const baseline = isObj(body.baselineMetrics) ? body.baselineMetrics : {};
    const experiment = await this.store.createExperiment(a, {
      proposalId: uuidOrNull(body.proposalId, 'proposalId'),
      provider: str(body.provider, 'provider', 1, 64),
      targetEntityRef: str(body.targetEntityRef, 'targetEntityRef', 1, 256),
      hypothesis: str(body.hypothesis, 'hypothesis', 1, 1000),
      decision: oneOf(body.decision, EXP_DECISIONS, 'decision'),
      baselineMetrics: baseline,
    });
    return Object.freeze({ experiment, externalPlatformMutated: false as const });
  }

  async listExperiments(ctx: AuthContext | null, limit?: number) {
    const a = this.authed(ctx, ['admin', 'manager']);
    return Object.freeze({ items: await this.store.listExperiments(a.workspaceId, Math.min(Math.max(Math.trunc(limit ?? 50), 1), 200)) });
  }

  async recordExperimentOutcome(ctx: AuthContext | null, experimentId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!UUID_RE.test(experimentId)) return bad('INPUT_INVALID', 'experimentId');
    if (!isObj(body) || !isObj(body.postMetrics)) return bad('INPUT_INVALID', 'postMetrics object required');
    const evaluationCaveats = str(body.evaluationCaveats, 'evaluationCaveats', 1, 1000);
    const experiment = await this.store.recordExperimentOutcome(a, {
      experimentId, postMetrics: body.postMetrics, evaluationCaveats,
    });
    if (!experiment) throw new PostSaleMarketingError('EXPERIMENT_NOT_FOUND', 404);
    return Object.freeze({ experiment, causalClaimed: false as const });
  }
}
