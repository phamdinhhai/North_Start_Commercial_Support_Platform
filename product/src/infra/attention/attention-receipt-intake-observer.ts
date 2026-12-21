/**
 * R4.16.4 Attention Receipt-Intake Observer Hook (same-transaction infra wiring).
 *
 * Bridges accepted `source_receipt` commits inside `PgSourceIntegrationStore.intake`
 * into `PgAttentionStore.observeReceiptInTx` without mutating CE-1 / ownership or
 * writing/querying Attention tables when the feature flag is OFF (`ADR-007`).
 *
 * Scope boundary:
 *   - SourceContinuity `AssociationScopeReconciled` hook is explicitly deferred to
 *     a follow-up slice; this hook only observes newly appended receipts at intake.
 */

import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ContentDigester } from '../../ports/content-digester';
import type { SourceObservation, SourceReceipt } from '../../ports/source-observation';
import type { SqlExecutor } from '../postgres/postgres.service';
import type { PgAttentionStore } from './pg-attention.store';

/** Same-transaction observer invoked after a new `source_receipt` row is appended. */
export interface SourceReceiptIntakeObserver {
  onReceiptAppendedInTx(
    tx: SqlExecutor,
    event: SourceReceiptAppendedInTx,
  ): Promise<void>;
}

export interface SourceReceiptAppendedInTx {
  readonly ctx: AuthContext;
  readonly connectionId: string;
  readonly observation: SourceObservation;
  readonly receipt: SourceReceipt;
  readonly sameEventRedelivery: boolean;
}

const MAX_COMMAND_ID_LEN = 128;

/**
 * Derive a deterministic, schema-safe `attention_command.command_id` (<= 128 printable chars)
 * for auto-observed receipts so retries and digests remain deterministic (`ADR-009`).
 */
export function buildAutoObserveCommandId(connectionId: string, receiptId: string): string {
  const hash = createHash('sha256')
    .update(JSON.stringify(['auto-observe', connectionId, receiptId]))
    .digest('hex');
  const id = `auto:observe:${hash}`;
  return id.slice(0, MAX_COMMAND_ID_LEN);
}

/** Canonical payload matching `ConversationAttentionService.observeReceipt` digest format. */
export function buildAutoObserveCommandPayload(input: {
  readonly connectionId: string;
  readonly receiptId: string;
  readonly envelopeId: string;
  readonly idempotencyKey: string;
}): string {
  return JSON.stringify([
    'attention-observe',
    input.connectionId,
    input.receiptId,
    input.envelopeId,
    input.idempotencyKey,
  ]);
}

function resolveEligibilitySpeaker(observation: SourceObservation): 'customer' | 'staff' | 'bot' | 'unknown' {
  const raw = observation.rawPayload?.speaker;
  const orig = observation.rawPayload?.original as Record<string, unknown> | undefined;
  const isBotFlag =
    (raw as string) === 'bot' ||
    orig?.isBot === true ||
    orig?.actorClass === 'bot' ||
    orig?.senderType === 'bot';
  if (isBotFlag) return 'bot';
  if (raw === 'customer' || raw === 'staff') return raw;
  return 'unknown';
}

function isAutomatedIngestionActor(ctx: AuthContext): boolean {
  return (
    ctx.role !== 'admin' ||
    ctx.userId.startsWith('sync-worker:') ||
    ctx.userId.startsWith('fabricated-service:')
  );
}

function isNonEmptyPrintableToken(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\x00-\x1f]/.test(value);
}

/**
 * Pure pre-query eligibility gate.
 * Skips cleanly (zero Attention reads/writes) for:
 *   - quarantined receipts
 *   - missing envelopeId
 *   - missing or whitespace-only/control-char native ConversationRef (`native.system` in `pancake`|`meta`,
 *     valid `native.conversationId`, and valid `native.pageId` when non-null)
 *   - `deletion-labelled` lifecycle
 *   - `sameEvent` cross-route redelivery
 *   - `object_aligned` redelivery with `eventId === null` (same native message re-observed across routes
 *     without a distinct event identity, so Attention does not duplicate-observe the same message)
 *   - `unknown` speaker
 */
export function isReceiptEligibleForAttentionIntake(
  event: SourceReceiptAppendedInTx,
  options?: { readonly backfillCutoffIso?: string | null },
): boolean {
  const { observation, receipt, sameEventRedelivery } = event;
  if (sameEventRedelivery) return false;
  if (receipt.disposition === 'object_aligned' && observation.native.eventId === null) return false;
  if (receipt.quarantineReason !== null) return false;
  if (receipt.envelopeId === null) return false;
  // BD-J05 / GR-D06: Historical backfill receipts must NOT flood active SLA obligations!
  const rawPayload = observation.rawPayload as Record<string, unknown> | null;
  const orig = rawPayload && typeof rawPayload.original === 'object' ? (rawPayload.original as Record<string, unknown>) : null;
  if (orig?.historicalBackfill === true || orig?.syncMode === 'historical_backfill') return false;
  if (options?.backfillCutoffIso && observation.occurredAt && /^\d{4}-\d{2}-\d{2}T/.test(observation.occurredAt)) {
    if (Date.parse(observation.occurredAt) < Date.parse(options.backfillCutoffIso)) return false;
  }
  if (
    (observation.native.system !== 'pancake' && observation.native.system !== 'meta') ||
    !isNonEmptyPrintableToken(observation.native.conversationId) ||
    (observation.native.pageId !== null && !isNonEmptyPrintableToken(observation.native.pageId))
  ) {
    return false;
  }
  if (observation.lifecycle !== 'upsert-observed') return false;
  const speaker = resolveEligibilitySpeaker(observation);
  if (speaker === 'unknown') return false;
  return true;
}

/**
 * Suppress active nurture enrollments in the same transaction when an inbound
 * non-historical customer-speaker receipt arrives (Seam 6 / BG-09).
 */
export async function suppressNurtureOnCustomerReplyInTx(
  tx: SqlExecutor,
  event: SourceReceiptAppendedInTx,
): Promise<number> {
  if (typeof tx?.query !== 'function') return 0;
  if (!isReceiptEligibleForAttentionIntake(event)) return 0;
  if (resolveEligibilitySpeaker(event.observation) !== 'customer') return 0;
  const n = event.observation.native;
  const stopped = await tx.query<{ id: string }>(
    `UPDATE lead_nurture_enrollment
        SET disposition = 'stopped_reply',
            stop_reason = 'CUSTOMER_REPLIED',
            updated_by = $3,
            updated_at = now()
      WHERE workspace_id = $1
        AND disposition IN ('delayed_demand', 'revisit_scheduled', 'nurture_active')
        AND (
          ($2::uuid IS NOT NULL AND lead_id = $2::uuid)
          OR ($4::text IS NOT NULL AND $5::text IS NOT NULL AND lead_id IN (
            SELECT DISTINCT sr.lead_id
              FROM source_receipt sr
             WHERE sr.workspace_id = $1
               AND sr.native_system = $4
               AND sr.conversation_id = $5
               AND sr.lead_id IS NOT NULL
          ))
        )
      RETURNING id`,
    [event.ctx.workspaceId, event.receipt.leadId, event.ctx.userId, n.system, n.conversationId],
  );
  if (stopped.rows.length > 0) {
    await tx.query(
      `INSERT INTO audit_record (entity_type, entity_id, workspace_id, actor, event_type, new_value)
       VALUES ('lead', $1, $2, $3, 'lifecycle.nurture_stopped_by_reply', $4::jsonb)`,
      [
        event.receipt.leadId ?? n.conversationId ?? event.receipt.receiptId,
        event.ctx.workspaceId,
        event.ctx.userId,
        JSON.stringify({
          receiptId: event.receipt.receiptId,
          conversationId: n.conversationId,
          stoppedNurtureCount: stopped.rows.length,
        }),
      ],
    );
  }
  return stopped.rows.length;
}

/**
 * Create an optional same-transaction receipt-intake observer for Attention.
 * Returns `undefined` when `enabled === false`, guaranteeing zero Attention
 * queries or writes on the receipt-intake path when feature flag is OFF.
 */
export function createAttentionReceiptIntakeObserver(options: {
  readonly enabled: boolean | ((workspaceId: string) => boolean);
  readonly attentionStore: PgAttentionStore;
  readonly digester: () => ContentDigester;
}): SourceReceiptIntakeObserver | undefined {
  if (!options.enabled) return undefined;
  return {
    async onReceiptAppendedInTx(tx: SqlExecutor, event: SourceReceiptAppendedInTx): Promise<void> {
      await suppressNurtureOnCustomerReplyInTx(tx, event);
      if (typeof options.enabled === 'function' && !options.enabled(event.ctx.workspaceId)) return;
      if (!isReceiptEligibleForAttentionIntake(event)) return;
      const envelopeId = event.receipt.envelopeId!;
      const idempotencyKey = buildAutoObserveCommandId(event.connectionId, event.receipt.receiptId);
      const commandPayload = buildAutoObserveCommandPayload({
        connectionId: event.connectionId,
        receiptId: event.receipt.receiptId,
        envelopeId,
        idempotencyKey,
      });
      // Automated ingestion workers (`sync-worker:*`, `fabricated-service:*`, non-admin)
      // must never be attributed as a human staff actor on `HumanResponseObserved`.
      const staffEventActorId = isAutomatedIngestionActor(event.ctx) ? null : event.ctx.userId;
      await options.attentionStore.observeReceiptInTx(
        tx,
        event.ctx,
        {
          connectionId: event.connectionId,
          receiptId: event.receipt.receiptId,
          envelopeId,
          idempotencyKey,
        },
        commandPayload,
        options.digester(),
        {
          staffEventActorId,
          skipWhenNoObligationForNonCustomer: true,
        },
      );
    },
  };
}

/**
 * Composite receipt observer that ALWAYS suppresses active nurture enrollments on inbound
 * customer-speaker replies even when Attention is disabled on the workspace.
 */
export function createReceiptIntakeObserverWithNurture(options: {
  readonly enabled: boolean | ((workspaceId: string) => boolean);
  readonly attentionStore: PgAttentionStore;
  readonly digester: () => ContentDigester;
}): SourceReceiptIntakeObserver {
  const attentionObserver = createAttentionReceiptIntakeObserver(options);
  if (attentionObserver) return attentionObserver;
  return {
    async onReceiptAppendedInTx(tx: SqlExecutor, event: SourceReceiptAppendedInTx): Promise<void> {
      await suppressNurtureOnCustomerReplyInTx(tx, event);
    },
  };
}
