import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  ExperimentDecision,
  InitiativeStatus,
  MarketingInitiativeRecord,
  OnboardingHandoffStatus,
  OnboardingPlanRecord,
  OnboardingStepRecord,
  OnboardingStepStatus,
  OptimizationExperimentRecord,
  PostSaleAndMarketingStore,
  PricingPolicyKind,
  PricingPolicyRecord,
  PricingSegment,
  RetentionHealthStatus,
  RetentionScheduleRecord,
} from '../../ports/post-sale-and-marketing';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

type Row = Record<string, unknown>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(String(v)).toISOString());
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const dateStr = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(String(v)).toISOString().slice(0, 10));

const mapPolicy = (r: Row): PricingPolicyRecord => Object.freeze({
  id: String(r.id), workspaceId: String(r.workspace_id), policyCode: String(r.policy_code),
  displayName: String(r.display_name), policyKind: r.policy_kind as PricingPolicyKind,
  eligibleSegment: r.eligible_segment as PricingSegment,
  discountPct: Number(r.discount_pct ?? 0),
  maxSalesDiscountPct: r.max_sales_discount_pct === null ? null : Number(r.max_sales_discount_pct),
  allowStacking: Boolean(r.allow_stacking),
  effectiveFrom: iso(r.effective_from)!, effectiveUntil: iso(r.effective_until),
  active: Boolean(r.active), version: Number(r.version), createdBy: String(r.created_by), createdAt: iso(r.created_at)!,
});

const mapStep = (r: Row): OnboardingStepRecord => Object.freeze({
  id: String(r.id), workspaceId: String(r.workspace_id), planId: String(r.plan_id),
  stepOrder: Number(r.step_order), title: String(r.title), status: r.status as OnboardingStepStatus,
  evidenceRef: r.evidence_ref === null ? null : String(r.evidence_ref),
  completedBy: r.completed_by === null ? null : String(r.completed_by),
  completedAt: iso(r.completed_at),
});

const mapRetention = (r: Row): RetentionScheduleRecord => Object.freeze({
  id: String(r.id), workspaceId: String(r.workspace_id), customerId: String(r.customer_id),
  parentOrderId: r.parent_order_id === null ? null : String(r.parent_order_id),
  parentDealId: r.parent_deal_id === null ? null : String(r.parent_deal_id),
  renewalDueAt: iso(r.renewal_due_at)!, healthStatus: r.health_status as RetentionHealthStatus,
  suppressedReason: r.suppressed_reason === null ? null : String(r.suppressed_reason),
  lastCheckinAt: iso(r.last_checkin_at), createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
});

const mapInit = (r: Row): MarketingInitiativeRecord => Object.freeze({
  id: String(r.id), workspaceId: String(r.workspace_id), code: String(r.code), displayName: String(r.display_name),
  goalDescription: r.goal_description === null ? null : String(r.goal_description),
  productCode: r.product_code === null ? null : String(r.product_code),
  budgetMinor: r.budget_minor === null ? null : Number(r.budget_minor),
  currency: r.currency === null ? null : String(r.currency),
  linkedCampaignRefs: Object.freeze(strArr(r.linked_campaign_refs)),
  startDate: dateStr(r.start_date), endDate: dateStr(r.end_date),
  status: r.status as InitiativeStatus, createdBy: String(r.created_by),
  createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
});

const mapExp = (r: Row): OptimizationExperimentRecord => Object.freeze({
  id: String(r.id), workspaceId: String(r.workspace_id),
  proposalId: r.proposal_id === null ? null : String(r.proposal_id),
  provider: String(r.provider), targetEntityRef: String(r.target_entity_ref), hypothesis: String(r.hypothesis),
  decision: r.decision as ExperimentDecision,
  appliedBy: r.applied_by === null ? null : String(r.applied_by), appliedAt: iso(r.applied_at),
  baselineMetrics: (r.baseline_metrics_json ?? {}) as Record<string, unknown>,
  postMetrics: r.post_metrics_json === null ? null : (r.post_metrics_json as Record<string, unknown>),
  evaluationCaveats: r.evaluation_caveats === null ? null : String(r.evaluation_caveats),
  evaluatedAt: iso(r.evaluated_at), createdAt: iso(r.created_at)!,
});

async function audit(tx: SqlExecutor, ctx: AuthContext, entityType: string, entityId: string, eventType: string, payload: Record<string, unknown>) {
  await tx.query(
    `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [entityType, entityId, ctx.workspaceId, ctx.userId, eventType, JSON.stringify(payload)],
  );
}

export class PgPostSaleAndMarketingStore implements PostSaleAndMarketingStore {
  constructor(private readonly db: PostgresService) {}

  async createPricingPolicy(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createPricingPolicy']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const prev = await tx.query<{ mv: number | null }>(
        'SELECT max(version) AS mv FROM crm_pricing_policy WHERE workspace_id=$1 AND policy_code=$2',
        [ctx.workspaceId, i.policyCode],
      );
      const nextVer = Number(prev.rows[0]?.mv ?? 0) + 1;
      const r = await tx.query<Row>(
        `INSERT INTO crm_pricing_policy (
           id, workspace_id, policy_code, display_name, policy_kind, eligible_segment,
           discount_pct, max_sales_discount_pct, allow_stacking, effective_from, effective_until, active, version, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE,$12,$13) RETURNING *`,
        [randomUUID(), ctx.workspaceId, i.policyCode, i.displayName, i.policyKind, i.eligibleSegment,
          i.discountPct, i.maxSalesDiscountPct, i.allowStacking, i.effectiveFrom, i.effectiveUntil, nextVer, ctx.userId],
      );
      const rec = mapPolicy(r.rows[0]!);
      await audit(tx, ctx, 'crm-pricing-policy', rec.id, 'pricing_policy.created', { policyCode: rec.policyCode, version: rec.version });
      return rec;
    });
  }

  async listPricingPolicies(workspaceId: string) {
    const r = await this.db.query<Row>('SELECT * FROM crm_pricing_policy WHERE workspace_id=$1 ORDER BY policy_code, version DESC', [workspaceId]);
    return r.rows.map(mapPolicy);
  }

  private async hydratePlan(tx: SqlExecutor, workspaceId: string, row: Row): Promise<OnboardingPlanRecord> {
    const s = await tx.query<Row>(
      'SELECT * FROM crm_onboarding_step WHERE workspace_id=$1 AND plan_id=$2::uuid ORDER BY step_order ASC',
      [workspaceId, row.id],
    );
    return Object.freeze({
      id: String(row.id), workspaceId, customerId: String(row.customer_id),
      orderId: row.order_id === null ? null : String(row.order_id),
      dealId: row.deal_id === null ? null : String(row.deal_id),
      ownerUserId: row.owner_user_id === null ? null : String(row.owner_user_id),
      handoffStatus: row.handoff_status as OnboardingHandoffStatus,
      rejectionReason: row.rejection_reason === null ? null : String(row.rejection_reason),
      dueAt: iso(row.due_at), completedAt: iso(row.completed_at),
      createdBy: String(row.created_by), createdAt: iso(row.created_at)!, updatedAt: iso(row.updated_at)!,
      steps: Object.freeze(s.rows.map(mapStep)),
    });
  }

  async createOnboardingPlan(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createOnboardingPlan']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const id = randomUUID();
      const r = await tx.query<Row>(
        `INSERT INTO crm_onboarding_plan (id, workspace_id, customer_id, order_id, deal_id, owner_user_id, handoff_status, due_at, created_by)
         VALUES ($1,$2,$3::uuid,$4::uuid,$5::uuid,$6,'pending_ack',$7,$8) RETURNING *`,
        [id, ctx.workspaceId, i.customerId, i.orderId, i.dealId, i.ownerUserId, i.dueAt, ctx.userId],
      );
      for (let idx = 0; idx < i.stepTitles.length; idx += 1) {
        await tx.query(
          `INSERT INTO crm_onboarding_step (id, workspace_id, plan_id, step_order, title, status)
           VALUES ($1,$2,$3::uuid,$4,$5,'pending')`,
          [randomUUID(), ctx.workspaceId, id, idx + 1, i.stepTitles[idx]],
        );
      }
      await audit(tx, ctx, 'crm-onboarding-plan', id, 'onboarding_plan.created', { customerId: i.customerId, steps: i.stepTitles.length });
      return this.hydratePlan(tx, ctx.workspaceId, r.rows[0]!);
    });
  }

  async getOnboardingPlan(workspaceId: string, planId: string) {
    const r = await this.db.query<Row>('SELECT * FROM crm_onboarding_plan WHERE workspace_id=$1 AND id=$2::uuid', [workspaceId, planId]);
    return r.rows[0] ? this.hydratePlan(this.db, workspaceId, r.rows[0]) : null;
  }

  async listOnboardingPlans(workspaceId: string, f: { customerId?: string; scopedSalesUserId?: string; limit: number }) {
    const r = await this.db.query<Row>(
      `SELECT * FROM crm_onboarding_plan WHERE workspace_id=$1
         AND ($2::uuid IS NULL OR customer_id=$2::uuid)
         AND ($3::text IS NULL OR owner_user_id=$3 OR created_by=$3)
       ORDER BY updated_at DESC LIMIT $4`,
      [workspaceId, f.customerId ?? null, f.scopedSalesUserId ?? null, f.limit],
    );
    const out: OnboardingPlanRecord[] = [];
    for (const row of r.rows) out.push(await this.hydratePlan(this.db, workspaceId, row));
    return Object.freeze(out);
  }

  async updateOnboardingHandoff(ctx: AuthContext, i: { readonly planId: string; readonly handoffStatus: OnboardingHandoffStatus; readonly rejectionReason: string | null }) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `UPDATE crm_onboarding_plan
            SET handoff_status=$3, rejection_reason=$4, completed_at=CASE WHEN $3='completed' THEN now() ELSE completed_at END, updated_at=now()
          WHERE workspace_id=$1 AND id=$2::uuid RETURNING *`,
        [ctx.workspaceId, i.planId, i.handoffStatus, i.rejectionReason],
      );
      if (!r.rows[0]) return null;
      await audit(tx, ctx, 'crm-onboarding-plan', i.planId, `onboarding_plan.${i.handoffStatus}`, { rejectionReason: i.rejectionReason });
      return this.hydratePlan(tx, ctx.workspaceId, r.rows[0]);
    });
  }

  async updateOnboardingStep(ctx: AuthContext, i: { readonly planId: string; readonly stepId: string; readonly status: OnboardingStepStatus; readonly evidenceRef: string | null }) {
    return this.db.withTransaction(async (tx) => {
      const s = await tx.query<Row>(
        `UPDATE crm_onboarding_step
            SET status=$4, evidence_ref=COALESCE($5, evidence_ref),
                completed_by=CASE WHEN $4='completed' THEN $6 ELSE completed_by END,
                completed_at=CASE WHEN $4='completed' THEN now() ELSE completed_at END
          WHERE workspace_id=$1 AND plan_id=$2::uuid AND id=$3::uuid RETURNING *`,
        [ctx.workspaceId, i.planId, i.stepId, i.status, i.evidenceRef, ctx.userId],
      );
      if (!s.rows[0]) return null;
      const openSteps = await tx.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM crm_onboarding_step WHERE workspace_id=$1 AND plan_id=$2::uuid AND status <> 'completed'`,
        [ctx.workspaceId, i.planId],
      );
      const nextPlanStatus: OnboardingHandoffStatus = Number(openSteps.rows[0]?.c ?? 1) === 0 ? 'completed' : 'in_progress';
      const p = await tx.query<Row>(
        `UPDATE crm_onboarding_plan
            SET handoff_status=$3, completed_at=CASE WHEN $3='completed' THEN now() ELSE completed_at END, updated_at=now()
          WHERE workspace_id=$1 AND id=$2::uuid RETURNING *`,
        [ctx.workspaceId, i.planId, nextPlanStatus],
      );
      await audit(tx, ctx, 'crm-onboarding-plan', i.planId, `onboarding_step.${i.status}`, { stepId: i.stepId, nextPlanStatus });
      return this.hydratePlan(tx, ctx.workspaceId, p.rows[0]!);
    });
  }

  async checkCustomerSalesAccess(actor: AuthContext, customerId: string): Promise<'ok' | 'not_found' | 'forbidden'> {
    const cust = await this.db.query<{ created_by: string }>(
      `SELECT created_by FROM crm_customer WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1`,
      [actor.workspaceId, customerId],
    );
    if (!cust.rows[0]) return 'not_found';
    if (actor.role === 'admin' || actor.role === 'manager') return 'ok';
    if (actor.role !== 'sales') return 'forbidden';
    if (cust.rows[0].created_by === actor.userId) return 'ok';
    const linked = await this.db.query<{ ok: number }>(
      `SELECT 1 AS ok
         FROM crm_customer_lead_link cll
         JOIN lead l ON l.workspace_id = cll.workspace_id AND l.id = cll.lead_id
        WHERE cll.workspace_id = $1 AND cll.customer_id = $2::uuid AND cll.action = 'link'
          AND NOT EXISTS (
            SELECT 1 FROM crm_customer_lead_link u
             WHERE u.workspace_id = cll.workspace_id AND u.lead_id = cll.lead_id
               AND u.action = 'unlink' AND u.recorded_at > cll.recorded_at
          )
          AND (
            l.owner_user_id = $3
            OR EXISTS (
              SELECT 1 FROM pilot_work_item w
               WHERE w.workspace_id = l.workspace_id AND w.lead_id = l.id
                 AND w.actor = $3 AND w.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
            )
          )
        LIMIT 1`,
      [actor.workspaceId, customerId, actor.userId],
    );
    return linked.rows.length > 0 ? 'ok' : 'forbidden';
  }

  async detectRetentionSuppression(workspaceId: string, customerId: string): Promise<string | null> {
    const [openCase, optOut] = await Promise.all([
      this.db.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM crm_service_case
          WHERE workspace_id=$1 AND customer_id=$2::uuid AND status NOT IN ('resolved','closed')`,
        [workspaceId, customerId],
      ),
      this.db.query<{ purpose: string; status: string }>(
        `SELECT DISTINCT ON (purpose) purpose, status FROM crm_customer_consent_preference
          WHERE workspace_id=$1 AND customer_id=$2::uuid AND purpose IN ('marketing','sales_outreach')
          ORDER BY purpose, recorded_at DESC, id DESC`,
        [workspaceId, customerId],
      ),
    ]);
    if (Number(openCase.rows[0]?.c ?? 0) > 0) return 'OPEN_SERVICE_CASE_SUPPRESSES_SALES_PUSH';
    if (optOut.rows.some((row) => row.status === 'opted_out')) return 'CUSTOMER_OPTED_OUT_SALES_MARKETING';
    return null;
  }

  async createRetentionSchedule(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createRetentionSchedule']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `INSERT INTO crm_retention_schedule (id, workspace_id, customer_id, parent_order_id, parent_deal_id, renewal_due_at, health_status, suppressed_reason)
         VALUES ($1,$2,$3::uuid,$4::uuid,$5::uuid,$6,$7,$8) RETURNING *`,
        [randomUUID(), ctx.workspaceId, i.customerId, i.parentOrderId, i.parentDealId, i.renewalDueAt, i.healthStatus, i.suppressedReason],
      );
      const rec = mapRetention(r.rows[0]!);
      await audit(tx, ctx, 'crm-retention-schedule', rec.id, 'retention.scheduled', { customerId: rec.customerId, suppressedReason: rec.suppressedReason });
      return rec;
    });
  }

  async listRetentionSchedules(workspaceId: string, f: { customerId?: string; scopedSalesUserId?: string; limit: number }) {
    const r = await this.db.query<Row>(
      `SELECT r.* FROM crm_retention_schedule r
        WHERE r.workspace_id=$1
          AND ($2::uuid IS NULL OR r.customer_id=$2::uuid)
          AND (
            $3::text IS NULL
            OR EXISTS (
              SELECT 1 FROM crm_customer c
               WHERE c.workspace_id=r.workspace_id AND c.id=r.customer_id
                 AND (
                   c.created_by=$3
                   OR EXISTS (
                     SELECT 1 FROM crm_customer_lead_link cll
                     JOIN lead l ON l.workspace_id=cll.workspace_id AND l.id=cll.lead_id
                    WHERE cll.workspace_id=c.workspace_id AND cll.customer_id=c.id AND cll.action='link'
                      AND NOT EXISTS (
                        SELECT 1 FROM crm_customer_lead_link u
                         WHERE u.workspace_id=cll.workspace_id AND u.lead_id=cll.lead_id
                           AND u.action='unlink' AND u.recorded_at > cll.recorded_at
                      )
                      AND (
                        l.owner_user_id=$3
                        OR EXISTS (
                          SELECT 1 FROM pilot_work_item w
                           WHERE w.workspace_id=l.workspace_id AND w.lead_id=l.id
                             AND w.actor=$3 AND w.status IN ('proposed','accepted','open','awaiting-external')
                        )
                      )
                   )
                 )
            )
          )
        ORDER BY r.renewal_due_at ASC LIMIT $4`,
      [workspaceId, f.customerId ?? null, f.scopedSalesUserId ?? null, f.limit],
    );
    return r.rows.map(mapRetention);
  }

  async createInitiative(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createInitiative']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `INSERT INTO marketing_initiative (
           id, workspace_id, code, display_name, goal_description, product_code,
           budget_minor, currency, linked_campaign_refs, start_date, end_date, status, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::date,$11::date,$12,$13) RETURNING *`,
        [randomUUID(), ctx.workspaceId, i.code, i.displayName, i.goalDescription, i.productCode,
          i.budgetMinor, i.currency, JSON.stringify(i.linkedCampaignRefs), i.startDate, i.endDate, i.status, ctx.userId],
      );
      const rec = mapInit(r.rows[0]!);
      await audit(tx, ctx, 'marketing-initiative', rec.id, 'marketing_initiative.created', { code: rec.code });
      return rec;
    });
  }

  async listInitiatives(workspaceId: string, limit: number) {
    const r = await this.db.query<Row>('SELECT * FROM marketing_initiative WHERE workspace_id=$1 ORDER BY updated_at DESC LIMIT $2', [workspaceId, limit]);
    return r.rows.map(mapInit);
  }

  async createExperiment(ctx: AuthContext, i: Parameters<PostSaleAndMarketingStore['createExperiment']>[1]) {
    return this.db.withTransaction(async (tx) => {
      const applied = i.decision === 'accepted_manual_applied';
      const r = await tx.query<Row>(
        `INSERT INTO optimization_experiment (
           id, workspace_id, proposal_id, provider, target_entity_ref, hypothesis,
           decision, applied_by, applied_at, baseline_metrics_json
         ) VALUES ($1,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10::jsonb) RETURNING *`,
        [randomUUID(), ctx.workspaceId, i.proposalId, i.provider, i.targetEntityRef, i.hypothesis,
          i.decision, applied ? ctx.userId : null, applied ? new Date().toISOString() : null, JSON.stringify(i.baselineMetrics)],
      );
      const rec = mapExp(r.rows[0]!);
      await audit(tx, ctx, 'optimization-experiment', rec.id, 'optimization_experiment.recorded', { provider: rec.provider, decision: rec.decision });
      return rec;
    });
  }

  async listExperiments(workspaceId: string, limit: number) {
    const r = await this.db.query<Row>('SELECT * FROM optimization_experiment WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT $2', [workspaceId, limit]);
    return r.rows.map(mapExp);
  }

  async recordExperimentOutcome(ctx: AuthContext, i: { readonly experimentId: string; readonly postMetrics: Readonly<Record<string, unknown>>; readonly evaluationCaveats: string }) {
    return this.db.withTransaction(async (tx) => {
      const r = await tx.query<Row>(
        `UPDATE optimization_experiment SET post_metrics_json=$3::jsonb, evaluation_caveats=$4, evaluated_at=now()
          WHERE workspace_id=$1 AND id=$2::uuid RETURNING *`,
        [ctx.workspaceId, i.experimentId, JSON.stringify(i.postMetrics), i.evaluationCaveats],
      );
      if (!r.rows[0]) return null;
      const rec = mapExp(r.rows[0]);
      await audit(tx, ctx, 'optimization-experiment', rec.id, 'optimization_experiment.evaluated', { evaluatedAt: rec.evaluatedAt });
      return rec;
    });
  }
}
