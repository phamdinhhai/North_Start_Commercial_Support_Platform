import type { AuthContext } from './auth';
import type {
  HandoffLifecycleStatus,
  HandoffRejectReasonCode,
} from '../domain/operations/wave-bc-commercial-lifecycle';

/**
 * Business governance port (BG-05 handoff lifecycle, BG-14 business approval, BG-15 exception queue).
 * Internal approval NEVER grants external provider execution (I-03, O-ACTIONS HOLD).
 */
export const BUSINESS_GOVERNANCE_STORE = Symbol('BUSINESS_GOVERNANCE_STORE');
export const BUSINESS_TARGET_RESOLVER = Symbol('BUSINESS_TARGET_RESOLVER');

export class BusinessGovernanceError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export type ApprovalKind =
  | 'discount_exception' | 'identity_merge_split' | 'outcome_correction'
  | 'lead_reclaim_transfer' | 'workflow_step' | 'agent_proposal';
export type ApprovalSource = 'human' | 'ai' | 'workflow';
export type ApprovalStatus =
  | 'pending' | 'approved' | 'rejected' | 'returned_for_info' | 'pending_clarification' | 'stale' | 'cancelled';
export type ApprovalDecision = 'approve' | 'reject' | 'return_for_info' | 'pending_clarification';

export interface BusinessApprovalRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly requestSource: ApprovalSource;
  readonly approvalKind: ApprovalKind;
  readonly targetEntityType: string;
  readonly targetEntityId: string;
  readonly targetEntityVersion: number;
  readonly targetEntityDigest: string;
  readonly impactPreview: Readonly<Record<string, unknown>>;
  readonly evidenceRefs: readonly string[];
  readonly requireSeparationOfDuties: boolean;
  readonly requesterUserId: string;
  readonly status: ApprovalStatus;
  readonly reviewerUserId: string | null;
  readonly decisionReason: string | null;
  readonly externalGrantVerified: boolean;
  readonly version: number;
  readonly createdAt: string;
  readonly decidedAt: string | null;
}

export interface CreateApprovalInput {
  readonly requestSource: ApprovalSource;
  readonly approvalKind: ApprovalKind;
  readonly targetEntityType: string;
  readonly targetEntityId: string;
  readonly targetEntityVersion: number;
  readonly targetEntityDigest: string;
  readonly impactPreview: Readonly<Record<string, unknown>>;
  readonly evidenceRefs: readonly string[];
  readonly requireSeparationOfDuties: boolean;
  readonly idempotencyKey: string | null;
}

export interface DecideApprovalStoreInput {
  readonly approvalId: string;
  readonly expectedVersion: number;
  readonly nextStatus: ApprovalStatus;
  readonly reviewerUserId: string;
  readonly reason: string;
}

export type ExceptionSourceKind =
  | 'identity' | 'assignment' | 'sla' | 'payment' | 'source_sync' | 'onboarding' | 'workflow';
export type ExceptionStatus = 'open' | 'info_requested' | 'deferred' | 'resolved';
export type ExceptionSeverity = 'info' | 'warning' | 'critical';

export interface OperationalExceptionRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly sourceKind: ExceptionSourceKind;
  readonly sourceEntityId: string;
  readonly dedupKey: string;
  readonly severity: ExceptionSeverity;
  readonly assignedOwnerRole: 'admin' | 'manager';
  readonly assignedUserId: string | null;
  readonly dueAt: string | null;
  readonly status: ExceptionStatus;
  readonly summary: string;
  readonly evidenceRefs: readonly string[];
  readonly resolutionEventRef: string | null;
  readonly cooldownUntil: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RaiseExceptionInput {
  readonly sourceKind: ExceptionSourceKind;
  readonly sourceEntityId: string;
  readonly severity: ExceptionSeverity;
  readonly assignedOwnerRole: 'admin' | 'manager';
  readonly dueAt: string | null;
  readonly summary: string;
  readonly evidenceRefs: readonly string[];
}

export interface HandoffEventRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly leadId: string;
  readonly handoffId: string;
  readonly status: HandoffLifecycleStatus;
  readonly reasonCode: HandoffRejectReasonCode | null;
  readonly feedbackNote: string | null;
  readonly expiresAt: string | null;
  readonly actorUserId: string;
  readonly recordedAt: string;
}

export interface AppendHandoffEventInput {
  readonly leadId: string;
  readonly handoffId: string;
  readonly status: HandoffLifecycleStatus;
  readonly reasonCode: HandoffRejectReasonCode | null;
  readonly feedbackNote: string | null;
  readonly expiresAt: string | null;
}

/** Resolves the CURRENT canonical version/digest of an approval target (never trusts the client). */
export interface BusinessTargetResolver {
  resolve(
    workspaceId: string,
    entityType: string,
    entityId: string,
  ): Promise<{ readonly version: number; readonly digest: string } | null>;
}

export interface BusinessGovernanceStore {
  createApproval(ctx: AuthContext, input: CreateApprovalInput): Promise<{ record: BusinessApprovalRecord; created: boolean }>;
  getApproval(workspaceId: string, id: string): Promise<BusinessApprovalRecord | null>;
  listApprovals(
    workspaceId: string,
    filter: { readonly status?: ApprovalStatus; readonly requesterUserId?: string; readonly limit: number },
  ): Promise<readonly BusinessApprovalRecord[]>;
  /** Optimistic (`version`) transition; returns null when another reviewer already changed the row. */
  decideApproval(ctx: AuthContext, input: DecideApprovalStoreInput): Promise<BusinessApprovalRecord | null>;

  raiseException(ctx: AuthContext, input: RaiseExceptionInput): Promise<{ record: OperationalExceptionRecord; deduplicated: boolean }>;
  getException(workspaceId: string, id: string): Promise<OperationalExceptionRecord | null>;
  listExceptions(
    workspaceId: string,
    filter: { readonly status?: ExceptionStatus; readonly ownerRole?: 'admin' | 'manager'; readonly limit: number },
  ): Promise<readonly OperationalExceptionRecord[]>;
  transitionException(
    ctx: AuthContext,
    id: string,
    next: { readonly status: ExceptionStatus; readonly resolutionEventRef: string | null; readonly cooldownUntil: string | null },
  ): Promise<OperationalExceptionRecord | null>;

  latestHandoffEvent(workspaceId: string, leadId: string, handoffId: string): Promise<HandoffEventRecord | null>;
  appendHandoffEvent(ctx: AuthContext, input: AppendHandoffEventInput): Promise<HandoffEventRecord>;
  listHandoffEvents(workspaceId: string, leadId: string): Promise<readonly HandoffEventRecord[]>;
}
