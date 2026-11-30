import { canonicalJson } from '../../domain/governed-action/canonical-json';
import {
  decodeDigest,
  digestAsContent,
} from '../../domain/content-digest/versioned-content-digest';
import type { ContentDigester } from '../../domain/content-digest/content-digester';
import type { AuthRole, MembershipReader, WorkspaceMembership } from '../../ports/auth';
import {
  buildCapacityBucketKey,
} from '../../domain/distribution/distribution.evaluator';
import type {
  CandidateRuntimeState,
  DistributionLeadSnapshot,
  DistributionOutcome,
  DistributionPolicy,
  DistributionProposal,
  DistributionRefusalCode,
} from '../../domain/distribution/distribution.types';
import type {
  DistributionPersistenceStore,
  DistributionTransaction,
  ProposalExpirationSweepResult,
} from '../../ports/distribution';
import {
  compareBucketKeys,
  normalizeIdentifier,
  normalizeOptionalIdentifier,
  resolveExpirationSweepLimit,
  sortDistinctBucketKeys,
} from './distribution-identifiers';

const PROPOSAL_REQUESTER_ROLES: ReadonlySet<AuthRole> = new Set(['admin', 'manager']);

export type RequesterVerificationResult =
  | { readonly ok: true; readonly membership: WorkspaceMembership }
  | { readonly ok: false; readonly code: DistributionRefusalCode; readonly reason: string };

export interface ExpireProposalsCommand {
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly asOf: Date;
  readonly limit?: number;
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

/**
 * Releases capacity for an auto-expired active proposal and records the corresponding
 * `PROPOSAL_EXPIRED` audit entry inside the current transaction.
 */
export async function releaseAutoExpiredProposal(
  tx: DistributionTransaction,
  input: {
    readonly workspaceId: string;
    readonly actorUserId: string;
    readonly proposal: DistributionProposal;
    readonly evaluatedAt: Date;
  },
): Promise<number> {
  const nextCount = await tx.releaseCapacity({
    workspaceId: input.workspaceId,
    bucketKey: input.proposal.bucketKey,
    actorUserId: input.actorUserId,
    proposalId: input.proposal.proposalId,
    leadId: input.proposal.leadId,
    reason: 'PROPOSAL_TTL_EXPIRED',
  });
  await tx.appendAudit({
    workspaceId: input.workspaceId,
    proposalId: input.proposal.proposalId,
    leadId: input.proposal.leadId,
    policyId: input.proposal.policyId,
    policyRevision: input.proposal.policyRevision,
    eventType: 'PROPOSAL_EXPIRED',
    actorUserId: input.actorUserId,
    details: {
      expiresAt: input.proposal.expiresAt,
      evaluatedAt: input.evaluatedAt.toISOString(),
    },
  });
  return nextCount;
}

/**
 * Sweeps overdue active proposals (`expires_at <= asOf`), marks them `expired`,
 * releases capacity reservations in deterministic canonical sorted `bucket_key` order (matching
 * `loadLockedCandidateRuntime` to prevent AB-BA deadlocks across concurrent sweeps and
 * proposals), and appends `PROPOSAL_EXPIRED` + `CAPACITY_RELEASED` audit rows.
 * Revalidates the acting requester transaction-locally before mutating any proposal.
 *
 * Batch failure semantics (fail-closed, whole-transaction rollback):
 * All transitions, capacity releases, and audit rows in a sweep batch execute inside a single
 * transaction without per-item savepoints. If any `releaseCapacity` call detects an accounting
 * anomaly (missing bucket or `reserved_count = 0`), the error propagates and rolls back the
 * entire sweep transaction atomically so accounting anomalies are never silently masked.
 */
export async function runProposalExpirationSweep(
  store: DistributionPersistenceStore,
  membershipReader: Pick<MembershipReader, 'listActive'>,
  command: ExpireProposalsCommand,
): Promise<
  | { readonly kind: 'completed'; readonly result: ProposalExpirationSweepResult }
  | { readonly kind: 'refused'; readonly code: DistributionRefusalCode; readonly reason: string }
> {
  const limit = resolveExpirationSweepLimit(command.limit);
  if (limit === null) {
    return {
      kind: 'refused',
      code: 'INVALID_INPUT',
      reason: 'Expiration sweep limit must be an integer between 1 and 500.',
    };
  }
  const actorUserId = normalizeIdentifier(command.actorUserId);
  return store.withTransaction(async (tx) => {
    const auth = await verifyDistributionRequester(tx, membershipReader, command.workspaceId, actorUserId);
    if (!auth.ok) {
      return { kind: 'refused', code: auth.code, reason: auth.reason };
    }

    const due = await tx.listExpiredActiveProposals(command.workspaceId, command.asOf, limit);
    const transitionedProposals: DistributionProposal[] = [];

    for (const proposal of due) {
      const transitioned = await tx.transitionProposalStatus({
        workspaceId: command.workspaceId,
        proposalId: proposal.proposalId,
        nextStatus: 'expired',
        reason: 'PROPOSAL_TTL_EXPIRED',
        resolvedAt: command.asOf,
      });
      if (!transitioned) continue;
      transitionedProposals.push(proposal);
    }

    // Release capacity buckets in canonical sorted bucketKey order (matching propose()'s
    // sorted bucket lock order) rather than proposal expiry order to prevent AB-BA deadlocks
    // between concurrent expiration sweeps and multi-candidate propose() transactions.
    const orderedForRelease = [...transitionedProposals].sort((left, right) => {
      const byBucket = compareBucketKeys(left.bucketKey, right.bucketKey);
      if (byBucket !== 0) return byBucket;
      return compareBucketKeys(left.proposalId, right.proposalId);
    });

    const expiredProposalIds: string[] = [];
    const releasedBuckets: string[] = [];

    for (const proposal of orderedForRelease) {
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
 * Locks candidate capacity buckets in canonical sorted order (`compareBucketKeys`), optionally
 * releasing a single overdue active proposal's reservation at its canonical sorted bucket position.
 *
 * This guarantees a strict global lock order across `propose()`, auto-expiry inside `propose()`,
 * `runProposalExpirationSweep()`, and `runProposalStaleDetection()`, preventing AB-BA deadlocks
 * even when an expired proposal releases bucket Z while candidate evaluation locks bucket A.
 */
export async function loadLockedCandidateRuntime(
  tx: DistributionTransaction,
  membershipReader: Pick<MembershipReader, 'listActive'>,
  policy: DistributionPolicy,
  dayKey: string,
  pendingAutoExpiryRelease?: {
    readonly proposal: DistributionProposal;
    readonly actorUserId: string;
    readonly evaluatedAt: Date;
  },
): Promise<Map<string, CandidateRuntimeState>> {
  const uniqueUserIds = Array.from(
    new Set(policy.candidates.map((c) => (c.userId ? normalizeIdentifier(c.userId) : '')).filter(Boolean)),
  ).sort(compareBucketKeys);
  const bucketByUser = new Map<string, string>();
  const dayKeyByBucket = new Map<string, string>();
  for (const userId of uniqueUserIds) {
    const bucketKey = buildCapacityBucketKey({
      workspaceId: policy.workspaceId,
      policyId: policy.policyId,
      scope: policy.capacityScope,
      userId,
      dayKey,
    });
    bucketByUser.set(userId, bucketKey);
    dayKeyByBucket.set(bucketKey, dayKey);
  }

  const extraReleaseBucket = pendingAutoExpiryRelease?.proposal.bucketKey;
  const allBucketKeys = sortDistinctBucketKeys(
    extraReleaseBucket ? [...dayKeyByBucket.keys(), extraReleaseBucket] : dayKeyByBucket.keys(),
  );

  const reservedByBucket = new Map<string, number>();
  for (const bucketKey of allBucketKeys) {
    if (pendingAutoExpiryRelease && bucketKey === extraReleaseBucket) {
      // Lock the expired proposal's bucket at its canonical sorted position by releasing its
      // reservation (which updates `WHERE reserved_count > 0` without creating a phantom row
      // if the bucket is missing). When candidate evaluation also targets this bucket, record
      // the post-release count so candidate selection sees the freed capacity immediately.
      const nextCount = await releaseAutoExpiredProposal(tx, {
        workspaceId: policy.workspaceId,
        actorUserId: pendingAutoExpiryRelease.actorUserId,
        proposal: pendingAutoExpiryRelease.proposal,
        evaluatedAt: pendingAutoExpiryRelease.evaluatedAt,
      });
      if (dayKeyByBucket.has(bucketKey)) {
        reservedByBucket.set(bucketKey, nextCount);
      }
      continue;
    }
    const cap = await tx.getCapacityForUpdate(policy.workspaceId, bucketKey, dayKeyByBucket.get(bucketKey) ?? dayKey);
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

export function buildCanonicalProposalPayload(input: {
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly dayKey: string;
  readonly lead: DistributionLeadSnapshot;
  readonly policies: readonly DistributionPolicy[];
}): string {
  return canonicalJson({
    workspaceId: input.workspaceId,
    actorUserId: normalizeIdentifier(input.actorUserId),
    dayKey: input.dayKey,
    lead: {
      leadId: normalizeIdentifier(input.lead.leadId),
      workspaceId: input.lead.workspaceId,
      status: input.lead.status,
      existingOwnerUserId: normalizeOptionalIdentifier(input.lead.existingOwnerUserId),
      productId: input.lead.productId ?? null,
      branchId: input.lead.branchId ?? null,
    },
    policyIds: input.policies.map((p) => `${p.policyId}@${p.revision}`).sort(),
  });
}

export async function auditProposalRefusal(
  tx: DistributionTransaction,
  input: {
    readonly workspaceId: string;
    readonly leadId: DistributionLeadSnapshot['leadId'];
    readonly actorUserId: string;
    readonly idempotencyKey: string;
    readonly code: DistributionRefusalCode;
    readonly reason: string;
    readonly details?: Readonly<Record<string, unknown>>;
  },
): Promise<DistributionOutcome> {
  await tx.appendAudit({
    workspaceId: input.workspaceId,
    leadId: input.leadId,
    eventType: 'PROPOSAL_REFUSED',
    actorUserId: input.actorUserId,
    idempotencyKey: input.idempotencyKey,
    refusalCode: input.code,
    details: input.details ?? {},
  });
  return { kind: 'refused', code: input.code, reason: input.reason };
}

export async function checkProposalIdempotencyReplay(
  tx: DistributionTransaction,
  contentDigester: ContentDigester,
  input: {
    readonly workspaceId: string;
    readonly idempotencyKey: string;
    readonly actorUserId: string;
    readonly leadId: DistributionLeadSnapshot['leadId'];
    readonly canonicalPayload: string;
  },
): Promise<DistributionOutcome | null> {
  const existing = await tx.findProposalByIdempotencyKey(input.workspaceId, input.idempotencyKey);
  if (!existing) return null;
  const decoded = decodeDigest(existing.requestDigest);
  if (!decoded) {
    return auditProposalRefusal(tx, {
      workspaceId: input.workspaceId,
      leadId: input.leadId,
      actorUserId: input.actorUserId,
      idempotencyKey: input.idempotencyKey,
      code: 'IDEMPOTENCY_CONFLICT',
      reason: 'Stored idempotency record has an invalid request digest.',
      details: { proposalId: existing.proposal.proposalId },
    });
  }
  const match = contentDigester.matches(
    input.workspaceId,
    'command',
    input.canonicalPayload,
    digestAsContent(decoded),
  );
  if (match === 'UNKNOWN') {
    return auditProposalRefusal(tx, {
      workspaceId: input.workspaceId,
      leadId: input.leadId,
      actorUserId: input.actorUserId,
      idempotencyKey: input.idempotencyKey,
      code: 'IDEMPOTENCY_DIGEST_UNKNOWN',
      reason: 'Historical workspace digest key unavailable to verify idempotency replay (ADR-009 / I-08).',
      details: { proposalId: existing.proposal.proposalId },
    });
  }
  if (!match) {
    return auditProposalRefusal(tx, {
      workspaceId: input.workspaceId,
      leadId: input.leadId,
      actorUserId: input.actorUserId,
      idempotencyKey: input.idempotencyKey,
      code: 'IDEMPOTENCY_CONFLICT',
      reason: 'Idempotency key was already used with a different distribution request payload.',
      details: { proposalId: existing.proposal.proposalId },
    });
  }
  await tx.appendAudit({
    workspaceId: input.workspaceId,
    proposalId: existing.proposal.proposalId,
    leadId: existing.proposal.leadId,
    policyId: existing.proposal.policyId,
    policyRevision: existing.proposal.policyRevision,
    eventType: 'PROPOSAL_REPLAYED',
    actorUserId: input.actorUserId,
    idempotencyKey: input.idempotencyKey,
    details: { status: existing.proposal.status },
  });
  return { kind: 'proposed', replayed: true, proposal: existing.proposal };
}
