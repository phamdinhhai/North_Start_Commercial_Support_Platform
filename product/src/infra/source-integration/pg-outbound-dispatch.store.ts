import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  HumanOutboundReplyError,
  type OutboundDispatchState,
  type OutboundDispatchStorePort,
  type OutboundMessageDispatchRecord,
  type ReserveOutboundDispatchInput,
  type ReserveOutboundDispatchOutcome,
} from '../../ports/human-outbound-reply';
import type { PostgresService } from '../postgres/postgres.service';
import type { PgSourceIntegrationStore } from './pg-source-integration.store';

interface DispatchRow {
  id: string;
  workspace_id: string;
  connection_id: string;
  provider: 'pancake';
  page_id: string;
  conversation_id: string;
  idempotency_key: string;
  actor_user_id: string;
  actor_role: 'admin' | 'manager' | 'sales';
  origin: 'human_operator';
  action_type: 'reply_inbox';
  message_text: string;
  reply_to_message_id: string | null;
  payload_sha256: string;
  state: OutboundDispatchState;
  provider_message_id: string | null;
  http_status: number | null;
  error_code: string | null;
  error_message: string | null;
  created_at: Date | string;
  dispatched_at: Date | string | null;
  completed_at: Date | string | null;
  updated_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toRecord(row: DispatchRow): OutboundMessageDispatchRecord {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    connectionId: row.connection_id,
    provider: row.provider,
    pageId: row.page_id,
    conversationId: row.conversation_id,
    idempotencyKey: row.idempotency_key,
    actorUserId: row.actor_user_id,
    actorRole: row.actor_role,
    origin: row.origin,
    actionType: row.action_type,
    messageText: row.message_text,
    replyToMessageId: row.reply_to_message_id,
    payloadSha256: row.payload_sha256,
    state: row.state,
    providerMessageId: row.provider_message_id,
    httpStatus: row.http_status,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    createdAt: toIso(row.created_at),
    dispatchedAt: row.dispatched_at ? toIso(row.dispatched_at) : null,
    completedAt: row.completed_at ? toIso(row.completed_at) : null,
    updatedAt: toIso(row.updated_at),
  });
}

/**
 * Durable PostgreSQL-backed SendLedger store for Human Outbound Replies (Migration 107).
 *
 * Guarantees:
 * - Atomic idempotency reservation (`UNIQUE (workspace_id, connection_id, idempotency_key)`)
 *   BEFORE any outbound HTTP request leaves the process.
 * - Append-only event journal (`outbound_message_dispatch_event`) and `audit_record` trail (I-05).
 * - Never auto-replays `RESERVED`, `DISPATCH_STARTED`, `AMBIGUOUS`, or `MANUAL_REVIEW_REQUIRED`.
 */
export class PgOutboundDispatchStore implements OutboundDispatchStorePort {
  constructor(
    private readonly db: PostgresService,
    private readonly sourceStore?: PgSourceIntegrationStore | null,
  ) {}

  async reserve(input: ReserveOutboundDispatchInput): Promise<ReserveOutboundDispatchOutcome> {
    return this.db.withTransaction(async (tx) => {
      // Serialize concurrent reservation attempts for the exact same (workspace, connection, idempotency_key)
      // so simultaneous requests return deterministic 409/200 outcomes instead of PG 23505.
      const lockKey = `outbound-dispatch:${input.workspaceId}:${input.connectionId}:${input.idempotencyKey}`;
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [lockKey]);

      const existingRes = await tx.query<DispatchRow>(
        `SELECT * FROM outbound_message_dispatch
          WHERE workspace_id = $1 AND connection_id = $2::uuid AND idempotency_key = $3
          FOR UPDATE`,
        [input.workspaceId, input.connectionId, input.idempotencyKey],
      );
      const existing = existingRes.rows[0];
      if (existing) {
        const record = toRecord(existing);
        if (existing.payload_sha256 !== input.payloadSha256 || existing.conversation_id !== input.conversationId) {
          return { status: 'CONFLICT_PAYLOAD_MISMATCH', record };
        }
        if (existing.state === 'CONFIRMED') {
          return { status: 'REPLAY_CONFIRMED', record };
        }
        if (existing.state === 'FAILED') {
          return { status: 'REPLAY_FAILED', record };
        }
        return { status: 'CONFLICT_IN_FLIGHT_OR_AMBIGUOUS', record };
      }

      const id = randomUUID();
      const inserted = await tx.query<DispatchRow>(
        `INSERT INTO outbound_message_dispatch (
           id, workspace_id, connection_id, provider, page_id, conversation_id,
           idempotency_key, actor_user_id, actor_role, origin, action_type,
           message_text, reply_to_message_id, payload_sha256, state
         ) VALUES (
           $1::uuid, $2, $3::uuid, $4, $5, $6,
           $7, $8, $9, 'human_operator', 'reply_inbox',
           $10, $11, $12, 'RESERVED'
         )
         RETURNING *`,
        [
          id,
          input.workspaceId,
          input.connectionId,
          input.provider,
          input.pageId,
          input.conversationId,
          input.idempotencyKey,
          input.actorUserId,
          input.actorRole,
          input.messageText,
          input.replyToMessageId,
          input.payloadSha256,
        ],
      );
      const record = toRecord(inserted.rows[0]!);

      await tx.query(
        `INSERT INTO outbound_message_dispatch_event (
           dispatch_id, workspace_id, sequence, event_state, actor_user_id, evidence_json
         ) VALUES
           ($1::uuid, $2, 1, 'PLANNED', $3, $4::jsonb),
           ($1::uuid, $2, 2, 'RESERVED', $3, $5::jsonb)`,
        [
          record.id,
          record.workspaceId,
          record.actorUserId,
          JSON.stringify({ origin: 'human_operator', pageId: record.pageId, conversationId: record.conversationId }),
          JSON.stringify({ idempotencyKey: record.idempotencyKey, payloadSha256: record.payloadSha256 }),
        ],
      );

      return { status: 'RESERVED', record };
    });
  }

  async markDispatchStarted(
    workspaceId: string,
    dispatchId: string,
    actorUserId: string,
  ): Promise<OutboundMessageDispatchRecord> {
    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<DispatchRow>(
        `UPDATE outbound_message_dispatch
            SET state = 'DISPATCH_STARTED',
                dispatched_at = NOW(),
                updated_at = NOW()
          WHERE workspace_id = $1 AND id = $2::uuid AND state = 'RESERVED'
          RETURNING *`,
        [workspaceId, dispatchId],
      );
      const row = updated.rows[0];
      if (!row) {
        throw new HumanOutboundReplyError('SEND_IN_FLIGHT_OR_AMBIGUOUS', 409, 'Dispatch is not in RESERVED state', dispatchId);
      }
      await tx.query(
        `INSERT INTO outbound_message_dispatch_event (
           dispatch_id, workspace_id, sequence, event_state, actor_user_id, evidence_json
         ) VALUES (
           $1::uuid, $2,
           COALESCE((SELECT MAX(sequence) FROM outbound_message_dispatch_event WHERE dispatch_id = $1::uuid), 0) + 1,
           'DISPATCH_STARTED', $3, $4::jsonb
         )`,
        [dispatchId, workspaceId, actorUserId, JSON.stringify({ provider: row.provider, pageId: row.page_id })],
      );
      return toRecord(row);
    });
  }

  async recordOutcome(
    workspaceId: string,
    dispatchId: string,
    actorUserId: string,
    outcome: {
      readonly state: 'CONFIRMED' | 'FAILED' | 'AMBIGUOUS';
      readonly providerMessageId?: string | null;
      readonly httpStatus?: number | null;
      readonly errorCode?: string | null;
      readonly errorMessage?: string | null;
      readonly evidence?: Record<string, unknown>;
    },
  ): Promise<OutboundMessageDispatchRecord> {
    return this.db.withTransaction(async (tx) => {
      const updated = await tx.query<DispatchRow>(
        `UPDATE outbound_message_dispatch
            SET state = $3,
                provider_message_id = $4,
                http_status = $5,
                error_code = $6,
                error_message = $7,
                completed_at = NOW(),
                updated_at = NOW()
          WHERE workspace_id = $1 AND id = $2::uuid AND state = 'DISPATCH_STARTED'
          RETURNING *`,
        [
          workspaceId,
          dispatchId,
          outcome.state,
          outcome.providerMessageId ?? null,
          outcome.httpStatus ?? null,
          outcome.errorCode ?? null,
          outcome.errorMessage ?? null,
        ],
      );
      const row = updated.rows[0];
      if (!row) {
        throw new HumanOutboundReplyError('SEND_IN_FLIGHT_OR_AMBIGUOUS', 409, 'Dispatch is not in DISPATCH_STARTED state', dispatchId);
      }

      const safeEvidence = {
        provider: row.provider,
        pageId: row.page_id,
        conversationId: row.conversation_id,
        httpStatus: outcome.httpStatus ?? null,
        providerMessageId: outcome.providerMessageId ?? null,
        errorCode: outcome.errorCode ?? null,
        ...(outcome.evidence ?? {}),
      };

      await tx.query(
        `INSERT INTO outbound_message_dispatch_event (
           dispatch_id, workspace_id, sequence, event_state, actor_user_id, evidence_json
         ) VALUES (
           $1::uuid, $2,
           COALESCE((SELECT MAX(sequence) FROM outbound_message_dispatch_event WHERE dispatch_id = $1::uuid), 0) + 1,
           $3, $4, $5::jsonb
         )`,
        [dispatchId, workspaceId, outcome.state, actorUserId, JSON.stringify(safeEvidence)],
      );

      await tx.query(
        `INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, new_value, event_type)
         VALUES ('outbound-message-dispatch', $1, $2, $3, $4::jsonb, $5)`,
        [
          dispatchId,
          workspaceId,
          actorUserId,
          JSON.stringify(safeEvidence),
          `outbound.reply.${outcome.state.toLowerCase()}`,
        ],
      );

      return toRecord(row);
    });
  }

  async listForConversation(
    workspaceId: string,
    connectionId: string,
    conversationId: string,
    limit = 50,
  ): Promise<readonly OutboundMessageDispatchRecord[]> {
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
    const result = await this.db.query<DispatchRow>(
      `SELECT * FROM outbound_message_dispatch
        WHERE workspace_id = $1 AND connection_id = $2::uuid AND conversation_id = $3
        ORDER BY created_at DESC
        LIMIT $4`,
      [workspaceId, connectionId, conversationId, bounded],
    );
    return result.rows.map(toRecord);
  }

  async isWorkspaceKillSwitchActive(workspaceId: string): Promise<boolean> {
    const wf = await this.db.query<{ kill_switch_active: boolean }>(
      `SELECT kill_switch_active FROM workflow_automation_workspace_state WHERE workspace_id = $1`,
      [workspaceId],
    );
    if (wf.rows[0]?.kill_switch_active === true) return true;

    const adaptive = await this.db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM adaptive_kill_switch
        WHERE workspace_id = $1
          AND killed = TRUE
          AND provider IN ('all', 'pancake')`,
      [workspaceId],
    );
    return Number(adaptive.rows[0]?.cnt ?? '0') > 0;
  }

  async isConnectionWriteEnabled(workspaceId: string, connectionId: string): Promise<boolean | null> {
    const res = await this.db.query<{ allowed_capabilities: string[]; state: string }>(
      `SELECT allowed_capabilities, state FROM connector_credential
        WHERE workspace_id = $1 AND connection_id = $2::uuid`,
      [workspaceId, connectionId],
    );
    const row = res.rows[0];
    if (!row) return null;
    return row.state === 'active' && Array.isArray(row.allowed_capabilities) && row.allowed_capabilities.includes('write');
  }

  /**
   * Immediately projects a CONFIRMED human outbound reply into `source_receipt`, `commercial_envelope`,
   * and `conversation_head_projection` so the sent bubble renders instantaneously in the Inbox thread
   * and deduplicates cleanly when the next Pancake sync observes the same `provider_message_id`.
   */
  async projectConfirmedReply(
    actor: AuthContext,
    dispatch: OutboundMessageDispatchRecord,
    displayName?: string | null,
  ): Promise<void> {
    if (!this.sourceStore) return;
    const messageId = dispatch.providerMessageId ?? `outbound:${dispatch.id}`;
    const occurredAt = dispatch.completedAt ?? dispatch.createdAt;
    const receiptId = `pancake:outbound:${dispatch.pageId}:${messageId}`;
    await this.sourceStore.intake(
      actor,
      dispatch.connectionId,
      {
        schemaVersion: 1,
        provider: 'pancake',
        route: 'pancake-page-api',
        sourceAuthority: 'authorized_live_api',
        synthetic: false,
        verification: 'UNVERIFIED',
        completeness: 'UNKNOWN',
        accountId: dispatch.pageId,
        receiptId,
        displayName: displayName?.trim() || dispatch.conversationId,
        observedAt: occurredAt,
        occurredAt,
        lifecycle: 'upsert-observed',
        native: {
          system: 'pancake',
          pageId: dispatch.pageId,
          conversationId: dispatch.conversationId,
          messageId,
          eventId: null,
          revision: null,
        },
        rawPayload: {
          speaker: 'staff',
          utterance: dispatch.messageText,
          original: {
            connector: 'pancake-page-token-api',
            messageId,
            conversationId: dispatch.conversationId,
            origin: 'human_operator',
            outboundDispatchId: dispatch.id,
            adminId: dispatch.actorUserId,
            ...(dispatch.replyToMessageId ? { replyToMessageId: dispatch.replyToMessageId } : {}),
            noCommercialLeadSeed: true,
          },
        },
      },
      { claimResponsibility: false, retainWithoutLead: true },
    );
  }

  async setConnectionWriteCapability(
    actor: AuthContext,
    connectionId: string,
    enabled: boolean,
  ): Promise<{ readonly connectionId: string; readonly writeEnabled: boolean; readonly allowedCapabilities: readonly string[] }> {
    return this.db.withTransaction(async (tx) => {
      const member = await tx.query(
        `SELECT m.id FROM memberships m
           JOIN platform_user u ON u.id = m.user_id
          WHERE m.workspace_id = $1
            AND m.user_id::text = $2
            AND m.base_role = 'admin'
            AND m.status = 'active'
            AND m.revoked_at IS NULL
            AND u.status = 'active'
          FOR SHARE OF m, u`,
        [actor.workspaceId, actor.userId],
      );
      if (!member.rowCount) {
        throw new HumanOutboundReplyError('FORBIDDEN', 403, 'Active workspace admin membership required');
      }

      const conn = await tx.query<{ id: string; provider: string; route: string; status: string; page_id: string }>(
        `SELECT id, provider, route, status, page_id FROM source_connection
          WHERE workspace_id = $1 AND id = $2::uuid
          FOR SHARE`,
        [actor.workspaceId, connectionId],
      );
      const source = conn.rows[0];
      if (!source || source.provider !== 'pancake' || source.route !== 'pancake-page-api' || source.status !== 'active') {
        throw new HumanOutboundReplyError('CONNECTION_NOT_FOUND', 404, 'Active Pancake Page API connection not found');
      }

      const credRes = await tx.query<{ connector_id: string; allowed_capabilities: string[]; state: string }>(
        `SELECT connector_id, allowed_capabilities, state FROM connector_credential
          WHERE workspace_id = $1 AND connection_id = $2::uuid
          FOR UPDATE`,
        [actor.workspaceId, connectionId],
      );
      const cred = credRes.rows[0];
      if (!cred || cred.state !== 'active' || cred.connector_id !== 'pancake-page-token-api') {
        throw new HumanOutboundReplyError('CREDENTIAL_UNAVAILABLE', 403, 'Active Pancake Page Token credential not found');
      }

      const current = new Set(cred.allowed_capabilities ?? []);
      if (enabled) current.add('write');
      else current.delete('write');
      const nextCaps = [...current];
      if (nextCaps.length === 0) {
        throw new HumanOutboundReplyError('INPUT_INVALID', 400, 'Credential must retain at least one capability');
      }

      await tx.query(
        `UPDATE connector_credential
            SET allowed_capabilities = $3::text[]
          WHERE workspace_id = $1 AND connection_id = $2::uuid`,
        [actor.workspaceId, connectionId, nextCaps],
      );

      await tx.query(
        `INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, new_value, event_type)
         VALUES ('connector-credential', $1, $2, $3, $4::jsonb, $5)`,
        [
          connectionId,
          actor.workspaceId,
          actor.userId,
          JSON.stringify({ provider: 'pancake', pageId: source.page_id, writeEnabled: enabled, allowedCapabilities: nextCaps }),
          enabled ? 'connector.credential.enable_human_outbound_write' : 'connector.credential.disable_human_outbound_write',
        ],
      );

      return Object.freeze({
        connectionId,
        writeEnabled: enabled,
        allowedCapabilities: Object.freeze(nextCaps),
      });
    });
  }
}
