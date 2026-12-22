import type { PostgresService } from '../postgres/postgres.service';
import type { AutomationDeadLetterRecord, AutomationDeadLetterStore } from '../../ports/workflow-automation';

export type { AutomationDeadLetterRecord };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Durable PostgreSQL Automation Dead-Letter & Retry Store (Wave H / P09, Migration 103).
 */
export class PgAutomationDeadLetterStore implements AutomationDeadLetterStore {
  constructor(private readonly db: PostgresService) {}

  private map(r: Record<string, unknown>): AutomationDeadLetterRecord {
    return Object.freeze({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      ruleKey: String(r.rule_key),
      runId: typeof r.run_id === 'string' ? r.run_id : null,
      payloadJson: r.payload_json && typeof r.payload_json === 'object' ? (r.payload_json as Record<string, unknown>) : {},
      errorCode: String(r.error_code),
      errorMessage: String(r.error_message),
      retryCount: Number(r.retry_count ?? 0),
      maxRetries: Number(r.max_retries ?? 3),
      nextRetryAt: r.next_retry_at ? new Date(String(r.next_retry_at)).toISOString() : null,
      status: String(r.status) as AutomationDeadLetterRecord['status'],
      createdAt: new Date(String(r.created_at)).toISOString(),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    });
  }

  async recordFailure(input: {
    readonly workspaceId: string;
    readonly ruleKey: string;
    readonly runId?: string | null;
    readonly payloadJson?: Readonly<Record<string, unknown>>;
    readonly errorCode: string;
    readonly errorMessage: string;
    readonly maxRetries?: number;
  }): Promise<AutomationDeadLetterRecord> {
    const res = await this.db.query<Record<string, unknown>>(
      `INSERT INTO automation_dead_letter (
         workspace_id, rule_key, run_id, payload_json, error_code, error_message, max_retries, next_retry_at, status
       ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, now() + interval '5 minutes', 'pending_retry')
       RETURNING *`,
      [
        input.workspaceId,
        input.ruleKey.slice(0, 128),
        input.runId ?? null,
        JSON.stringify(input.payloadJson ?? {}),
        input.errorCode.slice(0, 96),
        input.errorMessage.slice(0, 500),
        Math.max(0, Math.min(10, Math.trunc(input.maxRetries ?? 3))),
      ],
    );
    return this.map(res.rows[0]!);
  }

  async findById(workspaceId: string, id: string): Promise<AutomationDeadLetterRecord | null> {
    if (!UUID_RE.test(id)) return null;
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM automation_dead_letter WHERE workspace_id = $1 AND id = $2::uuid LIMIT 1`,
      [workspaceId, id],
    );
    return res.rows[0] ? this.map(res.rows[0]) : null;
  }

  async list(workspaceId: string, status?: string, limit = 30): Promise<readonly AutomationDeadLetterRecord[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM automation_dead_letter
        WHERE workspace_id = $1 AND ($2::text IS NULL OR status = $2)
        ORDER BY created_at DESC LIMIT $3`,
      [workspaceId, status ?? null, safeLimit],
    );
    return Object.freeze(res.rows.map((r) => this.map(r)));
  }

  async listDueRetries(limit = 20): Promise<readonly AutomationDeadLetterRecord[]> {
    const safeLimit = Math.max(1, Math.min(50, Math.trunc(limit)));
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM automation_dead_letter
        WHERE status = 'pending_retry' AND next_retry_at IS NOT NULL AND next_retry_at <= now()
        ORDER BY next_retry_at ASC LIMIT $1`,
      [safeLimit],
    );
    return Object.freeze(res.rows.map((r) => this.map(r)));
  }

  async markReplayed(workspaceId: string, id: string): Promise<AutomationDeadLetterRecord | null> {
    if (!UUID_RE.test(id)) return null;
    const res = await this.db.query<Record<string, unknown>>(
      `UPDATE automation_dead_letter
          SET status = 'replayed', retry_count = retry_count + 1, updated_at = now()
        WHERE workspace_id = $1 AND id = $2::uuid AND status IN ('pending_retry', 'dead_letter')
       RETURNING *`,
      [workspaceId, id],
    );
    return res.rows[0] ? this.map(res.rows[0]) : null;
  }

  async recordReplayFailure(workspaceId: string, id: string, errorMessage: string): Promise<AutomationDeadLetterRecord | null> {
    if (!UUID_RE.test(id)) return null;
    const res = await this.db.query<Record<string, unknown>>(
      `UPDATE automation_dead_letter
          SET retry_count = retry_count + 1,
              error_message = $3,
              status = CASE WHEN retry_count + 1 >= max_retries THEN 'dead_letter' ELSE 'pending_retry' END,
              next_retry_at = CASE WHEN retry_count + 1 >= max_retries THEN NULL ELSE now() + interval '15 minutes' END,
              updated_at = now()
        WHERE workspace_id = $1 AND id = $2::uuid AND status IN ('pending_retry', 'dead_letter')
       RETURNING *`,
      [workspaceId, id, errorMessage.slice(0, 500)],
    );
    return res.rows[0] ? this.map(res.rows[0]) : null;
  }

  async dismiss(workspaceId: string, id: string): Promise<AutomationDeadLetterRecord | null> {
    if (!UUID_RE.test(id)) return null;
    const res = await this.db.query<Record<string, unknown>>(
      `UPDATE automation_dead_letter
          SET status = 'dismissed', updated_at = now()
        WHERE workspace_id = $1 AND id = $2::uuid AND status IN ('pending_retry', 'dead_letter')
       RETURNING *`,
      [workspaceId, id],
    );
    return res.rows[0] ? this.map(res.rows[0]) : null;
  }
}
