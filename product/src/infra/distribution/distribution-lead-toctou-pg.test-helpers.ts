import { randomUUID } from 'node:crypto';
import type { LeadId, LeadStatus } from '../../domain/lead/lead';
import type { DistributionPgHarness } from './distribution-pg.test-helpers';

export function makeLeadToctouDbHelpers(h: DistributionPgHarness) {
  async function seedLeadRow(opts: {
    workspaceId?: string;
    status?: LeadStatus;
    ownerUserId?: string | null;
    version?: number;
  } = {}): Promise<LeadId> {
    const leadId = randomUUID() as LeadId;
    await h.db.query(
      `INSERT INTO lead (id, workspace_id, status, display_name, owner_user_id, version)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        leadId,
        opts.workspaceId ?? h.ws,
        opts.status ?? 'New',
        'TOCTOU Lead',
        opts.ownerUserId ?? null,
        opts.version ?? 1,
      ],
    );
    return leadId;
  }

  async function updateLeadRow(
    leadId: LeadId,
    next: { status?: LeadStatus; ownerUserId?: string | null },
  ): Promise<{ status: string; owner_user_id: string | null; version: number }> {
    const res = await h.db.query<{ status: string; owner_user_id: string | null; version: number }>(
      `UPDATE lead
          SET status = COALESCE($2, status),
              owner_user_id = CASE WHEN $3::boolean THEN $4 ELSE owner_user_id END,
              version = version + 1,
              updated_at = now()
        WHERE id = $1
        RETURNING status, owner_user_id, version`,
      [leadId, next.status ?? null, next.ownerUserId !== undefined, next.ownerUserId ?? null],
    );
    return res.rows[0];
  }

  async function holdLeadRowLock(sql: string, params: unknown[]) {
    let locked!: () => void;
    let release!: () => void;
    const isLocked = new Promise<void>((r) => { locked = r; });
    const commitGate = new Promise<void>((r) => { release = r; });
    const writer = h.db.withTransaction(async (tx) => {
      await tx.query(sql, params);
      locked();
      await commitGate;
    });
    await isLocked;
    return { commit: async () => { release(); await writer; } };
  }

  return { seedLeadRow, updateLeadRow, holdLeadRowLock };
}
