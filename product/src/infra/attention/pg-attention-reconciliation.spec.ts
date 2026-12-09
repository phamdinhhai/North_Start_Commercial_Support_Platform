import { describe, expect, it, vi } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { buildAttentionCursorScope, decodeAttentionCursor, encodeAttentionCursor } from './pg-attention.mappers';
import { PgAttentionStore } from './pg-attention.store';

function makeDigester(ws = 'ws-1') {
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(ws, 'k1', Buffer.alloc(32, 7));
  return createHmacContentDigester(keyring);
}

const managerCtx: AuthContext = {
  workspaceId: 'ws-1',
  userId: 'mgr-1',
  role: 'manager',
  isDemo: false,
};

const salesCtx: AuthContext = {
  workspaceId: 'ws-1',
  userId: 'sales-1',
  role: 'sales',
  isDemo: false,
};

const CONNECTION_ID = '33333333-3333-4333-8333-333333333333';
const ENVELOPE_ID = '44444444-4444-4444-8444-444444444444';
const LEAD_A = '55555555-5555-4555-8555-555555555555';
const OBLIGATION_ID = '22222222-2222-4222-8222-222222222222';
const CYCLE_ID = '66666666-6666-4666-8666-666666666666';
const RECON_EV_ID = '77777777-7777-4777-8777-777777777777';
const STALE_EV_ID = '77777777-7777-4777-8777-777777777770';

function makeReconciledRow(overrides: Record<string, unknown> = {}) {
  return {
    id: OBLIGATION_ID,
    workspace_id: 'ws-1',
    connection_id: CONNECTION_ID,
    native_system: 'pancake',
    page_id: 'pg-1',
    conversation_id: 'conv-1',
    conversation_ref_key: JSON.stringify(['ws-1', CONNECTION_ID, 'pancake', 'pg-1', 'conv-1']),
    scope_kind: 'lead',
    lead_scope_key: `lead:${LEAD_A}`,
    effective_lead_id: LEAD_A,
    origin_lead_id: LEAD_A,
    cycle_id: CYCLE_ID,
    cycle_no: 1,
    revision: 2,
    lifecycle_state: 'OPEN_UNSCHEDULED',
    chronology_status: 'ORDERED',
    last_human_close_at: null,
    earliest_unanswered_at: '2026-11-28T10:00:00.000Z',
    latest_trusted_inbound_at: '2026-11-28T10:00:00.000Z',
    latest_source_sequence: '1',
    policy_snapshot_id: null,
    policy_revision: null,
    deadline_status: 'RECONCILIATION_REQUIRED',
    due_at: null,
    breach_warning_at: null,
    deadline_unknown_reason: null,
    is_synthetic: true,
    ...overrides,
  };
}

describe('PgAttentionStore — resolveReconciliation lock order, replay authz, evidence binding & deadlineStatus filter', () => {
  it('enforces lock order and replay authorization recheck BEFORE idempotency lookup', async () => {
    const callOrder: string[] = [];
    const tx: SqlExecutor = {
      async query<T extends QueryResultRow>(text: string): Promise<QueryResult<T>> {
        if (text.includes('FROM attention_obligation')) {
          callOrder.push(text.includes('FOR UPDATE') ? 'lock_obligation' : 'read_obligation');
          return { rows: [makeReconciledRow() as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('pg_advisory_xact_lock')) {
          callOrder.push('advisory_lock');
          return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM lead WHERE')) {
          callOrder.push('lock_leads');
          return {
            rows: [{ id: LEAD_A, workspace_id: 'ws-1', owner_user_id: 'sales-1' } as unknown as T],
            rowCount: 1,
            command: 'SELECT',
            oid: 0,
            fields: [],
          };
        }
        if (text.includes('FROM attention_command')) {
          callOrder.push('lookup_command');
        }
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
    };
    const store = new PgAttentionStore({
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(tx),
    } as unknown as PostgresService);

    const authorize = vi.fn(async () => {
      callOrder.push('authorize');
      throw Object.assign(new Error('AUTHZ_DENIED'), { code: 'AUTHZ_DENIED', status: 403 });
    });

    await expect(
      store.resolveReconciliation(
        salesCtx,
        {
          obligationId: OBLIGATION_ID,
          disposition: 'hold_unknown',
          reconciliationEventId: RECON_EV_ID,
          expectedRevision: 2,
          idempotencyKey: 'res-auth-1',
          reason: 'denied',
        },
        'payload',
        makeDigester(),
        authorize,
      ),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });

    expect(callOrder).toEqual([
      'read_obligation',
      'advisory_lock',
      'lock_leads',
      'lock_obligation',
      'authorize',
    ]);
    expect(callOrder).not.toContain('lookup_command');
  });

  it('rejects stale or foreign reconciliationEventId with 422 EVIDENCE_UNTRUSTED before mutating', async () => {
    const writes: string[] = [];
    const tx: SqlExecutor = {
      async query<T extends QueryResultRow>(text: string): Promise<QueryResult<T>> {
        if (text.includes('FROM attention_obligation')) {
          return { rows: [makeReconciledRow() as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM lead WHERE')) {
          return {
            rows: [{ id: LEAD_A, workspace_id: 'ws-1', owner_user_id: 'sales-1' } as unknown as T],
            rowCount: 1,
            command: 'SELECT',
            oid: 0,
            fields: [],
          };
        }
        if (text.includes('FROM attention_event')) {
          return {
            rows: [
              {
                id: RECON_EV_ID,
                connection_id: CONNECTION_ID,
                receipt_id: 'rcpt-1',
                envelope_id: ENVELOPE_ID,
                source_sequence: 'source_episode_link:v2',
                reason_code: 'SOURCE_LINK_REASSIGNED',
              } as unknown as T,
            ],
            rowCount: 1,
            command: 'SELECT',
            oid: 0,
            fields: [],
          };
        }
        if (text.startsWith('UPDATE') || text.startsWith('INSERT')) {
          writes.push(text);
        }
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
    };
    const store = new PgAttentionStore({
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(tx),
    } as unknown as PostgresService);

    await expect(
      store.resolveReconciliation(
        managerCtx,
        {
          obligationId: OBLIGATION_ID,
          disposition: 'hold_unknown',
          reconciliationEventId: STALE_EV_ID,
          expectedRevision: 2,
          idempotencyKey: 'res-stale-ev',
          reason: 'stale',
        },
        'payload',
        makeDigester(),
        async () => {},
      ),
    ).rejects.toMatchObject({ code: 'EVIDENCE_UNTRUSTED', status: 422 });
    expect(writes).toHaveLength(0);
  });

  it('binds deadlineStatus filter into listObligations SQL and principal-bound cursor scope', async () => {
    const queries: Array<{ sql: string; params: unknown[] | undefined }> = [];
    const fakeDb = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      }),
    } as unknown as PostgresService;

    const store = new PgAttentionStore(fakeDb);
    await store.listObligations(managerCtx, { deadlineStatus: 'RECONCILIATION_REQUIRED' });
    expect(queries[0].sql).toContain('o.deadline_status = $4');
    expect(queries[0].params).toContain('RECONCILIATION_REQUIRED');

    const pos = { time: '2026-11-28T10:00:00.000000Z', id: OBLIGATION_ID };
    const scopeReconcile = buildAttentionCursorScope(managerCtx, {
      deadlineStatus: 'RECONCILIATION_REQUIRED',
    });
    const scopeUnknown = buildAttentionCursorScope(managerCtx, {
      deadlineStatus: 'UNKNOWN',
    });
    const token = encodeAttentionCursor(scopeReconcile, pos);
    expect(decodeAttentionCursor(scopeReconcile, token)).toEqual(pos);
    expect(() => decodeAttentionCursor(scopeUnknown, token)).toThrowError(/cursor/i);
  });
});
