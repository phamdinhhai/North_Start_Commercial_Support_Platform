import { describe, expect, it, vi } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import type { SqlExecutor, PostgresService } from '../postgres/postgres.service';
import { PgTimezoneValidator } from './pg-timezone-validator';
import {
  buildAttentionCursorScope,
  decodeAttentionCursor,
  encodeAttentionCursor,
} from './pg-attention.mappers';
import { PgAttentionStore } from './pg-attention.store';

function makeDigester(ws = 'ws-1') {
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(ws, 'k1', Buffer.alloc(32, 7));
  return createHmacContentDigester(keyring);
}

const adminCtx: AuthContext = {
  workspaceId: 'ws-1',
  userId: 'admin-1',
  role: 'admin',
  isDemo: false,
};

const salesCtx: AuthContext = {
  workspaceId: 'ws-1',
  userId: 'sales-1',
  role: 'sales',
  isDemo: false,
};

describe('PgTimezoneValidator (unit)', () => {
  it('rejects POSIX offsets, Etc/GMT*, and unknown zones before querying PostgreSQL', async () => {
    const query = vi.fn();
    const validator = new PgTimezoneValidator({ query } as unknown as SqlExecutor);

    for (const bad of ['+07:00', '-05:00', 'UTC+7', 'GMT-7', 'Etc/GMT-7', 'Mars/Olympus', '']) {
      expect(await validator.hasTimezone(bad)).toBe(false);
    }
    expect(query).not.toHaveBeenCalled();
  });

  it('queries pg_timezone_names with parameterized exact match for valid IANA zones', async () => {
    const query = vi.fn(async (_sql: string, params?: unknown[]) => ({
      rows: params?.[0] === 'Asia/Ho_Chi_Minh' ? [{ name: 'Asia/Ho_Chi_Minh' }] : [],
      rowCount: params?.[0] === 'Asia/Ho_Chi_Minh' ? 1 : 0,
      command: 'SELECT',
      oid: 0,
      fields: [],
    })) as unknown as SqlExecutor['query'];
    const validator = new PgTimezoneValidator({ query });

    expect(await validator.hasTimezone('Asia/Ho_Chi_Minh')).toBe(true);
    expect(await validator.hasTimezone('Asia/Saigon')).toBe(false);
    expect(query).toHaveBeenCalledWith(
      'SELECT name FROM pg_timezone_names WHERE name = $1 LIMIT 1',
      ['Asia/Ho_Chi_Minh'],
    );
  });
});

describe('Attention principal-bound cursor (unit)', () => {
  const pos = {
    time: '2026-11-27T10:00:00.123456Z',
    id: '11111111-1111-4111-8111-111111111111',
  };

  it('round-trips a valid cursor for the same principal and filter', () => {
    const scope = buildAttentionCursorScope(salesCtx, { state: 'OPEN_UNSCHEDULED' });
    const token = encodeAttentionCursor(scope, pos);
    expect(decodeAttentionCursor(scope, token)).toEqual(pos);
  });

  it('rejects cursor replay across different users, roles, workspaces, or filters', () => {
    const scopeSales = buildAttentionCursorScope(salesCtx, { state: 'OPEN_UNSCHEDULED' });
    const token = encodeAttentionCursor(scopeSales, pos);

    const scopeAdmin = buildAttentionCursorScope(adminCtx, { state: 'OPEN_UNSCHEDULED' });
    const scopeOtherFilter = buildAttentionCursorScope(salesCtx, { state: 'BREACHING' });
    const scopeForeignWs = buildAttentionCursorScope(
      { ...salesCtx, workspaceId: 'ws-2' },
      { state: 'OPEN_UNSCHEDULED' },
    );

    expect(() => decodeAttentionCursor(scopeAdmin, token)).toThrowError(/INPUT_INVALID|cursor/i);
    expect(() => decodeAttentionCursor(scopeOtherFilter, token)).toThrowError(/INPUT_INVALID|cursor/i);
    expect(() => decodeAttentionCursor(scopeForeignWs, token)).toThrowError(/INPUT_INVALID|cursor/i);
    expect(() => decodeAttentionCursor(scopeSales, 'not-valid!!!')).toThrowError(/cursor/i);
  });
});

describe('PgAttentionStore (unit mock-tx guards)', () => {
  it('enforces replay authorization recheck BEFORE idempotency lookup on closeWithHumanReply', async () => {
    const obligationId = '22222222-2222-4222-8222-222222222222';
    const connectionId = '33333333-3333-4333-8333-333333333333';
    const envelopeId = '44444444-4444-4444-8444-444444444444';
    const leadId = '55555555-5555-4555-8555-555555555555';
    const cycleId = '66666666-6666-4666-8666-666666666666';

    const obligationRow = {
      id: obligationId,
      workspace_id: 'ws-1',
      connection_id: connectionId,
      native_system: 'pancake',
      page_id: 'pg-1',
      conversation_id: 'conv-1',
      conversation_ref_key: JSON.stringify(['ws-1', connectionId, 'pancake', 'pg-1', 'conv-1']),
      scope_kind: 'lead',
      lead_scope_key: `lead:${leadId}`,
      effective_lead_id: leadId,
      origin_lead_id: leadId,
      cycle_id: cycleId,
      cycle_no: 1,
      revision: 1,
      lifecycle_state: 'OPEN_UNSCHEDULED',
      chronology_status: 'ORDERED',
      last_human_close_at: null,
      earliest_unanswered_at: '2026-11-27T10:00:00.000Z',
      latest_trusted_inbound_at: '2026-11-27T10:00:00.000Z',
      latest_source_sequence: '1',
      policy_snapshot_id: null,
      policy_revision: null,
      deadline_status: 'UNKNOWN',
      due_at: null,
      breach_warning_at: null,
      deadline_unknown_reason: 'POLICY_UNCONFIGURED',
      is_synthetic: true,
    };

    const callOrder: string[] = [];
    const tx: SqlExecutor = {
      async query<T extends QueryResultRow>(text: string): Promise<QueryResult<T>> {
        if (text.includes('pg_advisory_xact_lock')) {
          callOrder.push('advisory_lock');
          return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM source_connection')) {
          callOrder.push('resolve_receipt');
          return {
            rows: [
              {
                connection_status: 'active',
                receipt_id: 'rcpt-staff-1',
                native_system: 'pancake',
                page_id: 'pg-1',
                conversation_id: 'conv-1',
                lead_id: leadId,
                envelope_id: envelopeId,
                quarantine_reason: null,
                event_id: '2',
                revision: '2',
                observation: { lifecycle: 'upsert-observed', occurredAt: '2026-11-27T10:05:00.000Z' },
                env_raw_payload: { speaker: 'staff', utterance: 'secret customer text' },
                env_is_synthetic: true,
                link_action: null,
                link_effective_lead_id: null,
              } as unknown as T,
            ],
            rowCount: 1,
            command: 'SELECT',
            oid: 0,
            fields: [],
          };
        }
        if (text.includes('FROM lead WHERE')) {
          callOrder.push('lock_leads');
          return {
            rows: [{ id: leadId, workspace_id: 'ws-1', owner_user_id: 'other-sales' } as unknown as T],
            rowCount: 1,
            command: 'SELECT',
            oid: 0,
            fields: [],
          };
        }
        if (text.includes('FROM attention_obligation')) {
          callOrder.push(text.includes('FOR UPDATE') ? 'lock_obligation' : 'read_obligation');
          return { rows: [obligationRow as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM attention_command')) {
          callOrder.push('lookup_command');
        }
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
    };

    const fakeDb = {
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(tx),
    } as unknown as PostgresService;

    const store = new PgAttentionStore(fakeDb);
    const digester = makeDigester();
    const authorize = vi.fn(async () => {
      callOrder.push('authorize');
      throw Object.assign(new Error('AUTHZ_DENIED'), { code: 'AUTHZ_DENIED', status: 403 });
    });

    await expect(
      store.closeWithHumanReply(
        salesCtx,
        {
          obligationId,
          connectionId,
          receiptId: 'rcpt-staff-1',
          envelopeId,
          expectedRevision: 1,
          idempotencyKey: 'cmd-1',
          reason: 'replied',
        },
        'payload',
        digester,
        authorize,
      ),
    ).rejects.toMatchObject({ code: 'AUTHZ_DENIED', status: 403 });

    expect(callOrder).toEqual([
      'read_obligation',
      'advisory_lock',
      'resolve_receipt',
      'lock_leads',
      'lock_obligation',
      'authorize',
    ]);
    expect(callOrder).not.toContain('lookup_command');
  });

  it('acquires advisory lock before FOR SHARE receipt lock and rejects duplicate receipt observation', async () => {
    const connectionId = '33333333-3333-4333-8333-333333333333';
    const envelopeId = '44444444-4444-4444-8444-444444444444';
    const leadId = '55555555-5555-4555-8555-555555555555';
    const receiptRow = {
      connection_status: 'active',
      receipt_id: 'rcpt-dup-1',
      native_system: 'pancake',
      page_id: 'pg-1',
      conversation_id: 'conv-1',
      lead_id: leadId,
      envelope_id: envelopeId,
      quarantine_reason: null,
      event_id: '1',
      revision: '1',
      observation: { lifecycle: 'upsert-observed', occurredAt: '2026-11-27T10:00:00.000Z' },
      env_raw_payload: { speaker: 'customer' },
      env_is_synthetic: true,
      link_action: null,
      link_effective_lead_id: null,
    };

    const callOrder: string[] = [];
    const tx: SqlExecutor = {
      async query<T extends QueryResultRow>(text: string): Promise<QueryResult<T>> {
        if (text.includes('FROM source_connection')) {
          callOrder.push(text.includes('FOR SHARE') ? 'lock_receipt' : 'read_receipt');
          return { rows: [receiptRow as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('pg_advisory_xact_lock')) {
          callOrder.push('advisory_lock');
          return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM lead WHERE')) {
          callOrder.push('lock_leads');
          return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM attention_command')) {
          callOrder.push('lookup_command');
          return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM attention_event')) {
          callOrder.push('check_duplicate_receipt');
          return { rows: [{ '?column?': 1 } as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
    };
    const fakeDb = {
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(tx),
    } as unknown as PostgresService;

    const store = new PgAttentionStore(fakeDb);
    await expect(
      store.observeReceipt(
        adminCtx,
        { connectionId, receiptId: 'rcpt-dup-1', envelopeId, idempotencyKey: 'obs-dup-new-key' },
        'payload',
        makeDigester(),
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });

    expect(callOrder).toEqual([
      'read_receipt',
      'advisory_lock',
      'lock_receipt',
      'lock_leads',
      'lookup_command',
      'check_duplicate_receipt',
    ]);
  });

  it('returns idempotentReplay on identical observeReceipt replay before checking duplicate receipt', async () => {
    const connectionId = '33333333-3333-4333-8333-333333333333';
    const envelopeId = '44444444-4444-4444-8444-444444444444';
    const leadId = '55555555-5555-4555-8555-555555555555';
    const digester = makeDigester();
    const payload = JSON.stringify(['attention-observe', connectionId, 'rcpt-replay-1', envelopeId, 'obs-replay-1']);
    const commandDigest = digester.digest('ws-1', 'command', payload);
    const cachedSnapshot = { obligation: { obligationId: 'ob-1' }, events: [], idempotentReplay: false };
    const receiptRow = {
      connection_status: 'active',
      receipt_id: 'rcpt-replay-1',
      native_system: 'pancake',
      page_id: 'pg-1',
      conversation_id: 'conv-1',
      lead_id: leadId,
      envelope_id: envelopeId,
      quarantine_reason: null,
      event_id: '1',
      revision: '1',
      observation: { lifecycle: 'upsert-observed', occurredAt: '2026-11-27T10:00:00.000Z' },
      env_raw_payload: { speaker: 'customer' },
      env_is_synthetic: true,
      link_action: null,
      link_effective_lead_id: null,
    };

    const callOrder: string[] = [];
    const tx: SqlExecutor = {
      async query<T extends QueryResultRow>(text: string): Promise<QueryResult<T>> {
        if (text.includes('FROM source_connection')) {
          callOrder.push(text.includes('FOR SHARE') ? 'lock_receipt' : 'read_receipt');
          return { rows: [receiptRow as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('pg_advisory_xact_lock')) {
          callOrder.push('advisory_lock');
          return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM lead WHERE')) {
          callOrder.push('lock_leads');
          return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM attention_command')) {
          callOrder.push('lookup_command');
          return {
            rows: [
              {
                command_id: 'obs-replay-1',
                workspace_id: 'ws-1',
                obligation_id: 'ob-1',
                operation: 'observe_receipt',
                actor_id: 'admin-1',
                command_digest: commandDigest,
                result_snapshot: cachedSnapshot,
              } as unknown as T,
            ],
            rowCount: 1,
            command: 'SELECT',
            oid: 0,
            fields: [],
          };
        }
        if (text.includes('FROM attention_event')) {
          callOrder.push('check_duplicate_receipt');
          return { rows: [{ '?column?': 1 } as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
    };
    const fakeDb = {
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(tx),
    } as unknown as PostgresService;

    const store = new PgAttentionStore(fakeDb);
    const replayed = await store.observeReceipt(
      adminCtx,
      { connectionId, receiptId: 'rcpt-replay-1', envelopeId, idempotencyKey: 'obs-replay-1' },
      payload,
      digester,
    );

    expect(replayed).toEqual({ ...cachedSnapshot, idempotentReplay: true });
    expect(callOrder).toEqual(['read_receipt', 'advisory_lock', 'lock_receipt', 'lock_leads', 'lookup_command']);
    expect(callOrder).not.toContain('check_duplicate_receipt');
  });

  it('filters BREACHING and OPEN_SCHEDULED consistently with asOf and due_at', async () => {
    const queries: Array<{ sql: string; params: unknown[] | undefined }> = [];
    const fakeDb = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      }),
    } as unknown as PostgresService;

    const store = new PgAttentionStore(fakeDb);
    const asOfIso = '2026-11-27T10:30:00.000Z';
    await store.listObligations(adminCtx, { state: 'BREACHING', asOfIso });
    await store.listObligations(adminCtx, { state: 'OPEN_SCHEDULED', asOfIso });

    expect(queries[0].sql).toContain("o.lifecycle_state = 'BREACHING' OR (o.lifecycle_state = 'OPEN_SCHEDULED'");
    expect(queries[0].sql).toContain('o.due_at <= $4::timestamptz');
    expect(queries[0].params).toContain(asOfIso);

    expect(queries[1].sql).toContain("o.lifecycle_state = 'OPEN_SCHEDULED' AND NOT");
    expect(queries[1].sql).toContain('o.due_at <= $4::timestamptz');
    expect(queries[1].params).toContain(asOfIso);
  });

  it('recomputes reopened obligation using frozen policy snapshot when active strategy is freeze_snapshot', async () => {
    const obligationId = '22222222-2222-4222-8222-222222222222';
    const connectionId = '33333333-3333-4333-8333-333333333333';
    const leadId = '55555555-5555-4555-8555-555555555555';
    const cycleId = '66666666-6666-4666-8666-666666666666';
    const frozenSnapId = '77777777-7777-4777-8777-777777777771';
    const activeSnapId = '77777777-7777-4777-8777-777777777772';
    const policyId = '88888888-8888-4888-8888-888888888888';

    const obligationRow = {
      id: obligationId,
      workspace_id: 'ws-1',
      connection_id: connectionId,
      native_system: 'pancake',
      page_id: 'pg-1',
      conversation_id: 'conv-1',
      conversation_ref_key: JSON.stringify(['ws-1', connectionId, 'pancake', 'pg-1', 'conv-1']),
      scope_kind: 'lead',
      lead_scope_key: `lead:${leadId}`,
      effective_lead_id: leadId,
      origin_lead_id: leadId,
      cycle_id: cycleId,
      cycle_no: 1,
      revision: 2,
      lifecycle_state: 'CLOSED_ARCHIVED',
      chronology_status: 'ORDERED',
      last_human_close_at: null,
      earliest_unanswered_at: '2026-11-27T10:00:00.000Z',
      latest_trusted_inbound_at: '2026-11-27T10:00:00.000Z',
      latest_source_sequence: '1',
      policy_snapshot_id: frozenSnapId,
      policy_revision: 1,
      deadline_status: 'COMPUTED',
      due_at: '2026-11-27T10:15:00.000Z',
      breach_warning_at: '2026-11-27T10:12:00.000Z',
      deadline_unknown_reason: null,
      is_synthetic: true,
    };

    const frozenPolicyRow = {
      id: frozenSnapId,
      workspace_id: 'ws-1',
      policy_id: policyId,
      policy_revision: 1,
      enabled: true,
      clock_mode: 'elapsed',
      revision_strategy: 'freeze_snapshot',
      dst_ambiguity_policy: 'reject_unknown',
      archive_policy: 'lifecycle_only',
      next_response_mode: 'none',
      first_response_target_seconds: 900,
      next_response_target_seconds: null,
      breach_warning_ratio_percent: 80,
      iana_timezone: 'UTC',
      weekly_schedule: {},
      holiday_overrides: [],
    };
    const activePolicyRow = {
      ...frozenPolicyRow,
      id: activeSnapId,
      policy_revision: 2,
      first_response_target_seconds: 3600,
    };

    const tx: SqlExecutor = {
      async query<T extends QueryResultRow>(text: string): Promise<QueryResult<T>> {
        if (text.includes('FROM attention_obligation')) {
          return { rows: [obligationRow as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM lead WHERE')) {
          return {
            rows: [{ id: leadId, workspace_id: 'ws-1', owner_user_id: 'admin-1' } as unknown as T],
            rowCount: 1,
            command: 'SELECT',
            oid: 0,
            fields: [],
          };
        }
        if (text.includes('FROM attention_sla_policy p')) {
          return { rows: [activePolicyRow as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM attention_sla_policy_revision WHERE')) {
          return { rows: [frozenPolicyRow as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
    };
    const fakeDb = {
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(tx),
    } as unknown as PostgresService;

    const store = new PgAttentionStore(fakeDb);
    const result = await store.reopenObligation(
      adminCtx,
      { obligationId, expectedRevision: 2, idempotencyKey: 'reopen-freeze-1', reason: 'reopen' },
      'payload',
      makeDigester(),
      async () => {},
    );

    expect(result.obligation.policySnapshotId).toBe(frozenSnapId);
    expect(result.obligation.policyRevision).toBe(1);
    expect(result.obligation.dueAt).toBe('2026-11-27T10:15:00.000Z');
  });
});
