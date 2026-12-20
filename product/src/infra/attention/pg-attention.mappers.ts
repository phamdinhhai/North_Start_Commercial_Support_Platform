/**
 * R4.16.4 Native Conversation Attention — Row Types, Mappers, and Principal-Bound Cursors.
 */

import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ContentDigest } from '../../ports/content-digester';
import {
  ConversationAttentionError,
  type AttentionObligationPageOptions,
  type AttentionObligationView,
} from '../../ports/conversation-attention';
import {
  AttentionDomainError,
  buildLeadScope,
  evaluateEffectiveLifecycleState,
  type AttentionActorAuthority,
  type AttentionDomainEvent,
  type AttentionEventKind,
  type AttentionLifecycleState,
  type AttentionObligation,
  type AttentionSourceSystem,
  type ChronologyStatus,
  type DeadlineStatus,
  type DeadlineUnknownReason,
} from '../../domain/attention/attention-obligation';
import type {
  AttentionArchivePolicy,
  AttentionClockMode,
  AttentionDstAmbiguityPolicy,
  AttentionNextResponseMode,
  AttentionRevisionStrategy,
  AttentionSlaPolicySnapshot,
  HolidayOverride,
  IsoWeekday,
  LocalTimeInterval,
} from '../../domain/attention/timezone-policy';

export interface ObligationRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly connection_id: string;
  readonly native_system: AttentionSourceSystem;
  readonly page_id: string | null;
  readonly conversation_id: string;
  readonly conversation_ref_key: string;
  readonly scope_kind: 'lead' | 'unlinked_conversation';
  readonly lead_scope_key: string;
  readonly effective_lead_id: string | null;
  readonly origin_lead_id: string | null;
  readonly cycle_id: string;
  readonly cycle_no: number;
  readonly revision: number;
  readonly lifecycle_state: AttentionLifecycleState;
  readonly chronology_status: ChronologyStatus;
  readonly last_human_close_at: Date | string | null;
  readonly earliest_unanswered_at: Date | string | null;
  readonly latest_trusted_inbound_at: Date | string | null;
  readonly latest_source_sequence: string | null;
  readonly policy_snapshot_id: string | null;
  readonly policy_revision: number | null;
  readonly deadline_status: DeadlineStatus;
  readonly due_at: Date | string | null;
  readonly breach_warning_at: Date | string | null;
  readonly deadline_unknown_reason: DeadlineUnknownReason | null;
  readonly is_synthetic: boolean;
  readonly cursor_time?: string;
  readonly customer_display_name?: string | null;
  readonly page_name?: string | null;
  readonly native_channel?: string | null;
  readonly assignee_name?: string | null;
}

export interface EventRow {
  readonly id?: string;
  readonly event_kind: AttentionEventKind;
  readonly obligation_id: string;
  readonly workspace_id: string;
  readonly cycle_id: string;
  readonly connection_id: string | null;
  readonly receipt_id: string | null;
  readonly envelope_id: string | null;
  readonly occurred_at: Date | string | null;
  readonly source_sequence: string | null;
  readonly actor_authority: AttentionActorAuthority;
  readonly actor_id: string | null;
  readonly reason_code: string | null;
  readonly stale_relative_to_watermark: boolean;
}

export interface PolicyRevisionRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly policy_id: string;
  readonly policy_revision: number;
  readonly enabled: boolean;
  readonly clock_mode: AttentionClockMode;
  readonly revision_strategy: AttentionRevisionStrategy;
  readonly dst_ambiguity_policy: AttentionDstAmbiguityPolicy;
  readonly archive_policy: AttentionArchivePolicy;
  readonly next_response_mode: AttentionNextResponseMode;
  readonly first_response_target_seconds: number;
  readonly next_response_target_seconds: number | null;
  readonly breach_warning_ratio_percent: number;
  readonly breach_warning_elapsed_seconds?: number | null;
  readonly iana_timezone: string;
  readonly weekly_schedule: Readonly<Partial<Record<IsoWeekday, readonly LocalTimeInterval[]>>>;
  readonly holiday_overrides: readonly HolidayOverride[];
}

export interface CommandRow {
  readonly command_id: string;
  readonly workspace_id: string;
  readonly obligation_id: string | null;
  readonly operation: string;
  readonly actor_id: string;
  readonly command_digest: ContentDigest;
  readonly result_snapshot: unknown;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function toIsoOrNull(value: Date | string | null): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function rowToObligation(row: ObligationRow): AttentionObligation {
  const leadScope = buildLeadScope({
    effectiveLeadId: row.effective_lead_id,
    originLeadId: row.origin_lead_id,
  });
  return {
    obligationId: row.id,
    workspaceId: row.workspace_id,
    conversationRef: {
      workspaceId: row.workspace_id,
      sourceSystem: row.native_system,
      connectionId: row.connection_id,
      pageId: row.page_id,
      nativeConversationId: row.conversation_id,
    },
    conversationRefKey: row.conversation_ref_key,
    leadScope,
    cycleId: row.cycle_id,
    cycleNo: Number(row.cycle_no),
    revision: Number(row.revision),
    lifecycleState: row.lifecycle_state,
    chronologyStatus: row.chronology_status,
    lastHumanCloseAt: toIsoOrNull(row.last_human_close_at),
    earliestUnansweredAt: toIsoOrNull(row.earliest_unanswered_at),
    latestTrustedInboundAt: toIsoOrNull(row.latest_trusted_inbound_at),
    latestSourceSequence: row.latest_source_sequence,
    policySnapshotId: row.policy_snapshot_id,
    policyRevision: row.policy_revision === null ? null : Number(row.policy_revision),
    deadlineStatus: row.deadline_status,
    dueAt: toIsoOrNull(row.due_at),
    breachWarningAt: toIsoOrNull(row.breach_warning_at),
    deadlineUnknownReason: row.deadline_unknown_reason,
    isSynthetic: Boolean(row.is_synthetic),
  };
}

const ACTIVE_ATTENTION_STATES: ReadonlySet<AttentionLifecycleState> = new Set([
  'OPEN_UNSCHEDULED',
  'OPEN_SCHEDULED',
  'BREACHING',
]);

export interface AttentionObligationEnrichment {
  readonly customerDisplayName?: string | null;
  readonly pageName?: string | null;
  readonly nativeChannel?: string | null;
  readonly assigneeName?: string | null;
}

export function extractObligationEnrichment(row: ObligationRow): AttentionObligationEnrichment {
  return {
    customerDisplayName: row.customer_display_name?.trim() || null,
    pageName: row.page_name?.trim() || null,
    nativeChannel: row.native_channel?.trim() || null,
    assigneeName: row.assignee_name?.trim() || null,
  };
}

export function toObligationView(
  obligation: AttentionObligation,
  asOfIso: string,
  enrichment?: AttentionObligationEnrichment,
): AttentionObligationView {
  const effectiveLifecycleState = evaluateEffectiveLifecycleState(obligation, asOfIso);
  let waitingMinutes: number | null = null;
  if (ACTIVE_ATTENTION_STATES.has(effectiveLifecycleState) && obligation.earliestUnansweredAt) {
    const asOfMs = Date.parse(asOfIso);
    const earliestMs = Date.parse(obligation.earliestUnansweredAt);
    if (Number.isFinite(asOfMs) && Number.isFinite(earliestMs)) {
      waitingMinutes = Math.max(0, Math.floor((asOfMs - earliestMs) / 60_000));
    }
  }
  return {
    obligationId: obligation.obligationId,
    workspaceId: obligation.workspaceId,
    conversationRef: obligation.conversationRef,
    leadScope: obligation.leadScope,
    cycleId: obligation.cycleId,
    cycleNo: obligation.cycleNo,
    revision: obligation.revision,
    lifecycleState: obligation.lifecycleState,
    effectiveLifecycleState,
    chronologyStatus: obligation.chronologyStatus,
    lastHumanCloseAt: obligation.lastHumanCloseAt,
    earliestUnansweredAt: obligation.earliestUnansweredAt,
    latestTrustedInboundAt: obligation.latestTrustedInboundAt,
    policySnapshotId: obligation.policySnapshotId,
    policyRevision: obligation.policyRevision,
    deadlineStatus: obligation.deadlineStatus,
    dueAt: obligation.dueAt,
    breachWarningAt: obligation.breachWarningAt,
    deadlineUnknownReason: obligation.deadlineUnknownReason,
    isSynthetic: obligation.isSynthetic,
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
    customerDisplayName: enrichment?.customerDisplayName ?? null,
    pageName: enrichment?.pageName ?? null,
    nativeChannel: enrichment?.nativeChannel ?? null,
    assigneeName: enrichment?.assigneeName ?? null,
    waitingMinutes,
  };
}

export function rowToEvent(row: EventRow): AttentionDomainEvent {
  return {
    ...(row.id ? { eventId: row.id } : {}),
    eventKind: row.event_kind,
    obligationId: row.obligation_id,
    workspaceId: row.workspace_id,
    cycleId: row.cycle_id,
    connectionId: row.connection_id,
    receiptId: row.receipt_id,
    envelopeId: row.envelope_id,
    occurredAt: toIsoOrNull(row.occurred_at),
    sourceSequence: row.source_sequence,
    actorAuthority: row.actor_authority,
    actorId: row.actor_id,
    reasonCode: row.reason_code,
    staleRelativeToWatermark: Boolean(row.stale_relative_to_watermark),
  };
}

export function rowToPolicySnapshot(row: PolicyRevisionRow): AttentionSlaPolicySnapshot {
  return {
    snapshotId: row.id,
    policyId: row.policy_id,
    workspaceId: row.workspace_id,
    policyRevision: Number(row.policy_revision),
    enabled: Boolean(row.enabled),
    clockMode: row.clock_mode,
    revisionStrategy: row.revision_strategy,
    dstAmbiguityPolicy: row.dst_ambiguity_policy,
    archivePolicy: row.archive_policy,
    nextResponseMode: row.next_response_mode,
    firstResponseTargetSeconds: Number(row.first_response_target_seconds),
    nextResponseTargetSeconds:
      row.next_response_target_seconds === null ? null : Number(row.next_response_target_seconds),
    breachWarningRatioPercent: Number(row.breach_warning_ratio_percent),
    breachWarningElapsedSeconds:
      row.breach_warning_elapsed_seconds === null || row.breach_warning_elapsed_seconds === undefined
        ? null
        : Number(row.breach_warning_elapsed_seconds),
    ianaTimezone: row.iana_timezone,
    weeklySchedule: row.weekly_schedule,
    holidayOverrides: row.holiday_overrides,
  };
}

export function mapDomainError(err: unknown): never {
  if (err instanceof ConversationAttentionError) throw err;
  if (err instanceof AttentionDomainError) {
    const statusMap: Record<AttentionDomainError['code'], number> = {
      INPUT_INVALID: 400,
      EVIDENCE_UNTRUSTED: 422,
      CHRONOLOGY_UNKNOWN: 422,
      STALE_EVENT: 409,
      CE1_TRANSITION_FORBIDDEN: 403,
    };
    throw new ConversationAttentionError(err.code, statusMap[err.code], err.message);
  }
  throw err;
}

/** Principal-bound pagination cursor digest (ADR-006 / R4.16.2 anti-replay). */
export function buildAttentionCursorScope(
  ctx: AuthContext,
  options: AttentionObligationPageOptions,
): string {
  const filterHash = createHash('sha256')
    .update(
      JSON.stringify([
        options.state ?? null,
        options.deadlineStatus ?? null,
        options.classification ?? 'all',
        options.conversationId ?? null,
        options.pageId ?? null,
        options.asOfIso ?? null,
      ]),
    )
    .digest('hex');
  return JSON.stringify([ctx.workspaceId, ctx.userId, ctx.role, filterHash]);
}

export function encodeAttentionCursor(
  scope: string,
  position: { readonly time: string; readonly id: string },
): string {
  return Buffer.from(
    JSON.stringify({ v: 1, scope, time: position.time, id: position.id }),
    'utf8',
  ).toString('base64url');
}

export function decodeAttentionCursor(
  scope: string,
  token: string,
): { readonly time: string; readonly id: string } {
  if (typeof token !== 'string' || token.length > 512 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    throw new ConversationAttentionError('INPUT_INVALID', 400, 'Invalid cursor encoding');
  }
  try {
    const decoded = Buffer.from(token, 'base64url');
    if (decoded.toString('base64url') !== token) throw new Error('non-canonical base64url');
    const v = JSON.parse(decoded.toString('utf8')) as Record<string, unknown>;
    if (
      !v ||
      Object.keys(v).sort().join(',') !== 'id,scope,time,v' ||
      v.v !== 1 ||
      v.scope !== scope ||
      typeof v.id !== 'string' ||
      !UUID_RE.test(v.id) ||
      typeof v.time !== 'string' ||
      !CURSOR_TIME_RE.test(v.time) ||
      !Number.isFinite(Date.parse(v.time))
    ) {
      throw new Error('cursor scope or shape mismatch');
    }
    return { time: v.time, id: v.id };
  } catch {
    throw new ConversationAttentionError('INPUT_INVALID', 400, 'Invalid or foreign pagination cursor');
  }
}
