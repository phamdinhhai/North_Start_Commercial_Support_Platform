import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  MarketingInitiativeRecord,
  OnboardingHandoffStatus,
  OnboardingPlanRecord,
  OnboardingStepRecord,
  OnboardingStepStatus,
  OptimizationExperimentRecord,
  PostSaleAndMarketingStore,
  PricingPolicyRecord,
  RetentionScheduleRecord,
} from '../../ports/post-sale-and-marketing';

/** Local/test in-memory store for PostSaleAndMarketingService (durable modes use PgPostSaleAndMarketingStore). */
export class InMemoryPostSaleAndMarketingStore implements PostSaleAndMarketingStore {
  private readonly policies = new Map<string, PricingPolicyRecord>();
  private readonly plans = new Map<string, OnboardingPlanRecord>();
  private readonly retentions = new Map<string, RetentionScheduleRecord>();
  private readonly initiatives = new Map<string, MarketingInitiativeRecord>();
  private readonly experiments = new Map<string, OptimizationExperimentRecord>();
  private readonly suppressions = new Map<string, string>();
  private readonly customerOwners = new Map<string, Set<string> | null>();

  setRetentionSuppression(workspaceId: string, customerId: string, reason: string | null): void {
    const key = `${workspaceId}:${customerId}`;
    if (reason) this.suppressions.set(key, reason);
    else this.suppressions.delete(key);
  }

  setCustomerOwners(workspaceId: string, customerId: string, ownerUserIds: readonly string[] | null): void {
    const key = `${workspaceId}:${customerId}`;
    this.customerOwners.set(key, ownerUserIds === null ? null : new Set(ownerUserIds));
  }

  async checkCustomerSalesAccess(actor: AuthContext, customerId: string): Promise<'ok' | 'not_found' | 'forbidden'> {
    const key = `${actor.workspaceId}:${customerId}`;
    if (this.customerOwners.has(key) && this.customerOwners.get(key) === null) return 'not_found';
    if (actor.role === 'admin' || actor.role === 'manager') return 'ok';
    if (actor.role !== 'sales') return 'forbidden';
    const owners = this.customerOwners.get(key);
    if (!owners) return 'ok';
    return owners.has(actor.userId) ? 'ok' : 'forbidden';
  }

  async createPricingPolicy(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createPricingPolicy']>[1]) {
    const mv = [...this.policies.values()].filter((p) => p.workspaceId === ctx.workspaceId && p.policyCode === i.policyCode).reduce((m, p) => Math.max(m, p.version), 0);
    const rec: PricingPolicyRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, ...i, active: true, version: mv + 1, createdBy: ctx.userId, createdAt: new Date().toISOString(),
    });
    this.policies.set(rec.id, rec);
    return rec;
  }

  async listPricingPolicies(workspaceId: string) {
    return [...this.policies.values()].filter((p) => p.workspaceId === workspaceId);
  }

  async createOnboardingPlan(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createOnboardingPlan']>[1]) {
    const now = new Date().toISOString();
    const id = randomUUID();
    const steps: OnboardingStepRecord[] = i.stepTitles.map((title, idx) => Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, planId: id, stepOrder: idx + 1, title,
      status: 'pending' as const, evidenceRef: null, completedBy: null, completedAt: null,
    }));
    const rec: OnboardingPlanRecord = Object.freeze({
      id, workspaceId: ctx.workspaceId, customerId: i.customerId, orderId: i.orderId, dealId: i.dealId,
      ownerUserId: i.ownerUserId, handoffStatus: 'pending_ack', rejectionReason: null, dueAt: i.dueAt,
      completedAt: null, createdBy: ctx.userId, createdAt: now, updatedAt: now, steps: Object.freeze(steps),
    });
    this.plans.set(id, rec);
    return rec;
  }

  async getOnboardingPlan(workspaceId: string, planId: string) {
    const p = this.plans.get(planId);
    return p && p.workspaceId === workspaceId ? p : null;
  }

  async listOnboardingPlans(workspaceId: string, f: { customerId?: string; scopedSalesUserId?: string; limit: number }) {
    return [...this.plans.values()]
      .filter((p) => p.workspaceId === workspaceId && (!f.customerId || p.customerId === f.customerId)
        && (!f.scopedSalesUserId || p.ownerUserId === f.scopedSalesUserId || p.createdBy === f.scopedSalesUserId))
      .slice(0, f.limit);
  }

  async updateOnboardingHandoff(ctx: AuthContext, i: { readonly planId: string; readonly handoffStatus: OnboardingHandoffStatus; readonly rejectionReason: string | null }) {
    const cur = this.plans.get(i.planId);
    if (!cur || cur.workspaceId !== ctx.workspaceId) return null;
    const now = new Date().toISOString();
    const next: OnboardingPlanRecord = Object.freeze({
      ...cur, handoffStatus: i.handoffStatus, rejectionReason: i.rejectionReason,
      completedAt: i.handoffStatus === 'completed' ? now : cur.completedAt, updatedAt: now,
    });
    this.plans.set(next.id, next);
    return next;
  }

  async updateOnboardingStep(ctx: AuthContext, i: { readonly planId: string; readonly stepId: string; readonly status: OnboardingStepStatus; readonly evidenceRef: string | null }) {
    const cur = this.plans.get(i.planId);
    if (!cur || cur.workspaceId !== ctx.workspaceId || !cur.steps.some((s) => s.id === i.stepId)) return null;
    const now = new Date().toISOString();
    const steps = cur.steps.map((s) => s.id !== i.stepId ? s : Object.freeze({
      ...s, status: i.status, evidenceRef: i.evidenceRef ?? s.evidenceRef,
      completedBy: i.status === 'completed' ? ctx.userId : s.completedBy,
      completedAt: i.status === 'completed' ? now : s.completedAt,
    }));
    const allDone = steps.every((s) => s.status === 'completed');
    const next: OnboardingPlanRecord = Object.freeze({
      ...cur, handoffStatus: allDone ? 'completed' : 'in_progress', completedAt: allDone ? now : cur.completedAt,
      updatedAt: now, steps: Object.freeze(steps),
    });
    this.plans.set(next.id, next);
    return next;
  }

  async detectRetentionSuppression(workspaceId: string, customerId: string) {
    return this.suppressions.get(`${workspaceId}:${customerId}`) ?? null;
  }

  async createRetentionSchedule(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createRetentionSchedule']>[1]) {
    const now = new Date().toISOString();
    const rec: RetentionScheduleRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, ...i, lastCheckinAt: null, createdAt: now, updatedAt: now,
    });
    this.retentions.set(rec.id, rec);
    return rec;
  }

  async listRetentionSchedules(workspaceId: string, f: { customerId?: string; scopedSalesUserId?: string; limit: number }) {
    return [...this.retentions.values()]
      .filter((r) => {
        if (r.workspaceId !== workspaceId) return false;
        if (f.customerId && r.customerId !== f.customerId) return false;
        if (f.scopedSalesUserId) {
          const owners = this.customerOwners.get(`${workspaceId}:${r.customerId}`);
          if (owners && !owners.has(f.scopedSalesUserId)) return false;
        }
        return true;
      })
      .slice(0, f.limit);
  }

  async createInitiative(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createInitiative']>[1]) {
    const now = new Date().toISOString();
    const rec: MarketingInitiativeRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, ...i, createdBy: ctx.userId, createdAt: now, updatedAt: now,
    });
    this.initiatives.set(rec.id, rec);
    return rec;
  }

  async listInitiatives(workspaceId: string, limit: number) {
    return [...this.initiatives.values()].filter((i) => i.workspaceId === workspaceId).slice(0, limit);
  }

  async createExperiment(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createExperiment']>[1]) {
    const now = new Date().toISOString();
    const applied = i.decision === 'accepted_manual_applied';
    const rec: OptimizationExperimentRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, ...i,
      appliedBy: applied ? ctx.userId : null, appliedAt: applied ? now : null,
      postMetrics: null, evaluationCaveats: null, evaluatedAt: null, createdAt: now,
    });
    this.experiments.set(rec.id, rec);
    return rec;
  }

  async listExperiments(workspaceId: string, limit: number) {
    return [...this.experiments.values()].filter((e) => e.workspaceId === workspaceId).slice(0, limit);
  }

  async recordExperimentOutcome(ctx: AuthContext, i: { readonly experimentId: string; readonly postMetrics: Readonly<Record<string, unknown>>; readonly evaluationCaveats: string }) {
    const cur = this.experiments.get(i.experimentId);
    if (!cur || cur.workspaceId !== ctx.workspaceId) return null;
    const next: OptimizationExperimentRecord = Object.freeze({
      ...cur, postMetrics: i.postMetrics, evaluationCaveats: i.evaluationCaveats, evaluatedAt: new Date().toISOString(),
    });
    this.experiments.set(next.id, next);
    return next;
  }
}
