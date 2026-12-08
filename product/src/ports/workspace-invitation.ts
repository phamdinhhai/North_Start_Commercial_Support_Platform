import type { AuthRole, MembershipStore, WorkspaceMembership } from './auth';

/**
 * Port for real workspace employee invitations bound to verified OIDC IdP identities
 * (Wave 8 Batch 3 / GR02-F05 / §10 / ADR-006).
 *
 * Security invariants:
 * - Only sha256(inviteToken) (64 lowercase hex chars) is persisted — NEVER plaintext tokens.
 * - OIDC `sub` is NEVER derived from email; membership is provisioned ONLY upon acceptance
 *   by a cryptographically verified OIDC identity `(issuer, subject)`.
 * - Architecture rule: ports may import ONLY `domain/*` and sibling `ports/*`.
 */

export type WorkspaceInvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface WorkspaceInvitation {
  readonly id: string;
  readonly workspaceId: string;
  readonly inviteeEmail: string;
  readonly displayName: string | null;
  readonly targetRole: AuthRole;
  readonly status: WorkspaceInvitationStatus;
  readonly invitedBy: string;
  readonly expiresAt: Date;
  readonly acceptedByIssuer: string | null;
  readonly acceptedBySubject: string | null;
  readonly acceptedUserId: string | null;
  readonly acceptedAt: Date | null;
  readonly revokedBy: string | null;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
}

export interface VerifiedInvitationIdentity {
  readonly issuer: string;
  readonly subject: string;
  readonly email?: string | null;
  readonly emailVerified?: boolean | null;
}

export interface VerifiedIdentityResolver {
  resolveVerifiedIdentity(
    headers: Record<string, string | string[] | undefined>,
  ): Promise<VerifiedInvitationIdentity | null>;
}

export interface CreateWorkspaceInvitationStoreInput {
  readonly workspaceId: string;
  readonly inviteeEmail: string;
  readonly displayName: string | null;
  readonly targetRole: AuthRole;
  readonly tokenHash: string;
  readonly invitedBy: string;
  readonly expiresAt: Date;
  readonly now: Date;
}

export interface AcceptWorkspaceInvitationStoreInput {
  readonly invitationId: string;
  readonly workspaceId: string;
  readonly issuer: string;
  readonly subject: string;
  readonly targetRole: AuthRole;
  readonly invitedBy: string;
  readonly acceptedAt: Date;
}

export interface AcceptWorkspaceInvitationStoreResult {
  readonly invitation: WorkspaceInvitation;
  readonly membership: WorkspaceMembership;
}

export type WorkspaceInvitationErrorCode =
  | 'INVITATION_API_DISABLED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INTERNAL_PRINCIPAL_REQUIRED'
  | 'INPUT_INVALID'
  | 'WORKSPACE_FROM_CONTEXT'
  | 'EMPTY_BODY_REQUIRED'
  | 'INVITATION_ALREADY_PENDING'
  | 'INVITATION_NOT_FOUND'
  | 'INVITATION_ALREADY_ACCEPTED'
  | 'INVITATION_REVOKED'
  | 'INVITATION_EXPIRED'
  | 'ISSUER_NOT_ACCEPTED'
  | 'EMAIL_NOT_VERIFIED'
  | 'INVITATION_IDENTITY_MISMATCH'
  | 'MEMBERSHIP_EXISTS'
  | 'USER_DISABLED'
  | 'CONFLICT';

export class WorkspaceInvitationError extends Error {
  constructor(
    readonly code: WorkspaceInvitationErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'WorkspaceInvitationError';
  }
}

export interface WorkspaceInvitationStorePort {
  create(input: CreateWorkspaceInvitationStoreInput): Promise<WorkspaceInvitation>;
  findByTokenHash(tokenHash: string): Promise<WorkspaceInvitation | null>;
  findById(workspaceId: string, id: string): Promise<WorkspaceInvitation | null>;
  list(
    workspaceId: string,
    options?: { readonly status?: WorkspaceInvitationStatus; readonly limit?: number; readonly now?: Date },
  ): Promise<readonly WorkspaceInvitation[]>;
  markExpired(workspaceId: string, now: Date): Promise<number>;
  revoke(input: {
    readonly workspaceId: string;
    readonly id: string;
    readonly revokedBy: string;
    readonly revokedAt: Date;
  }): Promise<WorkspaceInvitation | null>;
  acceptWithMembership(
    input: AcceptWorkspaceInvitationStoreInput,
    membershipStore: MembershipStore,
  ): Promise<AcceptWorkspaceInvitationStoreResult>;
}

export const WORKSPACE_INVITATION_STORE = Symbol('WORKSPACE_INVITATION_STORE');
export const VERIFIED_IDENTITY_RESOLVER = Symbol('VERIFIED_IDENTITY_RESOLVER');
