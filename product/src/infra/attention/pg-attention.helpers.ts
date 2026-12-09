/**
 * R4.16.4 Native Conversation Attention — SQL Evidence, Locking, Idempotency & Persistence Helpers.
 */

import type { AuthContext } from '../../ports/auth';
import type { ContentDigest, ContentDigester } from '../../ports/content-digester';
import {
  ConversationAttentionError,
  type AttentionLockedLeadAuthority,
} from '../../ports/conversation-attention';
import {
  buildLeadScope,
  isCalendarValidIsoInstant,
  serializeConversationRef,
  type AttentionDomainEvent,
  type AttentionObligation,
  type VerifiedReceiptEvidence,
  type VerifiedSpeaker,
} from '../../domain/attention/attention-obligation';
import type { AttentionSlaPolicySnapshot } from '../../domain/attention/timezone-policy';
import type { SqlExecutor } from '../postgres/postgres.service';
import {
  rowToObligation,
  rowToPolicySnapshot,
  type CommandRow,
  type ObligationRow,
  type PolicyRevisionRow,
} from './pg-attention.mappers';

interface ResolvedReceiptRow {
  readonly connection_status: 'active' | 'revoked';
  readonly receipt_id: string | null;
  readonly native_system: string | null;
  readonly page_id: string | null;
  readonly conversation_id: string | null;
  readonly lead_id: string | null;
  readonly envelope_id: string | null;
  readonly quarantine_reason: string | null;
  readonly event_id: string | null;
  readonly revision: string | null;
  readonly observation: Record<string, unknown> | null;
  readonly env_raw_payload: Record<string, unknown> | null;
  readonly env_is_synthetic: boolean | null;
  readonly link_action: 'link' | 'unlink' | 'reject' | null;
  readonly link_effective_lead_id: string | null;
}

function normalizeSpeaker(rawPayload: Record<string, unknown>): VerifiedSpeaker {
  const raw = rawPayload.speaker;
  const orig = rawPayload.original as Record<string, unknown> | undefined;
  const isBotFlag =
    raw === 'bot' ||
    orig?.isBot === true ||
    orig?.actorClass === 'bot' ||
    orig?.senderType === 'bot';
  if (isBotFlag) return 'bot';
  if (raw === 'customer' || raw === 'staff') return raw;
  return 'unknown';
}

function normalizeLifecycle(raw: unknown): 'upsert-observed' | 'deletion-labelled' {
  return raw === 'deletion-labelled' ? 'deletion-labelled' : 'upsert-observed';
}

function normalizeOccurredAt(raw: unknown): string | null {
  if (typeof raw !== 'string' || !isCalendarValidIsoInstant(raw)) return null;
  return new Date(Date.parse(raw)).toISOString();
}

/** Server-side evidence resolution inside an active transaction (`ATT-01`, `ATT-07`, `I-12`). */
export async function resolveVerifiedReceiptEvidence(
  tx: SqlExecutor,
  workspaceId: string,
  input: {
    readonly connectionId: string;
    readonly receiptId: string;
    readonly envelopeId: string;
    readonly requireActiveConnection: boolean;
    readonly lockForShare?: boolean;
  },
): Promise<{ readonly evidence: VerifiedReceiptEvidence; readonly capturedAt: string | null }> {
  const lockClause = input.lockForShare === false ? '' : '\n        FOR SHARE OF r';
  const res = await tx.query<ResolvedReceiptRow>(
    `SELECT c.status AS connection_status,
            r.receipt_id, r.native_system, r.page_id, r.conversation_id,
            r.lead_id::text AS lead_id, r.envelope_id::text AS envelope_id,
            r.quarantine_reason, r.event_id, r.revision, r.observation,
            e.raw_payload AS env_raw_payload, e.is_synthetic AS env_is_synthetic,
            sl.action AS link_action, sl.effective_lead_id::text AS link_effective_lead_id
       FROM source_connection c
       JOIN source_receipt r
         ON r.workspace_id = c.workspace_id AND r.connection_id = c.id AND r.receipt_id = $3
       LEFT JOIN commercial_envelope e
         ON e.id = r.envelope_id AND e.workspace_id = r.workspace_id
       LEFT JOIN LATERAL (
         SELECT sl0.action, sl0.effective_lead_id
           FROM source_episode_link sl0
          WHERE sl0.workspace_id = r.workspace_id
            AND sl0.connection_id = r.connection_id
            AND sl0.receipt_id = r.receipt_id
          ORDER BY sl0.version DESC LIMIT 1
       ) sl ON TRUE
      WHERE c.workspace_id = $1 AND c.id = $2::uuid${lockClause}`,
    [workspaceId, input.connectionId, input.receiptId],
  );

  const row = res.rows[0];
  if (!row || !row.receipt_id) {
    throw new ConversationAttentionError('SCOPE_NOT_FOUND', 404, 'Connection or receipt not found');
  }
  if (input.requireActiveConnection && row.connection_status !== 'active') {
    throw new ConversationAttentionError('EVIDENCE_UNTRUSTED', 422, 'Source connection is not active');
  }
  if (row.quarantine_reason !== null || row.envelope_id === null || row.env_raw_payload === null) {
    throw new ConversationAttentionError('EVIDENCE_UNTRUSTED', 422, 'Quarantined or unlinked receipt');
  }
  if (row.envelope_id !== input.envelopeId) {
    throw new ConversationAttentionError('EVIDENCE_UNTRUSTED', 422, 'Envelope mismatch');
  }
  if ((row.native_system !== 'pancake' && row.native_system !== 'meta') || !row.conversation_id) {
    throw new ConversationAttentionError('EVIDENCE_UNTRUSTED', 422, 'Receipt lacks ConversationRef');
  }
  if (row.link_action === 'reject') {
    throw new ConversationAttentionError('EVIDENCE_UNTRUSTED', 422, 'Receipt association rejected');
  }

  const effectiveLeadId =
    row.link_action === 'link'
      ? row.link_effective_lead_id
      : row.link_action === 'unlink'
        ? null
        : row.lead_id;
  const leadScope = buildLeadScope({ effectiveLeadId, originLeadId: row.lead_id });
  const conversationRef = {
    workspaceId,
    sourceSystem: row.native_system,
    connectionId: input.connectionId,
    pageId: row.page_id,
    nativeConversationId: row.conversation_id,
  } as const;
  serializeConversationRef(conversationRef);

  const obs = row.observation ?? {};
  const sourceSequence =
    typeof row.revision === 'string' && row.revision.length > 0
      ? row.revision
      : typeof row.event_id === 'string' && row.event_id.length > 0
        ? row.event_id
        : null;

  return {
    capturedAt: normalizeOccurredAt(obs.observedAt),
    evidence: {
      conversationRef,
      leadScope,
      receiptId: row.receipt_id,
      envelopeId: row.envelope_id,
      speaker: normalizeSpeaker(row.env_raw_payload),
      lifecycle: normalizeLifecycle(obs.lifecycle),
      occurredAt: normalizeOccurredAt(obs.occurredAt),
      sourceSequence,
      isSynthetic: Boolean(row.env_is_synthetic ?? true),
    },
  };
}

/**
 * Lock scope -> receipt `FOR SHARE` in deterministic order and fail closed if the
 * receipt's continuity scope (`conversationRefKey` or `leadScope.key`) changed concurrently.
 */
export async function lockScopeAndResolveVerifiedReceipt(
  tx: SqlExecutor,
  workspaceId: string,
  input: {
    readonly connectionId: string;
    readonly receiptId: string;
    readonly envelopeId: string;
    readonly requireActiveConnection: boolean;
  },
): Promise<{
  readonly evidence: VerifiedReceiptEvidence;
  readonly capturedAt: string | null;
  readonly conversationRefKey: string;
}> {
  const initial = await resolveVerifiedReceiptEvidence(tx, workspaceId, { ...input, lockForShare: false });
  const initialRefKey = serializeConversationRef(initial.evidence.conversationRef);
  const initialLeadScopeKey = initial.evidence.leadScope.key;
  await acquireAttentionScopeLock(tx, workspaceId, initialRefKey, initialLeadScopeKey);
  const locked = await resolveVerifiedReceiptEvidence(tx, workspaceId, input);
  const conversationRefKey = serializeConversationRef(locked.evidence.conversationRef);
  if (conversationRefKey !== initialRefKey || locked.evidence.leadScope.key !== initialLeadScopeKey) {
    throw new ConversationAttentionError(
      'CONCURRENT_UPDATE',
      409,
      'Receipt continuity scope changed concurrently while acquiring lock',
    );
  }
  return { ...locked, conversationRefKey };
}

/** Deterministic lock step 1: advisory scope lock. */
export async function acquireAttentionScopeLock(
  tx: SqlExecutor,
  workspaceId: string,
  conversationRefKey: string,
  leadScopeKey: string,
): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    JSON.stringify(['attention-scope', workspaceId, conversationRefKey, leadScopeKey]),
  ]);
}

/** Reject a second observation of the same verified source receipt (ignores non-observation reconciliation events). */
export async function assertReceiptNotObserved(
  tx: SqlExecutor,
  workspaceId: string,
  connectionId: string,
  receiptId: string,
): Promise<void> {
  const res = await tx.query(
    `SELECT 1 FROM attention_event
      WHERE workspace_id = $1 AND connection_id = $2::uuid AND receipt_id = $3
        AND event_kind IN ('InboundObserved', 'HumanResponseObserved', 'BotResponseObserved')
      LIMIT 1`,
    [workspaceId, connectionId, receiptId],
  );
  if (res.rows.length > 0) {
    throw new ConversationAttentionError('IDEMPOTENCY_CONFLICT', 409, 'Receipt was already observed');
  }
}

/** Deterministic lock step 3: sorted affected `lead` rows `FOR SHARE`. */
export async function lockLeadsForShare(
  tx: SqlExecutor,
  workspaceId: string,
  leadIds: readonly (string | null)[],
): Promise<readonly AttentionLockedLeadAuthority[]> {
  const uniqueSorted = [...new Set(leadIds.filter((id): id is string => id !== null))].sort();
  if (uniqueSorted.length === 0) return [];
  const res = await tx.query<{ id: string; workspace_id: string; owner_user_id: string | null }>(
    `SELECT id::text AS id, workspace_id, owner_user_id
       FROM lead WHERE workspace_id = $1 AND id = ANY($2::uuid[])
      ORDER BY id ASC FOR SHARE`,
    [workspaceId, uniqueSorted],
  );
  return res.rows.map((r) => ({
    workspaceId: r.workspace_id,
    leadId: r.id,
    ownerUserId: r.owner_user_id,
  }));
}

export async function loadPolicySnapshotByIdTx(
  tx: SqlExecutor,
  workspaceId: string,
  snapshotId: string,
): Promise<AttentionSlaPolicySnapshot | null> {
  const res = await tx.query<PolicyRevisionRow>(
    `SELECT * FROM attention_sla_policy_revision WHERE workspace_id = $1 AND id = $2::uuid`,
    [workspaceId, snapshotId],
  );
  return res.rows[0] ? rowToPolicySnapshot(res.rows[0]) : null;
}

export async function resolveRecomputePolicyTx(
  tx: SqlExecutor,
  workspaceId: string,
  obligation: AttentionObligation,
  activePolicy: AttentionSlaPolicySnapshot | null,
  sameCycle: boolean,
): Promise<AttentionSlaPolicySnapshot | null> {
  if (
    sameCycle &&
    obligation.policySnapshotId !== null &&
    activePolicy?.revisionStrategy === 'freeze_snapshot' &&
    obligation.policySnapshotId !== activePolicy.snapshotId
  ) {
    return (await loadPolicySnapshotByIdTx(tx, workspaceId, obligation.policySnapshotId)) ?? activePolicy;
  }
  return activePolicy;
}

export async function loadActivePolicyTx(
  tx: SqlExecutor,
  workspaceId: string,
): Promise<AttentionSlaPolicySnapshot | null> {
  const res = await tx.query<PolicyRevisionRow>(
    `SELECT r.* FROM attention_sla_policy p
       JOIN attention_sla_policy_revision r
         ON r.workspace_id = p.workspace_id AND r.id = p.active_revision_id
      WHERE p.workspace_id = $1`,
    [workspaceId],
  );
  return res.rows[0] ? rowToPolicySnapshot(res.rows[0]) : null;
}

export async function loadLatestScopeObligationForUpdate(
  tx: SqlExecutor,
  workspaceId: string,
  conversationRefKey: string,
  leadScopeKey: string,
): Promise<AttentionObligation | null> {
  const res = await tx.query<ObligationRow>(
    `SELECT * FROM attention_obligation
      WHERE workspace_id = $1 AND conversation_ref_key = $2 AND lead_scope_key = $3
      ORDER BY
        CASE WHEN lifecycle_state IN ('OPEN_UNSCHEDULED','OPEN_SCHEDULED','BREACHING','UNKNOWN') THEN 0 ELSE 1 END,
        updated_at DESC, id DESC
      LIMIT 1 FOR UPDATE`,
    [workspaceId, conversationRefKey, leadScopeKey],
  );
  return res.rows[0] ? rowToObligation(res.rows[0]) : null;
}

export async function loadObligationById(
  tx: SqlExecutor,
  workspaceId: string,
  obligationId: string,
  forUpdate: boolean,
): Promise<AttentionObligation> {
  const res = await tx.query<ObligationRow>(
    `SELECT * FROM attention_obligation WHERE workspace_id = $1 AND id = $2::uuid${forUpdate ? ' FOR UPDATE' : ''}`,
    [workspaceId, obligationId],
  );
  if (!res.rows[0]) {
    throw new ConversationAttentionError('SCOPE_NOT_FOUND', 404, 'Attention obligation not found');
  }
  return rowToObligation(res.rows[0]);
}

export async function persistObligation(
  tx: SqlExecutor,
  previous: AttentionObligation | null,
  next: AttentionObligation,
): Promise<void> {
  if (previous === null) {
    await tx.query(
      `INSERT INTO attention_obligation(
         id, workspace_id, connection_id, native_system, page_id, conversation_id,
         conversation_ref_key, scope_kind, lead_scope_key, effective_lead_id, origin_lead_id,
         cycle_id, cycle_no, revision, lifecycle_state, chronology_status,
         last_human_close_at, earliest_unanswered_at, latest_trusted_inbound_at,
         latest_source_sequence, policy_snapshot_id, policy_revision, deadline_status,
         due_at, breach_warning_at, deadline_unknown_reason, is_synthetic
       ) VALUES (
         $1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10::uuid,$11::uuid,
         $12::uuid,$13,$14,$15,$16,$17::timestamptz,$18::timestamptz,$19::timestamptz,
         $20,$21::uuid,$22,$23,$24::timestamptz,$25::timestamptz,$26,$27
       )`,
      [
        next.obligationId, next.workspaceId, next.conversationRef.connectionId,
        next.conversationRef.sourceSystem, next.conversationRef.pageId,
        next.conversationRef.nativeConversationId, next.conversationRefKey,
        next.leadScope.kind, next.leadScope.key, next.leadScope.effectiveLeadId,
        next.leadScope.originLeadId, next.cycleId, next.cycleNo, next.revision,
        next.lifecycleState, next.chronologyStatus, next.lastHumanCloseAt,
        next.earliestUnansweredAt, next.latestTrustedInboundAt, next.latestSourceSequence,
        next.policySnapshotId, next.policyRevision, next.deadlineStatus, next.dueAt,
        next.breachWarningAt, next.deadlineUnknownReason, next.isSynthetic,
      ],
    );
    return;
  }
  await tx.query(
    `UPDATE attention_obligation
        SET cycle_id=$3::uuid, cycle_no=$4, revision=$5, lifecycle_state=$6, chronology_status=$7,
            last_human_close_at=$8::timestamptz, earliest_unanswered_at=$9::timestamptz,
            latest_trusted_inbound_at=$10::timestamptz, latest_source_sequence=$11,
            policy_snapshot_id=$12::uuid, policy_revision=$13, deadline_status=$14,
            due_at=$15::timestamptz, breach_warning_at=$16::timestamptz, deadline_unknown_reason=$17
      WHERE workspace_id = $1 AND id = $2::uuid`,
    [
      next.workspaceId, next.obligationId, next.cycleId, next.cycleNo, next.revision,
      next.lifecycleState, next.chronologyStatus, next.lastHumanCloseAt,
      next.earliestUnansweredAt, next.latestTrustedInboundAt, next.latestSourceSequence,
      next.policySnapshotId, next.policyRevision, next.deadlineStatus, next.dueAt,
      next.breachWarningAt, next.deadlineUnknownReason,
    ],
  );
}

export async function insertAttentionEvents(
  tx: SqlExecutor,
  events: readonly AttentionDomainEvent[],
  capturedAt: string | null,
): Promise<void> {
  for (const ev of events) {
    await tx.query(
      `INSERT INTO attention_event(
         workspace_id, obligation_id, cycle_id, event_kind, connection_id,
         receipt_id, envelope_id, occurred_at, captured_at, source_sequence,
         actor_authority, actor_id, reason_code, stale_relative_to_watermark
       ) VALUES ($1,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7::uuid,$8::timestamptz,$9::timestamptz,$10,$11,$12,$13,$14)`,
      [
        ev.workspaceId, ev.obligationId, ev.cycleId, ev.eventKind, ev.connectionId,
        ev.receiptId, ev.envelopeId, ev.occurredAt, capturedAt, ev.sourceSequence,
        ev.actorAuthority, ev.actorId, ev.reasonCode, ev.staleRelativeToWatermark,
      ],
    );
  }
}

/** Command idempotency replay check (`ADR-009` keyed HMAC-SHA256 `purpose = "command"`). */
export async function lookupIdempotentCommand<T>(
  tx: SqlExecutor,
  ctx: AuthContext,
  commandId: string,
  operation: string,
  commandPayload: string,
  digester: ContentDigester,
): Promise<T | null> {
  const res = await tx.query<CommandRow>(
    `SELECT command_id, workspace_id, obligation_id::text AS obligation_id,
            operation, actor_id, command_digest, result_snapshot
       FROM attention_command WHERE workspace_id = $1 AND command_id = $2`,
    [ctx.workspaceId, commandId],
  );
  const existing = res.rows[0];
  if (!existing) return null;
  if (existing.actor_id !== ctx.userId || existing.operation !== operation) {
    throw new ConversationAttentionError('IDEMPOTENCY_CONFLICT', 409, 'Idempotency key actor/operation mismatch');
  }
  const match = digester.matches(ctx.workspaceId, 'command', commandPayload, existing.command_digest);
  if (match !== true) {
    throw new ConversationAttentionError(
      'IDEMPOTENCY_CONFLICT',
      409,
      match === 'UNKNOWN' ? 'Command digest verification UNKNOWN' : 'Command payload digest mismatch',
    );
  }
  return existing.result_snapshot as T;
}

export async function recordAttentionCommand(
  tx: SqlExecutor,
  ctx: AuthContext,
  input: {
    readonly commandId: string;
    readonly obligationId: string | null;
    readonly operation: string;
    readonly commandPayload: string;
    readonly resultSnapshot: unknown;
  },
  digester: ContentDigester,
): Promise<ContentDigest> {
  const digest = digester.digest(ctx.workspaceId, 'command', input.commandPayload);
  await tx.query(
    `INSERT INTO attention_command(
       workspace_id, command_id, obligation_id, operation, actor_id, command_digest, result_snapshot
     ) VALUES ($1, $2, $3::uuid, $4, $5, $6::jsonb, $7::jsonb)`,
    [
      ctx.workspaceId, input.commandId, input.obligationId, input.operation,
      ctx.userId, JSON.stringify(digest), JSON.stringify(input.resultSnapshot),
    ],
  );
  return digest;
}

/** Atomic append-only audit write (I-05, ADR-009: never stores raw message text or free-text reason). */
export async function writeAttentionAudit(
  tx: SqlExecutor,
  ctx: AuthContext,
  entityType: 'attention-obligation' | 'attention-sla-policy',
  entityId: string,
  eventType: string,
  newValue: Record<string, unknown>,
  previousValue: Record<string, unknown> | null = null,
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_record(
       entity_type, entity_id, workspace_id, actor, event_type, previous_value, new_value
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
    [
      entityType, entityId, ctx.workspaceId, ctx.userId, eventType,
      previousValue ? JSON.stringify(previousValue) : null, JSON.stringify(newValue),
    ],
  );
}
