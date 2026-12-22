import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type {
  DurableMemoryEntry,
  DurableMemoryFactKind,
  DurableMemoryStatus,
  DurableMemoryStorePort,
  DurableMemoryTier,
} from '../../ports/wave-b-product-read';
import { PostgresService } from '../postgres/postgres.service';

function mapMemoryRow(r: Record<string, unknown>): DurableMemoryEntry {
  return Object.freeze({
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    tier: r.tier as DurableMemoryTier,
    scopeKind: String(r.scope_kind),
    scopeId: String(r.scope_id),
    memoryKey: String(r.memory_key),
    factKind: r.fact_kind as DurableMemoryFactKind,
    content: String(r.content),
    provenance: Object.freeze((r.provenance_json && typeof r.provenance_json === 'object' ? r.provenance_json : {}) as Record<string, unknown>),
    status: r.status as DurableMemoryStatus,
    expiresAt: r.expires_at ? new Date(String(r.expires_at)).toISOString() : null,
    createdBy: String(r.created_by),
    revokedBy: typeof r.revoked_by === 'string' ? r.revoked_by : null,
    revokedAt: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  });
}

/**
 * W07-05 Durable PostgreSQL 4-Tier AI Memory Store (migration 092).
 * Enforces workspace isolation, verified_fact vs model_hypothesis separation, conflict marking, and instant revocation.
 */
export class PgDurableMemoryStore implements DurableMemoryStorePort {
  constructor(private readonly db: PostgresService) {}

  async list(
    actor: AuthContext,
    filters: { readonly tier?: DurableMemoryTier; readonly scopeKind?: string; readonly scopeId?: string; readonly includeRevoked?: boolean } = {},
  ): Promise<readonly DurableMemoryEntry[]> {
    const args: unknown[] = [actor.workspaceId];
    const where = ['workspace_id = $1'];
    if (filters.tier) { args.push(filters.tier); where.push(`tier = $${args.length}`); }
    if (filters.scopeKind) { args.push(filters.scopeKind); where.push(`scope_kind = $${args.length}`); }
    if (filters.scopeId) { args.push(filters.scopeId); where.push(`scope_id = $${args.length}`); }
    if (actor.role !== 'admin' && actor.role !== 'manager') {
      // I-09 Memory ACL: non-manager roles see only workspace-scoped memories or entries they created
      args.push(actor.userId);
      where.push(`(scope_kind = 'workspace' OR created_by = $${args.length})`);
    }
    if (!filters.includeRevoked) {
      where.push("status <> 'revoked'");
      where.push('(expires_at IS NULL OR expires_at > now())');
    }
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM ai_memory_entry WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT 200`,
      args,
    );
    return Object.freeze(res.rows.map(mapMemoryRow));
  }

  async upsert(
    actor: AuthContext,
    input: {
      readonly tier: DurableMemoryTier;
      readonly scopeKind: string;
      readonly scopeId: string;
      readonly memoryKey: string;
      readonly factKind: DurableMemoryFactKind;
      readonly content: string;
      readonly provenance?: Readonly<Record<string, unknown>>;
      readonly expiresAt?: string | null;
    },
  ): Promise<{ readonly entry: DurableMemoryEntry; readonly conflictDetected: boolean }> {
    const isPrivileged = actor.role === 'admin' || actor.role === 'manager';
    if (!isPrivileged && input.scopeKind === 'workspace') {
      throw new Error('FORBIDDEN_WORKSPACE_MEMORY_WRITE');
    }
    return this.db.withTransaction(async (tx) => {
      const existing = isPrivileged
        ? await tx.query<Record<string, unknown>>(
            `SELECT id, content, fact_kind, created_by FROM ai_memory_entry
              WHERE workspace_id = $1 AND tier = $2 AND scope_kind = $3 AND scope_id = $4
                AND memory_key = $5 AND status = 'active'
              ORDER BY updated_at DESC LIMIT 1`,
            [actor.workspaceId, input.tier, input.scopeKind, input.scopeId, input.memoryKey],
          )
        : await tx.query<Record<string, unknown>>(
            `SELECT id, content, fact_kind, created_by FROM ai_memory_entry
              WHERE workspace_id = $1 AND tier = $2 AND scope_kind = $3 AND scope_id = $4
                AND memory_key = $5 AND status = 'active' AND created_by = $6
              ORDER BY updated_at DESC LIMIT 1`,
            [actor.workspaceId, input.tier, input.scopeKind, input.scopeId, input.memoryKey, actor.userId],
          );
      let conflictDetected = false;
      let status: DurableMemoryStatus = 'active';
      const prev = existing.rows[0];
      if (prev && String(prev.content).trim() !== input.content.trim()) {
        // Non-verified_fact (model_hypothesis OR operator_preference) NEVER silently stales a verified_fact!
        if (prev.fact_kind === 'verified_fact' && input.factKind !== 'verified_fact') {
          conflictDetected = true;
          status = 'conflicting';
        } else {
          await tx.query(
            `UPDATE ai_memory_entry SET status = 'stale', updated_at = now() WHERE id = $1::uuid AND workspace_id = $2`,
            [prev.id, actor.workspaceId],
          );
        }
      }
      const id = randomUUID();
      const inserted = await tx.query<Record<string, unknown>>(
        `INSERT INTO ai_memory_entry (
           id, workspace_id, tier, scope_kind, scope_id, memory_key, fact_kind,
           content, provenance_json, status, expires_at, created_by
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11::timestamptz, $12)
         RETURNING *`,
        [
          id, actor.workspaceId, input.tier, input.scopeKind, input.scopeId, input.memoryKey,
          input.factKind, input.content.trim(), JSON.stringify(input.provenance ?? {}),
          status, input.expiresAt ?? null, actor.userId,
        ],
      );
      return Object.freeze({ entry: mapMemoryRow(inserted.rows[0]!), conflictDetected });
    });
  }

  async revoke(actor: AuthContext, memoryId: string): Promise<DurableMemoryEntry | null> {
    const isPrivileged = actor.role === 'admin' || actor.role === 'manager';
    const res = isPrivileged
      ? await this.db.query<Record<string, unknown>>(
          `UPDATE ai_memory_entry
              SET status = 'revoked', revoked_by = $3, revoked_at = now(), updated_at = now()
            WHERE workspace_id = $1 AND id = $2::uuid
            RETURNING *`,
          [actor.workspaceId, memoryId, actor.userId],
        )
      : await this.db.query<Record<string, unknown>>(
          `UPDATE ai_memory_entry
              SET status = 'revoked', revoked_by = $3, revoked_at = now(), updated_at = now()
            WHERE workspace_id = $1 AND id = $2::uuid AND created_by = $3
            RETURNING *`,
          [actor.workspaceId, memoryId, actor.userId],
        );
    return res.rows[0] ? mapMemoryRow(res.rows[0]) : null;
  }
}
