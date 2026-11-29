/**
 * R4.16.4 Native Conversation Attention — PostgreSQL 16 Attention Store (`T4164-05`).
 *
 * Guardrails:
 *   - Deterministic lock order: advisory scope -> receipt `FOR SHARE` -> sorted leads `FOR SHARE`
 *     -> obligation `FOR UPDATE`.
 *   - Replay Authorization Recheck (`ATT-PG-04`): authorization runs BEFORE returning cached
 *     idempotent command snapshots so revoked/reassigned actors fail closed.
 *   - Atomic `audit_record` writes in the same transaction (`I-05`); zero PII/utterance/reason text
 *     in `audit_record.new_value` (`ADR-009`).
 *   - OPEN: CE-1 — see ADR-001. Never updates `lead.status`, `owner_user_id`, or `handoff`.
 */

import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ContentDigester } from '../../ports/content-digester';
import {
  ConversationAttentionError,
  type ArchiveOrReopenAttentionInput,
  type AttentionCommandResult,
  type AttentionLeadAuthorizer,
  type AttentionObligationPage,
  type AttentionObligationPageOptions,
  type AttentionStore,
  type CloseAttentionWithHumanReplyInput,
  type ConfigureAttentionSlaPolicyInput,
  type ObserveAttentionReceiptInput,
} from '../../ports/conversation-attention';
import {
  archiveAttentionObligation,
  observeBotResponse,
  observeCustomerInbound,
  observeHumanResponse,
  reopenAttentionObligation,
  type AttentionDomainEvent,
  type AttentionObligation,
} from '../../domain/attention/attention-obligation';
import type { AttentionSlaPolicySnapshot } from '../../domain/attention/timezone-policy';
import { applyComputedDeadline } from '../../domain/attention/working-time';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import {
  buildAttentionCursorScope,
  decodeAttentionCursor,
  encodeAttentionCursor,
  mapDomainError,
  rowToEvent,
  rowToObligation,
  toObligationView,
  type EventRow,
  type ObligationRow,
} from './pg-attention.mappers';
import {
  acquireAttentionScopeLock,
  assertReceiptNotObserved,
  insertAttentionEvents,
  loadActivePolicyTx,
  loadLatestScopeObligationForUpdate,
  loadObligationById,
  lockLeadsForShare,
  lockScopeAndResolveVerifiedReceipt,
  lookupIdempotentCommand,
  persistObligation,
  recordAttentionCommand,
  resolveRecomputePolicyTx,
  resolveVerifiedReceiptEvidence,
  writeAttentionAudit,
} from './pg-attention.helpers';
import { configurePolicyInTx } from './pg-attention-policy.helpers';

const LEAD_ACCESS_SQL = `(
  $2 IN ('admin', 'manager')
  OR (
    o.scope_kind = 'lead'
    AND (
      el.owner_user_id = $3
      OR EXISTS (
        SELECT 1 FROM pilot_work_item aw
         WHERE aw.workspace_id = o.workspace_id AND aw.lead_id = el.id AND aw.actor = $3
           AND aw.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
      )
    )
    AND (
      o.origin_lead_id IS NULL OR o.origin_lead_id = o.effective_lead_id
      OR ol.owner_user_id = $3
      OR EXISTS (
        SELECT 1 FROM pilot_work_item ow
         WHERE ow.workspace_id = o.workspace_id AND ow.lead_id = ol.id AND ow.actor = $3
           AND ow.status IN ('proposed', 'accepted', 'open', 'awaiting-external')
      )
    )
  )
)`;

export interface ObserveReceiptInTxOptions {
  /** Override `actor_id` recorded on `HumanResponseObserved` events (null for automated ingestion workers). */
  readonly staffEventActorId?: string | null;
  /** Skip cleanly (returning `null` without writing) when no existing obligation matches a staff/bot receipt. */
  readonly skipWhenNoObligationForNonCustomer?: boolean;
}

export class PgAttentionStore implements AttentionStore {
  constructor(private readonly db: PostgresService) {}

  async listObligations(
    ctx: AuthContext,
    options: AttentionObligationPageOptions = {},
  ): Promise<AttentionObligationPage> {
    const asOfIso = options.asOfIso ?? new Date().toISOString();
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
    const cursorScope = buildAttentionCursorScope(ctx, { ...options, asOfIso });
    const position = options.cursor ? decodeAttentionCursor(cursorScope, options.cursor) : null;

    const params: unknown[] = [ctx.workspaceId, ctx.role, ctx.userId];
    const where: string[] = ['o.workspace_id = $1', LEAD_ACCESS_SQL];

    if (options.state === 'BREACHING') {
      params.push(asOfIso);
      where.push(
        `(o.lifecycle_state = 'BREACHING' OR (o.lifecycle_state = 'OPEN_SCHEDULED' AND o.deadline_status = 'COMPUTED' AND o.due_at IS NOT NULL AND o.due_at <= $${params.length}::timestamptz))`,
      );
    } else if (options.state === 'OPEN_SCHEDULED') {
      params.push(asOfIso);
      where.push(
        `(o.lifecycle_state = 'OPEN_SCHEDULED' AND NOT (o.deadline_status = 'COMPUTED' AND o.due_at IS NOT NULL AND o.due_at <= $${params.length}::timestamptz))`,
      );
    } else if (options.state) {
      params.push(options.state);
      where.push(`o.lifecycle_state = $${params.length}`);
    }
    if (options.classification === 'real') where.push('o.is_synthetic = false');
    else if (options.classification === 'synthetic') where.push('o.is_synthetic = true');
    if (options.conversationId) {
      params.push(options.conversationId);
      where.push(`o.conversation_id = $${params.length}`);
    }
    if (options.pageId) {
      params.push(options.pageId);
      where.push(`o.page_id = $${params.length}`);
    }
    if (position) {
      params.push(position.time, position.id);
      where.push(`(o.created_at, o.id) > ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
    }
    params.push(limit + 1);

    const res = await this.db.query<ObligationRow>(
      `SELECT o.*,
              to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time
         FROM attention_obligation o
         LEFT JOIN lead el ON el.id = o.effective_lead_id AND el.workspace_id = o.workspace_id
         LEFT JOIN lead ol ON ol.id = o.origin_lead_id AND ol.workspace_id = o.workspace_id
        WHERE ${where.join(' AND ')}
        ORDER BY o.created_at ASC, o.id ASC
        LIMIT $${params.length}`,
      params,
    );

    const slice = res.rows.slice(0, limit);
    const last = slice.at(-1);
    return {
      items: slice.map((r) => toObligationView(rowToObligation(r), asOfIso)),
      nextCursor:
        res.rows.length > limit && last?.cursor_time
          ? encodeAttentionCursor(cursorScope, { time: last.cursor_time, id: last.id })
          : null,
      asOf: asOfIso,
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
    };
  }

  async listLeadObligations(
    ctx: AuthContext,
    leadId: string,
    options: { readonly includeHistory?: boolean; readonly asOfIso?: string } = {},
  ) {
    const asOfIso = options.asOfIso ?? new Date().toISOString();
    const res = await this.db.query<ObligationRow>(
      `SELECT o.* FROM attention_obligation o
         LEFT JOIN lead el ON el.id = o.effective_lead_id AND el.workspace_id = o.workspace_id
         LEFT JOIN lead ol ON ol.id = o.origin_lead_id AND ol.workspace_id = o.workspace_id
        WHERE o.workspace_id = $1 AND o.effective_lead_id = $4::uuid AND ${LEAD_ACCESS_SQL}
        ORDER BY o.created_at DESC, o.id DESC LIMIT 100`,
      [ctx.workspaceId, ctx.role, ctx.userId, leadId],
    );

    const items = res.rows.map((r) => toObligationView(rowToObligation(r), asOfIso));
    if (!options.includeHistory || items.length === 0) {
      return {
        items,
        ...(options.includeHistory ? { events: [] as AttentionDomainEvent[] } : {}),
        completeness: 'UNKNOWN' as const,
        verification: 'UNVERIFIED' as const,
      };
    }

    const evRes = await this.db.query<EventRow>(
      `SELECT event_kind, obligation_id::text AS obligation_id, workspace_id, cycle_id::text AS cycle_id,
              connection_id::text AS connection_id, receipt_id, envelope_id::text AS envelope_id,
              occurred_at, source_sequence, actor_authority, actor_id, reason_code,
              stale_relative_to_watermark
         FROM attention_event
        WHERE workspace_id = $1 AND obligation_id = ANY($2::uuid[])
        ORDER BY recorded_at ASC, id ASC LIMIT 100`,
      [ctx.workspaceId, items.map((i) => i.obligationId)],
    );
    return {
      items,
      events: evRes.rows.map(rowToEvent),
      completeness: 'UNKNOWN' as const,
      verification: 'UNVERIFIED' as const,
    };
  }

  async observeReceipt(
    ctx: AuthContext,
    input: ObserveAttentionReceiptInput,
    commandPayload: string,
    digester: ContentDigester,
  ): Promise<AttentionCommandResult> {
    return this.db.withTransaction(async (tx) => {
      const result = await this.observeReceiptInTx(tx, ctx, input, commandPayload, digester);
      if (!result) {
        throw new ConversationAttentionError('SCOPE_NOT_FOUND', 404, 'No obligation for receipt');
      }
      return result;
    });
  }

  /**
   * Shared transactional receipt observation path used by standalone `observeReceipt`
   * and the optional same-transaction receipt-intake observer hook.
   */
  async observeReceiptInTx(
    tx: SqlExecutor,
    ctx: AuthContext,
    input: ObserveAttentionReceiptInput,
    commandPayload: string,
    digester: ContentDigester,
    options: ObserveReceiptInTxOptions = {},
  ): Promise<AttentionCommandResult | null> {
    const { evidence, capturedAt, conversationRefKey } = await lockScopeAndResolveVerifiedReceipt(
      tx, ctx.workspaceId, {
        connectionId: input.connectionId,
        receiptId: input.receiptId,
        envelopeId: input.envelopeId,
        requireActiveConnection: true,
      },
    );
    await lockLeadsForShare(tx, ctx.workspaceId, [
      evidence.leadScope.effectiveLeadId,
      evidence.leadScope.originLeadId,
    ]);

    const replay = await lookupIdempotentCommand<AttentionCommandResult>(
      tx, ctx, input.idempotencyKey, 'observe_receipt', commandPayload, digester,
    );
    if (replay) return { ...replay, idempotentReplay: true };
    await assertReceiptNotObserved(tx, ctx.workspaceId, input.connectionId, input.receiptId);

    const existing = await loadLatestScopeObligationForUpdate(
      tx, ctx.workspaceId, conversationRefKey, evidence.leadScope.key,
    );
    if (!existing && options.skipWhenNoObligationForNonCustomer && (evidence.speaker === 'staff' || evidence.speaker === 'bot')) {
      return null;
    }

    const activePolicy = await loadActivePolicyTx(tx, ctx.workspaceId);
    const nowIso = new Date().toISOString();
    const staffActorId =
      options.staffEventActorId !== undefined ? options.staffEventActorId : ctx.userId;

    let nextObligation: AttentionObligation;
    const emittedEvents: AttentionDomainEvent[] = [];
    try {
      if (evidence.speaker === 'customer') {
        const t = observeCustomerInbound({
          existing,
          obligationId: existing?.obligationId ?? randomUUID(),
          cycleId: randomUUID(),
          evidence,
        });
        nextObligation = t.obligation;
        emittedEvents.push(...t.events);
        if (t.requiresDeadlineRecompute) {
          const policy = await resolveRecomputePolicyTx(
            tx, ctx.workspaceId, nextObligation, activePolicy,
            existing !== null && nextObligation.cycleId === existing.cycleId,
          );
          const d = applyComputedDeadline({ obligation: nextObligation, policy, asOfIso: nowIso });
          nextObligation = { ...d.obligation, revision: t.obligation.revision };
          emittedEvents.push(...d.events);
        }
      } else if (evidence.speaker === 'staff') {
        if (!existing) throw new ConversationAttentionError('SCOPE_NOT_FOUND', 404, 'No obligation for staff receipt');
        const t = observeHumanResponse({ obligation: existing, evidence, actorId: staffActorId, requireClosure: false });
        nextObligation = t.obligation;
        emittedEvents.push(...t.events);
        if (t.requiresDeadlineRecompute) {
          const policy = await resolveRecomputePolicyTx(
            tx, ctx.workspaceId, nextObligation, activePolicy, nextObligation.cycleId === existing.cycleId,
          );
          const d = applyComputedDeadline({ obligation: nextObligation, policy, asOfIso: nowIso });
          nextObligation = { ...d.obligation, revision: t.obligation.revision };
          emittedEvents.push(...d.events);
        }
      } else if (evidence.speaker === 'bot') {
        if (!existing) throw new ConversationAttentionError('SCOPE_NOT_FOUND', 404, 'No obligation for bot receipt');
        const t = observeBotResponse({ obligation: existing, evidence });
        nextObligation = t.obligation;
        emittedEvents.push(...t.events);
      } else {
        throw new ConversationAttentionError('EVIDENCE_UNTRUSTED', 422, 'Unsupported speaker on receipt');
      }
    } catch (err) {
      mapDomainError(err);
    }

    await persistObligation(tx, existing, nextObligation);
    await insertAttentionEvents(tx, emittedEvents, capturedAt);

    const result: AttentionCommandResult = {
      obligation: toObligationView(nextObligation, nowIso),
      events: emittedEvents,
      idempotentReplay: false,
    };
    const digest = await recordAttentionCommand(
      tx, ctx,
      { commandId: input.idempotencyKey, obligationId: nextObligation.obligationId, operation: 'observe_receipt', commandPayload, resultSnapshot: result },
      digester,
    );
    await writeAttentionAudit(
      tx, ctx, 'attention-obligation', nextObligation.obligationId, 'attention.receipt.observed',
      {
        obligationId: nextObligation.obligationId, cycleId: nextObligation.cycleId,
        revision: nextObligation.revision, lifecycleState: nextObligation.lifecycleState,
        deadlineStatus: nextObligation.deadlineStatus, policyRevision: nextObligation.policyRevision,
        receiptId: evidence.receiptId, envelopeId: evidence.envelopeId,
        digestKid: digest.kid, isSynthetic: nextObligation.isSynthetic,
      },
      existing ? { revision: existing.revision, lifecycleState: existing.lifecycleState } : null,
    );
    return result;
  }

  async closeWithHumanReply(
    ctx: AuthContext,
    input: CloseAttentionWithHumanReplyInput,
    commandPayload: string,
    digester: ContentDigester,
    authorize: AttentionLeadAuthorizer,
  ): Promise<AttentionCommandResult> {
    return this.db.withTransaction(async (tx) => {
      const target = await loadObligationById(tx, ctx.workspaceId, input.obligationId, false);
      await acquireAttentionScopeLock(tx, ctx.workspaceId, target.conversationRefKey, target.leadScope.key);
      const { evidence, capturedAt } = await resolveVerifiedReceiptEvidence(tx, ctx.workspaceId, {
        connectionId: input.connectionId, receiptId: input.receiptId,
        envelopeId: input.envelopeId, requireActiveConnection: false,
      });
      const lockedLeads = await lockLeadsForShare(tx, ctx.workspaceId, [
        target.leadScope.effectiveLeadId, target.leadScope.originLeadId,
      ]);
      const locked = await loadObligationById(tx, ctx.workspaceId, input.obligationId, true);

      // ATT-PG-04: Re-verify authorization BEFORE returning any cached idempotent replay.
      await authorize(ctx, locked.leadScope, lockedLeads, 'close');

      const replay = await lookupIdempotentCommand<AttentionCommandResult>(
        tx, ctx, input.idempotencyKey, 'close_human', commandPayload, digester,
      );
      if (replay) return { ...replay, idempotentReplay: true };
      if (locked.revision !== input.expectedRevision) {
        throw new ConversationAttentionError('CONCURRENT_UPDATE', 409, `Expected revision ${input.expectedRevision}, actual ${locked.revision}`);
      }

      let transition;
      try {
        transition = observeHumanResponse({ obligation: locked, evidence, actorId: ctx.userId, requireClosure: true });
      } catch (err) {
        mapDomainError(err);
      }

      // Duplicate receipt guard runs after domain evidence trust/scope validation so
      // untrusted/mismatched receipts (e.g. customer or foreign-scope) fail with 422 EVIDENCE_UNTRUSTED.
      await assertReceiptNotObserved(tx, ctx.workspaceId, input.connectionId, input.receiptId);

      await persistObligation(tx, locked, transition.obligation);
      await insertAttentionEvents(tx, transition.events, capturedAt);

      const nowIso = new Date().toISOString();
      const result: AttentionCommandResult = {
        obligation: toObligationView(transition.obligation, nowIso),
        events: transition.events,
        idempotentReplay: false,
      };
      const digest = await recordAttentionCommand(
        tx, ctx,
        { commandId: input.idempotencyKey, obligationId: locked.obligationId, operation: 'close_human', commandPayload, resultSnapshot: result },
        digester,
      );
      await writeAttentionAudit(
        tx, ctx, 'attention-obligation', locked.obligationId, 'attention.obligation.closed_human',
        {
          obligationId: locked.obligationId, cycleId: transition.obligation.cycleId,
          revision: transition.obligation.revision, lifecycleState: transition.obligation.lifecycleState,
          lastHumanCloseAt: transition.obligation.lastHumanCloseAt, receiptId: evidence.receiptId,
          envelopeId: evidence.envelopeId, digestKid: digest.kid, isSynthetic: transition.obligation.isSynthetic,
        },
        { revision: locked.revision, lifecycleState: locked.lifecycleState },
      );
      return result;
    });
  }

  async archiveObligation(
    ctx: AuthContext,
    input: ArchiveOrReopenAttentionInput,
    commandPayload: string,
    digester: ContentDigester,
    authorize: AttentionLeadAuthorizer,
  ): Promise<AttentionCommandResult> {
    return this.mutateLifecycleAction(ctx, input, 'archive', commandPayload, digester, authorize);
  }

  async reopenObligation(
    ctx: AuthContext,
    input: ArchiveOrReopenAttentionInput,
    commandPayload: string,
    digester: ContentDigester,
    authorize: AttentionLeadAuthorizer,
  ): Promise<AttentionCommandResult> {
    return this.mutateLifecycleAction(ctx, input, 'reopen', commandPayload, digester, authorize);
  }

  private async mutateLifecycleAction(
    ctx: AuthContext,
    input: ArchiveOrReopenAttentionInput,
    operation: 'archive' | 'reopen',
    commandPayload: string,
    digester: ContentDigester,
    authorize: AttentionLeadAuthorizer,
  ): Promise<AttentionCommandResult> {
    return this.db.withTransaction(async (tx) => {
      const target = await loadObligationById(tx, ctx.workspaceId, input.obligationId, false);
      await acquireAttentionScopeLock(tx, ctx.workspaceId, target.conversationRefKey, target.leadScope.key);
      const lockedLeads = await lockLeadsForShare(tx, ctx.workspaceId, [
        target.leadScope.effectiveLeadId, target.leadScope.originLeadId,
      ]);
      const locked = await loadObligationById(tx, ctx.workspaceId, input.obligationId, true);

      // ATT-PG-04: Authorization recheck precedes idempotent replay.
      await authorize(ctx, locked.leadScope, lockedLeads, operation);

      const replay = await lookupIdempotentCommand<AttentionCommandResult>(
        tx, ctx, input.idempotencyKey, operation, commandPayload, digester,
      );
      if (replay) return { ...replay, idempotentReplay: true };
      if (locked.revision !== input.expectedRevision) {
        throw new ConversationAttentionError('CONCURRENT_UPDATE', 409, `Expected revision ${input.expectedRevision}, actual ${locked.revision}`);
      }

      const nowIso = new Date().toISOString();
      let nextObligation: AttentionObligation;
      const emittedEvents: AttentionDomainEvent[] = [];
      try {
        const t =
          operation === 'archive'
            ? archiveAttentionObligation({ obligation: locked, actorId: ctx.userId, reason: input.reason })
            : reopenAttentionObligation({ obligation: locked, actorId: ctx.userId, reason: input.reason });
        nextObligation = t.obligation;
        emittedEvents.push(...t.events);
        if (t.requiresDeadlineRecompute) {
          const activePolicy = await loadActivePolicyTx(tx, ctx.workspaceId);
          const recomputePolicy = await resolveRecomputePolicyTx(
            tx, ctx.workspaceId, nextObligation, activePolicy, true,
          );
          const d = applyComputedDeadline({ obligation: nextObligation, policy: recomputePolicy, asOfIso: nowIso });
          nextObligation = { ...d.obligation, revision: t.obligation.revision };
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
        tx, ctx,
        { commandId: input.idempotencyKey, obligationId: locked.obligationId, operation, commandPayload, resultSnapshot: result },
        digester,
      );
      await writeAttentionAudit(
        tx, ctx, 'attention-obligation', locked.obligationId,
        operation === 'archive' ? 'attention.obligation.archived' : 'attention.obligation.reopened',
        {
          obligationId: locked.obligationId, cycleId: nextObligation.cycleId,
          revision: nextObligation.revision, lifecycleState: nextObligation.lifecycleState,
          lastHumanCloseAt: nextObligation.lastHumanCloseAt, digestKid: digest.kid,
          isSynthetic: nextObligation.isSynthetic,
        },
        { revision: locked.revision, lifecycleState: locked.lifecycleState },
      );
      return result;
    });
  }

  async getActivePolicy(workspaceId: string): Promise<AttentionSlaPolicySnapshot | null> {
    return loadActivePolicyTx(this.db, workspaceId);
  }

  async configurePolicy(
    ctx: AuthContext,
    input: ConfigureAttentionSlaPolicyInput,
    commandPayload: string,
    digester: ContentDigester,
  ): Promise<AttentionSlaPolicySnapshot> {
    return this.db.withTransaction((tx) =>
      configurePolicyInTx(tx, ctx, input, commandPayload, digester),
    );
  }
}
