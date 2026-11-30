import type { WorkspaceMembership } from './auth';
import type { LeadId, LeadStatus } from '../domain/lead/lead';
import type {
  DistributionAuditEntry,
  DistributionAuditEventType,
  DistributionPolicy,
  DistributionProposal,
  DistributionRefusalCode,
  DistributionStaleReason,
} from '../domain/distribution/distribution.types';

/**
 * Persistence and transactional ports for R4.16.4 proposal-only Distribution.
 *
 * Guardrails:
 * - Proposal-only (DIST-POL-04 / I-03 / I-09): zero Lead ownership or CE-1 state mutation.
 * - ADR-006 (PM-1): live membership checks run inside the authoritative transaction when supported
 *   by the store (enforcing active `platform_user.status = 'active'` and active membership); `viewer`
 *   is never eligible as a recipient.
 * - ADR-009: `requestDigest` is persisted as a workspace-scoped keyed HMAC-SHA256 digest.
 * - I-05: policy revisions and audit entries are append-only; proposals are never deleted.
 */

export interface AuthoritativeLeadRow {
  readonly leadId: LeadId;
  readonly workspaceId: string;
  readonly status: LeadStatus | string;
  readonly ownerUserId: string | null;
  readonly version: number;
}

export interface DistributionAuditWrite {
  readonly workspaceId: string;
  readonly proposalId?: string | null;
  readonly leadId?: LeadId | null;
  readonly policyId?: string | null;
  readonly policyRevision?: number | null;
  readonly eventType: DistributionAuditEventType;
  readonly actorUserId: string;
  readonly idempotencyKey?: string | null;
  readonly refusalCode?: DistributionRefusalCode | null;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface DistributionProposalRecord {
  readonly idempotencyKey: string;
  readonly workspaceId: string;
  readonly requestDigest: string;
  readonly proposal: DistributionProposal;
}

export interface DistributionCapacityState {
  readonly bucketKey: string;
  readonly dayKey: string;
  readonly reservedCount: number;
}

export type ReserveCapacityResult =
  | { readonly reserved: true; readonly reservedCount: number }
  | { readonly reserved: false; readonly reservedCount: number };

export interface DistributionPolicyStore {
  /** Records a new immutable policy revision and updates the active pointer monotonically. */
  recordPolicyRevision(input: {
    readonly policy: DistributionPolicy;
    readonly actorUserId: string;
  }): Promise<DistributionPolicy>;

  /** Returns active policies for a workspace (active pointer `active = true`). */
  listActivePolicies(workspaceId: string): Promise<readonly DistributionPolicy[]>;

  /** Returns a specific policy revision if present. */
  getPolicyRevision(
    workspaceId: string,
    policyId: string,
    revision: number,
  ): Promise<DistributionPolicy | null>;
}

/**
 * Transactional handle exposed inside `DistributionPersistenceStore.withTransaction`.
 * Implementations back this with a single PostgreSQL transaction (and row-level locking).
 */
export interface DistributionTransaction {
  /** Acquires a workspace-scoped serialization lock for an idempotency key (tier 1 lock). */
  lockIdempotencyScope(workspaceId: string, idempotencyKey: string): Promise<void>;

  /** Acquires a workspace-scoped serialization lock for a lead (tier 2 lock). */
  lockLeadProposalScope(workspaceId: string, leadId: LeadId): Promise<void>;

  /** Reads a proposal by ID inside the transaction. */
  findProposalById(workspaceId: string, proposalId: string): Promise<DistributionProposal | null>;

  /** Reads an existing proposal by (workspaceId, idempotencyKey) inside the transaction. */
  findProposalByIdempotencyKey(
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<DistributionProposalRecord | null>;

  /** Returns the currently active (`status = 'proposed'`) proposal for a lead, if any. */
  findActiveProposalByLead(
    workspaceId: string,
    leadId: LeadId,
  ): Promise<DistributionProposal | null>;

  /**
   * Transaction-local live membership lookup (ADR-006 / migration 010).
   * Returns the user's active membership in `workspaceId` iff BOTH `memberships.status = 'active'`
   * (`revoked_at IS NULL`) AND `platform_user.status = 'active'`; otherwise `null`.
   * Implementations backed by PostgreSQL execute this on the transaction's own connection with
   * row-level `FOR SHARE` on `platform_user` and `memberships` to close TOCTOU revocation races.
   */
  findActiveWorkspaceMembership?(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceMembership | null>;

  /**
   * Transaction-local authoritative Lead lookup (read-only; never mutates `lead` ownership or CE-1 status).
   * Implementations backed by PostgreSQL execute `SELECT ... FROM lead WHERE id = $1::uuid FOR SHARE`
   * on the transaction's own connection so concurrent Lead owner/status writes serialize cleanly with
   * proposal persistence and stale re-evaluation (closing Lead snapshot TOCTOU).
   * Returns `null` when no authoritative `lead` row exists for `leadId`.
   */
  findAuthoritativeLeadForShare?(leadId: LeadId): Promise<AuthoritativeLeadRow | null>;

  /** Lists active policies for the workspace inside the transaction. */
  listActivePolicies(workspaceId: string): Promise<readonly DistributionPolicy[]>;

  /** Records a new immutable policy revision and updates the active pointer monotonically inside the transaction. */
  recordPolicyRevision?(input: {
    readonly policy: DistributionPolicy;
    readonly actorUserId: string;
  }): Promise<DistributionPolicy>;

  /** Reads and locks the capacity bucket row (`SELECT ... FOR UPDATE`), creating it at 0 if absent. */
  getCapacityForUpdate(
    workspaceId: string,
    bucketKey: string,
    dayKey: string,
  ): Promise<DistributionCapacityState>;

  /** Atomically increments `reserved_count` iff `reserved_count < limit`. */
  tryReserveCapacity(input: {
    readonly workspaceId: string;
    readonly bucketKey: string;
    readonly dayKey: string;
    readonly limit: number;
    readonly actorUserId: string;
    readonly proposalId: string;
    readonly leadId: LeadId;
  }): Promise<ReserveCapacityResult>;

  /**
   * Atomically decrements `reserved_count` by 1 when an active proposal expires or becomes stale.
   *
   * Fails closed (throws an error so the surrounding transaction rolls back cleanly) if the
   * capacity bucket row is missing or already at `reserved_count = 0` — never silently clamping
   * via `GREATEST(0, reserved_count - 1)` so double-release or missing-reservation accounting
   * anomalies are surfaced immediately.
   */
  releaseCapacity(input: {
    readonly workspaceId: string;
    readonly bucketKey: string;
    readonly actorUserId: string;
    readonly proposalId: string;
    readonly leadId: LeadId;
    readonly reason: string;
  }): Promise<number>;

  /** Most recent proposal timestamp for a recipient in a workspace (for fairness ordering). */
  getLastAssignedAt(workspaceId: string, userId: string): Promise<string | null>;

  /** Count of currently active (`status = 'proposed'`) proposals for a recipient (for `lowest_load`). */
  getActiveProposalCount(workspaceId: string, userId: string): Promise<number>;

  /** Inserts a new proposal row; throws on duplicate idempotencyKey or duplicate active lead proposal. */
  insertProposal(record: DistributionProposalRecord): Promise<void>;

  /**
   * Transitions an active (`proposed`) proposal to `expired` or `stale`.
   * Returns the updated proposal if transitioned, or `null` if it was already non-proposed.
   */
  transitionProposalStatus(input: {
    readonly workspaceId: string;
    readonly proposalId: string;
    readonly nextStatus: 'expired' | 'stale';
    readonly reason: string;
    readonly resolvedAt: Date;
  }): Promise<DistributionProposal | null>;

  /** Appends an immutable audit event in the current transaction (I-05). */
  appendAudit(entry: DistributionAuditWrite): Promise<void>;

  /** Finds active proposals whose `expires_at <= asOf` locked with `FOR UPDATE SKIP LOCKED`. */
  listExpiredActiveProposals(
    workspaceId: string,
    asOf: Date,
    limit: number,
  ): Promise<readonly DistributionProposal[]>;
}

export interface DistributionProposalListQuery {
  readonly limit: number;
  readonly after?: string;
  readonly leadId?: LeadId;
  readonly status?: DistributionProposal['status'];
  readonly proposedRecipientUserId?: string;
}

export interface DistributionPersistenceStore extends DistributionPolicyStore {
  withTransaction<T>(fn: (tx: DistributionTransaction) => Promise<T>): Promise<T>;

  findProposalById(workspaceId: string, proposalId: string): Promise<DistributionProposal | null>;

  listProposals(
    workspaceId: string,
    input: DistributionProposalListQuery,
  ): Promise<readonly DistributionProposal[]>;

  listAuditForWorkspace(
    workspaceId: string,
    limit?: number,
  ): Promise<readonly DistributionAuditEntry[]>;
}

export const DISTRIBUTION_STORE = Symbol('DISTRIBUTION_STORE');
export const DISTRIBUTION_FEATURE_CONFIG = Symbol('DISTRIBUTION_FEATURE_CONFIG');

export interface ProposalStaleDetectionResult {
  readonly proposalId: string;
  readonly stale: boolean;
  readonly reasons: readonly DistributionStaleReason[];
  readonly proposal: DistributionProposal;
}

export interface ProposalExpirationSweepResult {
  readonly expiredProposalIds: readonly string[];
  readonly releasedBuckets: readonly string[];
}
