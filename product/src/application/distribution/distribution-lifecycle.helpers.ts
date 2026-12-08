import type { AuthRole, MembershipReader, WorkspaceMembership } from '../../ports/auth';
import type { LeadStatus } from '../../domain/lead/lead';
import { isLeadStatusEligibleForProposal } from '../../domain/distribution/distribution.evaluator';
import type {
  DistributionLeadSnapshot,
  DistributionPolicy,
  DistributionRefusalCode,
  DistributionStaleReason,
} from '../../domain/distribution/distribution.types';
import type {
  DistributionPersistenceStore,
  DistributionTransaction,
  ProposalStaleDetectionResult,
} from '../../ports/distribution';
import {
  compareBucketKeys,
  hasValidPolicyCandidateIds,
  hasValidPolicyCriteriaRoutingIds,
  hasValidPolicyRoutingAndCandidateIds,
  isNonEmptyBoundedIdentifier,
  isValidOptionalAllowedDaysOfWeek,
  isValidOptionalExpirationSweepLimit,
  isValidOptionalLeadVersion,
  isValidOptionalOwnerUserId,
  isValidOptionalRoutingIdentifier,
  isValidOptionalRoutingIdentifierList,
  isValidOptionalTimeWindowUtc,
  isValidUuidIdentifier,
  normalizeIdentifier,
  normalizeLeadIdForComparison,
  normalizeLeadSnapshot,
  normalizeOptionalIdentifier,
  normalizeOptionalRoutingIdentifier,
  normalizeOptionalRoutingIdentifierList,
  normalizePersistedPolicyJsonb,
  normalizePolicyCandidateEntry,
  normalizePolicyCandidateIds,
  normalizePolicyCriteriaRoutingIds,
  resolveExpirationSweepLimit,
  resolveProposalTtlSeconds,
  ROUTING_IDENTIFIER_MAX_LEN,
  sortDistinctBucketKeys,
  type PersistedPolicyNormalizationResult,
} from './distribution-identifiers';
import {
  activeWorkspaceMembership,
  auditProposalRefusal,
  loadLockedCandidateRuntime,
  releaseAutoExpiredProposal,
  resolveActiveWorkspaceMembership,
  runProposalExpirationSweep,
  verifyDistributionRequester,
  type ExpireProposalsCommand,
  type RequesterVerificationResult,
} from './distribution-capacity.helpers';
import {
  buildCanonicalProposalPayload,
  buildProposalReplayOutcome,
  checkProposalIdempotencyReplay,
  DISTRIBUTION_COMMAND_IDENTITY_SCHEMA,
  type CanonicalProposalCommandIdentityInput,
} from './distribution-idempotency.helpers';

export {
  activeWorkspaceMembership,
  auditProposalRefusal,
  buildCanonicalProposalPayload,
  buildProposalReplayOutcome,
  checkProposalIdempotencyReplay,
  compareBucketKeys,
  DISTRIBUTION_COMMAND_IDENTITY_SCHEMA,
  hasValidPolicyCandidateIds,
  hasValidPolicyCriteriaRoutingIds,
  hasValidPolicyRoutingAndCandidateIds,
  isNonEmptyBoundedIdentifier,
  isValidOptionalAllowedDaysOfWeek,
  isValidOptionalExpirationSweepLimit,
  isValidOptionalLeadVersion,
  isValidOptionalOwnerUserId,
  isValidOptionalRoutingIdentifier,
  isValidOptionalRoutingIdentifierList,
  isValidOptionalTimeWindowUtc,
  isValidUuidIdentifier,
  loadLockedCandidateRuntime,
  normalizeIdentifier,
  normalizeLeadIdForComparison,
  normalizeLeadSnapshot,
  normalizeOptionalIdentifier,
  normalizeOptionalRoutingIdentifier,
  normalizeOptionalRoutingIdentifierList,
  normalizePersistedPolicyJsonb,
  normalizePolicyCandidateEntry,
  normalizePolicyCandidateIds,
  normalizePolicyCriteriaRoutingIds,
  releaseAutoExpiredProposal,
  resolveActiveWorkspaceMembership,
  resolveExpirationSweepLimit,
  resolveProposalTtlSeconds,
  ROUTING_IDENTIFIER_MAX_LEN,
  runProposalExpirationSweep,
  sortDistinctBucketKeys,
  verifyDistributionRequester,
  type CanonicalProposalCommandIdentityInput,
  type ExpireProposalsCommand,
  type PersistedPolicyNormalizationResult,
  type RequesterVerificationResult,
};

const ALLOWED_RECIPIENT_ROLES: ReadonlySet<AuthRole> = new Set(['admin', 'manager', 'sales']);
const RECOGNIZED_LEAD_STATUSES: ReadonlySet<string> = new Set<LeadStatus>([
  'New',
  'Accepted',
  'Contacting',
  'Follow-up',
  'Won',
  'Lost',
  'Unknown',
]);

export type AuthoritativeLeadResolutionResult =
  | { readonly ok: true; readonly lead: DistributionLeadSnapshot }
  | {
      readonly ok: false;
      readonly code: DistributionRefusalCode;
      readonly reason: string;
      readonly details?: Readonly<Record<string, unknown>>;
    };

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
 * - Never mutates `lead` ownership or CE-1 status (DIST-POL-04 / ADR-011 (CE-1)).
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
  const normalizedProductId = normalizeOptionalRoutingIdentifier(supplied.productId);
  const normalizedBranchId = normalizeOptionalRoutingIdentifier(supplied.branchId);
  const resolved: DistributionLeadSnapshot = Object.freeze({
    leadId: authoritativeLeadId,
    workspaceId: authoritative.workspaceId,
    status: authoritativeStatus,
    existingOwnerUserId: authoritativeOwner,
    leadVersion: authoritative.version,
    ...(normalizedProductId !== undefined ? { productId: normalizedProductId } : {}),
    ...(normalizedBranchId !== undefined ? { branchId: normalizedBranchId } : {}),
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
    (input.currentPolicy &&
      (!Array.isArray(input.currentPolicy.eligibleRoles) ||
        !input.currentPolicy.eligibleRoles.includes(input.recipientMembership.baseRole)))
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
    !isValidOptionalRoutingIdentifier(command.currentLead.productId) ||
    !isValidOptionalRoutingIdentifier(command.currentLead.branchId) ||
    !isValidOptionalLeadVersion(command.currentLead.leadVersion) ||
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
