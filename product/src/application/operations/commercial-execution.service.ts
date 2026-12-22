import type { AuthContext } from '../../ports/auth';
import {
  CommercialExecutionError,
  type CandidateIntentClass,
  type CandidateSourceKind,
  type CandidateStatus,
  type CommercialExecutionStore,
  type LeadPoolStatus,
  type NurtureDisposition,
} from '../../ports/commercial-execution';
import {
  evaluateNurtureStopTrigger,
  evaluateReclaimEligibility,
  evaluateWorkflowJoinBarrier,
  type WorkflowDagStepState,
} from '../../domain/operations/wave-bc-commercial-lifecycle';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCE_KINDS: readonly CandidateSourceKind[] = ['conversation', 'lead_form', 'csv_import', 'manual'];
const INTENTS: readonly CandidateIntentClass[] = ['sales_inquiry', 'support', 'order_follow_up', 'repeat_inquiry', 'spam', 'unknown'];
const DECIDABLE_STATUSES = new Set<CandidateStatus>(['pending_review', 'returned_for_info', 'deferred_revisit']);
const TARGET_DECISIONS: readonly CandidateStatus[] = [
  'confirmed_new_lead', 'linked_existing_lead', 'routed_support_case',
  'returned_for_info', 'deferred_revisit', 'rejected_unqualified',
];

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const bad = (code: string, msg?: string): never => { throw new CommercialExecutionError(code, 400, msg); };
const str = (v: unknown, field: string, min = 1, max = 256): string => {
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
const strArr = (v: unknown, maxItems = 20): string[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > maxItems || v.some((x) => typeof x !== 'string' || !x.trim() || x.length > 200)) {
    return bad('INPUT_INVALID', 'invalid string array');
  }
  return v.map((x) => String(x).trim());
};

export interface CandidateLeadPromoter {
  promoteToCanonicalLead(ctx: AuthContext, input: {
    readonly candidateId: string;
    readonly sourceKind: CandidateSourceKind;
    readonly sourceRef: string;
    readonly customerId: string | null;
    readonly intentClass: CandidateIntentClass;
    readonly productCode: string | null;
    readonly evidenceRefs: readonly string[];
    readonly displayName: string;
    readonly utterance: string;
  }): Promise<{ readonly leadId: string }>;
}

export interface LeadScopeInspector {
  assertLeadAccessible(ctx: AuthContext, leadId: string): Promise<{
    readonly ownerUserId: string | null;
    readonly lastActivityAtIso: string;
    readonly lastActivitySource?: string;
    readonly nextValidAppointmentIso?: string | null;
    readonly nurtureRevisitAtIso?: string | null;
    readonly hasAcceptedHandoff?: boolean;
  }>;
}

export interface CommercialExecutionDeps {
  readonly store: CommercialExecutionStore;
  readonly promoter: CandidateLeadPromoter;
  readonly leadScope: LeadScopeInspector;
  readonly lifecycleSuppression?: {
    onOwnershipReclaimedToPool(ctx: AuthContext, input: { readonly leadId: string; readonly reason: string }): Promise<void>;
  } | null;
  readonly clock?: () => Date;
}

const OVERRIDE_REASON_CODES = ['sla_escalation', 'rep_reassignment', 'offboarding', 'data_hygiene', 'manager_exception'] as const;

/**
 * Persistent Waves B & C execution service (BG-04, BG-07, BG-09, BG-13).
 * Replaces stateless policy checks with durable PG16 lifecycles + optimistic concurrency + audit_record.
 * Never fabricates Leads for unqualified candidates (I-01) and never dispatches external messages (O-ACTIONS HOLD).
 */
export class CommercialExecutionService {
  private readonly clock: () => Date;
  private readonly promotingCandidates = new Set<string>();

  constructor(private readonly deps: CommercialExecutionDeps) {
    this.clock = deps.clock ?? (() => new Date());
  }

  private authed(ctx: AuthContext | null, roles: readonly AuthContext['role'][]): AuthContext {
    if (!ctx) throw new CommercialExecutionError('UNAUTHENTICATED', 401);
    if (ctx.isDemo || !roles.includes(ctx.role)) throw new CommercialExecutionError('FORBIDDEN', 403);
    return ctx;
  }

  // ---------------------------------------------------------------- BG-04 Qualification Candidates
  async createCandidate(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const customerId = body.customerId === undefined || body.customerId === null ? null : str(body.customerId, 'customerId', 36, 36);
    if (customerId && !UUID_RE.test(customerId)) return bad('INPUT_INVALID', 'customerId');
    const candidate = await this.deps.store.createCandidate(a, {
      sourceKind: oneOf(body.sourceKind, SOURCE_KINDS, 'sourceKind'),
      sourceRef: str(body.sourceRef, 'sourceRef', 1, 256),
      customerId,
      intentClass: body.intentClass === undefined ? 'unknown' : oneOf(body.intentClass, INTENTS, 'intentClass'),
      productCode: body.productCode === undefined || body.productCode === null ? null : str(body.productCode, 'productCode', 1, 80),
      missingRequiredFields: strArr(body.missingRequiredFields),
      evidenceRefs: strArr(body.evidenceRefs),
      assignedTo: a.role === 'sales' ? a.userId : (typeof body.assignedTo === 'string' && body.assignedTo.trim() ? body.assignedTo.trim() : null),
    });
    return Object.freeze({ candidate });
  }

  async listCandidates(ctx: AuthContext | null, query: { status?: string; sourceRef?: string; limit?: number }) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    const status = query.status === undefined
      ? undefined
      : oneOf(query.status, ['pending_review', ...TARGET_DECISIONS] as const, 'status');
    const sourceRef = typeof query.sourceRef === 'string' && query.sourceRef.trim() ? query.sourceRef.trim().slice(0, 256) : undefined;
    const items = await this.deps.store.listCandidates(a.workspaceId, {
      ...(status ? { status } : {}),
      ...(sourceRef ? { sourceRef } : {}),
      ...(a.role === 'sales' ? { assignedTo: a.userId } : {}),
      limit: Math.min(Math.max(Math.trunc(query.limit ?? 50), 1), 200),
    });
    return Object.freeze({ items });
  }

  async decideCandidate(ctx: AuthContext | null, candidateId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!UUID_RE.test(candidateId)) return bad('INPUT_INVALID', 'candidateId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const status = oneOf(body.status, TARGET_DECISIONS, 'status');
    const reason = str(body.dispositionReason, 'dispositionReason', 1, 500);
    const revisitAt = isoOrNull(body.revisitAt, 'revisitAt');
    const existing = await this.deps.store.getCandidate(a.workspaceId, candidateId);
    if (!existing) throw new CommercialExecutionError('CANDIDATE_NOT_FOUND', 404);
    if (a.role === 'sales' && existing.assignedTo !== a.userId) {
      throw new CommercialExecutionError('FORBIDDEN', 403, 'Sales can only decide candidates assigned to themselves');
    }
    const isRecoverablePromotion =
      status === 'confirmed_new_lead' &&
      existing.status === 'confirmed_new_lead' &&
      existing.promotedLeadId === null;
    if (!DECIDABLE_STATUSES.has(existing.status) && !isRecoverablePromotion) {
      throw new CommercialExecutionError('CANDIDATE_ALREADY_DECIDED', 409);
    }

    let linkedLeadId: string | null = null;
    if (status === 'linked_existing_lead') {
      const linked = str(body.promotedLeadId, 'promotedLeadId', 36, 36);
      if (!UUID_RE.test(linked)) return bad('INPUT_INVALID', 'promotedLeadId');
      await this.deps.leadScope.assertLeadAccessible(a, linked);
      linkedLeadId = linked;
    }

    // Single-flight guard prevents concurrent double-submits from re-entering recovery while a
    // promotion is actively in flight; if the process crashes or throws, finally releases the lock
    // so subsequent retry recovers idempotently via candidateId + sourceRef external key.
    const lockKey = `${a.workspaceId}:${candidateId}`;
    if (status === 'confirmed_new_lead') {
      if (this.promotingCandidates.has(lockKey)) {
        throw new CommercialExecutionError('CANDIDATE_ALREADY_DECIDED', 409);
      }
      this.promotingCandidates.add(lockKey);
    }
    try {
      const amendedIntent = body.intentClass !== undefined ? oneOf(body.intentClass, INTENTS, 'intentClass') : undefined;
      const amendedProduct = body.productCode === undefined ? undefined : (body.productCode === null || body.productCode === '' ? null : str(body.productCode, 'productCode', 1, 80));
      const updated = await this.deps.store.updateCandidateDecision(a, {
        candidateId, status, dispositionReason: reason, revisitAt, promotedLeadId: linkedLeadId,
        ...(amendedIntent !== undefined ? { intentClass: amendedIntent } : {}),
        ...(amendedProduct !== undefined ? { productCode: amendedProduct } : {}),
      });
      if (!updated) throw new CommercialExecutionError('CANDIDATE_ALREADY_DECIDED', 409);

      let promotedLeadId = linkedLeadId;
      let finalCandidate = updated;
      if (status === 'confirmed_new_lead') {
        const effIntent = updated.intentClass;
        const effProduct = updated.productCode;
        const displayName = typeof body.displayName === 'string' && body.displayName.trim()
          ? body.displayName.trim().slice(0, 120)
          : `Qualified ${existing.sourceRef}`.slice(0, 120);
        const utterance = typeof body.utterance === 'string' && body.utterance.trim()
          ? body.utterance.trim().slice(0, 1000)
          : `Promoted qualification candidate (${effIntent}${effProduct ? `, product:${effProduct}` : ''}): ${reason}`;
        const promoted = await this.deps.promoter.promoteToCanonicalLead(a, {
          candidateId: existing.id,
          sourceKind: existing.sourceKind,
          sourceRef: existing.sourceRef,
          customerId: existing.customerId,
          intentClass: effIntent,
          productCode: effProduct,
          evidenceRefs: existing.evidenceRefs,
          displayName,
          utterance,
        });
        promotedLeadId = promoted.leadId;
        finalCandidate = (await this.deps.store.attachCandidatePromotedLead(a, {
          candidateId, promotedLeadId,
        })) ?? updated;
      }
      return Object.freeze({ candidate: finalCandidate, promotedLeadId, recoveredFromCrash: isRecoverablePromotion });
    } finally {
      if (status === 'confirmed_new_lead') {
        this.promotingCandidates.delete(lockKey);
      }
    }
  }

  // ---------------------------------------------------------------- BG-07 Lead Pool & Persistent Reclaim
  async listPoolLeads(ctx: AuthContext | null, query: { poolStatus?: string; limit?: number }) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    const poolStatus = query.poolStatus === undefined
      ? (a.role === 'sales' ? 'in_pool' as const : undefined)
      : oneOf(query.poolStatus, ['assigned', 'reminder_sent', 'grace_period', 'protected', 'in_pool'] as const, 'poolStatus');
    if (a.role === 'sales' && poolStatus !== 'in_pool') {
      throw new CommercialExecutionError('FORBIDDEN', 403, 'Sales can only browse in_pool leads');
    }
    const items = await this.deps.store.listPoolStates(a.workspaceId, {
      ...(poolStatus ? { poolStatus } : {}),
      limit: Math.min(Math.max(Math.trunc(query.limit ?? 50), 1), 200),
    });
    return Object.freeze({ items });
  }

  async reclaimLeadToPool(ctx: AuthContext | null, leadId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!UUID_RE.test(leadId)) return bad('INPUT_INVALID', 'leadId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const reason = str(body.reason, 'reason', 1, 500);
    const leadInfo = await this.deps.leadScope.assertLeadAccessible(a, leadId);
    const existing = await this.deps.store.getReclaimState(a.workspaceId, leadId);
    const nowIso = this.clock().toISOString();

    const effectiveAppointmentIso =
      isoOrNull(body.nextValidAppointmentIso, 'nextValidAppointmentIso') ??
      leadInfo.nextValidAppointmentIso ??
      existing?.protectedUntil ??
      null;
    const effectiveNurtureRevisitIso =
      isoOrNull(body.nurtureRevisitAtIso, 'nurtureRevisitAtIso') ??
      leadInfo.nurtureRevisitAtIso ??
      null;

    const evalRes = evaluateReclaimEligibility({
      nowIso,
      lastActivityAtIso: isoOrNull(body.lastActivityAtIso, 'lastActivityAtIso') ?? leadInfo.lastActivityAtIso,
      inactivityThresholdHours: Number(body.inactivityThresholdHours ?? 24),
      acceptedByOwner: body.acceptedByOwner !== undefined ? body.acceptedByOwner !== false : (leadInfo.hasAcceptedHandoff ?? true),
      nextValidAppointmentIso: effectiveAppointmentIso,
      nurtureRevisitAtIso: effectiveNurtureRevisitIso,
      protectedRelationship: Boolean(body.protectedRelationship),
    });
    if (!evalRes.eligibleForReclaim && body.forceManagerOverride !== true) {
      await this.deps.store.upsertReclaimState(a, {
        leadId,
        poolStatus: evalRes.poolStatus === 'protected' ? 'protected' : 'assigned',
        protectedUntil: effectiveAppointmentIso ?? effectiveNurtureRevisitIso,
        protectionReason: evalRes.reason,
        reclaimDueAt: null,
        previousOwner: leadInfo.ownerUserId,
        newOwner: leadInfo.ownerUserId,
        actionKind: 'assigned',
        reason: `Reclaim blocked (${evalRes.reason}): ${reason}`,
      });
      throw new CommercialExecutionError('LEAD_RECLAIM_PROTECTED', 409, evalRes.reason);
    }
    let overrideReasonCode: string | null = null;
    if (!evalRes.eligibleForReclaim && body.forceManagerOverride === true) {
      overrideReasonCode = body.overrideReasonCode === undefined || body.overrideReasonCode === null
        ? 'manager_exception'
        : oneOf(body.overrideReasonCode, OVERRIDE_REASON_CODES, 'overrideReasonCode');
    }
    const auditReason = overrideReasonCode
      ? `[override:${overrideReasonCode}] ${reason}`
      : reason;
    const state = await this.deps.store.upsertReclaimState(a, {
      leadId,
      poolStatus: 'in_pool',
      protectedUntil: null,
      protectionReason: null,
      reclaimDueAt: nowIso,
      previousOwner: leadInfo.ownerUserId,
      newOwner: null,
      actionKind: 'returned_to_pool',
      reason: auditReason,
    });
    await this.deps.lifecycleSuppression?.onOwnershipReclaimedToPool(a, { leadId, reason: auditReason });
    return Object.freeze({
      state,
      evaluation: evalRes,
      lastActivitySource: leadInfo.lastActivitySource ?? 'lead_scope',
      overrideReasonCode,
    });
  }

  async claimLeadFromPool(ctx: AuthContext | null, leadId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!UUID_RE.test(leadId)) return bad('INPUT_INVALID', 'leadId');
    const reason = isObj(body) && typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 500)
      : 'Claimed from shared Lead Pool';
    const claimed = await this.deps.store.claimLeadFromPool(a, { leadId, reason });
    if (!claimed) throw new CommercialExecutionError('LEAD_NOT_IN_POOL_OR_ALREADY_CLAIMED', 409);
    return Object.freeze(claimed);
  }

  async listAssignmentHistory(ctx: AuthContext | null, leadId: string) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!UUID_RE.test(leadId)) return bad('INPUT_INVALID', 'leadId');
    await this.deps.leadScope.assertLeadAccessible(a, leadId);
    return Object.freeze({ items: await this.deps.store.listAssignmentHistory(a.workspaceId, leadId) });
  }

  // ---------------------------------------------------------------- BG-09 Persistent Nurture Enrollment
  async enrollNurture(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const leadId = str(body.leadId, 'leadId', 36, 36);
    if (!UUID_RE.test(leadId)) return bad('INPUT_INVALID', 'leadId');
    await this.deps.leadScope.assertLeadAccessible(a, leadId);
    const customerId = body.customerId === undefined || body.customerId === null ? null : str(body.customerId, 'customerId', 36, 36);
    if (customerId && !UUID_RE.test(customerId)) return bad('INPUT_INVALID', 'customerId');
    const disposition = oneOf(
      body.disposition ?? 'nurture_active',
      ['delayed_demand', 'revisit_scheduled', 'nurture_active', 'paused'] as const,
      'disposition',
    );
    const freq = Number(body.frequencyCapPerWeek ?? 2);
    if (!Number.isInteger(freq) || freq < 1 || freq > 14) return bad('INPUT_INVALID', 'frequencyCapPerWeek');
    const revisitAt = isoOrNull(body.revisitAt, 'revisitAt');
    const enrollment = await this.deps.store.enrollNurture(a, {
      leadId, customerId, disposition, revisitAt, frequencyCapPerWeek: freq,
      reclaimProtectedUntil: isoOrNull(body.reclaimProtectedUntil, 'reclaimProtectedUntil') ?? revisitAt,
    });
    return Object.freeze({ enrollment, canDispatchExternalMessage: false as const });
  }

  async listNurtureEnrollments(ctx: AuthContext | null, query: { leadId?: string; limit?: number }) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (query.leadId) {
      if (!UUID_RE.test(query.leadId)) return bad('INPUT_INVALID', 'leadId');
      await this.deps.leadScope.assertLeadAccessible(a, query.leadId);
    } else if (a.role === 'sales') {
      throw new CommercialExecutionError('INPUT_INVALID', 400, 'sales must specify an accessible leadId');
    }
    const items = await this.deps.store.listNurtureEnrollments(a.workspaceId, {
      ...(query.leadId ? { leadId: query.leadId } : {}),
      limit: Math.min(Math.max(Math.trunc(query.limit ?? 50), 1), 200),
    });
    return Object.freeze({ items });
  }

  async applyNurtureTrigger(ctx: AuthContext | null, enrollmentId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!UUID_RE.test(enrollmentId)) return bad('INPUT_INVALID', 'enrollmentId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const existing = await this.deps.store.getNurtureEnrollment(a.workspaceId, enrollmentId);
    if (!existing) throw new CommercialExecutionError('NURTURE_NOT_FOUND', 404);
    await this.deps.leadScope.assertLeadAccessible(a, existing.leadId);
    const activeStatus = (['delayed_demand', 'revisit_scheduled', 'nurture_active', 'paused'].includes(existing.disposition)
      ? existing.disposition : 'paused') as 'delayed_demand' | 'revisit_scheduled' | 'nurture_active' | 'paused';
    const verdict = evaluateNurtureStopTrigger({
      currentStatus: activeStatus,
      customerOptedOut: Boolean(body.customerOptedOut),
      customerReplied: Boolean(body.customerReplied),
      hasVerifiedPurchaseOrWon: Boolean(body.hasVerifiedPurchaseOrWon),
      hasOpenComplaintOrCase: Boolean(body.hasOpenComplaintOrCase),
      externalSendGrantActive: false,
    });
    const updated = await this.deps.store.updateNurtureDisposition(a, {
      enrollmentId,
      disposition: verdict.nextDisposition as NurtureDisposition,
      stopReason: verdict.stopReason,
    });
    return Object.freeze({ enrollment: updated ?? existing, verdict, canDispatchExternalMessage: false as const });
  }

  // ---------------------------------------------------------------- BG-13 Versioned Bounded Workflow DAG
  async publishWorkflowTemplate(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const steps = strArr(body.requiredBranchStepKeys, 12);
    if (steps.length === 0) return bad('INPUT_INVALID', 'requiredBranchStepKeys must have at least 1 step');
    const template = await this.deps.store.publishWorkflowTemplate(a, {
      templateKey: str(body.templateKey, 'templateKey', 1, 128),
      displayName: str(body.displayName, 'displayName', 1, 200),
      requiredBranchStepKeys: steps,
    });
    return Object.freeze({ template });
  }

  async listWorkflowTemplates(ctx: AuthContext | null) {
    const a = this.authed(ctx, ['admin', 'manager']);
    return Object.freeze({ items: await this.deps.store.listWorkflowTemplates(a.workspaceId) });
  }

  async startWorkflowInstance(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const templateKey = str(body.templateKey, 'templateKey', 1, 128);
    const tpl = await this.deps.store.getLatestWorkflowTemplate(a.workspaceId, templateKey);
    if (!tpl) throw new CommercialExecutionError('WORKFLOW_TEMPLATE_NOT_FOUND', 404);
    const instance = await this.deps.store.startWorkflowInstance(a, {
      templateVersionId: tpl.id,
      targetEntityType: str(body.targetEntityType, 'targetEntityType', 1, 64),
      targetEntityId: str(body.targetEntityId, 'targetEntityId', 1, 128),
      initialSteps: tpl.requiredBranchStepKeys,
    });
    return Object.freeze({ instance });
  }

  async listWorkflowInstances(ctx: AuthContext | null, limit?: number) {
    const a = this.authed(ctx, ['admin', 'manager']);
    const items = await this.deps.store.listWorkflowInstances(a.workspaceId, Math.min(Math.max(Math.trunc(limit ?? 50), 1), 100));
    return Object.freeze({ items });
  }

  async recordWorkflowStep(ctx: AuthContext | null, instanceId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!UUID_RE.test(instanceId)) return bad('INPUT_INVALID', 'instanceId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const stepKey = str(body.stepKey, 'stepKey', 1, 128);
    const status = oneOf(body.status, ['completed', 'returned_rework', 'rejected'] as const, 'status');
    const outputJson = isObj(body.outputJson) ? body.outputJson : {};
    const inst = await this.deps.store.getWorkflowInstance(a.workspaceId, instanceId);
    if (!inst) throw new CommercialExecutionError('WORKFLOW_INSTANCE_NOT_FOUND', 404);
    if (inst.status !== 'running' && inst.status !== 'waiting') {
      throw new CommercialExecutionError('WORKFLOW_INSTANCE_TERMINAL', 409);
    }
    if (!inst.requiredBranchStepKeys.includes(stepKey)) {
      return bad('INPUT_INVALID', `stepKey '${stepKey}' is not part of pinned template version`);
    }

    const latestByKey = new Map<string, WorkflowDagStepState>();
    for (const s of inst.steps) {
      if (s.status !== 'cancelled') {
        latestByKey.set(s.stepKey, { stepKey: s.stepKey, status: s.status, attemptNumber: s.attemptNumber });
      }
    }
    const prevAttempt = latestByKey.get(stepKey)?.attemptNumber ?? 1;
    const nextAttempt = status === 'returned_rework' ? prevAttempt + 1 : prevAttempt;
    latestByKey.set(stepKey, { stepKey, status, attemptNumber: nextAttempt });

    const barrier = evaluateWorkflowJoinBarrier({
      templateVersion: inst.pinnedVersion,
      instancePinnedVersion: inst.pinnedVersion,
      requiredBranchStepKeys: inst.requiredBranchStepKeys,
      stepStates: [...latestByKey.values()],
    });
    const nextInstanceStatus = status === 'rejected' ? 'cancelled' : barrier.joinReady ? 'completed' : 'running';
    const updated = await this.deps.store.appendWorkflowStepAndRefresh(a, {
      instanceId, stepKey, attemptNumber: nextAttempt, status, outputJson, nextInstanceStatus,
    });
    return Object.freeze({ instance: updated, joinBarrier: barrier });
  }
}
