/**
 * ADR-012 (Resolves ID-1) — Identity Association Policy, Six-Entity Separation,
 * Duplicate-Contact Candidate Review, and Append-Only Reversible Unlink/Undo.
 *
 * Pure framework-independent domain module (zero Nest/Fastify/pg imports).
 */

export const ADR012_ENTITY_PRIMITIVES = [
  'customer',
  'contact_point',
  'external_identity',
  'organization',
  'lead',
  'deal',
] as const;

export type Adr012EntityPrimitive = (typeof ADR012_ENTITY_PRIMITIVES)[number];

export const ORGANIZATION_KINDS = [
  'school',
  'corporate_sponsor',
  'household',
  'partner',
  'other',
] as const;

export type OrganizationKind = (typeof ORGANIZATION_KINDS)[number];

export const ORGANIZATION_RELATIONSHIP_ROLES = [
  'employee',
  'guardian',
  'student',
  'sponsor',
  'member',
] as const;

export type OrganizationRelationshipRole = (typeof ORGANIZATION_RELATIONSHIP_ROLES)[number];

export const IDENTITY_EVIDENCE_TIERS = ['known', 'inferred', 'unknown'] as const;
export type IdentityEvidenceTier = (typeof IDENTITY_EVIDENCE_TIERS)[number];

export const IDENTITY_LINK_TYPES = [
  'customer_same_person_alias',
  'lead_reassociated_to_customer',
  'contact_point_shared_attachment',
  'external_identity_bound',
  'customer_household_guardian_link',
] as const;

export type IdentityLinkType = (typeof IDENTITY_LINK_TYPES)[number];

export const IDENTITY_DISMISS_REASONS = [
  'SHARED_GUARDIAN_PHONE',
  'DIFFERENT_PERSON',
  'SEPARATE_EPISODE',
  'OTHER',
] as const;

export type IdentityDismissReasonCode = (typeof IDENTITY_DISMISS_REASONS)[number];

export type IdentityActorRole = 'admin' | 'manager' | 'sales' | 'viewer' | 'ai';

export type IdentityAssociationErrorCode =
  | 'AI_MUTATION_FORBIDDEN'
  | 'UNAUTHORIZED_ACTOR'
  | 'CROSS_WORKSPACE_DENIED'
  | 'AUTO_MERGE_FORBIDDEN'
  | 'INVALID_LINK_TYPE'
  | 'EVIDENCE_REQUIRED'
  | 'REASON_REQUIRED'
  | 'INVALID_DISMISS_REASON'
  | 'ALREADY_UNLINKED';

export class IdentityAssociationError extends Error {
  constructor(
    readonly code: IdentityAssociationErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'IdentityAssociationError';
  }
}

export const IDENTITY_LINK_REVERSED_ALERT = 'IDENTITY_LINK_REVERSED_REVIEW' as const;

export const IDENTITY_DUPLICATE_SCORE_SEMANTICS =
  'heuristic_signal_tier_not_measured_probability' as const;

/**
 * Explicit governance defaults for duplicate-contact candidate observation (ADR-012 / §11).
 * `signalStrengthScore` is a heuristic signal tier — NEVER a calibrated or measured match probability.
 */
export const IDENTITY_DUPLICATE_POLICY_DEFAULTS = Object.freeze({
  windowDays: 7,
  signalStrengthScore: 0.9,
  scoreSemantics: IDENTITY_DUPLICATE_SCORE_SEMANTICS,
});

const LINK_AUTHORIZED_ROLES: ReadonlySet<IdentityActorRole> = new Set(['admin', 'manager']);

function nonEmpty(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanRefs(refs?: readonly string[]): readonly string[] {
  if (!refs) return [];
  return refs.map((r) => r.trim()).filter((r) => r.length > 0);
}

/**
 * ADR-012 Part B hard rule: no confidence threshold — including 1.0 —
 * authorizes automatic Customer/Lead/Deal collapse or automatic ownership transfer.
 */
export function assertZeroAutoMerge(input: {
  readonly autoMergeRequested?: boolean;
  readonly confidence?: number;
}): { readonly autoMergePermitted: false } {
  if (input.autoMergeRequested) {
    throw new IdentityAssociationError(
      'AUTO_MERGE_FORBIDDEN',
      400,
      'Automatic entity merge is strictly prohibited regardless of confidence (I-06, ADR-012).',
    );
  }
  return { autoMergePermitted: false };
}

export function assertIdentityGovernanceAuthority(
  actorRole: IdentityActorRole,
  action: 'link' | 'unlink' | 'dismiss',
): void {
  if (actorRole === 'ai') {
    throw new IdentityAssociationError(
      'AI_MUTATION_FORBIDDEN',
      403,
      `AI actors cannot execute identity ${action}; AI may only emit draft observations (I-03, ADR-012).`,
    );
  }
  if (!LINK_AUTHORIZED_ROLES.has(actorRole)) {
    throw new IdentityAssociationError(
      'UNAUTHORIZED_ACTOR',
      403,
      `Identity ${action} requires admin or manager authority (ADR-006, ADR-012).`,
    );
  }
}

export interface ValidateIdentityLinkInput {
  readonly actorWorkspaceId: string;
  readonly sourceWorkspaceId: string;
  readonly targetWorkspaceId: string;
  readonly actorRole: IdentityActorRole;
  readonly linkType: string;
  readonly sourceEntityRef: string;
  readonly targetEntityRef: string;
  readonly evidenceRefs?: readonly string[];
  readonly reason?: string | null;
  readonly autoMergeRequested?: boolean;
}

export interface ValidatedIdentityLinkCommand {
  readonly workspaceId: string;
  readonly linkType: IdentityLinkType;
  readonly sourceEntityRef: string;
  readonly targetEntityRef: string;
  readonly evidenceTier: 'known';
  readonly evidenceRefs: readonly string[];
  readonly reason: string;
  readonly autoMerged: false;
}

export function validateManualIdentityLink(
  input: ValidateIdentityLinkInput,
): ValidatedIdentityLinkCommand {
  assertZeroAutoMerge({ autoMergeRequested: input.autoMergeRequested });
  assertIdentityGovernanceAuthority(input.actorRole, 'link');

  if (
    input.sourceWorkspaceId !== input.actorWorkspaceId ||
    input.targetWorkspaceId !== input.actorWorkspaceId
  ) {
    throw new IdentityAssociationError(
      'CROSS_WORKSPACE_DENIED',
      403,
      'Cross-workspace identity association is forbidden (I-09, ADR-012).',
    );
  }

  if (!(IDENTITY_LINK_TYPES as readonly string[]).includes(input.linkType)) {
    throw new IdentityAssociationError(
      'INVALID_LINK_TYPE',
      400,
      `Unsupported linkType '${input.linkType}' (ADR-012 Part D).`,
    );
  }

  const evidenceRefs = cleanRefs(input.evidenceRefs);
  if (evidenceRefs.length === 0) {
    throw new IdentityAssociationError(
      'EVIDENCE_REQUIRED',
      400,
      'Manual identity linking requires >= 1 immutable evidenceRef (ADR-012).',
    );
  }

  const reason = nonEmpty(input.reason);
  if (!reason) {
    throw new IdentityAssociationError(
      'REASON_REQUIRED',
      400,
      'Manual identity linking requires a non-empty reason (ADR-012).',
    );
  }

  const sourceEntityRef = nonEmpty(input.sourceEntityRef);
  const targetEntityRef = nonEmpty(input.targetEntityRef);
  if (!sourceEntityRef || !targetEntityRef || sourceEntityRef === targetEntityRef) {
    throw new IdentityAssociationError(
      'INVALID_LINK_TYPE',
      400,
      'Distinct non-empty sourceEntityRef and targetEntityRef are required.',
    );
  }

  return Object.freeze({
    workspaceId: input.actorWorkspaceId,
    linkType: input.linkType as IdentityLinkType,
    sourceEntityRef,
    targetEntityRef,
    evidenceTier: 'known',
    evidenceRefs: Object.freeze(evidenceRefs),
    reason,
    autoMerged: false,
  });
}

export interface ValidateIdentityUnlinkInput {
  readonly actorWorkspaceId: string;
  readonly linkWorkspaceId: string;
  readonly actorRole: IdentityActorRole;
  readonly currentStatus: 'active' | 'unlinked';
  readonly reason?: string | null;
  readonly evidenceRef?: string | null;
  readonly hasDownstreamReference: boolean;
}

export interface ValidatedIdentityUnlinkCommand {
  readonly reason: string;
  readonly evidenceRef: string | null;
  readonly emittedAlertCode: typeof IDENTITY_LINK_REVERSED_ALERT | null;
  readonly physicalDeletionPerformed: false;
}

export function validateIdentityUnlink(
  input: ValidateIdentityUnlinkInput,
): ValidatedIdentityUnlinkCommand {
  assertIdentityGovernanceAuthority(input.actorRole, 'unlink');

  if (input.linkWorkspaceId !== input.actorWorkspaceId) {
    throw new IdentityAssociationError(
      'CROSS_WORKSPACE_DENIED',
      403,
      'Cross-workspace identity unlink is forbidden (I-09, ADR-012).',
    );
  }

  if (input.currentStatus === 'unlinked') {
    throw new IdentityAssociationError(
      'ALREADY_UNLINKED',
      409,
      'Identity link is already unlinked; history remains append-only (I-05).',
    );
  }

  const reason = nonEmpty(input.reason);
  if (!reason) {
    throw new IdentityAssociationError(
      'REASON_REQUIRED',
      400,
      'Unlink / Undo requires a non-empty reason (I-05, ADR-012).',
    );
  }

  return Object.freeze({
    reason,
    evidenceRef: nonEmpty(input.evidenceRef),
    emittedAlertCode: input.hasDownstreamReference ? IDENTITY_LINK_REVERSED_ALERT : null,
    physicalDeletionPerformed: false,
  });
}

export function validateCandidateDismiss(input: {
  readonly actorRole: IdentityActorRole;
  readonly dismissReasonCode: string;
}): IdentityDismissReasonCode {
  assertIdentityGovernanceAuthority(input.actorRole, 'dismiss');
  if (!(IDENTITY_DISMISS_REASONS as readonly string[]).includes(input.dismissReasonCode)) {
    throw new IdentityAssociationError(
      'INVALID_DISMISS_REASON',
      400,
      `Unsupported dismissReasonCode '${input.dismissReasonCode}' (ADR-012).`,
    );
  }
  return input.dismissReasonCode as IdentityDismissReasonCode;
}
