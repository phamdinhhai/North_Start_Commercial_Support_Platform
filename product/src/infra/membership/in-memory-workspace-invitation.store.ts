import { randomUUID } from 'node:crypto';
import { MembershipError, type MembershipStore } from '../../ports/auth';
import {
  WorkspaceInvitationError,
  type AcceptWorkspaceInvitationStoreInput,
  type AcceptWorkspaceInvitationStoreResult,
  type CreateWorkspaceInvitationStoreInput,
  type WorkspaceInvitation,
  type WorkspaceInvitationStatus,
  type WorkspaceInvitationStorePort,
} from '../../ports/workspace-invitation';
import { UUID_PATTERN } from './in-memory-membership.store';

const SHA256_HEX = /^[0-9a-f]{64}$/;
const MAX_INVITATION_LIST = 200;

interface StoredInvitation {
  readonly tokenHash: string;
  invitation: WorkspaceInvitation;
}

/**
 * In-memory WorkspaceInvitationStorePort for unit tests and DB-less runs.
 * Mirrors migration 053 (`workspace_invitation`): stores ONLY `tokenHash` (sha256 hex),
 * enforces unique active pending `(workspaceId, lower(inviteeEmail))`, auto-expires stale pending
 * records, and binds accepted invitations to real memberships provisioned via MembershipStore.
 */
export class InMemoryWorkspaceInvitationStore implements WorkspaceInvitationStorePort {
  private readonly byId = new Map<string, StoredInvitation>();
  private readonly byTokenHash = new Map<string, StoredInvitation>();

  async create(input: CreateWorkspaceInvitationStoreInput): Promise<WorkspaceInvitation> {
    if (!SHA256_HEX.test(input.tokenHash)) {
      throw new WorkspaceInvitationError('INPUT_INVALID', 400, 'Invalid token hash');
    }
    await this.markExpired(input.workspaceId, input.now);
    const normalizedEmail = input.inviteeEmail.trim().toLowerCase();
    for (const entry of this.byId.values()) {
      const inv = entry.invitation;
      if (
        inv.workspaceId === input.workspaceId &&
        inv.status === 'pending' &&
        inv.inviteeEmail.trim().toLowerCase() === normalizedEmail
      ) {
        throw new WorkspaceInvitationError('INVITATION_ALREADY_PENDING', 409);
      }
    }
    if (this.byTokenHash.has(input.tokenHash)) {
      throw new WorkspaceInvitationError('CONFLICT', 409);
    }

    const invitation: WorkspaceInvitation = Object.freeze({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      inviteeEmail: input.inviteeEmail.trim(),
      displayName: input.displayName,
      targetRole: input.targetRole,
      status: 'pending',
      invitedBy: input.invitedBy,
      expiresAt: new Date(input.expiresAt.getTime()),
      acceptedByIssuer: null,
      acceptedBySubject: null,
      acceptedUserId: null,
      acceptedAt: null,
      revokedBy: null,
      revokedAt: null,
      createdAt: new Date(input.now.getTime()),
    });
    const stored: StoredInvitation = { tokenHash: input.tokenHash, invitation };
    this.byId.set(invitation.id, stored);
    this.byTokenHash.set(input.tokenHash, stored);
    return invitation;
  }

  async findByTokenHash(tokenHash: string): Promise<WorkspaceInvitation | null> {
    if (!SHA256_HEX.test(tokenHash)) return null;
    return this.byTokenHash.get(tokenHash)?.invitation ?? null;
  }

  async findById(workspaceId: string, id: string): Promise<WorkspaceInvitation | null> {
    const entry = this.byId.get(id);
    if (!entry || entry.invitation.workspaceId !== workspaceId) return null;
    return entry.invitation;
  }

  async markExpired(workspaceId: string, now: Date): Promise<number> {
    const nowMs = now.getTime();
    let count = 0;
    for (const entry of this.byId.values()) {
      const inv = entry.invitation;
      if (inv.workspaceId === workspaceId && inv.status === 'pending' && inv.expiresAt.getTime() < nowMs) {
        entry.invitation = Object.freeze({ ...inv, status: 'expired' });
        count += 1;
      }
    }
    return count;
  }

  async list(
    workspaceId: string,
    options: { readonly status?: WorkspaceInvitationStatus; readonly limit?: number; readonly now?: Date } = {},
  ): Promise<readonly WorkspaceInvitation[]> {
    await this.markExpired(workspaceId, options.now ?? new Date());
    const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? MAX_INVITATION_LIST)), MAX_INVITATION_LIST);
    return [...this.byId.values()]
      .map((e) => e.invitation)
      .filter((inv) => inv.workspaceId === workspaceId && (!options.status || inv.status === options.status))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  async revoke(input: {
    readonly workspaceId: string;
    readonly id: string;
    readonly revokedBy: string;
    readonly revokedAt: Date;
  }): Promise<WorkspaceInvitation | null> {
    await this.markExpired(input.workspaceId, input.revokedAt);
    const entry = this.byId.get(input.id);
    if (!entry || entry.invitation.workspaceId !== input.workspaceId) return null;
    const inv = entry.invitation;
    if (inv.status === 'accepted') throw new WorkspaceInvitationError('INVITATION_ALREADY_ACCEPTED', 409);
    if (inv.status === 'revoked') throw new WorkspaceInvitationError('INVITATION_REVOKED', 409);
    if (inv.status === 'expired') throw new WorkspaceInvitationError('INVITATION_EXPIRED', 410);
    entry.invitation = Object.freeze({
      ...inv,
      status: 'revoked',
      revokedBy: input.revokedBy,
      revokedAt: new Date(input.revokedAt.getTime()),
    });
    return entry.invitation;
  }

  async acceptWithMembership(
    input: AcceptWorkspaceInvitationStoreInput,
    membershipStore: MembershipStore,
  ): Promise<AcceptWorkspaceInvitationStoreResult> {
    const entry = this.byId.get(input.invitationId);
    if (!entry || entry.invitation.workspaceId !== input.workspaceId) {
      throw new WorkspaceInvitationError('INVITATION_NOT_FOUND', 404);
    }
    const inv = entry.invitation;
    if (inv.status === 'accepted') throw new WorkspaceInvitationError('INVITATION_ALREADY_ACCEPTED', 409);
    if (inv.status === 'revoked') throw new WorkspaceInvitationError('INVITATION_REVOKED', 409);
    if (inv.status === 'expired' || inv.expiresAt.getTime() < input.acceptedAt.getTime()) {
      if (inv.status === 'pending') {
        entry.invitation = Object.freeze({ ...inv, status: 'expired' });
      }
      throw new WorkspaceInvitationError('INVITATION_EXPIRED', 410);
    }

    const actor = UUID_PATTERN.test(input.invitedBy) ? { userId: input.invitedBy } : null;
    let membership;
    try {
      membership = await membershipStore.grant(
        {
          workspaceId: input.workspaceId,
          issuer: input.issuer,
          subject: input.subject,
          baseRole: input.targetRole,
        },
        actor,
      );
    } catch (error) {
      if (error instanceof MembershipError) {
        if (error.code === 'MEMBERSHIP_EXISTS') throw new WorkspaceInvitationError('MEMBERSHIP_EXISTS', 409);
        if (error.code === 'USER_DISABLED') throw new WorkspaceInvitationError('USER_DISABLED', 409);
        if (error.code === 'CONFLICT') throw new WorkspaceInvitationError('CONFLICT', 409);
        throw new WorkspaceInvitationError('INPUT_INVALID', 400);
      }
      throw error;
    }

    entry.invitation = Object.freeze({
      ...inv,
      status: 'accepted',
      acceptedByIssuer: input.issuer,
      acceptedBySubject: input.subject,
      acceptedUserId: membership.userId,
      acceptedAt: new Date(input.acceptedAt.getTime()),
    });
    return Object.freeze({ invitation: entry.invitation, membership });
  }
}
