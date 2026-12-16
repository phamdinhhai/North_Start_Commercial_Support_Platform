import type { AuthContext } from '../../ports/auth';
import type { LeadId } from '../../domain/lead/lead';
import type {
  CandidateEvaluation,
  CapacityScope,
  DistributionFeatureConfig,
  DistributionPolicy,
  DistributionProposal,
  DistributionProposalStatus,
  FairnessStrategy,
} from '../../domain/distribution/distribution.types';
import { DEFAULT_DISTRIBUTION_FEATURE_CONFIG, distributionEnabledForWorkspace } from '../../domain/distribution/distribution.types';
import type { DistributionPersistenceStore } from '../../ports/distribution';
import type { LeadAccessPolicy } from '../../ports/rbac';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import {
  isNonEmptyBoundedIdentifier,
  isValidUuidIdentifier,
  normalizeIdentifier,
} from './distribution-lifecycle.helpers';

export type DistributionVisibilityState = 'active' | 'expired' | 'stale' | 'unknown';

export interface DistributionProposalCapacitySummary {
  readonly scope: CapacityScope | 'UNKNOWN';
  readonly bucketKey: string;
  readonly dayKey: string;
  readonly reservedCount: number | null;
  readonly capacityLimit: number | null;
  readonly remainingCapacity: number | null;
  readonly status: 'known' | 'UNKNOWN';
}

export interface DistributionProposalFairnessView {
  readonly strategy: FairnessStrategy | 'UNKNOWN';
  readonly policyId: string;
  readonly policyRevision: number;
  readonly capacityScope: CapacityScope | 'UNKNOWN';
  readonly bucketKey: string;
  readonly tieBreaker: 'user_id_lexicographical' | 'UNKNOWN';
  readonly selectedUserId: string;
  readonly candidateEvaluations: readonly CandidateEvaluation[];
  readonly disclosureStatus: 'known' | 'UNKNOWN';
}

/**
 * Read-only HTTP projection of a DistributionProposal.
 *
 * Guardrails:
 * - Proposal-only (DIST-POL-04 / I-03 / I-09): read-only visibility; never mutates Lead ownership
 *   or Lead commercial state (ADR-011 (CE-1)).
 * - I-08: expired/stale/missing-disclosure states are surfaced explicitly (`UNKNOWN` when absent/unparseable).
 * - Internal idempotency keys and HMAC request digests are never exposed on the read surface.
 */
export interface DistributionProposalView {
  readonly proposalId: string;
  readonly workspaceId: string;
  readonly leadId: LeadId;
  readonly proposedRecipientUserId: string;
  readonly proposedByActorId: string;
  readonly policyId: string;
  readonly policyRevision: number;
  readonly status: DistributionProposalStatus;
  readonly statusReason: string | null;
  readonly visibilityState: DistributionVisibilityState;
  readonly isExpiredAsOfRead: boolean;
  readonly isStale: boolean;
  readonly staleReasons: readonly string[];
  readonly requiresRecipientAcceptance: true;
  readonly ownershipMutated: false;
  readonly leadStateMutated: false;
  readonly createdAt: string;
  readonly expiresAt: string | 'UNKNOWN';
  readonly resolvedAt: string | null;
  readonly capacity: DistributionProposalCapacitySummary;
  readonly fairnessDisclosure: DistributionProposalFairnessView;
}

export interface DistributionProposalListResponse {
  readonly asOf: string;
  readonly scope: 'workspace' | 'recipient';
  readonly items: readonly DistributionProposalView[];
  readonly hasMore: boolean;
  readonly nextAfter?: string;
}

export interface DistributionProposalListInput {
  readonly limit: number;
  readonly after?: string;
  readonly leadId?: LeadId;
  readonly status?: DistributionProposalStatus;
}

export type DistributionReadErrorCode =
  | 'DISTRIBUTION_DISABLED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INPUT_INVALID'
  | 'DURABLE_STORAGE_REQUIRED';

export class DistributionReadError extends Error {
  constructor(readonly code: DistributionReadErrorCode, readonly status: number) {
    super(code);
    this.name = 'DistributionReadError';
  }
}

export interface DistributionReadServiceDeps {
  readonly store: DistributionPersistenceStore;
  readonly config?: DistributionFeatureConfig;
  readonly leadAccessPolicy?: LeadAccessPolicy;
  readonly pilotStore?: Pick<PilotLoopStore, 'load'>;
  readonly clock?: () => Date;
}

const VALID_ROLES = new Set<AuthContext['role']>(['admin', 'manager', 'sales', 'viewer']);
const SUPERVISORY_ROLES = new Set<AuthContext['role']>(['admin', 'manager']);
const ALLOWED_STATUSES = new Set<DistributionProposalStatus>(['proposed', 'expired', 'stale']);
const MAX_LIST_LIMIT = 100;
const MAX_SCAN_ROUNDS = 5;

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function projectProposal(proposal: DistributionProposal, nowMs: number): DistributionProposalView {
  const expiresMs = proposal.expiresAt ? Date.parse(proposal.expiresAt) : Number.NaN;
  const expiresValid = Number.isFinite(expiresMs);
  const expiredByClock = proposal.status === 'proposed' && expiresValid && expiresMs <= nowMs;
  const isExpiredAsOfRead = proposal.status === 'expired' || expiredByClock;
  const isStale = proposal.status === 'stale';

  const staleReasons = isStale && proposal.statusReason
    ? proposal.statusReason.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  let visibilityState: DistributionVisibilityState;
  if (isStale) {
    visibilityState = 'stale';
  } else if (isExpiredAsOfRead) {
    visibilityState = 'expired';
  } else if (proposal.status === 'proposed' && !expiresValid) {
    visibilityState = 'unknown';
  } else if (proposal.status === 'proposed') {
    visibilityState = 'active';
  } else {
    visibilityState = 'unknown';
  }

  const rawDisclosure = proposal.fairnessDisclosure as Partial<DistributionProposal['fairnessDisclosure']> | undefined;
  const evaluations = Array.isArray(rawDisclosure?.candidateEvaluations)
    ? rawDisclosure.candidateEvaluations
    : [];
  const disclosureKnown = Boolean(
    rawDisclosure &&
    rawDisclosure.strategy &&
    rawDisclosure.capacityScope &&
    rawDisclosure.tieBreaker &&
    evaluations.length > 0,
  );
  const selectedEval = evaluations.find((e) => e.userId === proposal.proposedRecipientUserId);
  const capacityKnown = Boolean(
    selectedEval &&
    isFiniteNonNegative(selectedEval.reservedCount) &&
    isFiniteNonNegative(selectedEval.capacityLimit) &&
    isFiniteNonNegative(selectedEval.remainingCapacity),
  );

  return {
    proposalId: proposal.proposalId,
    workspaceId: proposal.workspaceId,
    leadId: proposal.leadId,
    proposedRecipientUserId: proposal.proposedRecipientUserId,
    proposedByActorId: proposal.proposedByActorId,
    policyId: proposal.policyId,
    policyRevision: proposal.policyRevision,
    status: proposal.status,
    statusReason: proposal.statusReason ?? null,
    visibilityState,
    isExpiredAsOfRead,
    isStale,
    staleReasons,
    requiresRecipientAcceptance: true,
    ownershipMutated: false,
    leadStateMutated: false,
    createdAt: proposal.createdAt,
    expiresAt: expiresValid ? proposal.expiresAt! : 'UNKNOWN',
    resolvedAt: proposal.resolvedAt ?? null,
    capacity: {
      scope: rawDisclosure?.capacityScope ?? 'UNKNOWN',
      bucketKey: proposal.bucketKey,
      dayKey: proposal.dayKey,
      reservedCount: capacityKnown ? selectedEval!.reservedCount : null,
      capacityLimit: capacityKnown ? selectedEval!.capacityLimit : null,
      remainingCapacity: capacityKnown ? selectedEval!.remainingCapacity : null,
      status: capacityKnown ? 'known' : 'UNKNOWN',
    },
    fairnessDisclosure: {
      strategy: rawDisclosure?.strategy ?? 'UNKNOWN',
      policyId: proposal.policyId,
      policyRevision: proposal.policyRevision,
      capacityScope: rawDisclosure?.capacityScope ?? 'UNKNOWN',
      bucketKey: rawDisclosure?.bucketKey ?? proposal.bucketKey,
      tieBreaker: rawDisclosure?.tieBreaker ?? 'UNKNOWN',
      selectedUserId: rawDisclosure?.selectedUserId ?? proposal.proposedRecipientUserId,
      candidateEvaluations: evaluations,
      disclosureStatus: disclosureKnown ? 'known' : 'UNKNOWN',
    },
  };
}

/**
 * Read-only application service for operator/manager visibility of R4.16.4 Distribution proposals.
 *
 * Guardrails:
 * - Disabled by default (ADR-007 / LG-1).
 * - Proposal-only (DIST-POL-04 / I-03 / I-09): zero writes, zero ownership or CE-1 mutation.
 * - ADR-006 (PM-1): admin/manager see bounded workspace proposals; sales/viewer only see proposals
 *   addressed to them or for Leads they can access under LeadAccessPolicy (I-09), fail-closed.
 * - I-08: surfaces stale, expired (persisted or clock-elapsed), and UNKNOWN disclosure/capacity states.
 */
export class DistributionReadService {
  private readonly config: DistributionFeatureConfig;
  private readonly clock: () => Date;

  constructor(private readonly deps: DistributionReadServiceDeps) {
    this.config = deps.config ?? DEFAULT_DISTRIBUTION_FEATURE_CONFIG;
    this.clock = deps.clock ?? (() => new Date());
  }

  private assertEnabledAndAuthenticated(ctx: AuthContext): void {
    if (!distributionEnabledForWorkspace(this.config, ctx?.workspaceId)) {
      throw new DistributionReadError('DISTRIBUTION_DISABLED', 404);
    }
    if (
      !ctx ||
      ctx.isDemo ||
      !VALID_ROLES.has(ctx.role) ||
      !isNonEmptyBoundedIdentifier(ctx.workspaceId, 256) ||
      !isNonEmptyBoundedIdentifier(ctx.userId, 256)
    ) {
      throw new DistributionReadError('FORBIDDEN', 403);
    }
  }

  private async canViewLeadScope(ctx: AuthContext, proposal: DistributionProposal): Promise<boolean> {
    if (proposal.workspaceId !== ctx.workspaceId) return false;
    if (SUPERVISORY_ROLES.has(ctx.role)) return true;
    const normalizedCtxUserId = normalizeIdentifier(ctx.userId);
    const normalizedRecipientUserId = normalizeIdentifier(proposal.proposedRecipientUserId);
    // Recipient of the proposal has visibility into the proposal addressed to them (I-09).
    if (normalizedRecipientUserId === normalizedCtxUserId) return true;
    // Otherwise check LeadAccessPolicy if PilotLoopStore is wired (fail-closed when absent).
    if (!this.deps.leadAccessPolicy || !this.deps.pilotStore) return false;
    const state = await this.deps.pilotStore.load(proposal.leadId);
    if (!state || state.lead.workspaceId !== ctx.workspaceId) return false;
    return this.deps.leadAccessPolicy.canAccessLead(
      { ...ctx, userId: normalizedCtxUserId },
      {
        id: state.lead.id,
        workspaceId: state.lead.workspaceId,
        assignedTo: state.ownerUserId ? normalizeIdentifier(state.ownerUserId) : undefined,
        recipients: [normalizedRecipientUserId],
      },
    );
  }

  async list(ctx: AuthContext, input: DistributionProposalListInput): Promise<DistributionProposalListResponse> {
    this.assertEnabledAndAuthenticated(ctx);
    if (
      !input ||
      typeof input.limit !== 'number' ||
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > MAX_LIST_LIMIT
    ) {
      throw new DistributionReadError('INPUT_INVALID', 400);
    }
    if (input.status !== undefined && !ALLOWED_STATUSES.has(input.status)) {
      throw new DistributionReadError('INPUT_INVALID', 400);
    }
    if (input.after !== undefined && !isValidUuidIdentifier(input.after)) {
      throw new DistributionReadError('INPUT_INVALID', 400);
    }
    if (input.leadId !== undefined && !isValidUuidIdentifier(input.leadId)) {
      throw new DistributionReadError('INPUT_INVALID', 400);
    }
    const normalizedAfter = input.after !== undefined ? normalizeIdentifier(input.after) : undefined;
    const normalizedLeadId = input.leadId !== undefined ? (normalizeIdentifier(input.leadId) as LeadId) : undefined;
    const now = this.clock();
    const isSupervisory = SUPERVISORY_ROLES.has(ctx.role);

    if (isSupervisory) {
      const rows = await this.deps.store.listProposals(ctx.workspaceId, {
        limit: input.limit + 1,
        after: normalizedAfter,
        leadId: normalizedLeadId,
        status: input.status,
      });
      const page = rows.slice(0, input.limit);
      const hasMore = rows.length > input.limit;
      return {
        asOf: now.toISOString(),
        scope: 'workspace',
        items: page.map((p) => projectProposal(p, now.getTime())),
        hasMore,
        ...(hasMore && page.length > 0 ? { nextAfter: page.at(-1)!.proposalId } : {}),
      };
    }

    // Scoped roles (sales / viewer): restrict at storage layer to recipient-addressed proposals
    // unless a leadId filter was explicitly requested and authorized via LeadAccessPolicy.
    if (normalizedLeadId) {
      const collected: DistributionProposal[] = [];
      let cursor = normalizedAfter;
      let exhausted = false;
      for (let round = 0; round < MAX_SCAN_ROUNDS && collected.length <= input.limit; round++) {
        const batch = await this.deps.store.listProposals(ctx.workspaceId, {
          limit: input.limit + 1,
          after: cursor,
          leadId: normalizedLeadId,
          status: input.status,
        });
        for (const proposal of batch) {
          if (await this.canViewLeadScope(ctx, proposal)) {
            collected.push(proposal);
            if (collected.length > input.limit) break;
          }
        }
        if (batch.length <= input.limit) {
          exhausted = true;
          break;
        }
        cursor = batch.at(-1)!.proposalId;
      }
      const page = collected.slice(0, input.limit);
      const hasMore = collected.length > input.limit || !exhausted;
      return {
        asOf: now.toISOString(),
        scope: 'recipient',
        items: page.map((p) => projectProposal(p, now.getTime())),
        hasMore,
        ...(hasMore && page.length > 0 ? { nextAfter: page.at(-1)!.proposalId } : {}),
      };
    }

    const rows = await this.deps.store.listProposals(ctx.workspaceId, {
      limit: input.limit + 1,
      after: normalizedAfter,
      status: input.status,
      proposedRecipientUserId: normalizeIdentifier(ctx.userId),
    });
    const page = rows.slice(0, input.limit);
    const hasMore = rows.length > input.limit;
    return {
      asOf: now.toISOString(),
      scope: 'recipient',
      items: page.map((p) => projectProposal(p, now.getTime())),
      hasMore,
      ...(hasMore && page.length > 0 ? { nextAfter: page.at(-1)!.proposalId } : {}),
    };
  }

  async listPolicies(ctx: AuthContext): Promise<{ readonly items: readonly DistributionPolicy[] }> {
    this.assertEnabledAndAuthenticated(ctx);
    if (!SUPERVISORY_ROLES.has(ctx.role)) {
      throw new DistributionReadError('FORBIDDEN', 403);
    }
    const items = await this.deps.store.listActivePolicies(ctx.workspaceId);
    return { items };
  }

  async get(ctx: AuthContext, proposalId: string): Promise<DistributionProposalView> {
    this.assertEnabledAndAuthenticated(ctx);
    if (!isValidUuidIdentifier(proposalId)) {
      throw new DistributionReadError('INPUT_INVALID', 400);
    }
    const proposal = await this.deps.store.findProposalById(ctx.workspaceId, normalizeIdentifier(proposalId));
    if (!proposal || !(await this.canViewLeadScope(ctx, proposal))) {
      throw new DistributionReadError('NOT_FOUND', 404);
    }
    return projectProposal(proposal, this.clock().getTime());
  }
}
