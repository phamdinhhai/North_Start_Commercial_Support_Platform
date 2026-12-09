import { randomUUID } from 'node:crypto';
import type { AuthRole, MembershipReader } from '../../ports/auth';
import type { ContentDigester } from '../../domain/content-digest/content-digester';
import {
  encodeDigest,
  versionedDigest,
} from '../../domain/content-digest/versioned-content-digest';
import { deepFreeze } from '../../domain/governed-action/canonical-json';
import {
  isLeadStatusEligibleForProposal,
  resolveDistributionPolicy,
  selectDistributionCandidate,
  utcDayKey,
} from '../../domain/distribution/distribution.evaluator';
import {
  DEFAULT_DISTRIBUTION_FEATURE_CONFIG,
  distributionEnabledForWorkspace,
  type DistributionFeatureConfig,
  type DistributionLeadSnapshot,
  type DistributionOutcome,
  type DistributionPolicy,
  type DistributionProposal,
  type DistributionRefusalCode,
} from '../../domain/distribution/distribution.types';
import type {
  DistributionPersistenceStore,
  DistributionTransaction,
  ProposalExpirationSweepResult,
  ProposalStaleDetectionResult,
} from '../../ports/distribution';
import {
  auditProposalRefusal,
  buildCanonicalProposalPayload,
  checkProposalIdempotencyReplay,
  hasValidPolicyRoutingAndCandidateIds,
  isNonEmptyBoundedIdentifier,
  isValidOptionalExpirationSweepLimit,
  isValidOptionalLeadVersion,
  isValidOptionalOwnerUserId,
  isValidOptionalRoutingIdentifier,
  isValidUuidIdentifier,
  loadLockedCandidateRuntime,
  normalizeIdentifier,
  normalizeLeadSnapshot,
  normalizePolicyCandidateIds,
  releaseAutoExpiredProposal,
  resolveAuthoritativeLeadSnapshot,
  resolveProposalTtlSeconds,
  runProposalExpirationSweep,
  runProposalStaleDetection,
  verifyDistributionRequester,
  type DetectStaleProposalCommand,
  type ExpireProposalsCommand,
} from './distribution-lifecycle.helpers';

export type { DetectStaleProposalCommand, ExpireProposalsCommand };

/**
 * Transactional, persistent R4.16.4 proposal-only Distribution application service.
 *
 * Guardrails:
 * - Disabled by default (ADR-007 / LG-1): `DEFAULT_DISTRIBUTION_FEATURE_CONFIG.enabled === false`.
 * - Proposal-only (DIST-POL-04 / I-03 / I-09): NEVER mutates Lead ownership or Lead status.
 * - ADR-011 (CE-1): checks read-only LeadStatus eligibility (`New` / `Unknown`).
 * - ADR-006 (PM-1): enforces live membership/role checks for actors and candidates; `viewer`
 *   is never eligible as a recipient; revocation takes effect immediately.
 * - ADR-009: request idempotency digests are workspace-scoped keyed HMAC-SHA256; retired key
 *   unavailability surfaces explicit `IDEMPOTENCY_DIGEST_UNKNOWN` (I-08).
 * - I-05: policy revisions, proposals, replays, refusals, expirations, stale transitions, and
 *   capacity reserve/release are recorded in append-only `distribution_audit`.
 */

const ALLOWED_RECIPIENT_ROLES: ReadonlySet<AuthRole> = new Set(['admin', 'manager', 'sales']);

export interface PersistentProposeDistributionCommand {
  readonly workspaceId: string;
  readonly idempotencyKey: string;
  readonly actorUserId: string;
  readonly lead: DistributionLeadSnapshot;
  readonly policies?: readonly DistributionPolicy[];
  readonly evaluatedAt: Date;
  readonly ttlSeconds?: number;
}

export interface PersistentDistributionServiceDeps {
  readonly config?: DistributionFeatureConfig;
  readonly membershipReader: Pick<MembershipReader, 'listActive'>;
  readonly store: DistributionPersistenceStore;
  readonly contentDigester: ContentDigester;
  readonly idGenerator?: () => string;
}

export interface RecordDistributionPolicyCommand {
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly policy: DistributionPolicy;
}

export class PersistentDistributionProposalService {
  private readonly config: DistributionFeatureConfig;
  private readonly idGenerator: () => string;

  constructor(private readonly deps: PersistentDistributionServiceDeps) {
    this.config = deps.config ?? DEFAULT_DISTRIBUTION_FEATURE_CONFIG;
    this.idGenerator = deps.idGenerator ?? (() => randomUUID());
  }

  private verifyRequester(tx: DistributionTransaction | null, workspaceId: string, actorUserId: string) {
    return verifyDistributionRequester(tx, this.deps.membershipReader, workspaceId, actorUserId);
  }

  async recordPolicyRevision(command: RecordDistributionPolicyCommand): Promise<
    | { readonly kind: 'recorded'; readonly policy: DistributionPolicy }
    | { readonly kind: 'refused'; readonly code: DistributionRefusalCode; readonly reason: string }
  > {
    if (!distributionEnabledForWorkspace(this.config, command.workspaceId)) {
      return { kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: 'Lead distribution proposal slice is disabled by default (ADR-007).' };
    }
    if (
      !isNonEmptyBoundedIdentifier(command.workspaceId, 256) ||
      !isNonEmptyBoundedIdentifier(command.actorUserId, 256) ||
      !command.policy ||
      !isNonEmptyBoundedIdentifier(command.policy.policyId, 256) ||
      !Number.isInteger(command.policy.revision) ||
      command.policy.revision < 1 ||
      !Number.isInteger(command.policy.dailyCapacityLimit) ||
      command.policy.dailyCapacityLimit < 1 ||
      !hasValidPolicyRoutingAndCandidateIds(command.policy)
    ) {
      return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Distribution policy revision inputs are missing or invalid.' };
    }
    if (command.policy.workspaceId !== command.workspaceId) {
      return { kind: 'refused', code: 'WORKSPACE_MISMATCH', reason: 'Policy workspace does not match command workspace (I-09).' };
    }
    if (
      !Array.isArray(command.policy.eligibleRoles) ||
      command.policy.eligibleRoles.length === 0 ||
      command.policy.eligibleRoles.some((r) => !ALLOWED_RECIPIENT_ROLES.has(r))
    ) {
      return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Policy eligibleRoles must be non-empty and exclude viewer (ADR-006).' };
    }

    const actorUserId = normalizeIdentifier(command.actorUserId);
    const normalizedPolicy = normalizePolicyCandidateIds(command.policy);
    const preAuth = await this.verifyRequester(null, command.workspaceId, actorUserId);
    if (!preAuth.ok) return { kind: 'refused', code: preAuth.code, reason: preAuth.reason };

    return this.deps.store.withTransaction(async (tx) => {
      const txAuth = await this.verifyRequester(tx, command.workspaceId, actorUserId);
      if (!txAuth.ok) return { kind: 'refused', code: txAuth.code, reason: txAuth.reason };
      const recorded = tx.recordPolicyRevision
        ? await tx.recordPolicyRevision({ policy: normalizedPolicy, actorUserId })
        : await this.deps.store.recordPolicyRevision({ policy: normalizedPolicy, actorUserId });
      return { kind: 'recorded', policy: recorded };
    });
  }

  async propose(command: PersistentProposeDistributionCommand): Promise<DistributionOutcome> {
    if (!distributionEnabledForWorkspace(this.config, command.workspaceId)) {
      return { kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: 'Lead distribution proposal slice is disabled by default (ADR-007).' };
    }
    const ttlSeconds = resolveProposalTtlSeconds(command.ttlSeconds, this.config.proposalTtlSeconds);
    if (
      !isNonEmptyBoundedIdentifier(command.workspaceId, 256) ||
      !isNonEmptyBoundedIdentifier(command.idempotencyKey, 256) ||
      !isNonEmptyBoundedIdentifier(command.actorUserId, 256) ||
      !command.lead ||
      !isValidUuidIdentifier(command.lead.leadId, 256) ||
      !isNonEmptyBoundedIdentifier(command.lead.workspaceId, 256) ||
      !isValidOptionalOwnerUserId(command.lead.existingOwnerUserId, 256) ||
      !isValidOptionalRoutingIdentifier(command.lead.productId) ||
      !isValidOptionalRoutingIdentifier(command.lead.branchId) ||
      !isValidOptionalLeadVersion(command.lead.leadVersion) ||
      (command.policies !== undefined &&
        (!Array.isArray(command.policies) ||
          command.policies.some((p) => !hasValidPolicyRoutingAndCandidateIds(p)))) ||
      !(command.evaluatedAt instanceof Date) ||
      Number.isNaN(command.evaluatedAt.getTime()) ||
      ttlSeconds === null
    ) {
      return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Required distribution proposal inputs are missing or invalid.' };
    }
    if (command.lead.workspaceId !== command.workspaceId) {
      return { kind: 'refused', code: 'WORKSPACE_MISMATCH', reason: 'Lead workspace does not match command workspace (I-09).' };
    }

    const normalizedCommand: PersistentProposeDistributionCommand = {
      ...command,
      actorUserId: normalizeIdentifier(command.actorUserId),
      lead: normalizeLeadSnapshot(command.lead),
      ...(command.policies ? { policies: command.policies.map(normalizePolicyCandidateIds) } : {}),
    };

    const preAuth = await this.verifyRequester(null, normalizedCommand.workspaceId, normalizedCommand.actorUserId);
    if (!preAuth.ok) return { kind: 'refused', code: preAuth.code, reason: preAuth.reason };

    const dayKey = utcDayKey(normalizedCommand.evaluatedAt);

    return this.deps.store.withTransaction(async (tx) => {
      // Tiered lock hierarchy (deadlock-free): idempotency key -> lead scope -> canonical sorted capacity buckets.
      await tx.lockIdempotencyScope(normalizedCommand.workspaceId, normalizedCommand.idempotencyKey);
      await tx.lockLeadProposalScope(normalizedCommand.workspaceId, normalizedCommand.lead.leadId);

      // Transaction-local actor revalidation after proposal locks (ADR-006 / migration 010):
      // closes TOCTOU revocation/disable races and guards both fresh proposals and idempotent replays.
      const txAuth = await this.verifyRequester(tx, normalizedCommand.workspaceId, normalizedCommand.actorUserId);
      if (!txAuth.ok) return { kind: 'refused', code: txAuth.code, reason: txAuth.reason };

      // Immutable command identity only (excludes mutable active policy revisions, UTC dayKey,
      // and mutable Lead snapshot status/owner/version so exact retries replay cleanly).
      const canonicalPayload = buildCanonicalProposalPayload({
        workspaceId: normalizedCommand.workspaceId,
        actorUserId: normalizedCommand.actorUserId,
        leadId: normalizedCommand.lead.leadId,
        productId: normalizedCommand.lead.productId,
        branchId: normalizedCommand.lead.branchId,
        ttlSeconds: normalizedCommand.ttlSeconds,
      });

      const replayOutcome = await checkProposalIdempotencyReplay(tx, this.deps.contentDigester, {
        workspaceId: normalizedCommand.workspaceId,
        idempotencyKey: normalizedCommand.idempotencyKey,
        actorUserId: normalizedCommand.actorUserId,
        leadId: normalizedCommand.lead.leadId,
        canonicalPayload,
        evaluatedAt: normalizedCommand.evaluatedAt,
      });
      if (replayOutcome) return replayOutcome;

      const rawPolicies = normalizedCommand.policies ?? (await tx.listActivePolicies(normalizedCommand.workspaceId));
      const policies = rawPolicies.map(normalizePolicyCandidateIds);

      // Transaction-local authoritative Lead check (`SELECT ... FROM lead FOR SHARE` in PG):
      // closes Lead owner/status/revision TOCTOU races without mutating Lead state or ownership.
      const resolvedLead = await resolveAuthoritativeLeadSnapshot(
        tx,
        normalizedCommand.workspaceId,
        normalizedCommand.lead,
        'propose_fence',
      );
      if (!resolvedLead.ok) {
        return this.auditRefusal(tx, normalizedCommand, resolvedLead.code, resolvedLead.reason, resolvedLead.details);
      }
      const effectiveLead = resolvedLead.lead;

      if (effectiveLead.existingOwnerUserId) {
        return this.auditRefusal(tx, normalizedCommand, 'EXISTING_OWNER_PRESENT',
          'Lead already has an owner; proposal-only distribution does not overwrite ownership.');
      }
      // ADR-011 (CE-1): check read-only state eligibility without mutating Lead state.
      if (!isLeadStatusEligibleForProposal(effectiveLead.status)) {
        return this.auditRefusal(tx, normalizedCommand, 'LEAD_STATE_INELIGIBLE',
          `Lead status '${effectiveLead.status}' is not eligible for initial distribution proposal.`);
      }

      const activeResolution = await this.resolveExistingActiveLeadProposal(tx, normalizedCommand);
      if (activeResolution.kind === 'blocked') return activeResolution.outcome;
      const autoExpiredProposal = activeResolution.autoExpiredProposal;

      const policyResolution = resolveDistributionPolicy(policies, effectiveLead, normalizedCommand.evaluatedAt);
      if (policyResolution.kind === 'none') {
        if (autoExpiredProposal) {
          await releaseAutoExpiredProposal(tx, {
            workspaceId: normalizedCommand.workspaceId,
            actorUserId: normalizedCommand.actorUserId,
            proposal: autoExpiredProposal,
            evaluatedAt: normalizedCommand.evaluatedAt,
          });
        }
        return this.auditRefusal(tx, normalizedCommand, 'NO_MATCHING_POLICY', 'No active distribution policy matched the lead criteria.');
      }
      if (policyResolution.kind === 'conflict') {
        if (autoExpiredProposal) {
          await releaseAutoExpiredProposal(tx, {
            workspaceId: normalizedCommand.workspaceId,
            actorUserId: normalizedCommand.actorUserId,
            proposal: autoExpiredProposal,
            evaluatedAt: normalizedCommand.evaluatedAt,
          });
        }
        return this.auditRefusal(tx, normalizedCommand, 'POLICY_CONFLICT',
          `Overlapping policies could not be resolved unambiguously: ${policyResolution.policyIds.join(', ')}.`,
          { conflictingPolicyIds: policyResolution.policyIds });
      }

      const policy = policyResolution.policy;
      const runtimeByUserId = await loadLockedCandidateRuntime(
        tx,
        this.deps.membershipReader,
        policy,
        dayKey,
        autoExpiredProposal
          ? {
              proposal: autoExpiredProposal,
              actorUserId: normalizedCommand.actorUserId,
              evaluatedAt: normalizedCommand.evaluatedAt,
            }
          : undefined,
      );
      const selection = selectDistributionCandidate({ policy, lead: effectiveLead, runtimeByUserId, dayKey });
      if (selection.kind === 'none_eligible') {
        await tx.appendAudit({
          workspaceId: normalizedCommand.workspaceId,
          leadId: effectiveLead.leadId,
          policyId: policy.policyId,
          policyRevision: policy.revision,
          eventType: 'PROPOSAL_REFUSED',
          actorUserId: normalizedCommand.actorUserId,
          idempotencyKey: normalizedCommand.idempotencyKey,
          refusalCode: 'NO_ELIGIBLE_RECIPIENT',
          details: { candidateCount: selection.evaluations.length },
        });
        return {
          kind: 'refused',
          code: 'NO_ELIGIBLE_RECIPIENT',
          reason: 'No policy candidate satisfied active membership, role, criteria, and capacity checks.',
          evaluations: selection.evaluations,
        };
      }

      const winnerEval = selection.disclosure.candidateEvaluations.find((e) => e.userId === selection.selectedUserId);
      const capacityLimit = winnerEval?.capacityLimit ?? policy.dailyCapacityLimit;
      const proposalId = normalizeIdentifier(this.idGenerator());
      if (!isValidUuidIdentifier(proposalId)) {
        throw new Error('distribution_generated_proposal_id_invalid');
      }
      const requestDigest = encodeDigest(
        versionedDigest(this.deps.contentDigester, normalizedCommand.workspaceId, 'command', canonicalPayload),
      );
      const createdAt = normalizedCommand.evaluatedAt.toISOString();
      const expiresAt = new Date(normalizedCommand.evaluatedAt.getTime() + ttlSeconds * 1000).toISOString();

      const proposal: DistributionProposal = deepFreeze({
        proposalId,
        idempotencyKey: normalizedCommand.idempotencyKey,
        requestDigest,
        workspaceId: normalizedCommand.workspaceId,
        leadId: effectiveLead.leadId,
        proposedRecipientUserId: selection.selectedUserId,
        proposedByActorId: normalizedCommand.actorUserId,
        policyId: policy.policyId,
        policyRevision: policy.revision,
        bucketKey: selection.bucketKey,
        dayKey,
        status: 'proposed',
        statusReason: null,
        requiresRecipientAcceptance: true,
        ownershipMutated: false,
        leadStateMutated: false,
        fairnessDisclosure: selection.disclosure,
        createdAt,
        expiresAt,
        resolvedAt: null,
      });

      await tx.insertProposal({
        idempotencyKey: normalizedCommand.idempotencyKey,
        workspaceId: normalizedCommand.workspaceId,
        requestDigest,
        proposal,
      });
      const reserved = await tx.tryReserveCapacity({
        workspaceId: normalizedCommand.workspaceId,
        bucketKey: selection.bucketKey,
        dayKey,
        limit: capacityLimit,
        actorUserId: normalizedCommand.actorUserId,
        proposalId,
        leadId: effectiveLead.leadId,
      });
      if (!reserved.reserved) throw new Error('distribution_capacity_reservation_race_failed');

      await tx.appendAudit({
        workspaceId: normalizedCommand.workspaceId,
        proposalId,
        leadId: effectiveLead.leadId,
        policyId: policy.policyId,
        policyRevision: policy.revision,
        eventType: 'PROPOSAL_CREATED',
        actorUserId: normalizedCommand.actorUserId,
        idempotencyKey: normalizedCommand.idempotencyKey,
        details: { proposedRecipientUserId: proposal.proposedRecipientUserId, bucketKey: proposal.bucketKey, expiresAt: proposal.expiresAt },
      });
      return { kind: 'proposed', replayed: false, proposal };
    });
  }

  async expireDueProposals(command: ExpireProposalsCommand): Promise<
    | { readonly kind: 'completed'; readonly result: ProposalExpirationSweepResult }
    | { readonly kind: 'refused'; readonly code: DistributionRefusalCode; readonly reason: string }
  > {
    if (!distributionEnabledForWorkspace(this.config, command.workspaceId)) {
      return { kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: 'Lead distribution proposal slice is disabled by default (ADR-007).' };
    }
    if (
      !isNonEmptyBoundedIdentifier(command.workspaceId, 256) ||
      !isNonEmptyBoundedIdentifier(command.actorUserId, 256) ||
      !(command.asOf instanceof Date) ||
      Number.isNaN(command.asOf.getTime()) ||
      !isValidOptionalExpirationSweepLimit(command.limit)
    ) {
      return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Expiration sweep inputs are missing or invalid.' };
    }
    const normalizedCommand: ExpireProposalsCommand = {
      ...command,
      actorUserId: normalizeIdentifier(command.actorUserId),
    };
    const auth = await this.verifyRequester(null, normalizedCommand.workspaceId, normalizedCommand.actorUserId);
    if (!auth.ok) return { kind: 'refused', code: auth.code, reason: auth.reason };
    return runProposalExpirationSweep(this.deps.store, this.deps.membershipReader, normalizedCommand);
  }

  async detectAndMarkStaleProposal(command: DetectStaleProposalCommand): Promise<
    | { readonly kind: 'checked'; readonly result: ProposalStaleDetectionResult }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'refused'; readonly code: DistributionRefusalCode; readonly reason: string }
  > {
    if (!distributionEnabledForWorkspace(this.config, command.workspaceId)) {
      return { kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: 'Lead distribution proposal slice is disabled by default (ADR-007).' };
    }
    if (
      !isNonEmptyBoundedIdentifier(command.workspaceId, 256) ||
      !isNonEmptyBoundedIdentifier(command.actorUserId, 256) ||
      !isNonEmptyBoundedIdentifier(command.proposalId, 256) ||
      !command.currentLead ||
      !isNonEmptyBoundedIdentifier(command.currentLead.leadId, 256) ||
      !isNonEmptyBoundedIdentifier(command.currentLead.workspaceId, 256) ||
      !isValidOptionalOwnerUserId(command.currentLead.existingOwnerUserId, 256) ||
      !isValidOptionalRoutingIdentifier(command.currentLead.productId) ||
      !isValidOptionalRoutingIdentifier(command.currentLead.branchId) ||
      !isValidOptionalLeadVersion(command.currentLead.leadVersion) ||
      !(command.checkedAt instanceof Date) ||
      Number.isNaN(command.checkedAt.getTime())
    ) {
      return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Stale detection inputs are missing or invalid.' };
    }
    if (command.currentLead.workspaceId !== command.workspaceId) {
      return { kind: 'refused', code: 'WORKSPACE_MISMATCH', reason: 'Lead workspace does not match command workspace (I-09).' };
    }
    const actorUserId = normalizeIdentifier(command.actorUserId);
    const auth = await this.verifyRequester(null, command.workspaceId, actorUserId);
    if (!auth.ok) return { kind: 'refused', code: auth.code, reason: auth.reason };
    const normalizedCommand: DetectStaleProposalCommand = {
      ...command,
      actorUserId,
      proposalId: normalizeIdentifier(command.proposalId),
      currentLead: normalizeLeadSnapshot(command.currentLead),
    };
    return runProposalStaleDetection(this.deps.store, this.deps.membershipReader, normalizedCommand);
  }

  private async resolveExistingActiveLeadProposal(
    tx: DistributionTransaction,
    command: PersistentProposeDistributionCommand,
  ): Promise<
    | { readonly kind: 'blocked'; readonly outcome: DistributionOutcome }
    | { readonly kind: 'ready'; readonly autoExpiredProposal: DistributionProposal | null }
  > {
    const active = await tx.findActiveProposalByLead(command.workspaceId, command.lead.leadId);
    if (!active) return { kind: 'ready', autoExpiredProposal: null };
    const expiresMs = active.expiresAt ? Date.parse(active.expiresAt) : Number.POSITIVE_INFINITY;
    if (expiresMs > command.evaluatedAt.getTime()) {
      return {
        kind: 'blocked',
        outcome: await this.auditRefusal(tx, command, 'ACTIVE_PROPOSAL_EXISTS',
          `Lead already has an active proposal '${active.proposalId}' awaiting recipient acceptance.`),
      };
    }
    const expired = await tx.transitionProposalStatus({
      workspaceId: command.workspaceId,
      proposalId: active.proposalId,
      nextStatus: 'expired',
      reason: 'PROPOSAL_TTL_EXPIRED',
      resolvedAt: command.evaluatedAt,
    });
    return { kind: 'ready', autoExpiredProposal: expired ? active : null };
  }

  private async auditRefusal(
    tx: DistributionTransaction,
    command: PersistentProposeDistributionCommand,
    code: DistributionRefusalCode,
    reason: string,
    details?: Readonly<Record<string, unknown>>,
  ): Promise<DistributionOutcome> {
    return auditProposalRefusal(tx, {
      workspaceId: command.workspaceId,
      leadId: command.lead.leadId,
      actorUserId: command.actorUserId,
      idempotencyKey: command.idempotencyKey,
      code,
      reason,
      details,
    });
  }
}
