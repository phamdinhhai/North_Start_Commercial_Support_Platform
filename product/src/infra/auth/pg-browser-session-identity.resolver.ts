import type { AuthContext, MembershipStore } from '../../ports/auth';
import {
  sanitizeSessionLabel,
  type BrowserSessionIdentity,
  type BrowserSessionIdentityResolver,
} from '../../ports/browser-session';
import type { SqlExecutor } from '../postgres/postgres.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AuthorizedSessionIdentityRow {
  readonly workspace_name: string | null;
  readonly invitation_display_name: string | null;
  readonly identity_subject: string | null;
}

/**
 * Resolves optional `displayName` and `workspaceName` strictly from the caller's authorized
 * active membership, workspace record, workspace profile, and workspace-scoped accepted invitation.
 * Never reads cross-workspace rows, other external identity links, or email columns.
 */
export class PgBrowserSessionIdentityResolver implements BrowserSessionIdentityResolver {
  constructor(private readonly db: SqlExecutor) {}

  async resolve(context: AuthContext): Promise<BrowserSessionIdentity | null> {
    if (!context || context.isDemo || !context.workspaceId || !UUID_RE.test(context.userId)) {
      return null;
    }
    const result = await this.db.query<AuthorizedSessionIdentityRow>(
      `SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(w.name), '')) AS workspace_name,
              inv.display_name AS invitation_display_name,
              i.subject AS identity_subject
         FROM memberships m
         JOIN platform_user u
           ON u.id = m.user_id AND u.status = 'active'
         JOIN workspace w
           ON w.id = m.workspace_id
         LEFT JOIN crm_workspace_profile p
           ON p.workspace_id = w.id
         LEFT JOIN external_identity i
           ON i.id = m.identity_id AND i.user_id = m.user_id
         LEFT JOIN LATERAL (
           SELECT wi.display_name
             FROM workspace_invitation wi
            WHERE wi.workspace_id = m.workspace_id
              AND wi.status = 'accepted'
              AND wi.accepted_user_id = m.user_id
              AND wi.display_name IS NOT NULL
              AND btrim(wi.display_name) <> ''
            ORDER BY wi.accepted_at DESC NULLS LAST, wi.created_at DESC
            LIMIT 1
         ) inv ON TRUE
        WHERE m.workspace_id = $1
          AND m.user_id = $2::uuid
          AND m.status = 'active'
          AND m.revoked_at IS NULL
        LIMIT 1`,
      [context.workspaceId, context.userId],
    );
    const row = result.rows[0];
    if (!row) return null;

    const displayName =
      sanitizeSessionLabel(row.invitation_display_name) ??
      sanitizeSessionLabel(row.identity_subject, { rejectUuid: true });
    const workspaceName = sanitizeSessionLabel(row.workspace_name);
    if (!displayName && !workspaceName) return null;
    return Object.freeze({
      ...(displayName ? { displayName } : {}),
      ...(workspaceName ? { workspaceName } : {}),
    });
  }
}

/**
 * In-memory authorized session identity resolver for DB-less/test OIDC runs.
 * Scoped strictly to active memberships in `context.workspaceId`.
 */
export class InMemoryBrowserSessionIdentityResolver implements BrowserSessionIdentityResolver {
  constructor(private readonly memberships: MembershipStore) {}

  async resolve(context: AuthContext): Promise<BrowserSessionIdentity | null> {
    if (!context || context.isDemo || !context.workspaceId || !context.userId) return null;
    const members = await this.memberships.list(context.workspaceId, { status: 'active' });
    const match = members.find((m) => m.userId === context.userId && m.workspaceId === context.workspaceId);
    if (!match) return null;
    const displayName = sanitizeSessionLabel(match.identity.subject, { rejectUuid: true });
    return displayName ? Object.freeze({ displayName }) : null;
  }
}
