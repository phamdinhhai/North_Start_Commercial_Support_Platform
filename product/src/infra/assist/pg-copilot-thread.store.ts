import type { AuthContext } from '../../ports/auth';
import type { CopilotThreadRecord, CopilotThreadStore, CopilotThreadTurn } from '../../ports/copilot-thread-store';
import { PostgresService } from '../postgres/postgres.service';

const membership = `
  SELECT m.id FROM memberships m JOIN platform_user u ON u.id = m.user_id
  WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.base_role = $3
    AND m.status = 'active' AND u.status = 'active'
`;
const retained = "updated_at > clock_timestamp() - interval '30 days'";

export class PgCopilotThreadStore implements CopilotThreadStore {
  readonly durable = true;

  constructor(private readonly db: PostgresService) {}

  async begin(actor: AuthContext): Promise<string | null> {
    const result = await this.db.query<{ id: string }>(membership, [actor.workspaceId, actor.userId, actor.role]);
    return result.rows[0]?.id ?? null;
  }

  async load(actor: AuthContext, threadId: string): Promise<CopilotThreadRecord | undefined> {
    const result = await this.db.query<{ content: CopilotThreadRecord; archived: boolean }>(
      `SELECT content, archived FROM copilot_thread_history
       WHERE membership_id = (${membership}) AND id = $4 AND content->>'ownerRole' = $3 AND ${retained}`,
      [actor.workspaceId, actor.userId, actor.role, threadId],
    );
    const row = result.rows[0];
    return row && { ...row.content, archived: row.archived };
  }

  async list(actor: AuthContext): Promise<readonly CopilotThreadRecord[]> {
    const result = await this.db.query<{ content: CopilotThreadRecord; archived: boolean }>(
      `SELECT content, archived FROM copilot_thread_history
       WHERE membership_id = (${membership}) AND content->>'ownerRole' = $3 AND ${retained}
       ORDER BY updated_at DESC, id DESC LIMIT 50`,
      [actor.workspaceId, actor.userId, actor.role],
    );
    return result.rows.map(row => ({ ...row.content, archived: row.archived }));
  }

  async append(actor: AuthContext, grantId: string, thread: CopilotThreadRecord, turn: CopilotThreadTurn): Promise<boolean> {
    const content = JSON.stringify({
      ...thread, updatedAt: turn.createdAt, turns: [...thread.turns.slice(-19), turn],
    });
    return this.db.withTransaction(async tx => {
      // Serialize against role changes and disabled users through the same membership rows.
      const owner = await tx.query<{ id: string }>(
        `${membership} FOR SHARE OF m, u`, [actor.workspaceId, actor.userId, actor.role],
      );
      const membershipId = owner.rows[0]?.id;
      if (!membershipId || membershipId !== grantId) return false;
      const result = turn.turnNumber === 1
        ? await tx.query(
            `INSERT INTO copilot_thread_history
             (id, membership_id, created_at, updated_at, head_turn, content)
             VALUES ($1, $2, $3, $3, 1, $4::jsonb) ON CONFLICT (id) DO NOTHING`,
            [thread.threadId, membershipId, turn.createdAt, content],
          )
        : await tx.query(
            `UPDATE copilot_thread_history SET updated_at = $3, content = $4::jsonb, head_turn = $5
             WHERE id = $1 AND membership_id = $2 AND content->>'ownerRole' = $6 AND head_turn = $5 - 1
               AND NOT archived AND ${retained}`,
            [thread.threadId, membershipId, turn.createdAt, content, turn.turnNumber, actor.role],
          );
      return result.rowCount === 1;
    });
  }

  async archive(actor: AuthContext, threadId: string, archived: boolean): Promise<boolean> {
    const result = await this.db.query(
      `UPDATE copilot_thread_history SET archived = $5 WHERE membership_id = (${membership})
       AND id = $4 AND content->>'ownerRole' = $3 AND ${retained}`, [actor.workspaceId, actor.userId, actor.role, threadId, archived],
    );
    return result.rowCount === 1;
  }

  async delete(actor: AuthContext, threadId: string): Promise<boolean> {
    const result = await this.db.query(
      `DELETE FROM copilot_thread_history WHERE membership_id = (${membership}) AND id = $4 AND content->>'ownerRole' = $3`,
      [actor.workspaceId, actor.userId, actor.role, threadId],
    );
    return result.rowCount === 1;
  }
}
