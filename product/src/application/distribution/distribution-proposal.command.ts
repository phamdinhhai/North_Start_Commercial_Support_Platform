import type { AuthContext } from '../../ports/auth';
import type {
  DistributionFeatureConfig,
  DistributionLeadSnapshot,
  DistributionOutcome,
  DistributionPolicy,
  DistributionRefusalCode,
} from '../../domain/distribution/distribution.types';
import { DEFAULT_DISTRIBUTION_FEATURE_CONFIG, distributionEnabledForWorkspace } from '../../domain/distribution/distribution.types';
import type {
  ProposalExpirationSweepResult,
  ProposalStaleDetectionResult,
} from '../../ports/distribution';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import type { QualificationStore } from '../../ports/qualification';
import type { LeadId } from '../../domain/lead/lead';
import {
  PersistentDistributionProposalService,
  type PersistentProposeDistributionCommand,
} from './persistent-distribution.service';
import {
  isValidOptionalExpirationSweepLimit,
  isValidOptionalOwnerUserId,
  isValidOptionalRoutingIdentifier,
  isValidUuidIdentifier,
  normalizeIdentifier,
  normalizeLeadSnapshot,
  normalizeOptionalIdentifier,
  normalizeOptionalRoutingIdentifier,
} from './distribution-lifecycle.helpers';

/**
 * Authorized internal/application command boundary for R4.16.4 proposal-only Distribution
 * generation and re-evaluation.
 *
 * Guardrails:
 * - Disabled by default (ADR-007 / LG-1): fails closed with `DISTRIBUTION_DISABLED` when off.
 * - Proposal-only (DIST-POL-04 / I-03 / I-09): zero RecipientAcceptance, zero Lead ownership or
 *   responsibility mutation, zero CE-1 state transition (ADR-011 (CE-1)), zero provider
 *   calls, and no second authority over Lead/Work/Ownership state.
 * - ADR-006 (PM-1): requires non-demo authenticated `admin` or `manager` context AND delegates live
 *   workspace membership/role verification to `PersistentDistributionProposalService` on every call.
 * - Authoritative Lead snapshot resolution: reads current Lead status and ownership from
 *   `PilotLoopStore` (read-only) when `leadId` is supplied, so callers cannot spoof an unassigned
 *   or `New` Lead when the authoritative Lead is owned or in an ineligible CE-1 state.
 * - Strict idempotency, capacity reservation/release, policy revision, stale/expiry precedence, and
 *   append-only audit (I-05) are enforced inside `PersistentDistributionProposalService`.
 */

export interface DistributionProposalOrchestratorDeps {
  readonly proposals: PersistentDistributionProposalService;
  readonly pilotStore: Pick<PilotLoopStore, 'load'>;
  readonly config?: DistributionFeatureConfig;
  readonly qualificationStore?: Pick<QualificationStore, 'latest'>;
  readonly qualificationRequired?: boolean;
  /** Server-side commercial context used to prevent client workflow downgrades. */
  readonly workflowAuthority?: {
    isJ02Lead(workspaceId: string, leadId: string): Promise<boolean>;
  };
  readonly clock?: () => Date;
}

export interface GenerateProposalByLeadCommand {
  readonly auth: AuthContext;
  readonly idempotencyKey: string;
  readonly leadId: LeadId;
  /** Workflow classification controls whether the J02 qualification gate applies. */
  readonly workflow?: DistributionWorkflow;
  /** Optional routing criteria metadata (not owned by Lead aggregate). */
  readonly productId?: string;
  readonly branchId?: string;
  /** Explicit deterministic evaluation timestamp; defaults to injected clock. */
  readonly evaluatedAt?: Date;
  readonly ttlSeconds?: number;
}

export interface GenerateProposalSnapshotCommand {
  readonly auth: AuthContext;
  readonly idempotencyKey: string;
  readonly lead: DistributionLeadSnapshot;
  readonly workflow?: DistributionWorkflow;
  readonly policies?: readonly DistributionPolicy[];
  readonly evaluatedAt?: Date;
  readonly ttlSeconds?: number;
}

export interface ReevaluateProposalCommand {
  readonly auth: AuthContext;
  readonly proposalId: string;
  readonly leadId: LeadId;
  readonly workflow?: DistributionWorkflow;
  readonly productId?: string;
  readonly branchId?: string;
  readonly checkedAt?: Date;
  /**
   * When true and the existing proposal transitioned to `stale` or `expired` (or was already
   * inactive), immediately attempts to generate a fresh proposal for the same Lead using
   * `reproposalIdempotencyKey`. Never mutates Lead ownership or CE-1 state.
   */
  readonly regenerateIfInactive?: boolean;
  readonly reproposalIdempotencyKey?: string;
  readonly ttlSeconds?: number;
}

export interface RecordPolicyCommand {
  readonly auth: AuthContext;
  readonly policy: DistributionPolicy;
}

export interface ExpireWorkspaceProposalsCommand {
  readonly auth: AuthContext;
  readonly asOf?: Date;
  readonly limit?: number;
}

export type DistributionCommandRefusal = {
  readonly kind: 'refused';
  readonly code: DistributionRefusalCode;
  readonly reason: string;
};

export type ReevaluateProposalOutcome =
  | {
      readonly kind: 'evaluated';
      readonly staleCheck: ProposalStaleDetectionResult;
      readonly regenerated?: DistributionOutcome;
    }
  | { readonly kind: 'not_found' }
  | DistributionCommandRefusal;

export type RecordPolicyOutcome =
  | { readonly kind: 'recorded'; readonly policy: DistributionPolicy }
  | DistributionCommandRefusal;

export type ExpireWorkspaceProposalsOutcome =
  | { readonly kind: 'completed'; readonly result: ProposalExpirationSweepResult }
  | DistributionCommandRefusal;

const AUTHORIZED_ROLES = new Set<AuthContext['role']>(['admin', 'manager']);

export type DistributionWorkflow = 'j02' | 'manual' | 'legacy' | 'pancake';

function requiresQualification(workflow: DistributionWorkflow | undefined, configured: boolean | undefined, authoritativeJ02: boolean | undefined): boolean {
  // The deployment setting remains a compatibility default for existing internal callers.
  // HTTP callers must classify their workflow explicitly, so J02 and legacy paths can coexist.
  return authoritativeJ02 === true || workflow === 'j02' || (workflow === undefined && configured === true);
}

function isNonEmptyBounded(value: unknown, maxLen: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen && !/[\x00-\x1f]/.test(value);
}

export class DistributionProposalCommandService {
  private readonly config: DistributionFeatureConfig;
  private readonly clock: () => Date;

  constructor(private readonly deps: DistributionProposalOrchestratorDeps) {
    this.config = deps.config ?? DEFAULT_DISTRIBUTION_FEATURE_CONFIG;
    this.clock = deps.clock ?? (() => new Date());
  }

  private async qualificationRequiredFor(workspaceId: string, leadId: string, workflow: DistributionWorkflow | undefined) {
    let authoritativeJ02: boolean | undefined;
    if (this.deps.workflowAuthority) {
      try {
        authoritativeJ02 = await this.deps.workflowAuthority.isJ02Lead(workspaceId, leadId);
      } catch {
        // An unavailable classifier cannot safely accept a client downgrade.
        return true;
      }
    }
    return requiresQualification(workflow, this.deps.qualificationRequired, authoritativeJ02);
  }

  /**
   * Records a new immutable policy revision for the authenticated workspace.
   * Delegates live membership and validation checks to `PersistentDistributionProposalService`.
   */
  async recordPolicyRevision(command: RecordPolicyCommand): Promise<RecordPolicyOutcome> {
    const authRefusal = this.authorize(command.auth);
    if (authRefusal) return authRefusal;
    if (!command.policy || command.policy.workspaceId !== command.auth.workspaceId) {
      return {
        kind: 'refused',
        code: 'WORKSPACE_MISMATCH',
        reason: 'Policy workspace does not match authenticated workspace (I-09).',
      };
    }
    return this.deps.proposals.recordPolicyRevision({
      workspaceId: command.auth.workspaceId,
      actorUserId: command.auth.userId,
      policy: command.policy,
    });
  }

  /**
   * Generates a distribution proposal by loading the authoritative Lead snapshot from
   * `PilotLoopStore` (read-only) and delegating transactional evaluation/persistence to
   * `PersistentDistributionProposalService`.
   */
  async generateForLead(command: GenerateProposalByLeadCommand): Promise<DistributionOutcome> {
    const authRefusal = this.authorize(command.auth);
    if (authRefusal) return authRefusal;
    if (
      !isNonEmptyBounded(command.idempotencyKey, 256) ||
      !isValidUuidIdentifier(command.leadId, 256) ||
      !isValidOptionalRoutingIdentifier(command.productId) ||
      !isValidOptionalRoutingIdentifier(command.branchId) ||
      (command.workflow !== undefined && !['j02', 'manual', 'legacy', 'pancake'].includes(command.workflow))
    ) {
      return {
        kind: 'refused',
        code: 'INVALID_INPUT',
        reason: 'Distribution proposal command inputs are missing or invalid.',
      };
    }

    const evaluatedAt = command.evaluatedAt ?? this.clock();
    if (!(evaluatedAt instanceof Date) || Number.isNaN(evaluatedAt.getTime())) {
      return {
        kind: 'refused',
        code: 'INVALID_INPUT',
        reason: 'Evaluation timestamp is invalid.',
      };
    }

    if (await this.qualificationRequiredFor(command.auth.workspaceId, command.leadId, command.workflow)) {
      if (!this.deps.qualificationStore) return { kind: 'refused', code: 'LEAD_STATE_INELIGIBLE', reason: 'Authoritative qualification is unavailable.' };
      const qualification = await this.deps.qualificationStore.latest(command.auth.workspaceId, command.leadId);
      if (qualification?.decision !== 'qualified') return { kind: 'refused', code: 'LEAD_STATE_INELIGIBLE', reason: 'Lead lacks an authoritative qualified decision.' };
    }
    const snapshot = await this.loadAuthoritativeLeadSnapshot(
      command.auth.workspaceId,
      command.leadId,
      command.productId,
      command.branchId,
    );
    if (!snapshot.ok) return snapshot.refusal;

    const delegated: PersistentProposeDistributionCommand = {
      workspaceId: command.auth.workspaceId,
      idempotencyKey: command.idempotencyKey,
      actorUserId: command.auth.userId,
      lead: snapshot.lead,
      evaluatedAt,
      ttlSeconds: command.ttlSeconds,
    };
    return this.deps.proposals.propose(delegated);
  }

  /**
   * Generates a distribution proposal from an explicit caller-supplied snapshot (for internal
   * orchestration seams that already resolved an authoritative read-only Lead projection).
   */
  async generateFromSnapshot(command: GenerateProposalSnapshotCommand): Promise<DistributionOutcome> {
    const authRefusal = this.authorize(command.auth);
    if (authRefusal) return authRefusal;
    if (
      !command.lead ||
      !isNonEmptyBounded(command.lead.workspaceId, 256) ||
      !isValidUuidIdentifier(command.lead.leadId, 256) ||
      !isValidOptionalOwnerUserId(command.lead.existingOwnerUserId, 256) ||
      !isValidOptionalRoutingIdentifier(command.lead.productId) ||
      !isValidOptionalRoutingIdentifier(command.lead.branchId) ||
      (command.workflow !== undefined && !['j02', 'manual', 'legacy', 'pancake'].includes(command.workflow))
    ) {
      return {
        kind: 'refused',
        code: 'INVALID_INPUT',
        reason: 'Distribution proposal lead snapshot is missing or invalid.',
      };
    }
    if (command.auth.workspaceId !== command.lead.workspaceId) {
      return {
        kind: 'refused',
        code: 'WORKSPACE_MISMATCH',
        reason: 'Lead workspace does not match authenticated workspace (I-09).',
      };
    }

    const evaluatedAt = command.evaluatedAt ?? this.clock();
    if (await this.qualificationRequiredFor(command.auth.workspaceId, command.lead.leadId, command.workflow)) {
      if (!this.deps.qualificationStore) return { kind: 'refused', code: 'LEAD_STATE_INELIGIBLE', reason: 'Authoritative qualification is unavailable.' };
      const qualification = await this.deps.qualificationStore.latest(command.auth.workspaceId, command.lead.leadId);
      if (qualification?.decision !== 'qualified') return { kind: 'refused', code: 'LEAD_STATE_INELIGIBLE', reason: 'Lead lacks an authoritative qualified decision.' };
    }
    const delegated: PersistentProposeDistributionCommand = {
      workspaceId: command.auth.workspaceId,
      idempotencyKey: command.idempotencyKey,
      actorUserId: command.auth.userId,
      lead: normalizeLeadSnapshot(command.lead),
      policies: command.policies,
      evaluatedAt,
      ttlSeconds: command.ttlSeconds,
    };
    return this.deps.proposals.propose(delegated);
  }

  /**
   * Re-evaluates an existing proposal against the authoritative Lead state, live recipient
   * membership (ADR-006), active policy revision, and expiry clock (expiry precedes stale).
   * Optionally generates a replacement proposal when the existing proposal is inactive (`stale`
   * or `expired`) and `regenerateIfInactive` is requested with a fresh `reproposalIdempotencyKey`.
   */
  async reevaluateProposal(command: ReevaluateProposalCommand): Promise<ReevaluateProposalOutcome> {
    const authRefusal = this.authorize(command.auth);
    if (authRefusal) return authRefusal;
    if (
      !isValidUuidIdentifier(command.proposalId, 256) ||
      !isValidUuidIdentifier(command.leadId, 256) ||
      !isValidOptionalRoutingIdentifier(command.productId) ||
      !isValidOptionalRoutingIdentifier(command.branchId) ||
      (command.workflow !== undefined && !['j02', 'manual', 'legacy', 'pancake'].includes(command.workflow))
    ) {
      return {
        kind: 'refused',
        code: 'INVALID_INPUT',
        reason: 'Distribution re-evaluation inputs are missing or invalid.',
      };
    }

    if (command.regenerateIfInactive && !isNonEmptyBounded(command.reproposalIdempotencyKey, 256)) {
      return {
        kind: 'refused',
        code: 'INVALID_INPUT',
        reason: 'reproposalIdempotencyKey is required when regenerateIfInactive is true.',
      };
    }

    const checkedAt = command.checkedAt ?? this.clock();
    if (!(checkedAt instanceof Date) || Number.isNaN(checkedAt.getTime())) {
      return {
        kind: 'refused',
        code: 'INVALID_INPUT',
        reason: 'Re-evaluation timestamp is invalid.',
      };
    }

    if (await this.qualificationRequiredFor(command.auth.workspaceId, command.leadId, command.workflow)) {
      if (!this.deps.qualificationStore) return { kind: 'refused', code: 'LEAD_STATE_INELIGIBLE', reason: 'Authoritative qualification is unavailable.' };
      const qualification = await this.deps.qualificationStore.latest(command.auth.workspaceId, command.leadId);
      if (qualification?.decision !== 'qualified') return { kind: 'refused', code: 'LEAD_STATE_INELIGIBLE', reason: 'Lead lacks an authoritative qualified decision.' };
    }
    const snapshot = await this.loadAuthoritativeLeadSnapshot(
      command.auth.workspaceId,
      command.leadId,
      command.productId,
      command.branchId,
    );
    if (!snapshot.ok) return snapshot.refusal;

    const checked = await this.deps.proposals.detectAndMarkStaleProposal({
      workspaceId: command.auth.workspaceId,
      actorUserId: command.auth.userId,
      proposalId: command.proposalId,
      currentLead: snapshot.lead,
      checkedAt,
    });
    if (checked.kind !== 'checked') return checked;

    if (!command.regenerateIfInactive || checked.result.proposal.status === 'proposed') {
      return { kind: 'evaluated', staleCheck: checked.result };
    }

    // Reload authoritative Lead snapshot after stale detection so eligible unrelated version bumps
    // do not falsely fail regeneration with LEAD_SNAPSHOT_STALE, while owner/status changes still
    // refuse cleanly (EXISTING_OWNER_PRESENT / LEAD_STATE_INELIGIBLE) and concurrent post-reload
    // races remain fenced by propose()'s transaction-local FOR SHARE check.
    const refreshedSnapshot = await this.loadAuthoritativeLeadSnapshot(
      command.auth.workspaceId,
      command.leadId,
      command.productId,
      command.branchId,
    );
    if (!refreshedSnapshot.ok) {
      return {
        kind: 'evaluated',
        staleCheck: checked.result,
        regenerated: refreshedSnapshot.refusal,
      };
    }

    const regenerated = await this.deps.proposals.propose({
      workspaceId: command.auth.workspaceId,
      idempotencyKey: command.reproposalIdempotencyKey!,
      actorUserId: command.auth.userId,
      lead: refreshedSnapshot.lead,
      evaluatedAt: checkedAt,
      ttlSeconds: command.ttlSeconds,
    });
    return {
      kind: 'evaluated',
      staleCheck: checked.result,
      regenerated,
    };
  }

  /**
   * Sweeps expired active proposals in the authenticated workspace, releasing reserved capacity
   * and appending `PROPOSAL_EXPIRED` + `CAPACITY_RELEASED` audit rows.
   */
  async expireDueProposals(command: ExpireWorkspaceProposalsCommand): Promise<ExpireWorkspaceProposalsOutcome> {
    const authRefusal = this.authorize(command.auth);
    if (authRefusal) return authRefusal;
    const asOf = command.asOf ?? this.clock();
    if (
      !(asOf instanceof Date) ||
      Number.isNaN(asOf.getTime()) ||
      !isValidOptionalExpirationSweepLimit(command.limit)
    ) {
      return {
        kind: 'refused',
        code: 'INVALID_INPUT',
        reason: 'Expiration sweep inputs are missing or invalid.',
      };
    }
    return this.deps.proposals.expireDueProposals({
      workspaceId: command.auth.workspaceId,
      actorUserId: command.auth.userId,
      asOf,
      limit: command.limit,
    });
  }

  private authorize(auth: AuthContext | null | undefined): DistributionCommandRefusal | null {
    if (!distributionEnabledForWorkspace(this.config, auth?.workspaceId)) {
      return {
        kind: 'refused',
        code: 'DISTRIBUTION_DISABLED',
        reason: 'Lead distribution proposal slice is disabled by default (ADR-007).',
      };
    }
    if (
      !auth ||
      auth.isDemo ||
      !isNonEmptyBounded(auth.workspaceId, 256) ||
      !isNonEmptyBounded(auth.userId, 256) ||
      !AUTHORIZED_ROLES.has(auth.role)
    ) {
      return {
        kind: 'refused',
        code: 'ACTOR_UNAUTHORIZED',
        reason: 'An authenticated non-demo admin or manager is required for Distribution commands (ADR-006).',
      };
    }
    return null;
  }

  private async loadAuthoritativeLeadSnapshot(
    workspaceId: string,
    leadId: LeadId,
    productId?: string,
    branchId?: string,
  ): Promise<
    | { readonly ok: true; readonly lead: DistributionLeadSnapshot }
    | { readonly ok: false; readonly refusal: DistributionCommandRefusal }
  > {
    const state = await this.deps.pilotStore.load(normalizeIdentifier(leadId));
    if (!state) {
      return {
        ok: false,
        refusal: {
          kind: 'refused',
          code: 'INVALID_INPUT',
          reason: 'Target lead could not be resolved in the authoritative Lead store.',
        },
      };
    }
    if (state.lead.workspaceId !== workspaceId) {
      return {
        ok: false,
        refusal: {
          kind: 'refused',
          code: 'WORKSPACE_MISMATCH',
          reason: 'Lead workspace does not match authenticated workspace (I-09).',
        },
      };
    }
    const normalizedProductId = normalizeOptionalRoutingIdentifier(productId);
    const normalizedBranchId = normalizeOptionalRoutingIdentifier(branchId);
    return {
      ok: true,
      lead: Object.freeze({
        leadId: normalizeIdentifier(state.lead.id) as LeadId,
        workspaceId: state.lead.workspaceId,
        status: state.lead.status,
        existingOwnerUserId: normalizeOptionalIdentifier(state.ownerUserId),
        ...(state.version !== undefined ? { leadVersion: state.version } : {}),
        ...(normalizedProductId !== undefined ? { productId: normalizedProductId } : {}),
        ...(normalizedBranchId !== undefined ? { branchId: normalizedBranchId } : {}),
      }),
    };
  }
}
