import { describe, expect, it, vi } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import type { SqlExecutor, PostgresService } from '../postgres/postgres.service';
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

const CONNECTION_ID = '33333333-3333-4333-8333-333333333333';
const ENVELOPE_ID = '44444444-4444-4444-8444-444444444444';
const LEAD_A = '55555555-5555-4555-8555-555555555555';
const LEAD_B = '55555555-5555-4555-8555-555555555556';
const OBLIGATION_ID = '22222222-2222-4222-8222-222222222222';
const CYCLE_ID = '66666666-6666-4666-8666-666666666666';

function makeObligationRow(overrides: Record<string, unknown> = {}) {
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
    ...overrides,
  };
}

function makeReceiptRow(overrides: Record<string, unknown> = {}) {
  return {
    connection_status: 'active',
    receipt_id: 'rcpt-1',
    native_system: 'pancake',
    page_id: 'pg-1',
    conversation_id: 'conv-1',
    lead_id: LEAD_A,
    envelope_id: ENVELOPE_ID,
    quarantine_reason: null,
    event_id: '2',
    revision: '2',
    observation: { lifecycle: 'upsert-observed', occurredAt: '2026-11-27T10:05:00.000Z' },
    env_raw_payload: { speaker: 'customer' },
    env_is_synthetic: true,
    link_action: null,
    link_effective_lead_id: null,
    ...overrides,
  };
}

describe('PgAttentionStore — concurrency, replay, and freeze-snapshot guards', () => {
  it('uses post-lock evidence snapshot in observeReceipt and fails closed (409 CONCURRENT_UPDATE) if source continuity scope changed', async () => {
    let receiptCalls = 0;
    const tx: SqlExecutor = {
      async query<T extends QueryResultRow>(text: string): Promise<QueryResult<T>> {
        if (text.includes('FROM source_connection')) {
          receiptCalls += 1;
          const row =
            receiptCalls === 1
              ? makeReceiptRow({ link_action: 'link', link_effective_lead_id: LEAD_A })
              : makeReceiptRow({ link_action: 'link', link_effective_lead_id: LEAD_B });
          return { rows: [row as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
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
        { connectionId: CONNECTION_ID, receiptId: 'rcpt-1', envelopeId: ENVELOPE_ID, idempotencyKey: 'obs-race-1' },
        'payload',
        makeDigester(),
      ),
    ).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
    expect(receiptCalls).toBe(2);
  });

  it('uses post-lock evidence snapshot fields (e.g. updated occurredAt/capturedAt) when scope stays unchanged', async () => {
    let receiptCalls = 0;
    const capturedEventParams: unknown[][] = [];
    const tx: SqlExecutor = {
      async query<T extends QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<T>> {
        if (text.includes('FROM source_connection')) {
          receiptCalls += 1;
          const row =
            receiptCalls === 1
              ? makeReceiptRow({
                  observation: {
                    lifecycle: 'upsert-observed',
                    occurredAt: '2026-11-27T10:00:00.000Z',
                    observedAt: '2026-11-27T10:00:01.000Z',
                  },
                })
              : makeReceiptRow({
                  observation: {
                    lifecycle: 'upsert-observed',
                    occurredAt: '2026-11-27T10:02:00.000Z',
                    observedAt: '2026-11-27T10:02:05.000Z',
                  },
                });
          return { rows: [row as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('INSERT INTO attention_event')) {
          capturedEventParams.push(params ?? []);
        }
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
    };
    const fakeDb = {
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(tx),
    } as unknown as PostgresService;

    const store = new PgAttentionStore(fakeDb);
    const res = await store.observeReceipt(
      adminCtx,
      { connectionId: CONNECTION_ID, receiptId: 'rcpt-1', envelopeId: ENVELOPE_ID, idempotencyKey: 'obs-postlock-1' },
      'payload',
      makeDigester(),
    );

    expect(res.obligation.earliestUnansweredAt).toBe('2026-11-27T10:02:00.000Z');
    expect(capturedEventParams[0]?.[8]).toBe('2026-11-27T10:02:05.000Z');
  });

  it('rejects duplicate receipt on closeWithHumanReply with a new idempotency key while preserving identical command replay', async () => {
    const digester = makeDigester();
    const payload = JSON.stringify(['attention-close', OBLIGATION_ID, CONNECTION_ID, 'rcpt-staff-1', ENVELOPE_ID, 1, 'close-key-1']);
    const commandDigest = digester.digest('ws-1', 'command', payload);
    const cachedSnapshot = { obligation: { obligationId: OBLIGATION_ID, lifecycleState: 'CLOSED_HUMAN' }, events: [], idempotentReplay: false };

    function makeTx(
      returnCachedCommand: boolean,
      receiptOverrides: Record<string, unknown> = { receipt_id: 'rcpt-staff-1', env_raw_payload: { speaker: 'staff' } },
    ): { tx: SqlExecutor; callOrder: string[] } {
      const callOrder: string[] = [];
      const tx: SqlExecutor = {
        async query<T extends QueryResultRow>(text: string): Promise<QueryResult<T>> {
          if (text.includes('FROM attention_obligation')) {
            callOrder.push(text.includes('FOR UPDATE') ? 'lock_obligation' : 'read_obligation');
            return { rows: [makeObligationRow() as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
          }
          if (text.includes('pg_advisory_xact_lock')) {
            callOrder.push('advisory_lock');
            return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
          }
          if (text.includes('FROM source_connection')) {
            callOrder.push('lock_receipt');
            return {
              rows: [makeReceiptRow(receiptOverrides) as unknown as T],
              rowCount: 1,
              command: 'SELECT',
              oid: 0,
              fields: [],
            };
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
            if (!returnCachedCommand) return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
            return {
              rows: [
                {
                  command_id: 'close-key-1',
                  workspace_id: 'ws-1',
                  obligation_id: OBLIGATION_ID,
                  operation: 'close_human',
                  actor_id: 'sales-1',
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
      return { tx, callOrder };
    }

    // 1. Identical command replay returns idempotentReplay: true without failing on duplicate receipt.
    const replayCase = makeTx(true);
    const replayStore = new PgAttentionStore({
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(replayCase.tx),
    } as unknown as PostgresService);
    const replayed = await replayStore.closeWithHumanReply(
      salesCtx,
      {
        obligationId: OBLIGATION_ID,
        connectionId: CONNECTION_ID,
        receiptId: 'rcpt-staff-1',
        envelopeId: ENVELOPE_ID,
        expectedRevision: 1,
        idempotencyKey: 'close-key-1',
        reason: 'replied',
      },
      payload,
      digester,
      async () => {},
    );
    expect(replayed).toEqual({ ...cachedSnapshot, idempotentReplay: true });
    expect(replayCase.callOrder).not.toContain('check_duplicate_receipt');

    // 2. Fresh idempotency key reusing an already-observed valid staff receipt fails closed with 409 IDEMPOTENCY_CONFLICT.
    const dupCase = makeTx(false);
    const dupStore = new PgAttentionStore({
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(dupCase.tx),
    } as unknown as PostgresService);
    await expect(
      dupStore.closeWithHumanReply(
        salesCtx,
        {
          obligationId: OBLIGATION_ID,
          connectionId: CONNECTION_ID,
          receiptId: 'rcpt-staff-1',
          envelopeId: ENVELOPE_ID,
          expectedRevision: 1,
          idempotencyKey: 'close-key-fresh',
          reason: 'replied',
        },
        'fresh-payload',
        digester,
        async () => {},
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });
    expect(dupCase.callOrder).toContain('check_duplicate_receipt');

    // 3. Already-observed customer receipt (untrusted speaker) fails with 422 EVIDENCE_UNTRUSTED before duplicate guard (ATT-PG-02).
    const customerSpoofCase = makeTx(false, { receipt_id: 'rcpt-in-10', env_raw_payload: { speaker: 'customer' } });
    const customerSpoofStore = new PgAttentionStore({
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(customerSpoofCase.tx),
    } as unknown as PostgresService);
    await expect(
      customerSpoofStore.closeWithHumanReply(
        salesCtx,
        {
          obligationId: OBLIGATION_ID,
          connectionId: CONNECTION_ID,
          receiptId: 'rcpt-in-10',
          envelopeId: ENVELOPE_ID,
          expectedRevision: 1,
          idempotencyKey: 'close-cust-spoof',
          reason: 'spoof',
        },
        'spoof-payload',
        digester,
        async () => {},
      ),
    ).rejects.toMatchObject({ code: 'EVIDENCE_UNTRUSTED', status: 422 });
    expect(customerSpoofCase.callOrder).not.toContain('check_duplicate_receipt');

    // 4. Already-observed staff receipt from a foreign lead scope fails with 422 EVIDENCE_UNTRUSTED before duplicate guard.
    const foreignScopeCase = makeTx(false, {
      receipt_id: 'rcpt-staff-other-lead',
      env_raw_payload: { speaker: 'staff' },
      lead_id: LEAD_B,
    });
    const foreignScopeStore = new PgAttentionStore({
      withTransaction: async <T>(fn: (executor: SqlExecutor) => Promise<T>) => fn(foreignScopeCase.tx),
    } as unknown as PostgresService);
    await expect(
      foreignScopeStore.closeWithHumanReply(
        salesCtx,
        {
          obligationId: OBLIGATION_ID,
          connectionId: CONNECTION_ID,
          receiptId: 'rcpt-staff-other-lead',
          envelopeId: ENVELOPE_ID,
          expectedRevision: 1,
          idempotencyKey: 'close-foreign-scope',
          reason: 'spoof',
        },
        'foreign-payload',
        digester,
        async () => {},
      ),
    ).rejects.toMatchObject({ code: 'EVIDENCE_UNTRUSTED', status: 422 });
    expect(foreignScopeCase.callOrder).not.toContain('check_duplicate_receipt');
  });

  it('recomputes reopened obligation using frozen policy snapshot when active strategy is freeze_snapshot', async () => {
    const frozenSnapId = '77777777-7777-4777-8777-777777777771';
    const activeSnapId = '77777777-7777-4777-8777-777777777772';
    const policyId = '88888888-8888-4888-8888-888888888888';

    const obligationRow = makeObligationRow({
      revision: 2,
      lifecycle_state: 'CLOSED_ARCHIVED',
      policy_snapshot_id: frozenSnapId,
      policy_revision: 1,
      deadline_status: 'COMPUTED',
      due_at: '2026-11-27T10:15:00.000Z',
      breach_warning_at: '2026-11-27T10:12:00.000Z',
      deadline_unknown_reason: null,
    });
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
    const activePolicyRow = { ...frozenPolicyRow, id: activeSnapId, policy_revision: 2, first_response_target_seconds: 3600 };

    const tx: SqlExecutor = {
      async query<T extends QueryResultRow>(text: string): Promise<QueryResult<T>> {
        if (text.includes('FROM attention_obligation')) {
          return { rows: [obligationRow as unknown as T], rowCount: 1, command: 'SELECT', oid: 0, fields: [] };
        }
        if (text.includes('FROM lead WHERE')) {
          return {
            rows: [{ id: LEAD_A, workspace_id: 'ws-1', owner_user_id: 'admin-1' } as unknown as T],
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
      { obligationId: OBLIGATION_ID, expectedRevision: 2, idempotencyKey: 'reopen-freeze-1', reason: 'reopen' },
      'payload',
      makeDigester(),
      async () => {},
    );

    expect(result.obligation.policySnapshotId).toBe(frozenSnapId);
    expect(result.obligation.policyRevision).toBe(1);
    expect(result.obligation.dueAt).toBe('2026-11-27T10:15:00.000Z');
  });
});
