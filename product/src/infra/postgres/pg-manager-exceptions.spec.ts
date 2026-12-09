import { describe, expect, it, vi } from 'vitest';
import type { SqlExecutor } from './postgres.service';
import { PgManagerExceptionsReader } from './pg-manager-exceptions';

describe('PgManagerExceptionsReader — Attention projection SQL gate (ADR-007)', () => {
  it('omits attention_obligation queries by default (flag OFF) and returns literal false booleans', async () => {
    const queries: string[] = [];
    const db: SqlExecutor = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      }) as unknown as SqlExecutor['query'],
    };

    const reader = new PgManagerExceptionsReader(db);
    await reader.scan({ workspaceId: 'ws-1', classification: 'synthetic', limit: 25 });

    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toContain('attention_obligation');
    expect(queries[0]).toContain('false AS "attentionBreaching"');
    expect(queries[0]).toContain('false AS "attentionReconciliationRequired"');
  });

  it('projects lead-scoped workspace-isolated Attention breach and RECONCILIATION_REQUIRED predicates when includeAttention is enabled', async () => {
    const queries: string[] = [];
    const db: SqlExecutor = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      }) as unknown as SqlExecutor['query'],
    };

    const reader = new PgManagerExceptionsReader(db, { includeAttention: true });
    await reader.scan({ workspaceId: 'ws-1', classification: 'synthetic', limit: 25 });

    expect(queries).toHaveLength(1);
    const sql = queries[0];
    expect(sql).toContain('FROM attention_obligation ao');
    expect(sql).toContain('ao.workspace_id = $1');
    expect(sql).toContain("ao.scope_kind = 'lead'");
    expect(sql).toContain('ao.effective_lead_id = l.id');
    expect(sql).toContain("ao.lifecycle_state = 'BREACHING'");
    expect(sql).toContain("ao.lifecycle_state = 'OPEN_SCHEDULED'");
    expect(sql).toContain("ao.deadline_status = 'COMPUTED'");
    expect(sql).toContain('ao.due_at <= statement_timestamp()');
    expect(sql).toContain("ao.deadline_status = 'RECONCILIATION_REQUIRED'");
    expect(sql).toContain("ao.lifecycle_state IN ('OPEN_UNSCHEDULED', 'OPEN_SCHEDULED', 'BREACHING', 'UNKNOWN')");
    // Must never leak raw payload, message content, or mutate any state.
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
  });
});
