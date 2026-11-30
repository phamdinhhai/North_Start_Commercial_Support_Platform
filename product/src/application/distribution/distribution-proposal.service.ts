import { randomUUID } from 'node:crypto';
import type { AuthRole, MembershipReader, WorkspaceMembership } from '../../ports/auth';
import type { ContentDigester } from '../../domain/content-digest/content-digester';
import { decodeDigest, digestAsContent, encodeDigest, versionedDigest } from '../../domain/content-digest/versioned-content-digest';
import { canonicalJson, deepFreeze } from '../../domain/governed-action/canonical-json';
import {
  buildCapacityBucketKey,
  isLeadStatusEligibleForProposal,
  resolveDistributionPolicy,
  selectDistributionCandidate,
  utcDayKey,
} from '../../domain/distribution/distribution.evaluator';
import {
  hasValidPolicyCandidateIds,
  isValidOptionalOwnerUserId,
  normalizeIdentifier,
  normalizeLeadSnapshot,
  normalizeOptionalIdentifier,
  normalizePolicyCandidateIds,
} from './distribution-lifecycle.helpers';
import {
  DEFAULT_DISTRIBUTION_FEATURE_CONFIG,
  type CandidateRuntimeState,
  type DistributionFeatureConfig,
  type DistributionLeadSnapshot,
  type DistributionOutcome,
  type DistributionPolicy,
  type DistributionProposal,
} from '../../domain/distribution/distribution.types';

/**
 * Application-layer ports for the R4.16.4 proposal-only Distribution slice.
 * Pure interfaces — no persistence migrations, HTTP, frontend, or provider calls.
 */
export interface DistributionCapacityReader {
  /** Number of active reservations currently held in the given bucket. */
  getReservedCount(workspaceId: string, bucketKey: string): Promise<number>;
  /** Most recent proposal/assignment timestamp (ISO string) for fairness ordering, or null. */
  getLastAssignedAt(workspaceId: string, userId: string): Promise<string | null>;
  /** Optional current active load for `lowest_load` fairness strategy. */
  getActiveLoad?(workspaceId: string, userId: string): Promise<number | undefined>;
}

export interface DistributionProposalRecord {
  readonly idempotencyKey: string;
  readonly workspaceId: string;
  readonly requestDigest: string;
  readonly proposal: DistributionProposal;
}

export interface DistributionProposalStore {
  findByIdempotencyKey(workspaceId: string, idempotencyKey: string): Promise<DistributionProposalRecord | null>;
  save(record: DistributionProposalRecord): Promise<void>;
}

export interface ProposeDistributionCommand {
  readonly workspaceId: string;
  readonly idempotencyKey: string;
  /** Internal platform user ID of the actor requesting the proposal (ADR-006). */
  readonly actorUserId: string;
  readonly lead: DistributionLeadSnapshot;
  readonly policies: readonly DistributionPolicy[];
  /** Explicit deterministic evaluation timestamp. */
  readonly evaluatedAt: Date;
}

export interface DistributionProposalServiceDeps {
  readonly config?: DistributionFeatureConfig;
  readonly membershipReader: Pick<MembershipReader, 'listActive'>;
  readonly capacityReader: DistributionCapacityReader;
  readonly proposalStore: DistributionProposalStore;
  /** ADR-009 workspace-scoped keyed HMAC-SHA256 digester for idempotency request digests. */
  readonly contentDigester: ContentDigester;
  readonly idGenerator?: () => string;
}

// ADR-006 (PM-1): only admin and manager may request lead distribution proposals.
const PROPOSAL_REQUESTER_ROLES: ReadonlySet<AuthRole> = new Set(['admin', 'manager']);

/**
 * In-memory reference store for unit tests and pure harness usage.
 * Never mutates Lead or ownership state.
 */
export class InMemoryDistributionProposalStore implements DistributionProposalStore {
  private readonly records = new Map<string, DistributionProposalRecord>();

  private key(workspaceId: string, idempotencyKey: string): string {
    return `${workspaceId}\u0000${idempotencyKey}`;
  }

  async findByIdempotencyKey(workspaceId: string, idempotencyKey: string): Promise<DistributionProposalRecord | null> {
    return this.records.get(this.key(workspaceId, idempotencyKey)) ?? null;
  }

  async save(record: DistributionProposalRecord): Promise<void> {
    const k = this.key(record.workspaceId, record.idempotencyKey);
    if (this.records.has(k)) {
      throw new Error('distribution_proposal_idempotency_key_exists');
    }
    this.records.set(k, deepFreeze(record));
  }
}

function isNonEmptyBounded(value: unknown, maxLen: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen && !/[\x00-\x1f]/.test(value);
}

function activeWorkspaceMembership(
  memberships: readonly WorkspaceMembership[],
  workspaceId: string,
): WorkspaceMembership | null {
  const active = memberships.find((m) => m.workspaceId === workspaceId && m.status === 'active' && m.revokedAt === null);
  return active ?? null;
}

function canonicalRequestPayload(cmd: ProposeDistributionCommand, dayKey: string): string {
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
    policyIds: cmd.policies.map((p) => `${p.policyId}@${p.revision}`).sort(),
  });
}

/**
 * R4.16.4 proposal-only Distribution application service.
 *
 * Enforces:
 * 1. Disabled-by-default feature gate (`DEFAULT_DISTRIBUTION_FEATURE_CONFIG.enabled === false`).
 * 2. Fail-closed actor authorization & live membership check (ADR-006).
 * 3. Workspace-scoped idempotency & replay with ADR-009 keyed HMAC-SHA256 request digest
 *    (returns `IDEMPOTENCY_CONFLICT` on mismatched payload and `IDEMPOTENCY_DIGEST_UNKNOWN`
 *    if a retired key is unavailable — I-08).
 * 4. No existing owner overwrite (`EXISTING_OWNER_PRESENT`) and CE-1 read-only state eligibility
 *    check (`LEAD_STATE_INELIGIBLE`); never mutates Lead ownership or Lead commercial state.
 * 5. Deterministic policy resolution, live candidate membership revocation check (fail-closed),
 *    capacity verification (`reservedCount < limit`), and fairness selection with disclosure.
 */
export class DistributionProposalService {
  private readonly config: DistributionFeatureConfig;
  private readonly idGenerator: () => string;

  constructor(private readonly deps: DistributionProposalServiceDeps) {
    this.config = deps.config ?? DEFAULT_DISTRIBUTION_FEATURE_CONFIG;
    this.idGenerator = deps.idGenerator ?? (() => randomUUID());
  }

  async propose(command: ProposeDistributionCommand): Promise<DistributionOutcome> {
    if (!this.config.enabled) {
      return {
        kind: 'refused',
        code: 'DISTRIBUTION_DISABLED',
        reason: 'Lead distribution proposal slice is disabled by default (ADR-007).',
      };
    }

    if (
      !isNonEmptyBounded(command.workspaceId, 256) ||
      !isNonEmptyBounded(command.idempotencyKey, 256) ||
      !isNonEmptyBounded(command.actorUserId, 256) ||
      !command.lead ||
      !isNonEmptyBounded(command.lead.leadId, 256) ||
      !isNonEmptyBounded(command.lead.workspaceId, 256) ||
      !isValidOptionalOwnerUserId(command.lead.existingOwnerUserId, 256) ||
      !Array.isArray(command.policies) ||
      command.policies.some((p) => !p || !hasValidPolicyCandidateIds(p.candidates)) ||
      !(command.evaluatedAt instanceof Date) ||
      Number.isNaN(command.evaluatedAt.getTime())
    ) {
      return {
        kind: 'refused',
        code: 'INVALID_INPUT',
        reason: 'Required distribution proposal inputs are missing or invalid.',
      };
    }

    if (command.lead.workspaceId !== command.workspaceId) {
      return {
        kind: 'refused',
        code: 'WORKSPACE_MISMATCH',
        reason: 'Lead workspace does not match command workspace (I-09).',
      };
    }

    const normalizedCommand: ProposeDistributionCommand = {
      ...command,
      actorUserId: normalizeIdentifier(command.actorUserId),
      lead: normalizeLeadSnapshot(command.lead),
      policies: command.policies.map(normalizePolicyCandidateIds),
    };

    // ADR-006: live membership check on every request — revocation takes effect immediately.
    const actorMemberships = await this.deps.membershipReader.listActive(normalizedCommand.actorUserId);
    const actorMembership = activeWorkspaceMembership(actorMemberships, normalizedCommand.workspaceId);
    if (!actorMembership) {
      return {
        kind: 'refused',
        code: 'ACTOR_MEMBERSHIP_REVOKED',
        reason: 'Actor has no active membership in the target workspace (ADR-006).',
      };
    }
    if (!PROPOSAL_REQUESTER_ROLES.has(actorMembership.baseRole)) {
      return {
        kind: 'refused',
        code: 'ACTOR_UNAUTHORIZED',
        reason: `Role '${actorMembership.baseRole}' is not authorized to propose lead distribution (ADR-006).`,
      };
    }

    const dayKey = utcDayKey(normalizedCommand.evaluatedAt);
    const canonicalPayload = canonicalRequestPayload(normalizedCommand, dayKey);

    // Replay / idempotency check using ADR-009 workspace-scoped keyed HMAC-SHA256 digest.
    const existing = await this.deps.proposalStore.findByIdempotencyKey(
      normalizedCommand.workspaceId,
      normalizedCommand.idempotencyKey,
    );
    if (existing) {
      const decoded = decodeDigest(existing.requestDigest);
      if (!decoded) {
        return {
          kind: 'refused',
          code: 'IDEMPOTENCY_CONFLICT',
          reason: 'Stored idempotency record has an invalid request digest.',
        };
      }
      const match = this.deps.contentDigester.matches(
        normalizedCommand.workspaceId,
        'command',
        canonicalPayload,
        digestAsContent(decoded),
      );
      if (match === 'UNKNOWN') {
        return {
          kind: 'refused',
          code: 'IDEMPOTENCY_DIGEST_UNKNOWN',
          reason: 'Historical workspace digest key unavailable to verify idempotency replay (ADR-009 / I-08).',
        };
      }
      if (!match) {
        return {
          kind: 'refused',
          code: 'IDEMPOTENCY_CONFLICT',
          reason: 'Idempotency key was already used with a different distribution request payload.',
        };
      }
      return {
        kind: 'proposed',
        replayed: true,
        proposal: existing.proposal,
      };
    }

    // Proposal-only guardrail: never propose reassignment over an existing Lead owner.
    if (normalizedCommand.lead.existingOwnerUserId) {
      return {
        kind: 'refused',
        code: 'EXISTING_OWNER_PRESENT',
        reason: 'Lead already has an owner; proposal-only distribution does not overwrite ownership.',
      };
    }

    // OPEN: CE-1 — see ADR-001: check read-only state eligibility without mutating Lead state.
    if (!isLeadStatusEligibleForProposal(normalizedCommand.lead.status)) {
      return {
        kind: 'refused',
        code: 'LEAD_STATE_INELIGIBLE',
        reason: `Lead status '${normalizedCommand.lead.status}' is not eligible for initial distribution proposal.`,
      };
    }

    const policyResolution = resolveDistributionPolicy(
      normalizedCommand.policies,
      normalizedCommand.lead,
      normalizedCommand.evaluatedAt,
    );
    if (policyResolution.kind === 'none') {
      return {
        kind: 'refused',
        code: 'NO_MATCHING_POLICY',
        reason: 'No active distribution policy matched the lead criteria.',
      };
    }
    if (policyResolution.kind === 'conflict') {
      return {
        kind: 'refused',
        code: 'POLICY_CONFLICT',
        reason: `Overlapping policies could not be resolved unambiguously: ${policyResolution.policyIds.join(', ')}.`,
      };
    }

    const policy = policyResolution.policy;
    const runtimeByUserId = await this.loadCandidateRuntimeState(policy, dayKey);
    const selection = selectDistributionCandidate({
      policy,
      lead: normalizedCommand.lead,
      runtimeByUserId,
      dayKey,
    });

    if (selection.kind === 'none_eligible') {
      return {
        kind: 'refused',
        code: 'NO_ELIGIBLE_RECIPIENT',
        reason: 'No policy candidate satisfied active membership, role, criteria, and capacity checks.',
        evaluations: selection.evaluations,
      };
    }

    const requestDigest = encodeDigest(
      versionedDigest(this.deps.contentDigester, normalizedCommand.workspaceId, 'command', canonicalPayload),
    );
    const rawProposalId = this.idGenerator();
    if (!isNonEmptyBounded(rawProposalId, 256)) {
      throw new Error('distribution_generated_proposal_id_invalid');
    }
    const proposalId = normalizeIdentifier(rawProposalId);

    const proposal: DistributionProposal = deepFreeze({
      proposalId,
      idempotencyKey: normalizedCommand.idempotencyKey,
      requestDigest,
      workspaceId: normalizedCommand.workspaceId,
      leadId: normalizedCommand.lead.leadId,
      proposedRecipientUserId: selection.selectedUserId,
      proposedByActorId: normalizedCommand.actorUserId,
      policyId: policy.policyId,
      policyRevision: policy.revision,
      bucketKey: selection.bucketKey,
      dayKey,
      status: 'proposed',
      requiresRecipientAcceptance: true,
      ownershipMutated: false,
      leadStateMutated: false,
      fairnessDisclosure: selection.disclosure,
      createdAt: normalizedCommand.evaluatedAt.toISOString(),
    });

    await this.deps.proposalStore.save({
      idempotencyKey: normalizedCommand.idempotencyKey,
      workspaceId: normalizedCommand.workspaceId,
      requestDigest,
      proposal,
    });

    return {
      kind: 'proposed',
      replayed: false,
      proposal,
    };
  }

  private async loadCandidateRuntimeState(
    policy: DistributionPolicy,
    dayKey: string,
  ): Promise<Map<string, CandidateRuntimeState>> {
    const runtimeByUserId = new Map<string, CandidateRuntimeState>();
    const uniqueUserIds = Array.from(
      new Set(policy.candidates.map((c) => (c.userId ? normalizeIdentifier(c.userId) : '')).filter(Boolean)),
    ).sort();

    for (const userId of uniqueUserIds) {
      const memberships = await this.deps.membershipReader.listActive(userId);
      const membership = activeWorkspaceMembership(memberships, policy.workspaceId);
      const bucketKey = buildCapacityBucketKey({
        workspaceId: policy.workspaceId,
        policyId: policy.policyId,
        scope: policy.capacityScope,
        userId,
        dayKey,
      });

      const reservedCount = await this.deps.capacityReader.getReservedCount(policy.workspaceId, bucketKey);
      const lastAssignedAt = await this.deps.capacityReader.getLastAssignedAt(policy.workspaceId, userId);
      const activeLoad = this.deps.capacityReader.getActiveLoad
        ? await this.deps.capacityReader.getActiveLoad(policy.workspaceId, userId)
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
}
