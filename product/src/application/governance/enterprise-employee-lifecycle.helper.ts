/**
 * Wave J Sec 2 & Sec 3 — Job Position CRUD, Reporting-Line Cycle Guard & Employee Suspension/Reactivation.
 * Keeps `EnterpriseOrgAndOnboardingService` cleanly below 500 lines.
 */
import type { AuthContext } from '../../ports/auth';
import type { EnterpriseSqlDb } from '../../ports/enterprise-governance';
import { getPermissionBundleSpec } from '../../domain/governance/enterprise-permission-bundles';
import {
  cleanRequiredStr,
  EnterpriseGovernanceError,
  isPlainObj,
  requireEnterpriseAuth,
} from './enterprise-org-and-onboarding.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function assertNoReportingCycle(
  db: EnterpriseSqlDb,
  workspaceId: string,
  employeeUserId: string,
  candidateManagerId: string,
): Promise<void> {
  if (candidateManagerId === employeeUserId) {
    throw new EnterpriseGovernanceError('REPORTING_CYCLE_FORBIDDEN', 409, 'Employee cannot report to themselves');
  }
  const cycle = await db.query<{ hit: number }>(
    `WITH RECURSIVE chain AS (
       SELECT user_id, reports_to_user_id FROM employee_profile WHERE workspace_id = $1 AND user_id = $2::uuid
       UNION ALL
       SELECT ep.user_id, ep.reports_to_user_id
         FROM employee_profile ep
         JOIN chain c ON ep.user_id = c.reports_to_user_id
        WHERE ep.workspace_id = $1
     ) SELECT 1 AS hit FROM chain WHERE user_id = $3::uuid OR reports_to_user_id = $3::uuid LIMIT 1`,
    [workspaceId, candidateManagerId, employeeUserId],
  );
  if (cycle.rows.length > 0) {
    throw new EnterpriseGovernanceError('REPORTING_CYCLE_FORBIDDEN', 409, 'Reporting line would create a cycle');
  }
}

export async function listJobPositions(db: EnterpriseSqlDb, ctx: AuthContext | null) {
  const actor = requireEnterpriseAuth(ctx, ['admin', 'manager', 'sales', 'viewer']);
  const res = await db.query<Record<string, unknown>>(
    `SELECT id, workspace_id, code, name, base_role_ceiling, default_bundle_keys, status, created_by, created_at
       FROM job_position WHERE workspace_id = $1 ORDER BY name`,
    [actor.workspaceId],
  );
  return Object.freeze({ items: res.rows });
}

const CANONICAL_ROLES = new Set(['admin', 'manager', 'sales', 'viewer']);

export async function upsertJobPosition(db: EnterpriseSqlDb, ctx: AuthContext | null, body: unknown) {
  const actor = requireEnterpriseAuth(ctx, ['admin', 'manager']);
  if (!isPlainObj(body)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400);
  const code = cleanRequiredStr(body.code, 'code', 1, 64).toUpperCase();
  const name = cleanRequiredStr(body.name, 'name', 1, 160);
  const rawBundles = Array.isArray(body.defaultBundleKeys)
    ? body.defaultBundleKeys.filter((k): k is string => typeof k === 'string' && Boolean(getPermissionBundleSpec(k)))
    : typeof body.defaultBundleKey === 'string' && body.defaultBundleKey.trim()
      ? [body.defaultBundleKey.trim()]
      : [];
  for (const k of rawBundles) {
    if (!getPermissionBundleSpec(k)) {
      throw new EnterpriseGovernanceError('UNKNOWN_PERMISSION_BUNDLE', 400, `Unknown bundle: ${k}`);
    }
  }
  const inferredCeiling = rawBundles[0] ? getPermissionBundleSpec(rawBundles[0])!.baseRoleCeiling : 'sales';
  const baseRoleCeiling = typeof body.baseRoleCeiling === 'string' && CANONICAL_ROLES.has(body.baseRoleCeiling)
    ? body.baseRoleCeiling
    : inferredCeiling;
  const status = body.status === 'archived' ? 'archived' : 'active';
  const res = await db.query<Record<string, unknown>>(
    `INSERT INTO job_position (workspace_id, code, name, base_role_ceiling, default_bundle_keys, status, created_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     ON CONFLICT (workspace_id, code) DO UPDATE SET
       name = EXCLUDED.name, base_role_ceiling = EXCLUDED.base_role_ceiling,
       default_bundle_keys = EXCLUDED.default_bundle_keys, status = EXCLUDED.status
     RETURNING *`,
    [actor.workspaceId, code, name, baseRoleCeiling, JSON.stringify([...new Set(rawBundles)]), status, actor.userId],
  );
  return Object.freeze({ position: res.rows[0] });
}

export async function suspendEmployee(
  db: EnterpriseSqlDb,
  ctx: AuthContext | null,
  targetUserId: string,
  body: unknown,
) {
  const actor = requireEnterpriseAuth(ctx, ['admin']);
  if (!UUID_RE.test(targetUserId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'userId must be UUID');
  if (targetUserId === actor.userId) {
    throw new EnterpriseGovernanceError('SELF_SUSPEND_FORBIDDEN', 409, 'Admin cannot suspend themselves');
  }
  const reason = isPlainObj(body) && typeof body.reason === 'string' && body.reason.trim().length >= 3
    ? body.reason.trim().slice(0, 400)
    : 'Tạm khóa tài khoản bởi Quản trị viên';

  return db.withTransaction(async (tx) => {
    await tx.query(`SELECT 1 FROM workspace WHERE id = $1 FOR NO KEY UPDATE`, [actor.workspaceId]);
    const mem = await tx.query<{ base_role: string }>(
      `SELECT base_role FROM memberships WHERE workspace_id = $1 AND user_id = $2::uuid AND status = 'active' LIMIT 1`,
      [actor.workspaceId, targetUserId],
    );
    if (mem.rows.length === 0) throw new EnterpriseGovernanceError('MEMBER_NOT_FOUND', 404);
    if (mem.rows[0]!.base_role === 'admin') {
      const otherAdmins = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n
           FROM memberships m
           LEFT JOIN employee_profile ep ON ep.workspace_id = m.workspace_id AND ep.user_id = m.user_id
          WHERE m.workspace_id = $1 AND m.status = 'active' AND m.base_role = 'admin'
            AND m.user_id <> $2::uuid AND COALESCE(ep.employment_status, 'active') NOT IN ('suspended', 'offboarded')`,
        [actor.workspaceId, targetUserId],
      );
      if ((otherAdmins.rows[0]?.n ?? 0) < 1) {
        throw new EnterpriseGovernanceError('LAST_ADMIN', 409, 'Cannot suspend the last active workspace admin');
      }
    }
    await tx.query(
      `INSERT INTO employee_profile (workspace_id, user_id, display_name, employment_status, updated_by)
       VALUES ($1, $2::uuid, $2::text, 'suspended', $3)
       ON CONFLICT (workspace_id, user_id) DO UPDATE SET
         employment_status = 'suspended', updated_by = $3, updated_at = now()`,
      [actor.workspaceId, targetUserId, actor.userId],
    );
    let revokedSessionsCount = 0;
    await tx.query('SAVEPOINT wavej_revoke_sessions');
    try {
      const revokedSessions = await tx.query<{ id_digest: string }>(
        `UPDATE browser_session SET revoked_at = now()
          WHERE workspace_id = $1 AND user_id = $2::uuid AND revoked_at IS NULL
         RETURNING id_digest`,
        [actor.workspaceId, targetUserId],
      );
      await tx.query('RELEASE SAVEPOINT wavej_revoke_sessions');
      revokedSessionsCount = revokedSessions.rows.length;
    } catch (err) {
      await tx.query('ROLLBACK TO SAVEPOINT wavej_revoke_sessions');
      const code = err && typeof err === 'object' ? (err as { code?: string }).code : undefined;
      if (code !== '42P01' && code !== '42703') throw err;
    }
    return Object.freeze({
      userId: targetUserId,
      employmentStatus: 'suspended' as const,
      revokedSessionsCount,
      reason,
    });
  });
}

export async function reactivateEmployee(
  db: EnterpriseSqlDb,
  ctx: AuthContext | null,
  targetUserId: string,
  body: unknown,
) {
  const actor = requireEnterpriseAuth(ctx, ['admin']);
  if (!UUID_RE.test(targetUserId)) throw new EnterpriseGovernanceError('INPUT_INVALID', 400, 'userId must be UUID');
  const reason = isPlainObj(body) && typeof body.reason === 'string' && body.reason.trim().length >= 3
    ? body.reason.trim().slice(0, 400)
    : 'Kích hoạt lại tài khoản nhân sự';
  const mem = await db.query<{ status: string }>(
    `SELECT status FROM memberships WHERE workspace_id = $1 AND user_id = $2::uuid AND status = 'active' LIMIT 1`,
    [actor.workspaceId, targetUserId],
  );
  if (mem.rows.length === 0) throw new EnterpriseGovernanceError('MEMBER_NOT_FOUND', 404, 'Active membership required to reactivate');
  await db.query(
    `INSERT INTO employee_profile (workspace_id, user_id, display_name, employment_status, updated_by)
     VALUES ($1, $2::uuid, $2::text, 'active', $3)
     ON CONFLICT (workspace_id, user_id) DO UPDATE SET
       employment_status = 'active', updated_by = $3, updated_at = now()`,
    [actor.workspaceId, targetUserId, actor.userId],
  );
  return Object.freeze({ userId: targetUserId, employmentStatus: 'active' as const, reason });
}
