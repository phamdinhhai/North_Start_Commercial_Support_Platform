import type { AuthContext } from './auth';

/**
 * Persistent Waves D & E lifecycle port:
 * BG-17 Pricing Policy CRUD, BG-21 Customer Onboarding Plans/Steps,
 * BG-23 Retention Schedules (auto-suppressed on open Service Case / opt-out),
 * BG-24 Marketing Initiatives, BG-28 Optimization Experiments (zero external mutation).
 */
export const POST_SALE_MARKETING_STORE = Symbol('POST_SALE_MARKETING_STORE');

export class PostSaleMarketingError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export type PricingPolicyKind = 'sales_discount_cap' | 'promotion' | 'segment_price_book';
export type PricingSegment = 'all' | 'new_buyer' | 'former_buyer' | 'vip' | 'b2b';

export interface PricingPolicyRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly policyCode: string;
  readonly displayName: string;
  readonly policyKind: PricingPolicyKind;
  readonly eligibleSegment: PricingSegment;
  readonly discountPct: number;
  readonly maxSalesDiscountPct: number | null;
  readonly allowStacking: boolean;
  readonly effectiveFrom: string;
  readonly effectiveUntil: string | null;
  readonly active: boolean;
  readonly version: number;
  readonly createdBy: string;
  readonly createdAt: string;
}

export type OnboardingHandoffStatus = 'pending_ack' | 'rejected' | 'accepted' | 'in_progress' | 'completed' | 'blocked';
export type OnboardingStepStatus = 'pending' | 'in_progress' | 'completed' | 'blocked';

export interface OnboardingStepRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly planId: string;
  readonly stepOrder: number;
  readonly title: string;
  readonly status: OnboardingStepStatus;
  readonly evidenceRef: string | null;
  readonly completedBy: string | null;
  readonly completedAt: string | null;
}

export interface OnboardingPlanRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly orderId: string | null;
  readonly dealId: string | null;
  readonly ownerUserId: string | null;
  readonly handoffStatus: OnboardingHandoffStatus;
  readonly rejectionReason: string | null;
  readonly dueAt: string | null;
  readonly completedAt: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly steps: readonly OnboardingStepRecord[];
}

export type RetentionHealthStatus = 'healthy' | 'watch' | 'at_risk' | 'unknown';

export interface RetentionScheduleRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly customerId: string;
  readonly parentOrderId: string | null;
  readonly parentDealId: string | null;
  readonly renewalDueAt: string;
  readonly healthStatus: RetentionHealthStatus;
  readonly suppressedReason: string | null;
  readonly lastCheckinAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type InitiativeStatus = 'draft' | 'active' | 'paused' | 'completed' | 'archived';

export interface MarketingInitiativeRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly code: string;
  readonly displayName: string;
  readonly goalDescription: string | null;
  readonly productCode: string | null;
  readonly budgetMinor: number | null;
  readonly currency: string | null;
  readonly linkedCampaignRefs: readonly string[];
  readonly startDate: string | null;
  readonly endDate: string | null;
  readonly status: InitiativeStatus;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ExperimentDecision = 'accepted_manual_applied' | 'rejected' | 'held';

export interface OptimizationExperimentRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly proposalId: string | null;
  readonly provider: string;
  readonly targetEntityRef: string;
  readonly hypothesis: string;
  readonly decision: ExperimentDecision;
  readonly appliedBy: string | null;
  readonly appliedAt: string | null;
  readonly baselineMetrics: Readonly<Record<string, unknown>>;
  readonly postMetrics: Readonly<Record<string, unknown>> | null;
  readonly evaluationCaveats: string | null;
  readonly evaluatedAt: string | null;
  readonly createdAt: string;
}

export interface PostSaleAndMarketingStore {
  createPricingPolicy(ctx: AuthContext, input: {
    readonly policyCode: string;
    readonly displayName: string;
    readonly policyKind: PricingPolicyKind;
    readonly eligibleSegment: PricingSegment;
    readonly discountPct: number;
    readonly maxSalesDiscountPct: number | null;
    readonly allowStacking: boolean;
    readonly effectiveFrom: string;
    readonly effectiveUntil: string | null;
  }): Promise<PricingPolicyRecord>;
  listPricingPolicies(workspaceId: string): Promise<readonly PricingPolicyRecord[]>;

  createOnboardingPlan(ctx: AuthContext, input: {
    readonly customerId: string;
    readonly orderId: string | null;
    readonly dealId: string | null;
    readonly ownerUserId: string | null;
    readonly dueAt: string | null;
    readonly stepTitles: readonly string[];
  }): Promise<OnboardingPlanRecord>;
  getOnboardingPlan(workspaceId: string, planId: string): Promise<OnboardingPlanRecord | null>;
  listOnboardingPlans(workspaceId: string, filter: { readonly customerId?: string; readonly scopedSalesUserId?: string; readonly limit: number }): Promise<readonly OnboardingPlanRecord[]>;
  updateOnboardingHandoff(ctx: AuthContext, input: {
    readonly planId: string;
    readonly handoffStatus: OnboardingHandoffStatus;
    readonly rejectionReason: string | null;
  }): Promise<OnboardingPlanRecord | null>;
  updateOnboardingStep(ctx: AuthContext, input: {
    readonly planId: string;
    readonly stepId: string;
    readonly status: OnboardingStepStatus;
    readonly evidenceRef: string | null;
  }): Promise<OnboardingPlanRecord | null>;

  checkCustomerSalesAccess(actor: AuthContext, customerId: string): Promise<'ok' | 'not_found' | 'forbidden'>;
  detectRetentionSuppression(workspaceId: string, customerId: string): Promise<string | null>;
  createRetentionSchedule(ctx: AuthContext, input: {
    readonly customerId: string;
    readonly parentOrderId: string | null;
    readonly parentDealId: string | null;
    readonly renewalDueAt: string;
    readonly healthStatus: RetentionHealthStatus;
    readonly suppressedReason: string | null;
  }): Promise<RetentionScheduleRecord>;
  listRetentionSchedules(workspaceId: string, filter: { readonly customerId?: string; readonly scopedSalesUserId?: string; readonly limit: number }): Promise<readonly RetentionScheduleRecord[]>;

  createInitiative(ctx: AuthContext, input: {
    readonly code: string;
    readonly displayName: string;
    readonly goalDescription: string | null;
    readonly productCode: string | null;
    readonly budgetMinor: number | null;
    readonly currency: string | null;
    readonly linkedCampaignRefs: readonly string[];
    readonly startDate: string | null;
    readonly endDate: string | null;
    readonly status: InitiativeStatus;
  }): Promise<MarketingInitiativeRecord>;
  listInitiatives(workspaceId: string, limit: number): Promise<readonly MarketingInitiativeRecord[]>;

  createExperiment(ctx: AuthContext, input: {
    readonly proposalId: string | null;
    readonly provider: string;
    readonly targetEntityRef: string;
    readonly hypothesis: string;
    readonly decision: ExperimentDecision;
    readonly baselineMetrics: Readonly<Record<string, unknown>>;
  }): Promise<OptimizationExperimentRecord>;
  listExperiments(workspaceId: string, limit: number): Promise<readonly OptimizationExperimentRecord[]>;
  recordExperimentOutcome(ctx: AuthContext, input: {
    readonly experimentId: string;
    readonly postMetrics: Readonly<Record<string, unknown>>;
    readonly evaluationCaveats: string;
  }): Promise<OptimizationExperimentRecord | null>;
}
