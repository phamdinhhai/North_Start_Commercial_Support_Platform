import type { AuthRole, MembershipReader, WorkspaceMembership } from '../../ports/auth';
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

export function activeWorkspaceMembership(
  memberships: readonly WorkspaceMembership[],
  workspaceId: string,
): WorkspaceMembership | null {
  return memberships.find((m) => m.workspaceId === workspaceId && m.status === 'active' && m.revokedAt === null) ?? null;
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
 */
export async function runProposalExpirationSweep(
  store: DistributionPersistenceStore,
  command: ExpireProposalsCommand,
): Promise<ProposalExpirationSweepResult> {
  const limit = command.limit ?? 100;
  return store.withTransaction(async (tx) => {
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
        actorUserId: command.actorUserId,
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
        actorUserId: command.actorUserId,
        details: { expiresAt: proposal.expiresAt, asOf: command.asOf.toISOString() },
      });
      expiredProposalIds.push(proposal.proposalId);
      releasedBuckets.push(proposal.bucketKey);
    }

    return { expiredProposalIds, releasedBuckets };
  });
}

/**
 * Evaluates an active proposal against live membership (ADR-006), current Lead snapshot (read-only),
 * and active policy revision; marks `stale` and releases capacity if any condition fails.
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
  const existing = await store.findProposalById(command.workspaceId, command.proposalId);
  if (!existing) return { kind: 'not_found' };
  if (existing.leadId !== command.currentLead.leadId) {
    return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Provided lead snapshot does not match proposal leadId.' };
  }
  if (existing.status !== 'proposed') {
    return {
      kind: 'checked',
      result: { proposalId: existing.proposalId, stale: existing.status === 'stale', reasons: [], proposal: existing },
    };
  }

  const recipientMemberships = await membershipReader.listActive(existing.proposedRecipientUserId);
  const recipientMembership = activeWorkspaceMembership(recipientMemberships, command.workspaceId);

  const outcome = await store.withTransaction(async (tx) => {
    await tx.lockLeadProposalScope(command.workspaceId, existing.leadId);
    const active = await tx.findActiveProposalByLead(command.workspaceId, existing.leadId);
    if (!active || active.proposalId !== existing.proposalId) {
      const refreshed = await tx.findProposalById(command.workspaceId, existing.proposalId);
      return {
        proposalId: existing.proposalId,
        stale: (refreshed ?? existing).status === 'stale',
        reasons: [] as readonly DistributionStaleReason[],
        proposal: refreshed ?? existing,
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
          actorUserId: command.actorUserId,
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
          actorUserId: command.actorUserId,
          details: { expiresAt: active.expiresAt, checkedAt: command.checkedAt.toISOString() },
        });
      }
      return {
        proposalId: active.proposalId,
        stale: false,
        reasons: [] as readonly DistributionStaleReason[],
        proposal: expired ?? active,
      };
    }

    const activePolicies = await tx.listActivePolicies(command.workspaceId);
    const currentPolicy = activePolicies.find(
      (p) => p.policyId === active.policyId && p.revision === active.policyRevision && p.active,
    );
    const reasons = evaluateProposalStaleReasons({
      recipientMembership,
      currentPolicy,
      currentLead: command.currentLead,
    });
    if (reasons.length === 0) {
      return { proposalId: active.proposalId, stale: false, reasons: [], proposal: active };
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
        actorUserId: command.actorUserId,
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
        actorUserId: command.actorUserId,
        details: { reasons, checkedAt: command.checkedAt.toISOString() },
      });
    }

    return { proposalId: active.proposalId, stale: true, reasons, proposal: transitioned ?? active };
  });

  return { kind: 'checked', result: outcome };
}

/**
 * Loads live ADR-006 candidate memberships and acquires `SELECT ... FOR UPDATE` locks on
 * distinct capacity buckets in deterministic sorted order to avoid lock deadlocks.
 */
export async function loadLockedCandidateRuntime(
  tx: DistributionTransaction,
  membershipReader: Pick<MembershipReader, 'listActive'>,
  policy: DistributionPolicy,
  dayKey: string,
): Promise<Map<string, CandidateRuntimeState>> {
  const uniqueUserIds = Array.from(new Set(policy.candidates.map((c) => c.userId).filter(Boolean))).sort();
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
    const memberships = await membershipReader.listActive(userId);
    const membership = activeWorkspaceMembership(memberships, policy.workspaceId);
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
