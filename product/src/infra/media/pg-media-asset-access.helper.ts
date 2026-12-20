import type { AuthContext } from '../../ports/auth';
import type { PostgresService } from '../postgres/postgres.service';

export interface MediaAccessRowLike {
  readonly domain: string;
  readonly source_object_ref: string;
  readonly owner_lead_id: string | null;
}

/**
 * Server-side canonical entity access resolution for non-admin/manager roles (B.4 / I-09 / QA P1-3).
 * - Lead-owned media: requires lead.owner_user_id = actor OR active pilot_work_item.actor = actor.
 * - Workspace-shared assets (avatar / ad_creative / knowledge_asset) without owner_lead_id: allowed within workspace.
 * - Leadless conversation_attachment: checks source_receipt in workspace; honors explicit assigneeUserId,
 *   active Page workspace_resource_assignment, or LATEST append-only conversation_assignment row (never stale historical rows).
 */
export async function hasCanonicalMediaAccess(
  db: PostgresService,
  auth: AuthContext,
  row: MediaAccessRowLike,
): Promise<boolean> {
  if (row.owner_lead_id !== null) {
    const leadCheck = await db.query<{ allowed: number }>(
      `SELECT 1 AS allowed FROM lead l
       WHERE l.workspace_id = $1 AND l.id::text = $2
         AND (
           l.owner_user_id = $3
           OR EXISTS (
             SELECT 1 FROM pilot_work_item w
             WHERE w.workspace_id = $1 AND w.lead_id = l.id
               AND w.actor = $3 AND w.status NOT IN ('cancelled')
           )
         )
       LIMIT 1`,
      [auth.workspaceId, row.owner_lead_id, auth.userId],
    );
    return leadCheck.rows.length > 0;
  }

  if (row.domain === 'avatar' || row.domain === 'ad_creative' || row.domain === 'knowledge_asset') {
    return auth.role === 'sales' || auth.role === 'viewer';
  }

  const receiptRes = await db.query<{
    lead_id: string | null;
    assignee_user_id: string | null;
    native_system: string | null;
    page_id: string | null;
    conversation_id: string | null;
  }>(
    `SELECT r.lead_id,
            r.native_system,
            r.page_id,
            r.conversation_id,
            COALESCE(
              r.observation #>> '{assigneeUserId}',
              e.raw_payload #>> '{original,assigneeUserId}'
            ) AS assignee_user_id
     FROM source_receipt r
     LEFT JOIN commercial_envelope e ON e.id = r.envelope_id AND e.workspace_id = r.workspace_id
     WHERE r.workspace_id = $1
       AND (
         r.conversation_id = $2
         OR r.message_id = $2
         OR r.message_id = regexp_replace($2, ':att:[0-9]+$', '')
         OR r.receipt_id = $2
       )
     ORDER BY r.created_at DESC LIMIT 1`,
    [auth.workspaceId, row.source_object_ref],
  );
  const matched = receiptRes.rows[0];
  if (!matched) return false;

  if (matched.lead_id) {
    const linked = await db.query<{ allowed: number }>(
      `SELECT 1 AS allowed FROM lead WHERE workspace_id=$1 AND id=$2::uuid AND owner_user_id=$3 LIMIT 1`,
      [auth.workspaceId, matched.lead_id, auth.userId],
    );
    if (linked.rows.length > 0) return true;
  }
  if (matched.assignee_user_id && auth.role === 'sales' && matched.assignee_user_id === auth.userId) {
    return true;
  }
  if (auth.role === 'sales' && matched.page_id) {
    const assigned = await db.query<{ allowed: number }>(
      `SELECT 1 AS allowed FROM workspace_resource_assignment
        WHERE workspace_id = $1 AND user_id = $2 AND resource_kind = 'page'
          AND resource_id = $3 AND active = TRUE
        LIMIT 1`,
      [auth.workspaceId, auth.userId, matched.page_id],
    );
    if (assigned.rows.length > 0) return true;
  }
  if (auth.role === 'sales' && matched.conversation_id) {
    const latestAssign = await db.query<{ allowed: number }>(
      `SELECT 1 AS allowed FROM (
         SELECT assignee_user_id, status FROM conversation_assignment
          WHERE workspace_id = $1 AND native_system = COALESCE($2, '')
            AND page_id = COALESCE($3, '') AND conversation_id = $4
          ORDER BY recorded_at DESC, id DESC LIMIT 1
       ) ca_lat
       WHERE ca_lat.assignee_user_id = $5 AND ca_lat.status = 'active'`,
      [auth.workspaceId, matched.native_system, matched.page_id, matched.conversation_id, auth.userId],
    );
    if (latestAssign.rows.length > 0) return true;
  }
  // P03 ID02: Unassigned leadless conversations fail closed for non-admin/manager staff!
  return false;
}
