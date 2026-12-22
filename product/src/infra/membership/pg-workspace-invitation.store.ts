import { MembershipError, type AuthRole, type MembershipStore } from '../../ports/auth';
import {
  WorkspaceInvitationError,
  type AcceptWorkspaceInvitationStoreInput,
  type AcceptWorkspaceInvitationStoreResult,
  type CreateWorkspaceInvitationStoreInput,
  type WorkspaceInvitation,
  type WorkspaceInvitationStatus,
  type WorkspaceInvitationStorePort,
} from '../../ports/workspace-invitation';
import type { SqlExecutor } from '../postgres/postgres.service';
import { BASE_ROLES, UUID_PATTERN } from './in-memory-membership.store';
import { PgMembershipStore } from './pg-membership.store';

interface WorkspaceInvitationRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly invitee_email: string;
  readonly display_name: string | null;
  readonly target_role: string;
  readonly status: string;
  readonly invited_by: string;
  readonly expires_at: Date;
  readonly accepted_by_issuer: string | null;
  readonly accepted_by_subject: string | null;
  readonly accepted_user_id: string | null;
  readonly accepted_at: Date | null;
  readonly revoked_by: string | null;
  readonly revoked_at: Date | null;
  readonly created_at: Date;
}

type TransactionalSql = SqlExecutor & { withTransaction?<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> };

const COLUMNS = [
  'id',
  'workspace_id',
  'invitee_email',
  'display_name',
  'target_role',
  'status',
  'invited_by',
  'expires_at',
  'accepted_by_issuer',
  'accepted_by_subject',
  'accepted_user_id',
  'accepted_at',
  'revoked_by',
  'revoked_at',
  'created_at',
].join(', ');

const SHA256_HEX = /^[0-9a-f]{64}$/;
const UNIQUE_VIOLATION = '23505';
const MAX_INVITATION_LIST = 200;
const STATUSES: readonly WorkspaceInvitationStatus[] = ['pending', 'accepted', 'revoked', 'expired'];

function toInvitation(row: WorkspaceInvitationRow): WorkspaceInvitation {
  if (!(BASE_ROLES as readonly string[]).includes(row.target_role)) {
    throw new Error('workspace_invitation row has unsupported target_role');
  }
  if (!(STATUSES as readonly string[]).includes(row.status)) {
    throw new Error('workspace_invitation row has unsupported status');
  }
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    inviteeEmail: row.invitee_email,
    displayName: row.display_name,
    targetRole: row.target_role as AuthRole,
    status: row.status as WorkspaceInvitationStatus,
    invitedBy: row.invited_by,
    expiresAt: row.expires_at,
    acceptedByIssuer: row.accepted_by_issuer,
    acceptedBySubject: row.accepted_by_subject,
    acceptedUserId: row.accepted_user_id,
    acceptedAt: row.accepted_at,
    revokedBy: row.revoked_by,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  });
}

function isUniqueViolation(error: unknown, constraint?: string): boolean {
  if (!error || typeof error !== 'object') return false;
  const pgErr = error as { code?: string; constraint?: string };
  return pgErr.code === UNIQUE_VIOLATION && (constraint === undefined || pgErr.constraint === constraint);
}

/**
 * PostgreSQL WorkspaceInvitationStorePort backed by migration 053 (`workspace_invitation`).
 * Parameterized SQL only; persists ONLY `sha256(inviteToken)` in `token_hash`; atomically
 * provisions `memberships` (via `PgMembershipStore`) and transitions invitation to `accepted`
 * inside a single database transaction.
 */
export class PgWorkspaceInvitationStore implements WorkspaceInvitationStorePort {
  constructor(private readonly db: TransactionalSql) {}

  async create(input: CreateWorkspaceInvitationStoreInput): Promise<WorkspaceInvitation> {
    if (!SHA256_HEX.test(input.tokenHash)) {
      throw new WorkspaceInvitationError('INPUT_INVALID', 400, 'Invalid token hash');
    }
    // Wave J Sec 2: Enforce enterprise registration_policy (`domain_allowlist`) when configured.
    try {
      const policyRes = await this.db.query<{ registration_policy: string; allowed_email_domains: unknown }>(
        `SELECT registration_policy, allowed_email_domains
           FROM workspace_onboarding_checklist
          WHERE workspace_id = $1 LIMIT 1`,
        [input.workspaceId],
      );
      const policy = policyRes.rows[0];
      if (policy && policy.registration_policy === 'domain_allowlist') {
        const allowedDomains = Array.isArray(policy.allowed_email_domains)
          ? policy.allowed_email_domains
              .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
              .map((d) => d.trim().toLowerCase())
          : [];
        const emailDomain = input.inviteeEmail.trim().toLowerCase().split('@')[1] ?? '';
        if (allowedDomains.length === 0 || !allowedDomains.includes(emailDomain)) {
          throw new WorkspaceInvitationError('FORBIDDEN', 403, `Email domain "${emailDomain}" is not permitted by workspace registration policy`);
        }
      }
    } catch (policyErr) {
      if (policyErr instanceof WorkspaceInvitationError) throw policyErr;
      if (!(policyErr && typeof policyErr === 'object' && (policyErr as { code?: string }).code === '42P01')) {
        throw policyErr;
      }
    }
    try {
      return await this.runInTx(async (tx) => {
        await tx.query(
          `UPDATE workspace_invitation
              SET status = 'expired'
            WHERE workspace_id = $1
              AND status = 'pending'
              AND expires_at < $2`,
          [input.workspaceId, input.now],
        );
        const res = await tx.query<WorkspaceInvitationRow>(
          `INSERT INTO workspace_invitation (
             workspace_id, invitee_email, display_name, target_role, token_hash,
             status, invited_by, expires_at, created_at
           )
           VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8)
           RETURNING ${COLUMNS}`,
          [
            input.workspaceId,
            input.inviteeEmail.trim(),
            input.displayName,
            input.targetRole,
            input.tokenHash,
            input.invitedBy,
            input.expiresAt,
            input.now,
          ],
        );
        return toInvitation(res.rows[0]);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'idx_workspace_invitation_pending_email')) {
        throw new WorkspaceInvitationError('INVITATION_ALREADY_PENDING', 409);
      }
      if (isUniqueViolation(error)) {
        throw new WorkspaceInvitationError('CONFLICT', 409);
      }
      throw error;
    }
  }

  async findByTokenHash(tokenHash: string): Promise<WorkspaceInvitation | null> {
    if (!SHA256_HEX.test(tokenHash)) return null;
    const res = await this.db.query<WorkspaceInvitationRow>(
      `SELECT ${COLUMNS} FROM workspace_invitation WHERE token_hash = $1`,
      [tokenHash],
    );
    return res.rows[0] ? toInvitation(res.rows[0]) : null;
  }

  async findById(workspaceId: string, id: string): Promise<WorkspaceInvitation | null> {
    if (!UUID_PATTERN.test(id)) return null;
    const res = await this.db.query<WorkspaceInvitationRow>(
      `SELECT ${COLUMNS} FROM workspace_invitation WHERE id = $1 AND workspace_id = $2`,
      [id, workspaceId],
    );
    return res.rows[0] ? toInvitation(res.rows[0]) : null;
  }

  async markExpired(workspaceId: string, now: Date): Promise<number> {
    const res = await this.db.query(
      `UPDATE workspace_invitation
          SET status = 'expired'
        WHERE workspace_id = $1
          AND status = 'pending'
          AND expires_at < $2`,
      [workspaceId, now],
    );
    return res.rowCount ?? 0;
  }

  async list(
    workspaceId: string,
    options: { readonly status?: WorkspaceInvitationStatus; readonly limit?: number; readonly now?: Date } = {},
  ): Promise<readonly WorkspaceInvitation[]> {
    await this.markExpired(workspaceId, options.now ?? new Date());
    const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? MAX_INVITATION_LIST)), MAX_INVITATION_LIST);
    const res = await this.db.query<WorkspaceInvitationRow>(
      `SELECT ${COLUMNS}
         FROM workspace_invitation
        WHERE workspace_id = $1
          AND ($2::text IS NULL OR status = $2)
        ORDER BY created_at DESC, id ASC
        LIMIT $3`,
      [workspaceId, options.status ?? null, limit],
    );
    return res.rows.map(toInvitation);
  }

  async revoke(input: {
    readonly workspaceId: string;
    readonly id: string;
    readonly revokedBy: string;
    readonly revokedAt: Date;
  }): Promise<WorkspaceInvitation | null> {
    if (!UUID_PATTERN.test(input.id)) return null;
    await this.markExpired(input.workspaceId, input.revokedAt);
    return this.runInTx(async (tx) => {
      const existing = await tx.query<WorkspaceInvitationRow>(
        `SELECT ${COLUMNS}
           FROM workspace_invitation
          WHERE id = $1 AND workspace_id = $2
          FOR UPDATE`,
        [input.id, input.workspaceId],
      );
      const row = existing.rows[0];
      if (!row) return null;
      if (row.status === 'accepted') throw new WorkspaceInvitationError('INVITATION_ALREADY_ACCEPTED', 409);
      if (row.status === 'revoked') throw new WorkspaceInvitationError('INVITATION_REVOKED', 409);
      if (row.status === 'expired') throw new WorkspaceInvitationError('INVITATION_EXPIRED', 410);
      const updated = await tx.query<WorkspaceInvitationRow>(
        `UPDATE workspace_invitation
            SET status = 'revoked', revoked_by = $3, revoked_at = $4
          WHERE id = $1 AND workspace_id = $2 AND status = 'pending'
          RETURNING ${COLUMNS}`,
        [input.id, input.workspaceId, input.revokedBy, input.revokedAt],
      );
      return updated.rows[0] ? toInvitation(updated.rows[0]) : null;
    });
  }

  async acceptWithMembership(
    input: AcceptWorkspaceInvitationStoreInput,
    _membershipStore: MembershipStore,
  ): Promise<AcceptWorkspaceInvitationStoreResult> {
    if (!UUID_PATTERN.test(input.invitationId)) {
      throw new WorkspaceInvitationError('INVITATION_NOT_FOUND', 404);
    }
    try {
      return await this.runInTx(async (tx) => {
        const locked = await tx.query<WorkspaceInvitationRow>(
          `SELECT ${COLUMNS}
             FROM workspace_invitation
            WHERE id = $1 AND workspace_id = $2
            FOR UPDATE`,
          [input.invitationId, input.workspaceId],
        );
        const row = locked.rows[0];
        if (!row) throw new WorkspaceInvitationError('INVITATION_NOT_FOUND', 404);
        if (row.status === 'accepted') throw new WorkspaceInvitationError('INVITATION_ALREADY_ACCEPTED', 409);
        if (row.status === 'revoked') throw new WorkspaceInvitationError('INVITATION_REVOKED', 409);
        if (row.status === 'expired' || row.expires_at.getTime() < input.acceptedAt.getTime()) {
          throw new WorkspaceInvitationError('INVITATION_EXPIRED', 410);
        }

        const actor = UUID_PATTERN.test(input.invitedBy) ? { userId: input.invitedBy } : null;
        const membership = await new PgMembershipStore(tx).grant(
          {
            workspaceId: input.workspaceId,
            issuer: input.issuer,
            subject: input.subject,
            baseRole: input.targetRole,
          },
          actor,
        );

        const updated = await tx.query<WorkspaceInvitationRow>(
          `UPDATE workspace_invitation
              SET status = 'accepted',
                  accepted_by_issuer = $3,
                  accepted_by_subject = $4,
                  accepted_user_id = $5,
                  accepted_at = $6
            WHERE id = $1 AND workspace_id = $2 AND status = 'pending'
            RETURNING ${COLUMNS}`,
          [
            input.invitationId,
            input.workspaceId,
            input.issuer,
            input.subject,
            membership.userId,
            input.acceptedAt,
          ],
        );
        if (!updated.rows[0]) {
          throw new WorkspaceInvitationError('CONFLICT', 409);
        }
        return Object.freeze({ invitation: toInvitation(updated.rows[0]), membership });
      });
    } catch (error) {
      if (error instanceof WorkspaceInvitationError) throw error;
      if (error instanceof MembershipError) {
        if (error.code === 'MEMBERSHIP_EXISTS') throw new WorkspaceInvitationError('MEMBERSHIP_EXISTS', 409);
        if (error.code === 'USER_DISABLED') throw new WorkspaceInvitationError('USER_DISABLED', 409);
        if (error.code === 'CONFLICT') throw new WorkspaceInvitationError('CONFLICT', 409);
        throw new WorkspaceInvitationError('INPUT_INVALID', 400);
      }
      throw error;
    }
  }

  private async runInTx<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    return this.db.withTransaction ? this.db.withTransaction(fn) : fn(this.db);
  }
}
