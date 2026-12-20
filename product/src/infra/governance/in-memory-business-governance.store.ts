import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  AppendHandoffEventInput,
  ApprovalStatus,
  BusinessApprovalRecord,
  BusinessGovernanceStore,
  BusinessTargetResolver,
  CreateApprovalInput,
  DecideApprovalStoreInput,
  ExceptionStatus,
  HandoffEventRecord,
  OperationalExceptionRecord,
  RaiseExceptionInput,
} from '../../ports/business-governance';

/** DB-less store for local/test runs only (durable modes fail closed to PostgreSQL in the module). */
export class InMemoryBusinessGovernanceStore implements BusinessGovernanceStore {
  private readonly approvals = new Map<string, BusinessApprovalRecord>();
  private readonly idem = new Map<string, string>();
  private readonly exceptions = new Map<string, OperationalExceptionRecord>();
  private readonly handoffs: HandoffEventRecord[] = [];

  async createApproval(ctx: AuthContext, input: CreateApprovalInput) {
    const key = input.idempotencyKey ? `${ctx.workspaceId}:${input.idempotencyKey}` : null;
    if (key && this.idem.has(key)) return { record: this.approvals.get(this.idem.get(key)!)!, created: false };
    const record: BusinessApprovalRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, requestSource: input.requestSource, approvalKind: input.approvalKind,
      targetEntityType: input.targetEntityType, targetEntityId: input.targetEntityId,
      targetEntityVersion: input.targetEntityVersion, targetEntityDigest: input.targetEntityDigest,
      impactPreview: input.impactPreview, evidenceRefs: input.evidenceRefs,
      requireSeparationOfDuties: input.requireSeparationOfDuties, requesterUserId: ctx.userId, status: 'pending' as const,
      reviewerUserId: null, decisionReason: null, externalGrantVerified: false, version: 1,
      createdAt: new Date().toISOString(), decidedAt: null,
    });
    this.approvals.set(record.id, record);
    if (key) this.idem.set(key, record.id);
    return { record, created: true };
  }

  async getApproval(workspaceId: string, id: string) {
    const r = this.approvals.get(id);
    return r && r.workspaceId === workspaceId ? r : null;
  }

  async listApprovals(workspaceId: string, f: { status?: ApprovalStatus; requesterUserId?: string; limit: number }) {
    return [...this.approvals.values()]
      .filter((r) => r.workspaceId === workspaceId && (!f.status || r.status === f.status) && (!f.requesterUserId || r.requesterUserId === f.requesterUserId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, f.limit);
  }

  async decideApproval(ctx: AuthContext, input: DecideApprovalStoreInput) {
    const cur = this.approvals.get(input.approvalId);
    if (!cur || cur.workspaceId !== ctx.workspaceId || cur.version !== input.expectedVersion
      || (cur.status !== 'pending' && cur.status !== 'pending_clarification')) return null;
    const next: BusinessApprovalRecord = Object.freeze({
      ...cur, status: input.nextStatus, reviewerUserId: input.reviewerUserId, decisionReason: input.reason || null,
      decidedAt: new Date().toISOString(), version: cur.version + 1,
    });
    this.approvals.set(next.id, next);
    return next;
  }

  async raiseException(ctx: AuthContext, input: RaiseExceptionInput) {
    const dedupKey = `${input.sourceKind}:${input.sourceEntityId}`;
    const existing = [...this.exceptions.values()].find((e) => e.workspaceId === ctx.workspaceId && e.dedupKey === dedupKey && e.status !== 'resolved');
    if (existing) return { record: existing, deduplicated: true };
    const now = new Date().toISOString();
    const record: OperationalExceptionRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, sourceKind: input.sourceKind, sourceEntityId: input.sourceEntityId, dedupKey,
      severity: input.severity, assignedOwnerRole: input.assignedOwnerRole, assignedUserId: null, dueAt: input.dueAt,
      status: 'open' as const, summary: input.summary, evidenceRefs: input.evidenceRefs, resolutionEventRef: null,
      cooldownUntil: null, createdAt: now, updatedAt: now,
    });
    this.exceptions.set(record.id, record);
    return { record, deduplicated: false };
  }

  async getException(workspaceId: string, id: string) {
    const r = this.exceptions.get(id);
    return r && r.workspaceId === workspaceId ? r : null;
  }

  async listExceptions(workspaceId: string, f: { status?: ExceptionStatus; ownerRole?: 'admin' | 'manager'; limit: number }) {
    return [...this.exceptions.values()]
      .filter((e) => e.workspaceId === workspaceId && (!f.status || e.status === f.status) && (!f.ownerRole || e.assignedOwnerRole === f.ownerRole))
      .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical') || b.createdAt.localeCompare(a.createdAt))
      .slice(0, f.limit);
  }

  async transitionException(
    ctx: AuthContext, id: string,
    next: { status: ExceptionStatus; resolutionEventRef: string | null; cooldownUntil: string | null },
  ) {
    const cur = this.exceptions.get(id);
    if (!cur || cur.workspaceId !== ctx.workspaceId || cur.status === 'resolved') return null;
    const updated: OperationalExceptionRecord = Object.freeze({
      ...cur, status: next.status, resolutionEventRef: next.resolutionEventRef ?? cur.resolutionEventRef,
      cooldownUntil: next.cooldownUntil, updatedAt: new Date().toISOString(),
    });
    this.exceptions.set(id, updated);
    return updated;
  }

  async latestHandoffEvent(workspaceId: string, leadId: string, handoffId: string) {
    const list = this.handoffs.filter((h) => h.workspaceId === workspaceId && h.leadId === leadId && h.handoffId === handoffId);
    return list.length ? list[list.length - 1]! : null;
  }

  async appendHandoffEvent(ctx: AuthContext, input: AppendHandoffEventInput) {
    const record: HandoffEventRecord = Object.freeze({
      id: randomUUID(), workspaceId: ctx.workspaceId, leadId: input.leadId, handoffId: input.handoffId, status: input.status,
      reasonCode: input.reasonCode, feedbackNote: input.feedbackNote, expiresAt: input.expiresAt,
      actorUserId: ctx.userId, recordedAt: new Date().toISOString(),
    });
    this.handoffs.push(record);
    return record;
  }

  async listHandoffEvents(workspaceId: string, leadId: string) {
    return this.handoffs.filter((h) => h.workspaceId === workspaceId && h.leadId === leadId).reverse();
  }
}

/** Local/test resolver: callers register targets explicitly; unknown targets fail closed (null). */
export class InMemoryBusinessTargetResolver implements BusinessTargetResolver {
  private readonly targets = new Map<string, { version: number; digest: string }>();
  set(workspaceId: string, type: string, id: string, value: { version: number; digest: string }): void {
    this.targets.set(`${workspaceId}:${type}:${id}`, value);
  }
  async resolve(workspaceId: string, type: string, id: string) {
    return this.targets.get(`${workspaceId}:${type}:${id}`) ?? null;
  }
}
