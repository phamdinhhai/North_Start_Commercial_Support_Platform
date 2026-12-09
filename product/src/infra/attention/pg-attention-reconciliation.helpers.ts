/**
 * R4.16.4 Native Conversation Attention — PostgreSQL Reconciliation Resolution Helpers.
 *
 * Guardrails:
 *   - Preserves deterministic lock order: read obligation -> advisory scope lock -> sorted leads
 *     `FOR SHARE` -> obligation `FOR UPDATE`.
 *   - Replay Authorization Recheck (`ATT-PG-04`): `authorize` runs BEFORE idempotency replay lookup.
 *   - Evidence binding: requires `input.reconciliationEventId` to match the LATEST
 *     `AssociationScopeReconciled` event on the locked obligation (stale/foreign/missing fails closed).
 *   - `recompute_deadline` additionally verifies that the obligation still has valid active policy/
 *     ordered chronology and recomputes in-place without mutating scope, Lead, CE-1, Handoff, or WorkItem.
 *   - Atomic `audit_record` write with zero free-text `reason` or PII (`ADR-009`).
 */

import type { AuthContext } from '../../ports/auth';
import type { ContentDigester } from '../../ports/content-digester';
import {
  ConversationAttentionError,
  type AttentionCommandResult,
  type AttentionLeadAuthorizer,
  type ResolveAttentionReconciliationInput,
} from '../../ports/conversation-attention';
import {
  resolveAttentionReconciliation,
  type AttentionDomainEvent,
  type AttentionObligation,
  type ReconciliationEvidenceBinding,
} from '../../domain/attention/attention-obligation';
import { applyComputedDeadline } from '../../domain/attention/working-time';
import type { SqlExecutor } from '../postgres/postgres.service';
import { mapDomainError, toObligationView } from './pg-attention.mappers';
import {
  acquireAttentionScopeLock,
  insertAttentionEvents,
  loadActivePolicyTx,
  loadObligationById,
  lockLeadsForShare,
  lookupIdempotentCommand,
  persistObligation,
  recordAttentionCommand,
  resolveRecomputePolicyTx,
  writeAttentionAudit,
} from './pg-attention.helpers';

interface LatestReconciliationEventRow {
  readonly id: string;
  readonly connection_id: string | null;
  readonly receipt_id: string | null;
  readonly envelope_id: string | null;
  readonly source_sequence: string | null;
  readonly reason_code: string | null;
}

/**
 * Load the latest `AssociationScopeReconciled` event for `(workspaceId, obligationId)` inside
 * an active transaction holding the obligation `FOR UPDATE` lock.
 *
 * Uses numeric `source_episode_link:v<N>` version extraction first (with `recorded_at DESC, id DESC`
 * tie-breaker) so two links in the same transaction or identical clock tick always select the
 * highest-version reconciliation event rather than arbitrary UUID order.
 */
async function loadLatestReconciliationEventTx(
  tx: SqlExecutor,
  workspaceId: string,
  obligationId: string,
): Promise<ReconciliationEvidenceBinding | null> {
  const res = await tx.query<LatestReconciliationEventRow>(
    `SELECT id::text AS id,
            connection_id::text AS connection_id,
            receipt_id,
            envelope_id::text AS envelope_id,
            source_sequence,
            reason_code
       FROM attention_event
      WHERE workspace_id = $1
        AND obligation_id = $2::uuid
        AND event_kind = 'AssociationScopeReconciled'
      ORDER BY recorded_at DESC,
               COALESCE((substring(source_sequence FROM '^source_episode_link:v([0-9]+)$'))::bigint, 0) DESC,
               id DESC
      LIMIT 1`,
    [workspaceId, obligationId],
  );
  const row = res.rows[0];
  if (!row || !row.connection_id || !row.receipt_id || !row.envelope_id || !row.source_sequence) {
    return null;
  }
  return {
    eventId: row.id,
    connectionId: row.connection_id,
    receiptId: row.receipt_id,
    envelopeId: row.envelope_id,
    sourceSequence: row.source_sequence,
  };
}

/**
 * Execute bounded `resolveReconciliation` inside a caller-managed PostgreSQL transaction.
 */
export async function resolveReconciliationInTx(
  tx: SqlExecutor,
  ctx: AuthContext,
  input: ResolveAttentionReconciliationInput,
  commandPayload: string,
  digester: ContentDigester,
  authorize: AttentionLeadAuthorizer,
): Promise<AttentionCommandResult> {
  // Deterministic lock order: read obligation -> advisory scope lock -> sorted leads FOR SHARE -> obligation FOR UPDATE.
  const target = await loadObligationById(tx, ctx.workspaceId, input.obligationId, false);
  await acquireAttentionScopeLock(tx, ctx.workspaceId, target.conversationRefKey, target.leadScope.key);
  const lockedLeads = await lockLeadsForShare(tx, ctx.workspaceId, [
    target.leadScope.effectiveLeadId,
    target.leadScope.originLeadId,
  ]);
  const locked = await loadObligationById(tx, ctx.workspaceId, input.obligationId, true);

  // ATT-PG-04: Re-verify authorization BEFORE returning any cached idempotent replay.
  await authorize(ctx, locked.leadScope, lockedLeads, 'resolve_reconciliation');

  const replay = await lookupIdempotentCommand<AttentionCommandResult>(
    tx,
    ctx,
    input.idempotencyKey,
    'resolve_reconciliation',
    commandPayload,
    digester,
  );
  if (replay) return { ...replay, idempotentReplay: true };

  if (locked.revision !== input.expectedRevision) {
    throw new ConversationAttentionError(
      'CONCURRENT_UPDATE',
      409,
      `Expected revision ${input.expectedRevision}, actual ${locked.revision}`,
    );
  }

  // Evidence binding: must match the latest AssociationScopeReconciled event on this obligation.
  const latestEvidence = await loadLatestReconciliationEventTx(
    tx,
    ctx.workspaceId,
    locked.obligationId,
  );
  if (!latestEvidence || latestEvidence.eventId !== input.reconciliationEventId) {
    throw new ConversationAttentionError(
      'EVIDENCE_UNTRUSTED',
      422,
      'reconciliationEventId does not match the latest AssociationScopeReconciled event for this obligation',
    );
  }

  const nowIso = new Date().toISOString();
  let nextObligation: AttentionObligation;
  const emittedEvents: AttentionDomainEvent[] = [];
  try {
    const transition = resolveAttentionReconciliation({
      obligation: locked,
      disposition: input.disposition,
      actorId: ctx.userId,
      reason: input.reason,
      evidence: latestEvidence,
    });
    nextObligation = transition.obligation;
    emittedEvents.push(...transition.events);

    if (transition.requiresDeadlineRecompute) {
      const activePolicy = await loadActivePolicyTx(tx, ctx.workspaceId);
      const recomputePolicy = await resolveRecomputePolicyTx(
        tx,
        ctx.workspaceId,
        nextObligation,
        activePolicy,
        true,
      );
      const d = applyComputedDeadline({
        obligation: nextObligation,
        policy: recomputePolicy,
        asOfIso: nowIso,
      });
      nextObligation = { ...d.obligation, revision: transition.obligation.revision };
      emittedEvents.push(...d.events);
    }
  } catch (err) {
    mapDomainError(err);
  }

  await persistObligation(tx, locked, nextObligation);
  await insertAttentionEvents(tx, emittedEvents, null);

  const result: AttentionCommandResult = {
    obligation: toObligationView(nextObligation, nowIso),
    events: emittedEvents,
    idempotentReplay: false,
  };
  const digest = await recordAttentionCommand(
    tx,
    ctx,
    {
      commandId: input.idempotencyKey,
      obligationId: locked.obligationId,
      operation: 'resolve_reconciliation',
      commandPayload,
      resultSnapshot: result,
    },
    digester,
  );
  await writeAttentionAudit(
    tx,
    ctx,
    'attention-obligation',
    locked.obligationId,
    'attention.reconciliation.resolved',
    {
      obligationId: locked.obligationId,
      cycleId: nextObligation.cycleId,
      revision: nextObligation.revision,
      disposition: input.disposition,
      reconciliationEventId: latestEvidence.eventId,
      reconciliationSourceSequence: latestEvidence.sourceSequence,
      lifecycleState: nextObligation.lifecycleState,
      deadlineStatus: nextObligation.deadlineStatus,
      deadlineUnknownReason: nextObligation.deadlineUnknownReason,
      policyRevision: nextObligation.policyRevision,
      lastHumanCloseAt: nextObligation.lastHumanCloseAt,
      digestKid: digest.kid,
      isSynthetic: nextObligation.isSynthetic,
    },
    {
      revision: locked.revision,
      lifecycleState: locked.lifecycleState,
      deadlineStatus: locked.deadlineStatus,
    },
  );
  return result;
}
