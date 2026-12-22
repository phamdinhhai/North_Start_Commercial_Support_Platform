import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  CandidateStatus,
  CommercialExecutionStore,
  LeadAssignmentHistoryRecord,
  LeadNurtureEnrollmentRecord,
  LeadPoolStatus,
  LeadReclaimStateRecord,
  NurtureDisposition,
  QualificationCandidateRecord,
  WorkflowInstanceRecord,
  WorkflowStepExecutionRecord,
  WorkflowTemplateVersionRecord,
} from '../../ports/commercial-execution';

/** Local/test in-memory store for CommercialExecutionService (durable modes use PgCommercialExecutionStore). */
export class InMemoryCommercialExecutionStore implements CommercialExecutionStore {
  private readonly candidates = new Map<string, QualificationCandidateRecord>();
  private readonly pools = new Map<string, LeadReclaimStateRecord>();
  private readonly history: LeadAssignmentHistoryRecord[] = [];
  private readonly nurtures = new Map<string, LeadNurtureEnrollmentRecord>();
  private readonly templates = new Map<string, WorkflowTemplateVersionRecord>();
  private readonly instances = new Map<string, WorkflowInstanceRecord>();

  async createCandidate(ctx: AuthContext, i: Parameters<CommercialExecutionStore['createCandidate']>[1]) {
    const now = new Date().toISOString();
    const rec: QualificationCandidateRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, ...i, status: 'pending_review',
      dispositionReason: null, revisitAt: null, promotedLeadId: null, decidedBy: null, decidedAt: null,
      createdAt: now, updatedAt: now,
    });
    this.candidates.set(rec.id, rec);
    return rec;
  }

  async getCandidate(workspaceId: string, id: string) {
    const c = this.candidates.get(id);
    return c && c.workspaceId === workspaceId ? c : null;
  }

  async listCandidates(workspaceId: string, f: { status?: CandidateStatus; assignedTo?: string; sourceRef?: string; limit: number }) {
    return [...this.candidates.values()]
      .filter((c) => c.workspaceId === workspaceId && (!f.status || c.status === f.status) && (!f.assignedTo || c.assignedTo === f.assignedTo) && (!f.sourceRef || c.sourceRef === f.sourceRef))
      .slice(0, f.limit);
  }

  async updateCandidateDecision(ctx: AuthContext, i: Parameters<CommercialExecutionStore['updateCandidateDecision']>[1]) {
    const cur = this.candidates.get(i.candidateId);
    if (!cur || cur.workspaceId !== ctx.workspaceId) return null;
    const recoverable = i.status === 'confirmed_new_lead' && cur.status === 'confirmed_new_lead' && cur.promotedLeadId === null;
    if (!['pending_review', 'returned_for_info', 'deferred_revisit'].includes(cur.status) && !recoverable) return null;
    const now = new Date().toISOString();
    const next: QualificationCandidateRecord = Object.freeze({
      ...cur, status: i.status, dispositionReason: i.dispositionReason, revisitAt: i.revisitAt,
      intentClass: i.intentClass ?? cur.intentClass,
      productCode: i.productCode !== undefined ? i.productCode : cur.productCode,
      promotedLeadId: i.promotedLeadId ?? cur.promotedLeadId, decidedBy: ctx.userId, decidedAt: now, updatedAt: now,
    });
    this.candidates.set(next.id, next);
    return next;
  }

  async attachCandidatePromotedLead(ctx: AuthContext, i: { readonly candidateId: string; readonly promotedLeadId: string }) {
    const cur = this.candidates.get(i.candidateId);
    if (!cur || cur.workspaceId !== ctx.workspaceId) return null;
    const next: QualificationCandidateRecord = Object.freeze({
      ...cur, promotedLeadId: i.promotedLeadId, updatedAt: new Date().toISOString(),
    });
    this.candidates.set(next.id, next);
    return next;
  }

  async getReclaimState(workspaceId: string, leadId: string) { return this.pools.get(`${workspaceId}:${leadId}`) ?? null; }

  async listPoolStates(workspaceId: string, f: { poolStatus?: LeadPoolStatus; limit: number }) {
    return [...this.pools.values()].filter((p) => p.workspaceId === workspaceId && (!f.poolStatus || p.poolStatus === f.poolStatus)).slice(0, f.limit);
  }

  async upsertReclaimState(ctx: AuthContext, i: Parameters<CommercialExecutionStore['upsertReclaimState']>[1]) {
    const now = new Date().toISOString();
    const rec: LeadReclaimStateRecord = Object.freeze({
      workspaceId: ctx.workspaceId, leadId: i.leadId, poolStatus: i.poolStatus,
      protectedUntil: i.protectedUntil, protectionReason: i.protectionReason, reclaimDueAt: i.reclaimDueAt, updatedAt: now,
    });
    this.pools.set(`${ctx.workspaceId}:${i.leadId}`, rec);
    this.history.unshift(Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, leadId: i.leadId, previousOwner: i.previousOwner,
      newOwner: i.newOwner, actionKind: i.actionKind, reason: i.reason, actorUserId: ctx.userId, recordedAt: now,
    }));
    return rec;
  }

  async claimLeadFromPool(ctx: AuthContext, i: { readonly leadId: string; readonly reason: string }) {
    const key = `${ctx.workspaceId}:${i.leadId}`;
    const cur = this.pools.get(key);
    if (!cur || cur.poolStatus !== 'in_pool') return null;
    const now = new Date().toISOString();
    const state: LeadReclaimStateRecord = Object.freeze({ ...cur, poolStatus: 'assigned', reclaimDueAt: null, updatedAt: now });
    this.pools.set(key, state);
    const assignment: LeadAssignmentHistoryRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, leadId: i.leadId, previousOwner: null,
      newOwner: ctx.userId, actionKind: 'accepted', reason: i.reason, actorUserId: ctx.userId, recordedAt: now,
    });
    this.history.unshift(assignment);
    return { state, assignment };
  }

  async listAssignmentHistory(workspaceId: string, leadId: string) {
    return this.history.filter((h) => h.workspaceId === workspaceId && h.leadId === leadId);
  }

  async enrollNurture(ctx: AuthContext, i: Parameters<CommercialExecutionStore['enrollNurture']>[1]) {
    const rec: LeadNurtureEnrollmentRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, ...i, stopReason: null,
      updatedBy: ctx.userId, updatedAt: new Date().toISOString(),
    });
    this.nurtures.set(rec.id, rec);
    return rec;
  }

  async getNurtureEnrollment(workspaceId: string, id: string) {
    const n = this.nurtures.get(id);
    return n && n.workspaceId === workspaceId ? n : null;
  }

  async listNurtureEnrollments(workspaceId: string, f: { leadId?: string; limit: number }) {
    return [...this.nurtures.values()].filter((n) => n.workspaceId === workspaceId && (!f.leadId || n.leadId === f.leadId)).slice(0, f.limit);
  }

  async updateNurtureDisposition(ctx: AuthContext, i: { readonly enrollmentId: string; readonly disposition: NurtureDisposition; readonly stopReason: string | null }) {
    const cur = this.nurtures.get(i.enrollmentId);
    if (!cur || cur.workspaceId !== ctx.workspaceId) return null;
    const next: LeadNurtureEnrollmentRecord = Object.freeze({
      ...cur, disposition: i.disposition, stopReason: i.stopReason, updatedBy: ctx.userId, updatedAt: new Date().toISOString(),
    });
    this.nurtures.set(next.id, next);
    return next;
  }

  async publishWorkflowTemplate(ctx: AuthContext, i: { readonly templateKey: string; readonly displayName: string; readonly requiredBranchStepKeys: readonly string[] }) {
    const maxVer = [...this.templates.values()]
      .filter((t) => t.workspaceId === ctx.workspaceId && t.templateKey === i.templateKey)
      .reduce((m, t) => Math.max(m, t.version), 0);
    const rec: WorkflowTemplateVersionRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, templateKey: i.templateKey, version: maxVer + 1,
      displayName: i.displayName, requiredBranchStepKeys: Object.freeze([...i.requiredBranchStepKeys]),
      active: true, createdBy: ctx.userId, createdAt: new Date().toISOString(),
    });
    this.templates.set(rec.id, rec);
    return rec;
  }

  async listWorkflowTemplates(workspaceId: string) {
    return [...this.templates.values()].filter((t) => t.workspaceId === workspaceId).sort((a, b) => b.version - a.version);
  }

  async getLatestWorkflowTemplate(workspaceId: string, templateKey: string) {
    return (await this.listWorkflowTemplates(workspaceId)).find((t) => t.templateKey === templateKey && t.active) ?? null;
  }

  async startWorkflowInstance(ctx: AuthContext, i: Parameters<CommercialExecutionStore['startWorkflowInstance']>[1]) {
    const tpl = this.templates.get(i.templateVersionId)!;
    const now = new Date().toISOString();
    const id = randomUUID();
    const steps: WorkflowStepExecutionRecord[] = i.initialSteps.map((stepKey) => Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, instanceId: id, stepKey, attemptNumber: 1,
      status: 'pending' as const, actorUserId: null, outputJson: {}, recordedAt: now,
    }));
    const rec: WorkflowInstanceRecord = Object.freeze({
      id, workspaceId: ctx.workspaceId, templateVersionId: tpl.id, templateKey: tpl.templateKey,
      pinnedVersion: tpl.version, requiredBranchStepKeys: tpl.requiredBranchStepKeys,
      targetEntityType: i.targetEntityType, targetEntityId: i.targetEntityId,
      status: 'running', startedBy: ctx.userId, startedAt: now, updatedAt: now, steps: Object.freeze(steps),
    });
    this.instances.set(id, rec);
    return rec;
  }

  async getWorkflowInstance(workspaceId: string, instanceId: string) {
    const inst = this.instances.get(instanceId);
    return inst && inst.workspaceId === workspaceId ? inst : null;
  }

  async listWorkflowInstances(workspaceId: string, limit: number) {
    return [...this.instances.values()].filter((x) => x.workspaceId === workspaceId).slice(0, limit);
  }

  async appendWorkflowStepAndRefresh(ctx: AuthContext, i: Parameters<CommercialExecutionStore['appendWorkflowStepAndRefresh']>[1]) {
    const cur = this.instances.get(i.instanceId);
    if (!cur || cur.workspaceId !== ctx.workspaceId) return null;
    const now = new Date().toISOString();
    const step: WorkflowStepExecutionRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, instanceId: i.instanceId, stepKey: i.stepKey,
      attemptNumber: i.attemptNumber, status: i.status, actorUserId: ctx.userId, outputJson: i.outputJson, recordedAt: now,
    });
    const next: WorkflowInstanceRecord = Object.freeze({
      ...cur, status: i.nextInstanceStatus, updatedAt: now, steps: Object.freeze([...cur.steps, step]),
    });
    this.instances.set(next.id, next);
    return next;
  }
}
