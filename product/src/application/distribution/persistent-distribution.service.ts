import { randomUUID } from 'node:crypto';
import type { AuthRole, MembershipReader } from '../../ports/auth';
import type { ContentDigester } from '../../domain/content-digest/content-digester';
import {
  decodeDigest,
  digestAsContent,
  encodeDigest,
  versionedDigest,
} from '../../domain/content-digest/versioned-content-digest';
import { canonicalJson, deepFreeze } from '../../domain/governed-action/canonical-json';
import {
  isLeadStatusEligibleForProposal,
  resolveDistributionPolicy,
  selectDistributionCandidate,
  utcDayKey,
} from '../../domain/distribution/distribution.evaluator';
import {
  DEFAULT_DISTRIBUTION_FEATURE_CONFIG,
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
  hasValidPolicyCandidateIds,
  isValidOptionalOwnerUserId,
  isValidUuidIdentifier,
  loadLockedCandidateRuntime,
  normalizeIdentifier,
  normalizeLeadSnapshot,
  normalizeOptionalIdentifier,
  normalizePolicyCandidateIds,
  resolveAuthoritativeLeadSnapshot,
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
 * - OPEN: CE-1 — see ADR-001: checks read-only LeadStatus eligibility (`New` / `Unknown`).
 * - ADR-006 (PM-1): enforces live membership/role checks for actors and candidates; `viewer`
 *   is never eligible as a recipient; revocation takes effect immediately.
 * - ADR-009: request idempotency digests are workspace-scoped keyed HMAC-SHA256; retired key
 *   unavailability surfaces explicit `IDEMPOTENCY_DIGEST_UNKNOWN` (I-08).
 * - I-05: policy revisions, proposals, replays, refusals, expirations, stale transitions, and
 *   capacity reserve/release are recorded in append-only `distribution_audit`.
 */

const ALLOWED_RECIPIENT_ROLES: ReadonlySet<AuthRole> = new Set(['admin', 'manager', 'sales']);
const DEFAULT_PROPOSAL_TTL_SECONDS = 3600;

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

function isNonEmptyBounded(value: unknown, maxLen: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen && !/[\x00-\x1f]/.test(value);
}

function isValidOptionalLeadVersion(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= 1);
}

function canonicalRequestPayload(
  cmd: PersistentProposeDistributionCommand,
  dayKey: string,
  policies: readonly DistributionPolicy[],
): string {
  return canonicalJson({
    workspaceId: cmd.workspaceId,
    actorUserId: normalizeIdentifier(cmd.actorUserId),
    dayKey,
    lead: {
      leadId: normalizeIdentifier(cmd.lead.leadId),
      workspaceId: cmd.lead.workspaceId,
      status: cmd.lead.status,
      existingOwnerUserId: normalizeOptionalIdentifier(cmd.lead.existingOwnerUserId),
      productId: cmd.lead.productId ?? null,
      branchId: cmd.lead.branchId ?? null,
    },
    policyIds: policies.map((p) => `${p.policyId}@${p.revision}`).sort(),
  });
}

function resolveTtlSeconds(cmdTtl: number | undefined, cfgTtl: number | undefined): number | null {
  const value = cmdTtl ?? cfgTtl ?? DEFAULT_PROPOSAL_TTL_SECONDS;
  if (!Number.isInteger(value) || value <= 0 || value > 86400 * 30) return null;
  return value;
}

export class PersistentDistributionProposalService {
  private readonly config: DistributionFeatureConfig;
  private readonly idGenerator: () => string;

  constructor(private readonly deps: PersistentDistributionServiceDeps) {
    this.config = deps.config ?? DEFAULT_DISTRIBUTION_FEATURE_CONFIG;
    this.idGenerator = deps.idGenerator ?? (() => randomUUID());
  }

  private verifyRequester(
    tx: DistributionTransaction | null,
    workspaceId: string,
    actorUserId: string,
  ) {
    return verifyDistributionRequester(tx, this.deps.membershipReader, workspaceId, actorUserId);
  }

  async recordPolicyRevision(command: RecordDistributionPolicyCommand): Promise<
    | { readonly kind: 'recorded'; readonly policy: DistributionPolicy }
    | { readonly kind: 'refused'; readonly code: DistributionRefusalCode; readonly reason: string }
  > {
    if (!this.config.enabled) {
      return { kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: 'Lead distribution proposal slice is disabled by default (ADR-007).' };
    }
    if (
      !isNonEmptyBounded(command.workspaceId, 256) ||
      !isNonEmptyBounded(command.actorUserId, 256) ||
      !command.policy ||
      !isNonEmptyBounded(command.policy.policyId, 256) ||
      !Number.isInteger(command.policy.revision) ||
      command.policy.revision < 1 ||
      !Number.isInteger(command.policy.dailyCapacityLimit) ||
      command.policy.dailyCapacityLimit < 1 ||
      !hasValidPolicyCandidateIds(command.policy.candidates)
    ) {
      return { kind: 'refused', code: 'INVALID_INPUT', reason: 'Distribution policy revision inputs are missing or invalid.' };
    }
    if (command.policy.workspaceId !== command.workspaceId) {
      return { kind: 'refused', code: 'WORKSPACE_MISMATCH', reason: 'Policy workspace does not match command workspace (I-09).' };
    }
    if (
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
    if (!this.config.enabled) {
      return { kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: 'Lead distribution proposal slice is disabled by default (ADR-007).' };
    }
    const ttlSeconds = resolveTtlSeconds(command.ttlSeconds, this.config.proposalTtlSeconds);
    if (
      !isNonEmptyBounded(command.workspaceId, 256) ||
      !isNonEmptyBounded(command.idempotencyKey, 256) ||
      !isNonEmptyBounded(command.actorUserId, 256) ||
      !command.lead ||
      !isValidUuidIdentifier(command.lead.leadId, 256) ||
      !isNonEmptyBounded(command.lead.workspaceId, 256) ||
      !isValidOptionalOwnerUserId(command.lead.existingOwnerUserId, 256) ||
      !isValidOptionalLeadVersion(command.lead.leadVersion) ||
      (command.policies !== undefined &&
        (!Array.isArray(command.policies) ||
          command.policies.some((p) => !p || !hasValidPolicyCandidateIds(p.candidates)))) ||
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
      // Tiered lock hierarchy (deadlock-free): idempotency key -> lead scope -> sorted capacity buckets.
      await tx.lockIdempotencyScope(normalizedCommand.workspaceId, normalizedCommand.idempotencyKey);
      await tx.lockLeadProposalScope(normalizedCommand.workspaceId, normalizedCommand.lead.leadId);

      // Transaction-local actor revalidation after proposal locks (ADR-006 / migration 010):
      // closes TOCTOU revocation/disable races and guards both fresh proposals and idempotent replays.
      const txAuth = await this.verifyRequester(tx, normalizedCommand.workspaceId, normalizedCommand.actorUserId);
      if (!txAuth.ok) return { kind: 'refused', code: txAuth.code, reason: txAuth.reason };

      const rawPolicies = normalizedCommand.policies ?? (await tx.listActivePolicies(normalizedCommand.workspaceId));
      const policies = rawPolicies.map(normalizePolicyCandidateIds);
      const canonicalPayload = canonicalRequestPayload(normalizedCommand, dayKey, policies);

      const replayOutcome = await this.checkIdempotencyReplay(tx, normalizedCommand, canonicalPayload);
      if (replayOutcome) return replayOutcome;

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
      // OPEN: CE-1 — see ADR-001: check read-only state eligibility without mutating Lead state.
      if (!isLeadStatusEligibleForProposal(effectiveLead.status)) {
        return this.auditRefusal(tx, normalizedCommand, 'LEAD_STATE_INELIGIBLE',
          `Lead status '${effectiveLead.status}' is not eligible for initial distribution proposal.`);
      }

      const activeBlock = await this.resolveExistingActiveLeadProposal(tx, normalizedCommand);
      if (activeBlock) return activeBlock;

      const policyResolution = resolveDistributionPolicy(policies, effectiveLead, normalizedCommand.evaluatedAt);
      if (policyResolution.kind === 'none') {
        return this.auditRefusal(tx, normalizedCommand, 'NO_MATCHING_POLICY', 'No active distribution policy matched the lead criteria.');
      }
      if (policyResolution.kind === 'conflict') {
        return this.auditRefusal(tx, normalizedCommand, 'POLICY_CONFLICT',
          `Overlapping policies could not be resolved unambiguously: ${policyResolution.policyIds.join(', ')}.`,
          { conflictingPolicyIds: policyResolution.policyIds });
      }

      const policy = policyResolution.policy;
      const runtimeByUserId = await loadLockedCandidateRuntime(tx, this.deps.membershipReader, policy, dayKey);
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
    if (!this.config.enabled) {
      return { kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: 'Lead distribution proposal slice is disabled by default (ADR-007).' };
    }
    if (
      !isNonEmptyBounded(command.workspaceId, 256) ||
      !isNonEmptyBounded(command.actorUserId, 256) ||
      !(command.asOf instanceof Date) ||
      Number.isNaN(command.asOf.getTime())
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
    if (!this.config.enabled) {
      return { kind: 'refused', code: 'DISTRIBUTION_DISABLED', reason: 'Lead distribution proposal slice is disabled by default (ADR-007).' };
    }
    if (
      !isNonEmptyBounded(command.workspaceId, 256) ||
      !isNonEmptyBounded(command.actorUserId, 256) ||
      !isNonEmptyBounded(command.proposalId, 256) ||
      !command.currentLead ||
      !isNonEmptyBounded(command.currentLead.leadId, 256) ||
      !isNonEmptyBounded(command.currentLead.workspaceId, 256) ||
      !isValidOptionalOwnerUserId(command.currentLead.existingOwnerUserId, 256) ||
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

  private async checkIdempotencyReplay(
    tx: DistributionTransaction,
    command: PersistentProposeDistributionCommand,
    canonicalPayload: string,
  ): Promise<DistributionOutcome | null> {
    const existing = await tx.findProposalByIdempotencyKey(command.workspaceId, command.idempotencyKey);
    if (!existing) return null;
    const decoded = decodeDigest(existing.requestDigest);
    if (!decoded) {
      return this.auditRefusal(tx, command, 'IDEMPOTENCY_CONFLICT',
        'Stored idempotency record has an invalid request digest.', { proposalId: existing.proposal.proposalId });
    }
    const match = this.deps.contentDigester.matches(command.workspaceId, 'command', canonicalPayload, digestAsContent(decoded));
    if (match === 'UNKNOWN') {
      return this.auditRefusal(tx, command, 'IDEMPOTENCY_DIGEST_UNKNOWN',
        'Historical workspace digest key unavailable to verify idempotency replay (ADR-009 / I-08).',
        { proposalId: existing.proposal.proposalId });
    }
    if (!match) {
      return this.auditRefusal(tx, command, 'IDEMPOTENCY_CONFLICT',
        'Idempotency key was already used with a different distribution request payload.',
        { proposalId: existing.proposal.proposalId });
    }
    await tx.appendAudit({
      workspaceId: command.workspaceId,
      proposalId: existing.proposal.proposalId,
      leadId: existing.proposal.leadId,
      policyId: existing.proposal.policyId,
      policyRevision: existing.proposal.policyRevision,
      eventType: 'PROPOSAL_REPLAYED',
      actorUserId: command.actorUserId,
      idempotencyKey: command.idempotencyKey,
      details: { status: existing.proposal.status },
    });
    return { kind: 'proposed', replayed: true, proposal: existing.proposal };
  }

  private async resolveExistingActiveLeadProposal(
    tx: DistributionTransaction,
    command: PersistentProposeDistributionCommand,
  ): Promise<DistributionOutcome | null> {
    const active = await tx.findActiveProposalByLead(command.workspaceId, command.lead.leadId);
    if (!active) return null;
    const expiresMs = active.expiresAt ? Date.parse(active.expiresAt) : Number.POSITIVE_INFINITY;
    if (expiresMs > command.evaluatedAt.getTime()) {
      return this.auditRefusal(tx, command, 'ACTIVE_PROPOSAL_EXISTS',
        `Lead already has an active proposal '${active.proposalId}' awaiting recipient acceptance.`);
    }
    const expired = await tx.transitionProposalStatus({
      workspaceId: command.workspaceId,
      proposalId: active.proposalId,
      nextStatus: 'expired',
      reason: 'PROPOSAL_TTL_EXPIRED',
      resolvedAt: command.evaluatedAt,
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
        details: { expiresAt: active.expiresAt, evaluatedAt: command.evaluatedAt.toISOString() },
      });
    }
    return null;
  }

  private async auditRefusal(
    tx: DistributionTransaction,
    command: PersistentProposeDistributionCommand,
    code: DistributionRefusalCode,
    reason: string,
    details?: Readonly<Record<string, unknown>>,
  ): Promise<DistributionOutcome> {
    await tx.appendAudit({
      workspaceId: command.workspaceId,
      leadId: command.lead.leadId,
      eventType: 'PROPOSAL_REFUSED',
      actorUserId: command.actorUserId,
      idempotencyKey: command.idempotencyKey,
      refusalCode: code,
      details: details ?? {},
    });
    return { kind: 'refused', code, reason };
  }
}
