import type { AuthContext } from '../../ports/auth';
import {
  BusinessGovernanceError,
  type ApprovalDecision,
  type ApprovalKind,
  type ApprovalSource,
  type ApprovalStatus,
  type BusinessApprovalRecord,
  type BusinessGovernanceStore,
  type BusinessTargetResolver,
  type ExceptionSeverity,
  type ExceptionSourceKind,
  type ExceptionStatus,
  type HandoffEventRecord,
  type OperationalExceptionRecord,
} from '../../ports/business-governance';
import {
  evaluateBusinessApprovalDecision,
  evaluateHandoffLifecycleTransition,
  resolveOperationalExceptionRouting,
  type HandoffRejectReasonCode,
} from '../../domain/operations/wave-bc-commercial-lifecycle';

const APPROVAL_KINDS: readonly ApprovalKind[] = [
  'discount_exception', 'identity_merge_split', 'outcome_correction',
  'lead_reclaim_transfer', 'workflow_step', 'agent_proposal',
];
const APPROVAL_SOURCES: readonly ApprovalSource[] = ['human', 'ai', 'workflow'];
const DECISIONS: readonly ApprovalDecision[] = ['approve', 'reject', 'return_for_info', 'pending_clarification'];
const EXCEPTION_SOURCES: readonly ExceptionSourceKind[] = [
  'identity', 'assignment', 'sla', 'payment', 'source_sync', 'onboarding', 'workflow',
];
const EXCEPTION_SEVERITIES: readonly ExceptionSeverity[] = ['info', 'warning', 'critical'];
const REASON_CODES: readonly HandoffRejectReasonCode[] = [
  'invalid_contact', 'no_response', 'out_of_scope', 'duplicate', 'insufficient_context', 'expired_unaccepted', 'other',
];
const HANDOFF_ACTIONS = ['accept', 'request_info', 'reject', 'return', 'expire', 'reassign'] as const;
type HandoffAction = (typeof HANDOFF_ACTIONS)[number];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGEST_RE = /^[a-f0-9]{64}$/;

export type LeadAccessGuard = (ctx: AuthContext, leadId: string) => Promise<void>;

export interface BusinessGovernanceDeps {
  readonly store: BusinessGovernanceStore;
  readonly resolver: BusinessTargetResolver;
  readonly leadAccess: LeadAccessGuard;
  readonly clock?: () => Date;
}

const bad = (code: string, message?: string): never => {
  throw new BusinessGovernanceError(code, 400, message);
};
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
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
const limitOf = (v: number | undefined): number => Math.min(Math.max(Math.trunc(v ?? 50), 1), 200);

/**
 * Wave B/C human decision & process layer: wires the pure BG-05/BG-14/BG-15 engines into an
 * authorized, audited, optimistic-concurrency application service.
 * Never mutates Lead ownership or external providers (I-03, I-07, O-ACTIONS HOLD).
 */
export class BusinessGovernanceService {
  private readonly clock: () => Date;

  constructor(private readonly deps: BusinessGovernanceDeps) {
    this.clock = deps.clock ?? (() => new Date());
  }

  private authed(ctx: AuthContext | null, roles: readonly AuthContext['role'][]): AuthContext {
    if (!ctx) throw new BusinessGovernanceError('UNAUTHENTICATED', 401);
    if (ctx.isDemo || !roles.includes(ctx.role)) throw new BusinessGovernanceError('FORBIDDEN', 403);
    return ctx;
  }

  // ---------------------------------------------------------------- BG-14 approvals
  async createApproval(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const targetEntityType = str(body.targetEntityType, 'targetEntityType', 1, 64);
    const targetEntityId = str(body.targetEntityId, 'targetEntityId', 1, 128);
    let version = Number(body.targetEntityVersion ?? 1);
    let digest: string;
    const resolved = await this.deps.resolver.resolve(a.workspaceId, targetEntityType, targetEntityId);
    if (resolved) {
      // P04: Always prefer server-authoritative target version & SHA-256 digest when resolvable
      version = resolved.version;
      digest = resolved.digest;
    } else if (body.targetEntityDigest === undefined || body.targetEntityDigest === null || body.targetEntityDigest === '') {
      throw new BusinessGovernanceError('TARGET_NOT_RESOLVABLE', 404, 'Approval target not found in workspace');
    } else {
      digest = str(body.targetEntityDigest, 'targetEntityDigest', 64, 64).toLowerCase();
      if (!DIGEST_RE.test(digest)) return bad('INPUT_INVALID', 'targetEntityDigest must be sha256 hex');
      if (!Number.isInteger(version) || version < 1) return bad('INPUT_INVALID', 'targetEntityVersion');
    }
    const evidence = Array.isArray(body.evidenceRefs) ? body.evidenceRefs : [];
    if (evidence.length > 20 || evidence.some((e) => typeof e !== 'string' || e.length > 200)) return bad('INPUT_INVALID', 'evidenceRefs');
    const impact = body.impactPreview === undefined ? {} : body.impactPreview;
    if (!isObj(impact) || JSON.stringify(impact).length > 8000) return bad('INPUT_INVALID', 'impactPreview');
    const result = await this.deps.store.createApproval(a, {
      requestSource: body.requestSource === undefined ? 'human' : oneOf(body.requestSource, APPROVAL_SOURCES, 'requestSource'),
      approvalKind: oneOf(body.approvalKind, APPROVAL_KINDS, 'approvalKind'),
      targetEntityType,
      targetEntityId,
      targetEntityVersion: version,
      targetEntityDigest: digest,
      impactPreview: impact,
      evidenceRefs: evidence as string[],
      // QA P1-1: Separation of duties is strictly server-enforced; caller payload can NEVER disable it.
      requireSeparationOfDuties: true,
      idempotencyKey: body.idempotencyKey === undefined || body.idempotencyKey === null ? null : str(body.idempotencyKey, 'idempotencyKey', 1, 128),
    });
    return Object.freeze({ approval: result.record, idempotentReplay: !result.created });
  }

  async listApprovals(ctx: AuthContext | null, query: { status?: string; limit?: number }) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    const status = query.status === undefined ? undefined
      : oneOf(query.status, ['pending', 'approved', 'rejected', 'returned_for_info', 'pending_clarification', 'stale', 'cancelled'] as const, 'status');
    const items = await this.deps.store.listApprovals(a.workspaceId, {
      ...(status ? { status } : {}),
      ...(a.role === 'sales' ? { requesterUserId: a.userId } : {}),
      limit: limitOf(query.limit),
    });
    return Object.freeze({ items });
  }

  async decideApproval(ctx: AuthContext | null, approvalId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!UUID_RE.test(approvalId)) return bad('INPUT_INVALID', 'approvalId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const decision = oneOf(body.decision, DECISIONS, 'decision');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    const request = await this.deps.store.getApproval(a.workspaceId, approvalId);
    if (!request) throw new BusinessGovernanceError('APPROVAL_NOT_FOUND', 404);

    let current = { version: request.targetEntityVersion, digest: request.targetEntityDigest };
    if (decision === 'approve') {
      const resolved = await this.deps.resolver.resolve(a.workspaceId, request.targetEntityType, request.targetEntityId);
      if (!resolved) throw new BusinessGovernanceError('TARGET_NOT_RESOLVABLE', 409, 'Approval target cannot be verified; refusing to approve blindly');
      current = resolved;
    }
    const verdict = evaluateBusinessApprovalDecision({
      requesterUserId: request.requesterUserId,
      reviewerUserId: a.userId,
      reviewerRole: a.role,
      allowedReviewerRoles: ['admin', 'manager'],
      requireSeparationOfDuties: request.requireSeparationOfDuties,
      decision,
      expectedTargetVersion: request.targetEntityVersion,
      currentTargetVersion: current.version,
      expectedTargetDigest: request.targetEntityDigest,
      currentTargetDigest: current.digest,
      currentRequestStatus: request.status,
      // O-ACTIONS HOLD: an internal business approval NEVER grants external provider execution!
      requiresExternalProviderGrant: true,
      externalProviderGrantActive: false,
      reason,
    });
    if (!verdict.allowed) {
      if (verdict.refusalCode === 'TARGET_VERSION_OR_DIGEST_STALE') {
        await this.deps.store.decideApproval(a, {
          approvalId, expectedVersion: request.version, nextStatus: 'stale', reviewerUserId: a.userId, reason: 'target changed since request',
        });
        throw new BusinessGovernanceError('TARGET_VERSION_OR_DIGEST_STALE', 409);
      }
      const map: Record<string, number> = {
        UNAUTHORIZED_ROLE: 403, SEPARATION_OF_DUTIES_VIOLATION: 403, ALREADY_DECIDED: 409, REASON_REQUIRED: 400,
      };
      throw new BusinessGovernanceError(verdict.refusalCode ?? 'DECISION_REFUSED', map[verdict.refusalCode ?? ''] ?? 409);
    }
    const updated = await this.deps.store.decideApproval(a, {
      approvalId, expectedVersion: request.version, nextStatus: verdict.nextStatus as ApprovalStatus,
      reviewerUserId: a.userId, reason,
    });
    if (!updated) throw new BusinessGovernanceError('CONCURRENT_DECISION', 409);
    return Object.freeze({
      approval: updated,
      canExecuteExternalAction: verdict.canExecuteExternalAction,
      externalActionNote: 'Internal approval only. External provider execution stays gated (O-ACTIONS HOLD).',
    });
  }

  // ---------------------------------------------------------------- BG-15 exceptions
  async raiseException(ctx: AuthContext | null, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!isObj(body)) return bad('INPUT_INVALID');
    const sourceKind = oneOf(body.sourceKind, EXCEPTION_SOURCES, 'sourceKind');
    const routing = resolveOperationalExceptionRouting(sourceKind);
    const evidence = Array.isArray(body.evidenceRefs) ? body.evidenceRefs : [];
    if (evidence.length > 20 || evidence.some((e) => typeof e !== 'string' || e.length > 200)) return bad('INPUT_INVALID', 'evidenceRefs');
    const result = await this.deps.store.raiseException(a, {
      sourceKind,
      sourceEntityId: str(body.sourceEntityId, 'sourceEntityId', 1, 128),
      severity: body.severity === undefined ? routing.defaultSeverity : oneOf(body.severity, EXCEPTION_SEVERITIES, 'severity'),
      assignedOwnerRole: routing.ownerRole,
      dueAt: isoOrNull(body.dueAt, 'dueAt'),
      summary: str(body.summary, 'summary', 1, 500),
      evidenceRefs: evidence as string[],
    });
    return Object.freeze({ exception: result.record, deduplicated: result.deduplicated });
  }

  async listExceptions(ctx: AuthContext | null, query: { status?: string; limit?: number }) {
    const a = this.authed(ctx, ['admin', 'manager']);
    const status = query.status === undefined ? undefined
      : oneOf(query.status, ['open', 'info_requested', 'deferred', 'resolved'] as const, 'status');
    const items = await this.deps.store.listExceptions(a.workspaceId, {
      ...(status ? { status } : {}),
      ...(a.role === 'manager' ? { ownerRole: 'manager' as const } : {}),
      limit: limitOf(query.limit),
    });
    return Object.freeze({ items });
  }

  async transitionException(ctx: AuthContext | null, id: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!UUID_RE.test(id)) return bad('INPUT_INVALID', 'exceptionId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const status = oneOf(body.status, ['info_requested', 'deferred', 'resolved'] as const, 'status') as ExceptionStatus;
    const existing = await this.deps.store.getException(a.workspaceId, id);
    if (!existing) throw new BusinessGovernanceError('EXCEPTION_NOT_FOUND', 404);
    if (a.role === 'manager' && existing.assignedOwnerRole !== 'manager') throw new BusinessGovernanceError('FORBIDDEN', 403);
    if (existing.status === 'resolved') throw new BusinessGovernanceError('ALREADY_RESOLVED', 409);
    let resolutionEventRef: string | null = null;
    let cooldownUntil: string | null = null;
    if (status === 'resolved') {
      resolutionEventRef = str(body.resolutionEventRef, 'resolutionEventRef', 1, 200);
    }
    if (status === 'deferred') {
      cooldownUntil = isoOrNull(body.cooldownUntil, 'cooldownUntil');
      if (!cooldownUntil || Date.parse(cooldownUntil) <= this.clock().getTime()) return bad('INPUT_INVALID', 'cooldownUntil must be in the future');
    }
    const updated = await this.deps.store.transitionException(a, id, { status, resolutionEventRef, cooldownUntil });
    if (!updated) throw new BusinessGovernanceError('ALREADY_RESOLVED', 409);
    return Object.freeze({ exception: updated });
  }

  // ---------------------------------------------------------------- BG-05 handoff
  async proposeHandoff(ctx: AuthContext | null, leadId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager']);
    if (!UUID_RE.test(leadId)) return bad('INPUT_INVALID', 'leadId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    await this.deps.leadAccess(a, leadId);
    const expiresAt = isoOrNull(body.expiresAt, 'expiresAt');
    if (expiresAt && Date.parse(expiresAt) <= this.clock().getTime()) return bad('INPUT_INVALID', 'expiresAt must be in the future');
    const event = await this.deps.store.appendHandoffEvent(a, {
      leadId, handoffId: str(body.handoffId, 'handoffId', 1, 128), status: 'proposed',
      reasonCode: null, feedbackNote: null, expiresAt,
    });
    return Object.freeze({ event });
  }

  async transitionHandoff(ctx: AuthContext | null, leadId: string, handoffId: string, body: unknown) {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!UUID_RE.test(leadId)) return bad('INPUT_INVALID', 'leadId');
    if (!isObj(body)) return bad('INPUT_INVALID');
    const action = oneOf(body.action, HANDOFF_ACTIONS, 'action') as HandoffAction;
    if ((action === 'expire' || action === 'reassign') && a.role === 'sales') throw new BusinessGovernanceError('FORBIDDEN', 403);
    const reasonCode = body.reasonCode === undefined || body.reasonCode === null ? null : oneOf(body.reasonCode, REASON_CODES, 'reasonCode');
    const note = body.feedbackNote === undefined || body.feedbackNote === null ? null : str(body.feedbackNote, 'feedbackNote', 1, 1000);
    await this.deps.leadAccess(a, leadId);
    const latest = await this.deps.store.latestHandoffEvent(a.workspaceId, leadId, handoffId);
    if (!latest) throw new BusinessGovernanceError('HANDOFF_NOT_FOUND', 404);
    const nowIso = this.clock().toISOString();
    const verdict = evaluateHandoffLifecycleTransition({
      currentStatus: latest.status, action, actorRole: a.role, nowIso,
      expiresAtIso: latest.expiresAt, reasonCode, feedbackNote: note,
    });
    if (!verdict.allowed) {
      if (verdict.nextStatus === 'expired' && latest.status === 'proposed') {
        await this.deps.store.appendHandoffEvent(a, {
          leadId, handoffId, status: 'expired', reasonCode: 'expired_unaccepted', feedbackNote: null, expiresAt: latest.expiresAt,
        });
      }
      const status = verdict.refusalCode === 'REASON_REQUIRED' ? 400 : verdict.refusalCode === 'UNAUTHORIZED_ACTOR' ? 403 : 409;
      throw new BusinessGovernanceError(verdict.refusalCode ?? 'TRANSITION_REFUSED', status);
    }
    const event = await this.deps.store.appendHandoffEvent(a, {
      leadId, handoffId, status: verdict.nextStatus, reasonCode, feedbackNote: note, expiresAt: latest.expiresAt,
    });
    return Object.freeze({
      event,
      marketingFeedbackRecorded: verdict.marketingFeedbackRecorded,
      // Ownership change is NEVER done here (I-07 / DIST-POL-04): it follows the governed distribution proposal flow.
      ownerChangeDelegatedToDistributionFlow: verdict.ownerMutated,
    });
  }

  async listHandoffEvents(ctx: AuthContext | null, leadId: string): Promise<{ readonly items: readonly HandoffEventRecord[] }> {
    const a = this.authed(ctx, ['admin', 'manager', 'sales']);
    if (!UUID_RE.test(leadId)) return bad('INPUT_INVALID', 'leadId');
    await this.deps.leadAccess(a, leadId);
    return Object.freeze({ items: await this.deps.store.listHandoffEvents(a.workspaceId, leadId) });
  }
}

export { approvalTargetDigest } from '../../domain/operations/approval-target-digest';
export type { BusinessApprovalRecord, OperationalExceptionRecord };
