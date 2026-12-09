/**
 * R4.16.4 SourceContinuity -> Attention Reconciliation Observer (same-tx infra wiring).
 *
 * Bridges accepted `source_episode_link` commits inside `PgSourceEpisodeLinkStore.command`
 * into append-only `AssociationScopeReconciled` events + `RECONCILIATION_REQUIRED` projection
 * updates on existing Attention obligations.
 *
 * Guardrails:
 *   - ADR-007: When Attention feature flag is OFF (`enabled === false`), returns `undefined`
 *     so `PgSourceEpisodeLinkStore` executes zero Attention queries/writes.
 *   - I-01 / I-07: Never mutates immutable `attention_obligation` scope/identity columns.
 *   - I-05: Append-only `AssociationScopeReconciled` events + atomic `audit_record` entries;
 *     never copies or alters `last_human_close_at` watermarks or historical evidence.
 *   - ADR-011 (CE-1). Never mutates `lead.status`, `owner_user_id`, or `handoff`.
 *   - Lock ordering: Caller (`PgSourceEpisodeLinkStore.command`) already holds `source_receipt FOR UPDATE`
 *     and sorted `lead FOR UPDATE`. This observer locks affected obligations in deterministic `id ASC`
 *     order (`FOR UPDATE`) and skips advisory scope locks to prevent lock-inversion deadlocks with
 *     `observeReceiptInTx` (which acquires `advisory scope -> source_receipt FOR SHARE -> lead FOR SHARE -> obligation FOR UPDATE`).
 */

import type { AuthContext } from '../../ports/auth';
import type { SourceEpisodeLinkInput } from '../../ports/source-episode-link';
import {
  reconcileAttentionAssociationScope,
  serializeConversationRef,
  type AttentionObligation,
  type AttentionSourceSystem,
} from '../../domain/attention/attention-obligation';
import type { SqlExecutor } from '../postgres/postgres.service';
import {
  insertAttentionEvents,
  persistObligation,
  writeAttentionAudit,
} from './pg-attention.helpers';
import { rowToObligation, type ObligationRow } from './pg-attention.mappers';

export interface SourceEpisodeLinkAppendedInTx {
  readonly ctx: AuthContext;
  readonly linkId: string;
  readonly connectionId: string;
  readonly receiptId: string;
  readonly envelopeId: string;
  readonly leadId: string;
  readonly originLeadId: string;
  readonly previousEffectiveLeadId: string | null;
  readonly previousAction: SourceEpisodeLinkInput['action'] | null;
  readonly effectiveLeadId: string | null;
  readonly action: SourceEpisodeLinkInput['action'];
  readonly version: number;
}

/** Same-transaction observer invoked after a new `source_episode_link` row is appended. */
export interface SourceEpisodeLinkObserver {
  onLinkAppendedInTx(
    tx: SqlExecutor,
    event: SourceEpisodeLinkAppendedInTx,
  ): Promise<void>;
}

interface ReceiptConversationRow {
  readonly native_system: string | null;
  readonly page_id: string | null;
  readonly conversation_id: string | null;
}

function isSupportedSystem(value: string | null): value is AttentionSourceSystem {
  return value === 'pancake' || value === 'meta';
}

function isNonEmptyPrintable(value: string | null): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\x00-\x1f]/.test(value);
}

/**
 * Pure scope-resolution helper: builds the sorted unique `lead_scope_key` values
 * impacted by a `source_episode_link` transition (previous scope and/or new scope).
 *
 * - `link`: previous scope (previous effective lead or origin lead) and new `lead:<effectiveLeadId>`.
 * - `unlink` / `reject`: previous scope (previous effective lead or origin lead) and `unlinked:conversation`.
 */
export function resolveAffectedLeadScopeKeys(input: {
  readonly originLeadId: string;
  readonly previousEffectiveLeadId: string | null;
  readonly previousAction: SourceEpisodeLinkInput['action'] | null;
  readonly effectiveLeadId: string | null;
  readonly action: SourceEpisodeLinkInput['action'];
}): readonly string[] {
  const keys = new Set<string>();
  if (input.previousAction === 'unlink' || input.previousAction === 'reject') {
    keys.add('unlinked:conversation');
  } else {
    const priorLeadId = input.previousEffectiveLeadId ?? input.originLeadId;
    keys.add(`lead:${priorLeadId}`);
  }
  if (input.effectiveLeadId !== null) {
    keys.add(`lead:${input.effectiveLeadId}`);
  } else {
    keys.add('unlinked:conversation');
  }
  return [...keys].sort();
}

async function resolveReceiptConversationRefKey(
  tx: SqlExecutor,
  workspaceId: string,
  connectionId: string,
  receiptId: string,
): Promise<string | null> {
  const res = await tx.query<ReceiptConversationRow>(
    `SELECT native_system, page_id, conversation_id
       FROM source_receipt
      WHERE workspace_id = $1 AND connection_id = $2::uuid AND receipt_id = $3`,
    [workspaceId, connectionId, receiptId],
  );
  const row = res.rows[0];
  if (
    !row ||
    !isSupportedSystem(row.native_system) ||
    !isNonEmptyPrintable(row.conversation_id) ||
    (row.page_id !== null && !isNonEmptyPrintable(row.page_id))
  ) {
    return null;
  }
  return serializeConversationRef({
    workspaceId,
    sourceSystem: row.native_system,
    connectionId,
    pageId: row.page_id,
    nativeConversationId: row.conversation_id,
  });
}

async function loadAffectedObligationsForUpdate(
  tx: SqlExecutor,
  workspaceId: string,
  connectionId: string,
  receiptId: string,
  conversationRefKey: string,
  scopeKeys: readonly string[],
): Promise<readonly AttentionObligation[]> {
  // Match obligations that either:
  //   (a) already observed this specific receipt in `attention_event`, OR
  //   (b) belong to the same `(workspace_id, conversation_ref_key)` and an impacted `lead_scope_key`.
  // Lock rows in deterministic `id ASC` order to avoid deadlocks with concurrent transactions.
  const res = await tx.query<ObligationRow>(
    `SELECT o.*
       FROM attention_obligation o
      WHERE o.workspace_id = $1
        AND (
          (
            (
              o.lifecycle_state NOT IN ('CLOSED_HUMAN', 'CLOSED_ARCHIVED')
              AND o.conversation_ref_key = $2
              AND o.lead_scope_key = ANY($3::text[])
            )
            OR EXISTS (
              SELECT 1
              FROM attention_event ev
             WHERE ev.workspace_id = o.workspace_id
               AND ev.obligation_id = o.id
               AND ev.connection_id = $4::uuid
               AND ev.receipt_id = $5
            )
          )
        )
      ORDER BY o.id ASC
      FOR UPDATE OF o`,
    [workspaceId, conversationRefKey, scopeKeys, connectionId, receiptId],
  );
  return res.rows.map(rowToObligation);
}

async function isReconciliationAlreadyRecorded(
  tx: SqlExecutor,
  workspaceId: string,
  obligationId: string,
  connectionId: string,
  receiptId: string,
  sourceSequence: string,
): Promise<boolean> {
  const res = await tx.query(
    `SELECT 1
       FROM attention_event
      WHERE workspace_id = $1
        AND obligation_id = $2::uuid
        AND event_kind = 'AssociationScopeReconciled'
        AND connection_id = $3::uuid
        AND receipt_id = $4
        AND source_sequence = $5
      LIMIT 1`,
    [workspaceId, obligationId, connectionId, receiptId, sourceSequence],
  );
  return res.rows.length > 0;
}

/**
 * Reconcile any existing Attention obligations affected by an appended `source_episode_link`
 * row within the caller's active PostgreSQL transaction.
 */
export async function reconcileAttentionForSourceLinkInTx(
  tx: SqlExecutor,
  event: SourceEpisodeLinkAppendedInTx,
): Promise<void> {
  const conversationRefKey = await resolveReceiptConversationRefKey(
    tx,
    event.ctx.workspaceId,
    event.connectionId,
    event.receiptId,
  );
  if (!conversationRefKey) return;

  const scopeKeys = resolveAffectedLeadScopeKeys({
    originLeadId: event.originLeadId,
    previousEffectiveLeadId: event.previousEffectiveLeadId,
    previousAction: event.previousAction,
    effectiveLeadId: event.effectiveLeadId,
    action: event.action,
  });

  const obligations = await loadAffectedObligationsForUpdate(
    tx,
    event.ctx.workspaceId,
    event.connectionId,
    event.receiptId,
    conversationRefKey,
    scopeKeys,
  );
  if (obligations.length === 0) return;

  const sourceSequence = `source_episode_link:v${event.version}`;
  for (const existing of obligations) {
    // Idempotency guard: if this exact link version was already reconciled on this obligation, skip.
    if (
      await isReconciliationAlreadyRecorded(
        tx,
        event.ctx.workspaceId,
        existing.obligationId,
        event.connectionId,
        event.receiptId,
        sourceSequence,
      )
    ) {
      continue;
    }

    const transition = reconcileAttentionAssociationScope({
      obligation: existing,
      connectionId: event.connectionId,
      receiptId: event.receiptId,
      envelopeId: event.envelopeId,
      actorId: event.ctx.userId,
      action: event.action,
      linkVersion: event.version,
    });

    await persistObligation(tx, existing, transition.obligation);
    await insertAttentionEvents(tx, transition.events, null);
    await writeAttentionAudit(
      tx,
      event.ctx,
      'attention-obligation',
      existing.obligationId,
      'attention.association_scope.reconciled',
      {
        obligationId: existing.obligationId,
        cycleId: transition.obligation.cycleId,
        revision: transition.obligation.revision,
        lifecycleState: transition.obligation.lifecycleState,
        deadlineStatus: transition.obligation.deadlineStatus,
        sourceLinkId: event.linkId,
        sourceLinkAction: event.action,
        sourceLinkVersion: event.version,
        receiptId: event.receiptId,
        envelopeId: event.envelopeId,
        isSynthetic: transition.obligation.isSynthetic,
      },
      {
        revision: existing.revision,
        lifecycleState: existing.lifecycleState,
        deadlineStatus: existing.deadlineStatus,
      },
    );
  }
}

/**
 * Create an optional same-transaction SourceContinuity -> Attention reconciliation observer.
 * Returns `undefined` when `enabled === false`, guaranteeing zero Attention queries or writes
 * on the SourceContinuity link/unlink/reject path when the feature flag is OFF (`ADR-007`).
 */
export function createAttentionSourceLinkReconciler(options: {
  readonly enabled: boolean | ((workspaceId: string) => boolean);
}): SourceEpisodeLinkObserver | undefined {
  if (!options.enabled) return undefined;
  return {
    async onLinkAppendedInTx(
      tx: SqlExecutor,
      event: SourceEpisodeLinkAppendedInTx,
    ): Promise<void> {
      if (typeof options.enabled === 'function' && !options.enabled(event.ctx.workspaceId)) return;
      await reconcileAttentionForSourceLinkInTx(tx, event);
    },
  };
}
