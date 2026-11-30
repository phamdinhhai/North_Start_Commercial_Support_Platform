import { canonicalJson } from '../../domain/governed-action/canonical-json';
import {
  decodeDigest,
  digestAsContent,
} from '../../domain/content-digest/versioned-content-digest';
import type { ContentDigester } from '../../domain/content-digest/content-digester';
import type {
  DistributionLeadSnapshot,
  DistributionOutcome,
  DistributionProposal,
  DistributionReplayedInactiveStatus,
} from '../../domain/distribution/distribution.types';
import type { DistributionTransaction } from '../../ports/distribution';
import { auditProposalRefusal } from './distribution-capacity.helpers';
import {
  normalizeIdentifier,
  normalizeOptionalRoutingIdentifier,
} from './distribution-identifiers';

/**
 * Schema version tag embedded in the canonical request identity payload for ADR-009 HMAC digests.
 * Separates immutable caller command identity from mutable execution facts (active policy revisions,
 * UTC day rollover, and mutable Lead snapshot fields such as `status`, `existingOwnerUserId`, or
 * `leadVersion`).
 *
 * Remaining deferred decisions (intentionally NOT resolved here):
 * - Legacy v1 digest migration: how pre-v2 persisted proposal rows (if any ever exist in an
 *   upgraded environment) should be migrated or dual-verified requires an explicit migration decision.
 * - Inline `command.policies` override identity: whether direct callers passing ad-hoc inline
 *   policy overrides should bind those overrides into the command digest remains an open design decision.
 */
export const DISTRIBUTION_COMMAND_IDENTITY_SCHEMA = 'distribution-propose-command-v2';

export interface CanonicalProposalCommandIdentityInput {
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly leadId: DistributionLeadSnapshot['leadId'];
  readonly productId?: string;
  readonly branchId?: string;
  /**
   * Explicit caller-supplied TTL override (`command.ttlSeconds`), or `undefined` when omitted
   * so default config TTL is used. Normalized to `null` when omitted.
   */
  readonly ttlSeconds?: number;
}

/**
 * Builds the canonical immutable command identity payload for ADR-009 workspace-scoped keyed
 * HMAC-SHA256 idempotency verification.
 *
 * Included (immutable caller command identity):
 * - `schema`: `'distribution-propose-command-v2'`
 * - `workspaceId`
 * - `actorUserId` (normalized UUID/identifier)
 * - `leadId` (normalized UUID/identifier)
 * - `productId` (normalized optional routing identifier, `null` when omitted)
 * - `branchId` (normalized optional routing identifier, `null` when omitted)
 * - `ttlSeconds` (`null` when caller omitted explicit TTL override; integer when caller passed one)
 *
 * Excluded (mutable execution/environment facts that MUST NOT cause false `IDEMPOTENCY_CONFLICT`
 * on an exact retry of the same command):
 * - Active policy catalog / policy revisions (`policy@revision`) — stored on the pinned proposal
 * - Evaluation wall-clock timestamp / UTC `dayKey` — rollover across midnight UTC must still replay
 * - Mutable Lead snapshot facts (`status`, `existingOwnerUserId`, `leadVersion`) — Lead state may
 *   advance after initial proposal creation while the caller retries the original command
 */
export function buildCanonicalProposalPayload(input: CanonicalProposalCommandIdentityInput): string {
  return canonicalJson({
    schema: DISTRIBUTION_COMMAND_IDENTITY_SCHEMA,
    workspaceId: input.workspaceId,
    actorUserId: normalizeIdentifier(input.actorUserId),
    leadId: normalizeIdentifier(input.leadId),
    productId: normalizeOptionalRoutingIdentifier(input.productId) ?? null,
    branchId: normalizeOptionalRoutingIdentifier(input.branchId) ?? null,
    ttlSeconds: input.ttlSeconds ?? null,
  });
}

/**
 * Classifies a stored proposal at replay time so expired, stale, or malformed/unrecognized
 * proposals are surfaced via explicit `kind: 'replayed_inactive'` instead of `kind: 'proposed'` (I-08).
 *
 * - Persisted `status === 'stale'` -> `replayed_inactive` (`inactiveStatus: 'stale'`, `expiredByClock: false`).
 * - Persisted `status === 'expired'` -> `replayed_inactive` (`inactiveStatus: 'expired'`, `expiredByClock: false`).
 * - Persisted `status === 'proposed'`:
 *   - If `expiresAt !== undefined`:
 *     - Malformed/unparseable `expiresAt` (not a non-empty valid date string) ->
 *       fail closed as `replayed_inactive` (`inactiveStatus: 'UNKNOWN'`, `expiredByClock: false`) (I-08).
 *     - Finite `expiresAt <= evaluatedAt` ->
 *       `replayed_inactive` (`inactiveStatus: 'expired'`, `expiredByClock: true`) without mutating DB state.
 *     - Finite `expiresAt > evaluatedAt` -> active `kind: 'proposed'`, `replayed: true`.
 *   - If `expiresAt === undefined` (pure in-memory `DistributionProposalService` slice without TTL) ->
 *     active `kind: 'proposed'`, `replayed: true`.
 * - Any unexpected/unrecognized persisted `status` ->
 *   fail closed as `replayed_inactive` (`inactiveStatus: 'UNKNOWN'`, `expiredByClock: false`) (I-08).
 */
export function buildProposalReplayOutcome(
  proposal: DistributionProposal,
  evaluatedAt: Date,
): Extract<DistributionOutcome, { readonly kind: 'proposed' | 'replayed_inactive' }> {
  if (proposal.status === 'stale') {
    return {
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'stale',
      expiredByClock: false,
      proposal,
    };
  }
  if (proposal.status === 'expired') {
    return {
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'expired',
      expiredByClock: false,
      proposal,
    };
  }
  if (proposal.status !== 'proposed') {
    return {
      kind: 'replayed_inactive',
      replayed: true,
      inactiveStatus: 'UNKNOWN',
      expiredByClock: false,
      proposal,
    };
  }
  if (proposal.expiresAt !== undefined) {
    const expiresMs = typeof proposal.expiresAt === 'string' && proposal.expiresAt.trim().length > 0
      ? Date.parse(proposal.expiresAt)
      : Number.NaN;
    if (!Number.isFinite(expiresMs)) {
      return {
        kind: 'replayed_inactive',
        replayed: true,
        inactiveStatus: 'UNKNOWN',
        expiredByClock: false,
        proposal,
      };
    }
    if (expiresMs <= evaluatedAt.getTime()) {
      return {
        kind: 'replayed_inactive',
        replayed: true,
        inactiveStatus: 'expired',
        expiredByClock: true,
        proposal,
      };
    }
  }
  return {
    kind: 'proposed',
    replayed: true,
    proposal,
  };
}

/**
 * Checks for an existing proposal under `(workspaceId, idempotencyKey)` inside the authoritative
 * transaction (after transaction-local actor authorization has already succeeded).
 *
 * Verifies the ADR-009 workspace-scoped keyed HMAC-SHA256 digest against the immutable command
 * identity payload:
 * - Retired/unavailable workspace key -> `IDEMPOTENCY_DIGEST_UNKNOWN` (I-08, fail-closed)
 * - Mismatched command identity or invalid stored digest -> `IDEMPOTENCY_CONFLICT` (fail-closed)
 * - Exact match -> appends `PROPOSAL_REPLAYED` audit row (I-05) and returns either active
 *   `kind: 'proposed'` (`replayed: true`) or explicit `kind: 'replayed_inactive'` when the stored
 *   proposal is expired (persisted or clock-elapsed) or stale.
 */
export async function checkProposalIdempotencyReplay(
  tx: DistributionTransaction,
  contentDigester: ContentDigester,
  input: {
    readonly workspaceId: string;
    readonly idempotencyKey: string;
    readonly actorUserId: string;
    readonly leadId: DistributionLeadSnapshot['leadId'];
    readonly canonicalPayload: string;
    readonly evaluatedAt: Date;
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

  const outcome = buildProposalReplayOutcome(existing.proposal, input.evaluatedAt);
  const inactiveStatus: DistributionReplayedInactiveStatus | null =
    outcome.kind === 'replayed_inactive' ? outcome.inactiveStatus : null;
  const expiredByClock = outcome.kind === 'replayed_inactive' ? outcome.expiredByClock : false;

  await tx.appendAudit({
    workspaceId: input.workspaceId,
    proposalId: existing.proposal.proposalId,
    leadId: existing.proposal.leadId,
    policyId: existing.proposal.policyId,
    policyRevision: existing.proposal.policyRevision,
    eventType: 'PROPOSAL_REPLAYED',
    actorUserId: input.actorUserId,
    idempotencyKey: input.idempotencyKey,
    details: {
      status: existing.proposal.status,
      outcomeKind: outcome.kind,
      ...(inactiveStatus ? { inactiveStatus, expiredByClock } : {}),
    },
  });
  return outcome;
}
