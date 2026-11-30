import type { AuthRole, MembershipReader, WorkspaceMembership } from '../../ports/auth';
import type { LeadStatus } from '../../domain/lead/lead';
import {
  buildCapacityBucketKey,
  isLeadStatusEligibleForProposal,
} from '../../domain/distribution/distribution.evaluator';
import type {
  CandidateRuntimeState,
  DistributionLeadSnapshot,
  DistributionPolicy,
  DistributionRefusalCode,
  DistributionStaleReason,
} from '../../domain/distribution/distribution.types';
import type {
  DistributionPersistenceStore,
  DistributionTransaction,
  ProposalExpirationSweepResult,
  ProposalStaleDetectionResult,
} from '../../ports/distribution';

const ALLOWED_RECIPIENT_ROLES: ReadonlySet<AuthRole> = new Set(['admin', 'manager', 'sales']);
const PROPOSAL_REQUESTER_ROLES: ReadonlySet<AuthRole> = new Set(['admin', 'manager']);
const RECOGNIZED_LEAD_STATUSES: ReadonlySet<string> = new Set<LeadStatus>([
  'New',
  'Accepted',
  'Contacting',
  'Follow-up',
  'Won',
  'Lost',
  'Unknown',
]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isNonEmptyBoundedIdentifier(value: unknown, maxLen = 256): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen && !/[\x00-\x1f]/.test(value);
}

export function isValidUuidIdentifier(value: unknown, maxLen = 256): value is string {
  return isNonEmptyBoundedIdentifier(value, maxLen) && UUID_PATTERN.test(value.trim());
}

export function isValidOptionalOwnerUserId(value: unknown, maxLen = 256): boolean {
  return value === undefined || value === null || isNonEmptyBoundedIdentifier(value, maxLen);
}

export function hasValidPolicyCandidateIds(
  candidates: readonly { readonly userId: unknown }[] | null | undefined,
  maxLen = 256,
): boolean {
  return Array.isArray(candidates) && candidates.every((c) => c != null && isNonEmptyBoundedIdentifier(c.userId, maxLen));
}

export function normalizeIdentifier(value: string): string {
  const trimmed = value.trim();
  return UUID_PATTERN.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

export function normalizeOptionalIdentifier(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const normalized = normalizeIdentifier(value);
  return normalized.length > 0 ? normalized : null;
}

export function normalizeLeadSnapshot(lead: DistributionLeadSnapshot): DistributionLeadSnapshot {
  return {
    ...lead,
    leadId: normalizeIdentifier(lead.leadId) as DistributionLeadSnapshot['leadId'],
    ...(lead.existingOwnerUserId !== undefined
      ? { existingOwnerUserId: normalizeOptionalIdentifier(lead.existingOwnerUserId) }
      : {}),
  };
}

export function normalizePolicyCandidateIds(policy: DistributionPolicy): DistributionPolicy {
  return {
    ...policy,
    candidates: policy.candidates.map((c) => ({ ...c, userId: normalizeIdentifier(c.userId) })),
  };
}

export function normalizeLeadIdForComparison(leadId: string): string {
  return normalizeIdentifier(leadId);
}

export type RequesterVerificationResult =
  | { readonly ok: true; readonly membership: WorkspaceMembership }
  | { readonly ok: false; readonly code: DistributionRefusalCode; readonly reason: string };

export type AuthoritativeLeadResolutionResult =
  | { readonly ok: true; readonly lead: DistributionLeadSnapshot }
  | {
      readonly ok: false;
      readonly code: DistributionRefusalCode;
      readonly reason: string;
      readonly details?: Readonly<Record<string, unknown>>;
    };

export interface ExpireProposalsCommand {
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly asOf: Date;
  readonly limit?: number;
}

export interface DetectStaleProposalCommand {
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly proposalId: string;
  readonly currentLead: DistributionLeadSnapshot;
  readonly checkedAt: Date;
}

/**
 * Revalidates a Lead snapshot inside the authoritative transaction when the store provides
 * `tx.findAuthoritativeLeadForShare` (`SELECT ... FROM lead WHERE id = $1 FOR SHARE` in PG).
 *
 * - Enforces workspace match (I-09) against the authoritative `lead` row.
 * - Rejects stale snapshots (`LEAD_SNAPSHOT_STALE`) if the caller supplied `leadVersion` or
 *   `status`/`existingOwnerUserId` facts that diverge from the locked authoritative row (for `propose`),
 *   or projects the authoritative locked row's `status`/`ownerUserId`/`version` (for stale re-evaluation).
 * - Never mutates `lead` ownership or CE-1 status (DIST-POL-04 / OPEN: CE-1).
 */
export async function resolveAuthoritativeLeadSnapshot(
  tx: DistributionTransaction,
  workspaceId: string,
  supplied: DistributionLeadSnapshot,
  mode: 'propose_fence' | 'stale_evaluate',
): Promise<AuthoritativeLeadResolutionResult> {
  if (!tx.findAuthoritativeLeadForShare) {
    return { ok: true, lead: supplied };
  }
  const authoritative = await tx.findAuthoritativeLeadForShare(supplied.leadId);
  if (!authoritative) {
    if (supplied.leadVersion !== undefined) {
      return {
        ok: false,
        code: 'LEAD_SNAPSHOT_STALE',
        reason: 'Authoritative Lead row could not be found inside the transaction for the supplied revision.',
        details: { expectedLeadVersion: supplied.leadVersion },
      };
    }
    return { ok: true, lead: supplied };
  }
  if (authoritative.workspaceId !== workspaceId) {
    return {
      ok: false,
      code: 'WORKSPACE_MISMATCH',
      reason: 'Authoritative Lead workspace does not match command workspace (I-09).',
    };
  }
  if (!RECOGNIZED_LEAD_STATUSES.has(authoritative.status)) {
    return {
      ok: false,
      code: 'LEAD_STATE_INELIGIBLE',
      reason: `Authoritative Lead status '${String(authoritative.status)}' is unrecognized and cannot be evaluated safely.`,
      details: { actualStatus: authoritative.status, actualLeadVersion: authoritative.version },
    };
  }
  const authoritativeStatus = authoritative.status as LeadStatus;
  const authoritativeLeadId = normalizeIdentifier(authoritative.leadId) as DistributionLeadSnapshot['leadId'];
  const authoritativeOwner = normalizeOptionalIdentifier(authoritative.ownerUserId);
  const resolved: DistributionLeadSnapshot = Object.freeze({
    leadId: authoritativeLeadId,
    workspaceId: authoritative.workspaceId,
    status: authoritativeStatus,
    existingOwnerUserId: authoritativeOwner,
    leadVersion: authoritative.version,
    ...(supplied.productId !== undefined ? { productId: supplied.productId } : {}),
    ...(supplied.branchId !== undefined ? { branchId: supplied.branchId } : {}),
  });
  if (mode === 'propose_fence') {
    const suppliedOwner = normalizeOptionalIdentifier(supplied.existingOwnerUserId);
    const versionMismatch =
      supplied.leadVersion !== undefined && supplied.leadVersion !== authoritative.version;
    const ownerMismatch = suppliedOwner !== authoritativeOwner;
    const statusMismatch = supplied.status !== authoritativeStatus;
    if (versionMismatch || ownerMismatch || statusMismatch) {
      return {
        ok: false,
        code: 'LEAD_SNAPSHOT_STALE',
        reason: 'Lead state changed concurrently before proposal persistence; reload authoritative Lead and retry.',
        details: {
          expectedLeadVersion: supplied.leadVersion ?? null,
          actualLeadVersion: authoritative.version,
          expectedStatus: supplied.status,
          actualStatus: authoritativeStatus,
          expectedOwnerPresent: suppliedOwner !== null,
          actualOwnerPresent: authoritativeOwner !== null,
        },
      };
    }
  }
  return { ok: true, lead: resolved };
}

export function activeWorkspaceMembership(
  memberships: readonly WorkspaceMembership[],
  workspaceId: string,
): WorkspaceMembership | null {
  return memberships.find((m) => m.workspaceId === workspaceId && m.status === 'active' && m.revokedAt === null) ?? null;
}

/**
 * Resolves live workspace membership inside the authoritative transaction when the store provides
 * `tx.findActiveWorkspaceMembership`, falling back to `membershipReader.listActive` for non-SQL
 * test/memory stores.
 */
export async function resolveActiveWorkspaceMembership(
  tx: DistributionTransaction | null,
  membershipReader: Pick<MembershipReader, 'listActive'>,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceMembership | null> {
  const normalizedUserId = normalizeIdentifier(userId);
  if (tx?.findActiveWorkspaceMembership) {
    return tx.findActiveWorkspaceMembership(workspaceId, normalizedUserId);
  }
  const memberships = await membershipReader.listActive(normalizedUserId);
  return activeWorkspaceMembership(memberships, workspaceId);
}

/**
 * Verifies an active, non-disabled requester holding `admin` or `manager` in `workspaceId` (ADR-006).
 * When `tx` is supplied, runs transaction-locally so revocation or user-disable races are closed.
 */
export async function verifyDistributionRequester(
  tx: DistributionTransaction | null,
  membershipReader: Pick<MembershipReader, 'listActive'>,
  workspaceId: string,
  actorUserId: string,
): Promise<RequesterVerificationResult> {
  const membership = await resolveActiveWorkspaceMembership(tx, membershipReader, workspaceId, actorUserId);
  if (!membership) {
    return {
      ok: false,
      code: 'ACTOR_MEMBERSHIP_REVOKED',
      reason: 'Actor has no active membership in the target workspace (ADR-006).',
    };
  }
  if (!PROPOSAL_REQUESTER_ROLES.has(membership.baseRole)) {
    return {
      ok: false,
      code: 'ACTOR_UNAUTHORIZED',
      reason: `Role '${membership.baseRole}' is not authorized for distribution management (ADR-006).`,
    };
  }
  return { ok: true, membership };
}

export function evaluateProposalStaleReasons(input: {
  readonly recipientMembership: WorkspaceMembership | null;
  readonly currentPolicy: DistributionPolicy | undefined;
  readonly currentLead: DistributionLeadSnapshot;
}): readonly DistributionStaleReason[] {
  const reasons: DistributionStaleReason[] = [];
  if (!input.recipientMembership) {
    reasons.push('RECIPIENT_MEMBERSHIP_REVOKED');
  } else if (
    !ALLOWED_RECIPIENT_ROLES.has(input.recipientMembership.baseRole) ||
    (input.currentPolicy && !input.currentPolicy.eligibleRoles.includes(input.recipientMembership.baseRole))
  ) {
    reasons.push('RECIPIENT_ROLE_INELIGIBLE');
  }
  if (input.currentLead.existingOwnerUserId) {
    reasons.push('LEAD_OWNER_PRESENT');
  }
  if (!isLeadStatusEligibleForProposal(input.currentLead.status)) {
    reasons.push('LEAD_STATE_INELIGIBLE');
  }
  if (!input.currentPolicy) {
    reasons.push('POLICY_INACTIVE_OR_SUPERSEDED');
  }
  return Object.freeze(reasons);
}

/**
 * Sweeps overdue active proposals (`expires_at <= asOf`), marks them `expired`,
 * releases capacity reservations, and appends `PROPOSAL_EXPIRED` + `CAPACITY_RELEASED` audit rows.
 * Revalidates the acting requester transaction-locally before mutating any proposal.
 */
export async function runProposalExpirationSweep(
  store: DistributionPersistenceStore,
  membershipReader: Pick<MembershipReader, 'listActive'>,
  command: ExpireProposalsCommand,
): Promise<
  | { readonly kind: 'completed'; readonly result: ProposalExpirationSweepResult }
  | { readonly kind: 'refused'; readonly code: DistributionRefusalCode; readonly reason: string }
> {
  const limit = command.limit ?? 100;
  const actorUserId = normalizeIdentifier(command.actorUserId);
  return store.withTransaction(async (tx) => {
    const auth = await verifyDistributionRequester(tx, membershipReader, command.workspaceId, actorUserId);
    if (!auth.ok) {
      return { kind: 'refused', code: auth.code, reason: auth.reason };
    }

    const due = await tx.listExpiredActiveProposals(command.workspaceId, command.asOf, limit);
    const expiredProposalIds: string[] = [];
    const releasedBuckets: string[] = [];

    for (const proposal of due) {
      const transitioned = await tx.transitionProposalStatus({
        workspaceId: command.workspaceId,
        proposalId: proposal.proposalId,
        nextStatus: 'expired',
        reason: 'PROPOSAL_TTL_EXPIRED',
        resolvedAt: command.asOf,
      });
      if (!transitioned) continue;

      await tx.releaseCapacity({
        workspaceId: command.workspaceId,
        bucketKey: proposal.bucketKey,
        actorUserId,
        proposalId: proposal.proposalId,
        leadId: proposal.leadId,
        reason: 'PROPOSAL_TTL_EXPIRED',
      });
      await tx.appendAudit({
        workspaceId: command.workspaceId,
        proposalId: proposal.proposalId,
        leadId: proposal.leadId,
        policyId: proposal.policyId,
        policyRevision: proposal.policyRevision,
        eventType: 'PROPOSAL_EXPIRED',
        actorUserId,
        details: { expiresAt: proposal.expiresAt, asOf: command.asOf.toISOString() },
      });
      expiredProposalIds.push(proposal.proposalId);
      releasedBuckets.push(proposal.bucketKey);
    }

    return { kind: 'completed', result: { expiredProposalIds, releasedBuckets } };
  });
}

/**
 * Evaluates an active proposal against live membership (ADR-006), current Lead snapshot (read-only),
 * and active policy revision inside the authoritative transaction; marks `stale` and releases
 * capacity if any condition fails. Revalidates actor authority transaction-locally before returning
 * not-found or lead-mismatch responses (preventing proposal/lead existence oracles) and again after
 * acquiring the lead lock.
 */
export async function runProposalStaleDetection(
  store: DistributionPersistenceStore,
  membershipReader: Pick<MembershipReader, 'listActive'>,
  command: DetectStaleProposalCommand,
): Promise<
  | { readonly kind: 'checked'; readonly result: ProposalStaleDetectionResult }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'refused'; readonly code: DistributionRefusalCode; readonly reason: string }
> {
  if (
    !isNonEmptyBoundedIdentifier(command.workspaceId) ||
    !isNonEmptyBoundedIdentifier(command.actorUserId) ||
    !command.currentLead ||
    !isNonEmptyBoundedIdentifier(command.currentLead.workspaceId) ||
    !isValidOptionalOwnerUserId(command.currentLead.existingOwnerUserId) ||
    !(command.checkedAt instanceof Date) ||
    Number.isNaN(command.checkedAt.getTime())
  ) {
    return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Stale detection inputs are missing or invalid.' };
  }

  const actorUserId = normalizeIdentifier(command.actorUserId);
  const proposalIdValid = isValidUuidIdentifier(command.proposalId);
  const leadIdValid = isValidUuidIdentifier(command.currentLead.leadId);
  if (!proposalIdValid || !leadIdValid) {
    return store.withTransaction(async (tx) => {
      const actorAuth = await verifyDistributionRequester(tx, membershipReader, command.workspaceId, actorUserId);
      if (!actorAuth.ok) return { kind: 'refused', code: actorAuth.code, reason: actorAuth.reason };
      return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Stale detection proposalId and leadId must be valid UUIDs.' };
    });
  }

  const proposalId = normalizeIdentifier(command.proposalId);
  const currentLead = normalizeLeadSnapshot(command.currentLead);

  return store.withTransaction(async (tx) => {
    const existing = await tx.findProposalById(command.workspaceId, proposalId);
    if (!existing) {
      const actorAuth = await verifyDistributionRequester(tx, membershipReader, command.workspaceId, actorUserId);
      if (!actorAuth.ok) return { kind: 'refused', code: actorAuth.code, reason: actorAuth.reason };
      return { kind: 'not_found' };
    }
    if (normalizeLeadIdForComparison(existing.leadId) !== normalizeLeadIdForComparison(currentLead.leadId)) {
      const actorAuth = await verifyDistributionRequester(tx, membershipReader, command.workspaceId, actorUserId);
      if (!actorAuth.ok) return { kind: 'refused', code: actorAuth.code, reason: actorAuth.reason };
      return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Provided lead snapshot does not match proposal leadId.' };
    }

    await tx.lockLeadProposalScope(command.workspaceId, existing.leadId);
    const actorAuth = await verifyDistributionRequester(tx, membershipReader, command.workspaceId, actorUserId);
    if (!actorAuth.ok) return { kind: 'refused', code: actorAuth.code, reason: actorAuth.reason };

    const active = await tx.findActiveProposalByLead(command.workspaceId, existing.leadId);
    if (!active || active.proposalId !== existing.proposalId) {
      const refreshed = await tx.findProposalById(command.workspaceId, existing.proposalId);
      const current = refreshed ?? existing;
      return {
        kind: 'checked',
        result: {
          proposalId: existing.proposalId,
          stale: current.status === 'stale',
          reasons: [] as readonly DistributionStaleReason[],
          proposal: current,
        },
      };
    }

    const expiresMs = active.expiresAt ? Date.parse(active.expiresAt) : Number.POSITIVE_INFINITY;
    if (expiresMs <= command.checkedAt.getTime()) {
      const expired = await tx.transitionProposalStatus({
        workspaceId: command.workspaceId,
        proposalId: active.proposalId,
        nextStatus: 'expired',
        reason: 'PROPOSAL_TTL_EXPIRED',
        resolvedAt: command.checkedAt,
      });
      if (expired) {
        await tx.releaseCapacity({
          workspaceId: command.workspaceId,
          bucketKey: active.bucketKey,
          actorUserId,
          proposalId: active.proposalId,
          leadId: active.leadId,
          reason: 'PROPOSAL_TTL_EXPIRED',
        });
        await tx.appendAudit({
          workspaceId: command.workspaceId,
          proposalId: active.proposalId,
          leadId: active.leadId,
          policyId: active.policyId,
          policyRevision: active.policyRevision,
          eventType: 'PROPOSAL_EXPIRED',
          actorUserId,
          details: { expiresAt: active.expiresAt, checkedAt: command.checkedAt.toISOString() },
        });
      }
      return {
        kind: 'checked',
        result: {
          proposalId: active.proposalId,
          stale: false,
          reasons: [] as readonly DistributionStaleReason[],
          proposal: expired ?? active,
        },
      };
    }

    const recipientMembership = await resolveActiveWorkspaceMembership(
      tx,
      membershipReader,
      command.workspaceId,
      active.proposedRecipientUserId,
    );
    const resolvedLead = await resolveAuthoritativeLeadSnapshot(
      tx,
      command.workspaceId,
      currentLead,
      'stale_evaluate',
    );
    if (!resolvedLead.ok) {
      return { kind: 'refused', code: resolvedLead.code, reason: resolvedLead.reason };
    }
    const activePolicies = await tx.listActivePolicies(command.workspaceId);
    const currentPolicy = activePolicies.find(
      (p) => p.policyId === active.policyId && p.revision === active.policyRevision && p.active,
    );
    const reasons = evaluateProposalStaleReasons({
      recipientMembership,
      currentPolicy,
      currentLead: resolvedLead.lead,
    });
    if (reasons.length === 0) {
      return {
        kind: 'checked',
        result: { proposalId: active.proposalId, stale: false, reasons: [], proposal: active },
      };
    }

    const reasonSummary = reasons.join(',');
    const transitioned = await tx.transitionProposalStatus({
      workspaceId: command.workspaceId,
      proposalId: active.proposalId,
      nextStatus: 'stale',
      reason: reasonSummary,
      resolvedAt: command.checkedAt,
    });
    if (transitioned) {
      await tx.releaseCapacity({
        workspaceId: command.workspaceId,
        bucketKey: active.bucketKey,
        actorUserId,
        proposalId: active.proposalId,
        leadId: active.leadId,
        reason: reasonSummary,
      });
      await tx.appendAudit({
        workspaceId: command.workspaceId,
        proposalId: active.proposalId,
        leadId: active.leadId,
        policyId: active.policyId,
        policyRevision: active.policyRevision,
        eventType: 'PROPOSAL_MARKED_STALE',
        actorUserId,
        details: { reasons, checkedAt: command.checkedAt.toISOString() },
      });
    }

    return {
      kind: 'checked',
      result: { proposalId: active.proposalId, stale: true, reasons, proposal: transitioned ?? active },
    };
  });
}

/**
 * Loads live ADR-006 candidate memberships transaction-locally and acquires `SELECT ... FOR UPDATE`
 * locks on distinct capacity buckets in deterministic sorted order to avoid lock deadlocks.
 */
export async function loadLockedCandidateRuntime(
  tx: DistributionTransaction,
  membershipReader: Pick<MembershipReader, 'listActive'>,
  policy: DistributionPolicy,
  dayKey: string,
): Promise<Map<string, CandidateRuntimeState>> {
  const uniqueUserIds = Array.from(
    new Set(policy.candidates.map((c) => (c.userId ? normalizeIdentifier(c.userId) : '')).filter(Boolean)),
  ).sort();
  const bucketByUser = new Map<string, string>();
  const uniqueBuckets = new Set<string>();
  for (const userId of uniqueUserIds) {
    const bucketKey = buildCapacityBucketKey({
      workspaceId: policy.workspaceId,
      policyId: policy.policyId,
      scope: policy.capacityScope,
      userId,
      dayKey,
    });
    bucketByUser.set(userId, bucketKey);
    uniqueBuckets.add(bucketKey);
  }

  const reservedByBucket = new Map<string, number>();
  for (const bucketKey of Array.from(uniqueBuckets).sort()) {
    const cap = await tx.getCapacityForUpdate(policy.workspaceId, bucketKey, dayKey);
    reservedByBucket.set(bucketKey, cap.reservedCount);
  }

  const runtimeByUserId = new Map<string, CandidateRuntimeState>();
  for (const userId of uniqueUserIds) {
    const membership = await resolveActiveWorkspaceMembership(tx, membershipReader, policy.workspaceId, userId);
    const bucketKey = bucketByUser.get(userId)!;
    const reservedCount = reservedByBucket.get(bucketKey) ?? 0;
    const lastAssignedAt = await tx.getLastAssignedAt(policy.workspaceId, userId);
    const activeLoad =
      policy.fairnessStrategy === 'lowest_load'
        ? await tx.getActiveProposalCount(policy.workspaceId, userId)
        : undefined;
    runtimeByUserId.set(userId, {
      userId,
      membershipActive: membership !== null,
      membershipWorkspaceId: membership?.workspaceId ?? null,
      baseRole: membership?.baseRole ?? null,
      bucketKey,
      reservedCount,
      lastAssignedAt,
      ...(activeLoad !== undefined && { activeLoad }),
    });
  }
  return runtimeByUserId;
}
