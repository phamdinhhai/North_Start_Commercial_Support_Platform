/**
 * §5 Durable PostgreSQL Native Pancake Chat Webhook Admission Store.
 * Reuses canonical schema 090 tables (`adaptive_acquisition_route`, `adaptive_route_receipt`,
 * `adaptive_reconciled_record`, `adaptive_acquisition_job`, `audit_record`) — zero new migrations.
 *
 * Guarantees:
 * - Atomic `pg_advisory_xact_lock` serializing concurrent webhook deliveries per (workspace, connection, conversation/request).
 * - Atomic unique `request_id` idempotency and monotonic `conversation.version` tracking (`version > lastProcessedVersion`).
 * - Persists protected payload evidence AND enqueues a durable targeted `adaptive_acquisition_job` surviving restart BEFORE ACK.
 * - Rolling 30-minute suspension-risk health monitoring (Pancake suspends at >80% error rate AND >=300 failures in 30m).
 */

import { createHash, randomUUID } from 'node:crypto';
import type { PostgresService } from '../postgres/postgres.service';
import type {
  PancakeChatWebhookAdmissionStore,
  PancakeChatWebhookAtomicResult,
  PancakeChatWebhookBinding,
  PancakeChatWebhookDurableRecord,
} from '../../ports/pancake-webhook';

export interface WebhookSuspensionHealth {
  readonly connectionId: string;
  readonly totalCalls30m: number;
  readonly failedCalls30m: number;
  readonly errorRate30m: number;
  readonly suspensionRisk: 'healthy' | 'elevated' | 'critical_auto_suspend_imminent';
}

export class PgPancakeWebhookAdmissionStore implements PancakeChatWebhookAdmissionStore {
  private readonly bindings = new Map<string, PancakeChatWebhookBinding>();
  private readonly healthEvents = new Map<string, Array<{ readonly tsMs: number; readonly ok: boolean }>>();

  constructor(
    private readonly db: PostgresService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  registerBinding(binding: PancakeChatWebhookBinding): void {
    this.bindings.set(binding.connectionId, Object.freeze({ ...binding }));
  }

  async getBinding(connectionId: string): Promise<PancakeChatWebhookBinding | null> {
    const local = this.bindings.get(connectionId);
    if (local) return local;
    const row = (await this.db.query<{
      workspace_id: string; id: string; page_id: string; status: string;
    }>(
      `SELECT workspace_id, id::text AS id, page_id, status FROM source_connection WHERE id::text = $1 LIMIT 1`,
      [connectionId],
    )).rows[0];
    if (!row) return null;
    // DB-only connection without registered per-connection callback secret remains fail-closed.
    return null;
  }

  async hasRequestId(workspaceId: string, connectionId: string, requestId: string): Promise<boolean> {
    const key = `pk-wh-req:${connectionId}:${requestId}`;
    const r = await this.db.query<{ found: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM adaptive_route_receipt
          WHERE workspace_id=$1 AND canonical_key=$2
       ) AS found`,
      [workspaceId, key],
    );
    return r.rows[0]?.found === true;
  }

  async getConversationVersion(workspaceId: string, connectionId: string, conversationId: string): Promise<number | null> {
    const key = `pk-wh-conv:${connectionId}:${conversationId}`;
    const r = await this.db.query<{ latest_source_version: string | null }>(
      `SELECT latest_source_version FROM adaptive_reconciled_record
        WHERE workspace_id=$1 AND canonical_key=$2`,
      [workspaceId, key],
    );
    const raw = r.rows[0]?.latest_source_version;
    if (!raw) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : null;
  }

  async persistAdmission(record: PancakeChatWebhookDurableRecord): Promise<void> {
    await this.admitAtomic(record);
  }

  async admitAtomic(record: PancakeChatWebhookDurableRecord): Promise<PancakeChatWebhookAtomicResult> {
    const routeId = `pk-webhook:${record.connectionId}`;
    const reqCanonicalKey = record.requestId
      ? `pk-wh-req:${record.connectionId}:${record.requestId}`
      : `pk-wh-adm:${record.connectionId}:${record.admissionId}`;
    const convCanonicalKey = record.conversationId
      ? `pk-wh-conv:${record.connectionId}:${record.conversationId}`
      : null;

    return this.db.withTransaction(async (tx) => {
      // Serialize concurrent deliveries for same connection + conversation/request atomically
      const lockScope = JSON.stringify([
        'pk-wh',
        record.workspaceId,
        record.connectionId,
        record.conversationId ?? record.requestId ?? record.admissionId,
      ]);
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockScope]);

      // Ensure durable webhook route row exists (needed for FK on adaptive_acquisition_job & worker claimLease)
      await tx.query(
        `INSERT INTO adaptive_acquisition_route (
           workspace_id, route_id, connection_id, provider, account_or_resource, object_type,
           route_family, acquisition_modes, allowed_scope, qualification_state, retention_policy, cost_estimate, rate_limit_behavior,
           replay_support, authority_precedence, content_privacy_boundary, created_at, updated_at
         ) VALUES ($1,$2,$3,'pancake',$4,'conversation_message','provider_webhook_push',ARRAY['ongoing_events','backfill'],ARRAY['messages.read'],'QUALIFIED_OFFLINE','30d_raw_protected','zero_native','push_5s_ack','non_replayable_reconcile_rest',90,'metadata_only_adr009',$5,$5)
         ON CONFLICT (workspace_id, route_id) DO NOTHING`,
        [record.workspaceId, routeId, record.connectionId, record.pageId, record.receivedAt],
      );

      if (record.requestId) {
        const dup = await tx.query<{ found: boolean }>(
          `SELECT EXISTS(
             SELECT 1 FROM adaptive_route_receipt WHERE workspace_id=$1 AND canonical_key=$2
           ) AS found`,
          [record.workspaceId, reqCanonicalKey],
        );
        if (dup.rows[0]?.found === true) {
          return { disposition: 'duplicate_request_id', queuedJobId: null };
        }
      }

      if (record.eventType === 'conversation' && convCanonicalKey && record.version !== null) {
        const existing = (await tx.query<{ latest_source_version: string | null }>(
          `SELECT latest_source_version FROM adaptive_reconciled_record
            WHERE workspace_id=$1 AND canonical_key=$2 FOR UPDATE`,
          [record.workspaceId, convCanonicalKey],
        )).rows[0];
        const prevVersion = existing?.latest_source_version !== null && existing?.latest_source_version !== undefined
          ? Number(existing.latest_source_version)
          : null;
        if (prevVersion !== null && Number.isSafeInteger(prevVersion) && record.version <= prevVersion) {
          await tx.query(
            `INSERT INTO adaptive_route_receipt (
               receipt_id, workspace_id, canonical_key, route_id, route_family, authority_precedence,
               provider, account_or_resource, object_type, native_key, source_version, effective_at,
               occurred_at, content_digest, raw_payload, disposition
             ) VALUES ($1,$2,$3,$4,'provider_webhook_push',90,'pancake',$5,'conversation_message',$6,$7,$8,$8,$9,$10::jsonb,'late_older_ignored')`,
            [
              randomUUID(), record.workspaceId, reqCanonicalKey, routeId, record.pageId,
              record.conversationId ?? record.admissionId, String(record.version), record.receivedAt,
              record.payloadDigest, JSON.stringify({ eventType: record.eventType, requestId: record.requestId, version: record.version, staleIgnored: true }),
            ],
          );
          return { disposition: 'stale_version_ignored', lastProcessedVersion: prevVersion, queuedJobId: null };
        }
      }

      // Persist protected webhook receipt (append-only I-05)
      const safePayload = {
        admissionId: record.admissionId,
        eventType: record.eventType,
        pageId: record.pageId,
        requestId: record.requestId,
        conversationId: record.conversationId,
        version: record.version,
        payloadDigest: record.payloadDigest,
        receivedAt: record.receivedAt,
        protectedEvent: record.protectedPayload ?? null,
      };
      await tx.query(
        `INSERT INTO adaptive_route_receipt (
           receipt_id, workspace_id, canonical_key, route_id, route_family, authority_precedence,
           provider, account_or_resource, object_type, native_key, source_version, effective_at,
           occurred_at, content_digest, raw_payload, disposition
         ) VALUES ($1,$2,$3,$4,'provider_webhook_push',90,'pancake',$5,'conversation_message',$6,$7,$8,$8,$9,$10::jsonb,'admitted')`,
        [
          randomUUID(), record.workspaceId, reqCanonicalKey, routeId, record.pageId,
          record.conversationId ?? record.admissionId, record.version !== null ? String(record.version) : null,
          record.receivedAt, record.payloadDigest, JSON.stringify(safePayload),
        ],
      );

      // Update monotonic conversation version watermark if conversation event
      if (record.eventType === 'conversation' && convCanonicalKey && record.version !== null) {
        await tx.query(
          `INSERT INTO adaptive_reconciled_record (
             workspace_id, canonical_key, provider, account_or_resource, object_type, native_key,
             partition_day, lifecycle_state, latest_effective_at, latest_source_version, occurred_at,
             first_ingested_at, last_ingested_at, observed_via_routes, observed_via_families,
             receipt_ids, resolved_fields, field_provenance, conflicts, has_visible_conflict
           ) VALUES ($1,$2,'pancake',$3,'conversation_message',$4,$5,'active',$6,$7,$6,$6,$6,ARRAY[$8],ARRAY['provider_webhook_push'],ARRAY[$9],$10::jsonb,'{}'::jsonb,'[]'::jsonb,FALSE)
           ON CONFLICT (workspace_id, canonical_key) DO UPDATE SET
             latest_source_version = EXCLUDED.latest_source_version,
             latest_effective_at = EXCLUDED.latest_effective_at,
             last_ingested_at = EXCLUDED.last_ingested_at,
             resolved_fields = EXCLUDED.resolved_fields`,
          [
            record.workspaceId, convCanonicalKey, record.pageId, record.conversationId!,
            record.receivedAt.slice(0, 10), record.receivedAt, String(record.version), routeId,
            record.admissionId,
            JSON.stringify({ lastAdmissionId: record.admissionId, lastRequestId: record.requestId, eventType: record.eventType }),
          ],
        );
      }

      // Enqueue durable targeted acquisition/reconciliation job with full identifiers surviving restart
      const jobId = randomUUID();
      const idempotencyKey = createHash('sha256')
        .update(`pk-wh-job\0${record.workspaceId}\0${record.connectionId}\0${record.admissionId}`, 'utf8')
        .digest('hex');
      const existingJob = (await tx.query<{ job_id: string }>(
        `SELECT job_id::text AS job_id FROM adaptive_acquisition_job
          WHERE workspace_id=$1 AND idempotency_key=$2
            AND status NOT IN ('failed','cancelled','denied','expired')
          LIMIT 1`,
        [record.workspaceId, idempotencyKey],
      )).rows[0];
      if (existingJob) {
        return { disposition: 'admitted', queuedJobId: existingJob.job_id };
      }
      const jobRow = (await tx.query<{ job_id: string }>(
        `INSERT INTO adaptive_acquisition_job (
           job_id, workspace_id, route_id, idempotency_key, provider, account_or_resource,
           object_type, mode, priority_rank, status, requested_by, checkpoint_cursor,
           execution_receipt, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,'pancake',$5,'conversation_message','ongoing_events',10,'queued','system_scheduler',$6,$7::jsonb,$8,$8)
         RETURNING job_id::text AS job_id`,
        [
          jobId, record.workspaceId, routeId, idempotencyKey, record.pageId,
          JSON.stringify({ pageId: record.pageId, conversationId: record.conversationId, eventType: record.eventType, version: record.version, requestId: record.requestId }),
          JSON.stringify({ source: 'pancake_native_webhook', admissionId: record.admissionId, payloadDigest: record.payloadDigest, eventType: record.eventType }),
          record.receivedAt,
        ],
      )).rows[0]!;

      return { disposition: 'admitted', queuedJobId: jobRow.job_id };
    });
  }

  async recordDeliveryHealth(connectionId: string, ok: boolean, occurredAtIso: string): Promise<void> {
    const tsMs = Date.parse(occurredAtIso) || this.now().getTime();
    const cutoff = tsMs - 30 * 60 * 1000;
    const arr = (this.healthEvents.get(connectionId) ?? []).filter((e) => e.tsMs >= cutoff);
    arr.push({ tsMs, ok });
    this.healthEvents.set(connectionId, arr);
  }

  getSuspensionHealth(connectionId: string): WebhookSuspensionHealth {
    const cutoff = this.now().getTime() - 30 * 60 * 1000;
    const arr = (this.healthEvents.get(connectionId) ?? []).filter((e) => e.tsMs >= cutoff);
    const total = arr.length;
    const failed = arr.filter((e) => !e.ok).length;
    const rate = total > 0 ? failed / total : 0;
    // Official Pancake webhook.yaml auto-suspends at >80% error rate AND >=300 failed calls in 30m
    const suspensionRisk: WebhookSuspensionHealth['suspensionRisk'] =
      failed >= 250 && rate > 0.75
        ? 'critical_auto_suspend_imminent'
        : failed >= 50 || rate > 0.5
          ? 'elevated'
          : 'healthy';
    return Object.freeze({
      connectionId,
      totalCalls30m: total,
      failedCalls30m: failed,
      errorRate30m: Number(rate.toFixed(4)),
      suspensionRisk,
    });
  }
}
