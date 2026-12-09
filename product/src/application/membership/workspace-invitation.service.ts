import { createHash, randomBytes } from 'node:crypto';
import type {
  AuthContext,
  AuthRole,
  MembershipAdminConfig,
  MembershipStore,
  WorkspaceMembership,
} from '../../ports/auth';
import {
  WorkspaceInvitationError,
  type VerifiedInvitationIdentity,
  type WorkspaceInvitation,
  type WorkspaceInvitationErrorCode,
  type WorkspaceInvitationStatus,
  type WorkspaceInvitationStorePort,
} from '../../ports/workspace-invitation';

const BASE_ROLES: readonly AuthRole[] = ['admin', 'manager', 'sales', 'viewer'];
const INVITATION_STATUSES: readonly WorkspaceInvitationStatus[] = ['pending', 'accepted', 'revoked', 'expired'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WORKSPACE = /^[a-zA-Z0-9:_./-]{1,256}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_HASH = /^[0-9a-f]{64}$/;
const DEFAULT_EXPIRES_IN_HOURS = 72;
const MAX_EXPIRES_IN_HOURS = 168;
const CREATE_ALLOWED_KEYS = new Set(['inviteeEmail', 'displayName', 'targetRole', 'expiresInHours']);

const fail = (code: WorkspaceInvitationErrorCode, status = 400, message?: string): never => {
  throw new WorkspaceInvitationError(code, status, message);
};
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isRole = (v: unknown): v is AuthRole => typeof v === 'string' && (BASE_ROLES as readonly string[]).includes(v);
const isCleanText = (v: unknown, min: number, max: number): v is string =>
  typeof v === 'string' && v.trim().length >= min && v.trim().length <= max && !CONTROL.test(v);

export function hashInviteToken(inviteToken: string): string {
  return createHash('sha256').update(inviteToken, 'utf8').digest('hex');
}

export interface WorkspaceInvitationView {
  readonly id: string;
  readonly workspaceId: string;
  readonly inviteeEmail: string;
  readonly displayName: string | null;
  readonly targetRole: AuthRole;
  readonly status: WorkspaceInvitationStatus;
  readonly invitedBy: string;
  readonly expiresAt: string;
  readonly acceptedByIssuer: string | null;
  readonly acceptedBySubject: string | null;
  readonly acceptedUserId: string | null;
  readonly acceptedAt: string | null;
  readonly revokedBy: string | null;
  readonly revokedAt: string | null;
  readonly createdAt: string;
}

export interface AcceptedMembershipView {
  readonly id: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly baseRole: AuthRole;
  readonly status: WorkspaceMembership['status'];
  readonly createdAt: string;
  readonly revokedAt: string | null;
}

export interface CreateInvitationResult {
  readonly invitation: WorkspaceInvitationView;
  readonly inviteToken: string;
}

export interface AcceptInvitationResult {
  readonly invitation: WorkspaceInvitationView;
  readonly membership: AcceptedMembershipView;
}

function toInvitationView(inv: WorkspaceInvitation): WorkspaceInvitationView {
  return Object.freeze({
    id: inv.id,
    workspaceId: inv.workspaceId,
    inviteeEmail: inv.inviteeEmail,
    displayName: inv.displayName,
    targetRole: inv.targetRole,
    status: inv.status,
    invitedBy: inv.invitedBy,
    expiresAt: inv.expiresAt.toISOString(),
    acceptedByIssuer: inv.acceptedByIssuer,
    acceptedBySubject: inv.acceptedBySubject,
    acceptedUserId: inv.acceptedUserId,
    acceptedAt: inv.acceptedAt ? inv.acceptedAt.toISOString() : null,
    revokedBy: inv.revokedBy,
    revokedAt: inv.revokedAt ? inv.revokedAt.toISOString() : null,
    createdAt: inv.createdAt.toISOString(),
  });
}

function toMembershipView(m: WorkspaceMembership): AcceptedMembershipView {
  return Object.freeze({
    id: m.id,
    workspaceId: m.workspaceId,
    userId: m.userId,
    baseRole: m.baseRole,
    status: m.status,
    createdAt: m.createdAt.toISOString(),
    revokedAt: m.revokedAt ? m.revokedAt.toISOString() : null,
  });
}

/**
 * Real Employee Invitation & Verified IdP Provisioning Service (GR02-F05 / §10 / ADR-006).
 *
 * - Never derives OIDC `sub` from email.
 * - Stores ONLY `sha256(inviteToken)` in persistence; returns opaque single-use token once.
 * - Membership is provisioned ONLY when an authenticated, cryptographically verified OIDC
 *   identity `(issuer, subject)` accepts a valid, non-expired, non-revoked invitation.
 */
export class WorkspaceInvitationService {
  constructor(
    private readonly invitationStore: WorkspaceInvitationStorePort,
    private readonly membershipStore: MembershipStore,
    private readonly config: MembershipAdminConfig | null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createInvitation(ctx: AuthContext | null, body: unknown): Promise<CreateInvitationResult> {
    const actor = this.requireInviter(ctx);
    if (!isObject(body)) return fail('INPUT_INVALID');
    if ('workspaceId' in body) return fail('WORKSPACE_FROM_CONTEXT');
    for (const key of Object.keys(body)) {
      if (!CREATE_ALLOWED_KEYS.has(key)) return fail('INPUT_INVALID');
    }

    if (!isCleanText(body.inviteeEmail, 3, 320)) return fail('INPUT_INVALID');
    const inviteeEmail = body.inviteeEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(inviteeEmail)) return fail('INPUT_INVALID');

    let displayName: string | null = null;
    if (body.displayName !== undefined && body.displayName !== null && body.displayName !== '') {
      if (!isCleanText(body.displayName, 1, 160)) return fail('INPUT_INVALID');
      displayName = body.displayName.trim();
    }

    if (!isRole(body.targetRole)) return fail('INPUT_INVALID');
    const targetRole = body.targetRole;
    if (targetRole === 'admin' && actor.role !== 'admin') {
      return fail('FORBIDDEN', 403, 'Only workspace admins can invite admin users');
    }

    let expiresInHours = DEFAULT_EXPIRES_IN_HOURS;
    if (body.expiresInHours !== undefined) {
      if (
        typeof body.expiresInHours !== 'number' ||
        !Number.isInteger(body.expiresInHours) ||
        body.expiresInHours < 1 ||
        body.expiresInHours > MAX_EXPIRES_IN_HOURS
      ) {
        return fail('INPUT_INVALID');
      }
      expiresInHours = body.expiresInHours;
    }

    const current = this.now();
    const expiresAt = new Date(current.getTime() + expiresInHours * 3_600_000);
    const inviteToken = randomBytes(32).toString('base64url');
    const tokenHash = hashInviteToken(inviteToken);

    const created = await this.invitationStore.create({
      workspaceId: actor.workspaceId,
      inviteeEmail,
      displayName,
      targetRole,
      tokenHash,
      invitedBy: actor.userId,
      expiresAt,
      now: current,
    });
    return Object.freeze({ invitation: toInvitationView(created), inviteToken });
  }

  async listInvitations(ctx: AuthContext | null, query: unknown): Promise<readonly WorkspaceInvitationView[]> {
    const actor = this.requireInviter(ctx);
    const q = isObject(query) ? query : {};
    if (Object.keys(q).some((k) => k !== 'status')) return fail('INPUT_INVALID');
    const status = q.status;
    if (status !== undefined && !(INVITATION_STATUSES as readonly unknown[]).includes(status)) {
      return fail('INPUT_INVALID');
    }
    const items = await this.invitationStore.list(actor.workspaceId, {
      status: status as WorkspaceInvitationStatus | undefined,
      now: this.now(),
    });
    return items.map(toInvitationView);
  }

  async revokeInvitation(ctx: AuthContext | null, id: unknown, body?: unknown): Promise<WorkspaceInvitationView> {
    const actor = this.requireInviter(ctx);
    if (body !== undefined && body !== null && !(isObject(body) && Object.keys(body).length === 0)) {
      return fail('EMPTY_BODY_REQUIRED');
    }
    if (typeof id !== 'string' || !UUID.test(id)) return fail('INPUT_INVALID');
    const revoked = await this.invitationStore.revoke({
      workspaceId: actor.workspaceId,
      id,
      revokedBy: actor.userId,
      revokedAt: this.now(),
    });
    if (!revoked) return fail('INVITATION_NOT_FOUND', 404);
    return toInvitationView(revoked);
  }

  async acceptInvitation(
    verifiedIdentity: VerifiedInvitationIdentity | null,
    body: unknown,
    pendingTokenHash?: string,
  ): Promise<AcceptInvitationResult> {
    if (this.config === null) return fail('INVITATION_API_DISABLED', 404);
    if (!verifiedIdentity) return fail('UNAUTHORIZED', 401);
    if (!isCleanText(verifiedIdentity.issuer, 1, 2048) || !isCleanText(verifiedIdentity.subject, 1, 255)) {
      return fail('UNAUTHORIZED', 401);
    }

    if (!isObject(body)) return fail('INPUT_INVALID');
    if ('workspaceId' in body) return fail('WORKSPACE_FROM_CONTEXT');
    const keys = Object.keys(body);
    let tokenHash: string;
    if (keys.length === 0 && pendingTokenHash && TOKEN_HASH.test(pendingTokenHash)) {
      tokenHash = pendingTokenHash;
    } else {
      if (keys.length !== 1 || keys[0] !== 'inviteToken' || !isCleanText(body.inviteToken, 16, 512)) return fail('INPUT_INVALID');
      tokenHash = hashInviteToken(body.inviteToken.trim());
    }
    const invitation = await this.invitationStore.findByTokenHash(tokenHash);
    if (!invitation) return fail('INVITATION_NOT_FOUND', 404);

    if (invitation.status === 'accepted') return fail('INVITATION_ALREADY_ACCEPTED', 409);
    if (invitation.status === 'revoked') return fail('INVITATION_REVOKED', 409);
    if (invitation.status === 'expired') return fail('INVITATION_EXPIRED', 410);

    const current = this.now();
    if (current.getTime() > invitation.expiresAt.getTime()) {
      await this.invitationStore.markExpired(invitation.workspaceId, current);
      return fail('INVITATION_EXPIRED', 410);
    }

    if (!this.config.issuers.includes(verifiedIdentity.issuer)) {
      return fail('ISSUER_NOT_ACCEPTED', 403);
    }

    if (verifiedIdentity.emailVerified !== true || !isCleanText(verifiedIdentity.email, 3, 320)) {
      return fail('EMAIL_NOT_VERIFIED', 403);
    }
    if (verifiedIdentity.email.trim().toLowerCase() !== invitation.inviteeEmail.trim().toLowerCase()) {
      return fail('INVITATION_IDENTITY_MISMATCH', 403);
    }

    const accepted = await this.invitationStore.acceptWithMembership(
      {
        invitationId: invitation.id,
        workspaceId: invitation.workspaceId,
        issuer: verifiedIdentity.issuer,
        subject: verifiedIdentity.subject,
        targetRole: invitation.targetRole,
        invitedBy: invitation.invitedBy,
        acceptedAt: current,
      },
      this.membershipStore,
    );
    return Object.freeze({
      invitation: toInvitationView(accepted.invitation),
      membership: toMembershipView(accepted.membership),
    });
  }

  private requireInviter(ctx: AuthContext | null): AuthContext {
    if (this.config === null) return fail('INVITATION_API_DISABLED', 404);
    if (!ctx || typeof ctx.workspaceId !== 'string' || !WORKSPACE.test(ctx.workspaceId) || typeof ctx.userId !== 'string') {
      return fail('UNAUTHORIZED', 401);
    }
    if (ctx.isDemo || (ctx.role !== 'admin' && ctx.role !== 'manager')) {
      return fail('FORBIDDEN', 403);
    }
    if (!UUID.test(ctx.userId)) return fail('INTERNAL_PRINCIPAL_REQUIRED', 403);
    return ctx;
  }
}
