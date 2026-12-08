/**
 * Durable PostgreSQL Connector Checkpoint Store (GR05-F04 / §6 / migration 053).
 *
 * Stores workspace/connection/connector/resourceScope-isolated incremental sync
 * checkpoints in `connector_sync_checkpoint` with atomic upsert, monotonic
 * watermark preservation, and optimistic lease fencing.
 */

import { randomUUID } from 'node:crypto';
import {
  resolveMonotonicWatermark,
  type AdvanceConnectorCheckpointInput,
  type ClaimConnectorCheckpointLeaseInput,
  type ConnectorCheckpointCursorStrategy,
  type ConnectorCheckpointKey,
  type ConnectorCheckpointLease,
  type ConnectorCheckpointStorePort,
  type ConnectorSyncCheckpoint,
} from '../../ports/connector-destination';
import type { ConnectorSyncOutcome } from '../../ports/integration-sync';
import type { PostgresService } from '../postgres/postgres.service';

const UNINITIALIZED_WATERMARK = '__lease_uninitialized__';
const LEASE_ONLY_OUTCOME = 'lease_only';
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const ALLOWED_STRATEGIES: ReadonlySet<ConnectorCheckpointCursorStrategy> = new Set([
  'opaque_token',
  'updated_at_watermark',
  'composite_cursor',
  'reporting_window',
  'watermark',
]);

interface CheckpointRow {
  workspace_id: string;
  connection_id: string;
  connector_id: string;
  resource_scope: string;
  cursor_watermark: string;
  cursor_strategy: ConnectorCheckpointCursorStrategy;
  records_persisted_total: string | number;
  last_sync_outcome: string;
  lease_owner: string | null;
  lease_token: string | null;
  lease_until: Date | string | null;
  updated_at: Date | string;
}

const toIso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const toNullableIso = (v: Date | string | null): string | null => (v === null ? null : toIso(v));

function assertSafeToken(value: string, fieldName: string, maxLen: number): string {
  if (typeof value !== 'string') throw new Error(`CHECKPOINT_INPUT_INVALID:${fieldName}`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error(`CHECKPOINT_INPUT_INVALID:${fieldName}`);
  }
  return trimmed;
}

function validateKey(key: ConnectorCheckpointKey): ConnectorCheckpointKey {
  return {
    workspaceId: assertSafeToken(key.workspaceId, 'workspaceId', 128),
    connectionId: assertSafeToken(key.connectionId, 'connectionId', 128),
    connectorId: assertSafeToken(key.connectorId, 'connectorId', 128),
    resourceScope: assertSafeToken(key.resourceScope, 'resourceScope', 256),
  };
}

function rowToCheckpoint(row: CheckpointRow): ConnectorSyncCheckpoint {
  return Object.freeze({
    workspaceId: row.workspace_id,
    connectionId: row.connection_id,
    connectorId: row.connector_id,
    resourceScope: row.resource_scope,
    cursorWatermark: row.cursor_watermark,
    cursorStrategy: row.cursor_strategy,
    recordsPersistedTotal: Number(row.records_persisted_total),
    lastSyncOutcome: row.last_sync_outcome as ConnectorSyncOutcome,
    leaseOwner: row.lease_owner,
    leaseToken: row.lease_token,
    leaseUntil: toNullableIso(row.lease_until),
    updatedAt: toIso(row.updated_at),
  });
}

export class PgConnectorCheckpointStore implements ConnectorCheckpointStorePort {
  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getCheckpoint(key: ConnectorCheckpointKey): Promise<ConnectorSyncCheckpoint | null> {
    const k = validateKey(key);
    const res = await this.db.query<CheckpointRow>(
      `SELECT * FROM connector_sync_checkpoint
        WHERE workspace_id = $1 AND connection_id = $2
          AND connector_id = $3 AND resource_scope = $4`,
      [k.workspaceId, k.connectionId, k.connectorId, k.resourceScope],
    );
    const row = res.rows[0];
    if (!row || row.cursor_watermark === UNINITIALIZED_WATERMARK) return null;
    return rowToCheckpoint(row);
  }

  async claimLease(
    key: ConnectorCheckpointKey,
    input: ClaimConnectorCheckpointLeaseInput,
  ): Promise<ConnectorCheckpointLease | null> {
    const k = validateKey(key);
    const leaseOwner = assertSafeToken(input.leaseOwner, 'leaseOwner', 128);
    if (!Number.isSafeInteger(input.ttlMs) || input.ttlMs <= 0) {
      throw new Error('CHECKPOINT_LEASE_INVALID:ttlMs');
    }
    const nowDate = input.now ?? this.now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    const leaseToken = randomUUID();
    const leaseUntil = new Date(nowMs + input.ttlMs).toISOString();

    return this.db.withTransaction(async (tx) => {
      const existingRes = await tx.query<CheckpointRow>(
        `SELECT * FROM connector_sync_checkpoint
          WHERE workspace_id = $1 AND connection_id = $2
            AND connector_id = $3 AND resource_scope = $4
          FOR UPDATE`,
        [k.workspaceId, k.connectionId, k.connectorId, k.resourceScope],
      );
      const existing = existingRes.rows[0];
      if (existing) {
        const leaseUntilMs = existing.lease_until ? Date.parse(toIso(existing.lease_until)) : 0;
        const activeForeignLease =
          existing.lease_token !== null &&
          leaseUntilMs > nowMs &&
          existing.lease_owner !== leaseOwner;
        if (activeForeignLease) return null;

        await tx.query(
          `UPDATE connector_sync_checkpoint
              SET lease_owner = $5, lease_token = $6::uuid, lease_until = $7::timestamptz,
                  updated_at = $8::timestamptz
            WHERE workspace_id = $1 AND connection_id = $2
              AND connector_id = $3 AND resource_scope = $4`,
          [k.workspaceId, k.connectionId, k.connectorId, k.resourceScope, leaseOwner, leaseToken, leaseUntil, nowIso],
        );
        return Object.freeze({ leaseOwner, leaseToken, leaseUntil });
      }

      await tx.query(
        `INSERT INTO connector_sync_checkpoint (
            workspace_id, connection_id, connector_id, resource_scope,
            cursor_watermark, cursor_strategy, records_persisted_total, last_sync_outcome,
            lease_owner, lease_token, lease_until, updated_at
          ) VALUES ($1, $2, $3, $4, $5, 'watermark', 0, $6, $7, $8::uuid, $9::timestamptz, $10::timestamptz)`,
        [
          k.workspaceId, k.connectionId, k.connectorId, k.resourceScope,
          UNINITIALIZED_WATERMARK, LEASE_ONLY_OUTCOME, leaseOwner, leaseToken, leaseUntil, nowIso,
        ],
      );
      return Object.freeze({ leaseOwner, leaseToken, leaseUntil });
    });
  }

  async releaseLease(key: ConnectorCheckpointKey, leaseToken: string): Promise<boolean> {
    const k = validateKey(key);
    if (typeof leaseToken !== 'string' || !UUID_RE.test(leaseToken)) return false;
    const res = await this.db.query(
      `UPDATE connector_sync_checkpoint
          SET lease_owner = NULL, lease_token = NULL, lease_until = NULL, updated_at = $6::timestamptz
        WHERE workspace_id = $1 AND connection_id = $2
          AND connector_id = $3 AND resource_scope = $4 AND lease_token = $5::uuid`,
      [k.workspaceId, k.connectionId, k.connectorId, k.resourceScope, leaseToken, this.now().toISOString()],
    );
    return res.rowCount === 1;
  }

  async advanceCheckpoint(
    key: ConnectorCheckpointKey,
    update: AdvanceConnectorCheckpointInput,
  ): Promise<ConnectorSyncCheckpoint> {
    const k = validateKey(key);
    const candidateWatermark = assertSafeToken(update.cursorWatermark, 'cursorWatermark', 4096);
    const syncOutcome = assertSafeToken(update.syncOutcome, 'syncOutcome', 64);
    const strategy: ConnectorCheckpointCursorStrategy = update.cursorStrategy ?? 'watermark';
    if (!ALLOWED_STRATEGIES.has(strategy)) {
      throw new Error('CHECKPOINT_INPUT_INVALID:cursorStrategy');
    }
    const delta = Number.isFinite(update.recordsPersistedDelta)
      ? Math.max(0, Math.trunc(update.recordsPersistedDelta))
      : 0;
    const updatedAtIso = Number.isFinite(Date.parse(update.updatedAt))
      ? new Date(update.updatedAt).toISOString()
      : this.now().toISOString();
    const nowMs = this.now().getTime();

    return this.db.withTransaction(async (tx) => {
      const existingRes = await tx.query<CheckpointRow>(
        `SELECT * FROM connector_sync_checkpoint
          WHERE workspace_id = $1 AND connection_id = $2
            AND connector_id = $3 AND resource_scope = $4
          FOR UPDATE`,
        [k.workspaceId, k.connectionId, k.connectorId, k.resourceScope],
      );
      const existing = existingRes.rows[0];
      if (existing) {
        const leaseUntilMs = existing.lease_until ? Date.parse(toIso(existing.lease_until)) : 0;
        if (existing.lease_token !== null && leaseUntilMs > nowMs) {
          const tokenMatch = update.leaseToken === existing.lease_token;
          const ownerMatch = !update.leaseOwner || update.leaseOwner === existing.lease_owner;
          if (!tokenMatch || !ownerMatch) {
            throw new Error('CHECKPOINT_LEASE_CONFLICT');
          }
        }
      }

      const existingWatermark =
        existing && existing.cursor_watermark !== UNINITIALIZED_WATERMARK
          ? existing.cursor_watermark
          : null;
      const effectiveStrategy: ConnectorCheckpointCursorStrategy =
        update.cursorStrategy ?? (existing && existing.cursor_watermark !== UNINITIALIZED_WATERMARK ? existing.cursor_strategy : 'watermark');
      const nextWatermark = resolveMonotonicWatermark(existingWatermark, candidateWatermark, effectiveStrategy);
      const nextTotal = (existing ? Number(existing.records_persisted_total) : 0) + delta;

      const saved = await tx.query<CheckpointRow>(
        `INSERT INTO connector_sync_checkpoint (
            workspace_id, connection_id, connector_id, resource_scope,
            cursor_watermark, cursor_strategy, records_persisted_total, last_sync_outcome,
            lease_owner, lease_token, lease_until, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::uuid, NULL, $11::timestamptz)
          ON CONFLICT (workspace_id, connection_id, connector_id, resource_scope) DO UPDATE SET
            cursor_watermark = EXCLUDED.cursor_watermark,
            cursor_strategy = EXCLUDED.cursor_strategy,
            records_persisted_total = EXCLUDED.records_persisted_total,
            last_sync_outcome = EXCLUDED.last_sync_outcome,
            updated_at = EXCLUDED.updated_at
          RETURNING *`,
        [
          k.workspaceId, k.connectionId, k.connectorId, k.resourceScope,
          nextWatermark, effectiveStrategy, nextTotal, syncOutcome,
          update.leaseOwner ?? null,
          update.leaseToken && UUID_RE.test(update.leaseToken) ? update.leaseToken : null,
          updatedAtIso,
        ],
      );
      return rowToCheckpoint(saved.rows[0]!);
    });
  }
}
