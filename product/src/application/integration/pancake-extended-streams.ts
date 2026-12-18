import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';
import { isRecord, normalizeTimestamp } from './pancake-token-normalize';
import { redactPiiRecursive } from './pancake-native-customer-context';

export interface PancakeExtendedStreamOutcome {
  readonly streamId:
    | 'pancake.statistics'
    | 'pancake.customer_notes'
    | 'pancake.posts_and_comments'
    | 'pancake.call_logs'
    | 'pancake.staff_performance'
    | 'pancake.crm_customers_legacy';
  readonly acquiredCount: number;
  readonly persistedCount: number;
  readonly quarantinedCount: number;
  readonly maskedPiiPathsCount: number;
  readonly canonicalMessagesInflated: 0;
  readonly leadsCreated: 0;
}

const STRICT_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function safeStr(v: unknown, max = 160): string | null {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
  return s.length > 0 ? s : null;
}

function safeNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function parseStrictDayOrNull(v: unknown): string | null {
  const s = safeStr(v, 32);
  if (!s) return null;
  const head = s.slice(0, 10);
  if (!STRICT_DAY_RE.test(head)) return null;
  const d = new Date(`${head}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === head ? head : null;
}

function stableVer(prefix: string, payload: unknown): string {
  return `${prefix}:${createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex').slice(0, 16)}`;
}

/**
 * W02-08 Ingests Pancake Page & Tag Statistics (`GET /api/public_api/v1/pages/{page_id}/statistics/pages` & `/statistics/tags`).
 * Preserves `null` for missing metrics (NEVER coerces missing numbers to `0`), quarantines rows missing required
 * dates/IDs, scrubs PII from persisted raw payloads, and stores under `ads_reporting_observation` so canonical
 * `conversation_message` counts are NEVER inflated.
 */
export async function ingestPancakeStatisticsStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly partitionDay: string;
  readonly pageStatsRows: readonly Record<string, unknown>[];
  readonly tagStatsRows?: readonly Record<string, unknown>[];
  readonly allowContactPii?: boolean;
}): Promise<PancakeExtendedStreamOutcome> {
  const nowIso = new Date().toISOString();
  const allowPii = params.allowContactPii === true;
  const maskedPaths: string[] = [];
  let persisted = 0;
  let quarantined = 0;

  for (const row of params.pageStatsRows) {
    if (!isRecord(row)) { quarantined += 1; continue; }
    const day = parseStrictDayOrNull(row.date ?? row.day);
    if (!day) { quarantined += 1; continue; }
    const safeRaw = allowPii ? row : redactPiiRecursive(row, maskedPaths, `stats.page.${day}`);
    const fields = {
      stream: 'pancake.statistics',
      recordKind: 'non_message_analytics',
      countsAsCanonicalMessage: false,
      metricScope: 'page_daily',
      day,
      newConversations: safeNum(row.new_conversations ?? row.conversation_count),
      messagesCount: safeNum(row.messages_count ?? row.message_count),
      phoneNumbersCount: safeNum(row.phone_number_count),
      ordersCount: safeNum(row.order_count),
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'ads_reporting_observation',
      nativeKey: `stats:page:${day}`, partitionDay: day,
      occurredAt: `${day}T00:00:00.000Z`, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-stats', fields), lifecycleAction: 'upsert',
      fields, rawPayload: safeRaw,
    });
    persisted += 1;
  }

  const tagPartitionDay = parseStrictDayOrNull(params.partitionDay);
  for (const row of params.tagStatsRows ?? []) {
    if (!isRecord(row)) { quarantined += 1; continue; }
    const tagId = safeStr(row.tag_id ?? row.id, 64);
    const day = parseStrictDayOrNull(row.date ?? row.day) ?? tagPartitionDay;
    if (!tagId || !day) { quarantined += 1; continue; }
    const safeRaw = allowPii ? row : redactPiiRecursive(row, maskedPaths, `stats.tag.${tagId}`);
    const fields = {
      stream: 'pancake.statistics',
      recordKind: 'non_message_analytics',
      countsAsCanonicalMessage: false,
      metricScope: 'tag_daily',
      day,
      tagId,
      tagName: safeStr(safeRaw.name ?? safeRaw.text, 80) ?? '__UNKNOWN__',
      taggedCount: safeNum(row.count ?? row.total),
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'ads_reporting_observation',
      nativeKey: `stats:tag:${day}:${tagId}`, partitionDay: day,
      occurredAt: `${day}T00:00:00.000Z`, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-tag-stats', fields), lifecycleAction: 'upsert',
      fields, rawPayload: safeRaw,
    });
    persisted += 1;
  }

  return Object.freeze({
    streamId: 'pancake.statistics',
    acquiredCount: params.pageStatsRows.length + (params.tagStatsRows?.length ?? 0),
    persistedCount: persisted,
    quarantinedCount: quarantined,
    maskedPiiPathsCount: maskedPaths.length,
    canonicalMessagesInflated: 0,
    leadsCreated: 0,
  });
}

/**
 * W02-09 Ingests Pancake Customer Notes (`page_customers.notes` & `MessagesResponse.notes`)
 * with mandatory recursive fail-closed PII masking when `allowContactPii === false`.
 */
export async function ingestPancakeCustomerNotesStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly customerNativeId: string;
  readonly notes: readonly Record<string, unknown>[];
  readonly allowContactPii?: boolean;
}): Promise<PancakeExtendedStreamOutcome> {
  const nowIso = new Date().toISOString();
  const allowPii = params.allowContactPii === true;
  const maskedPaths: string[] = [];
  let persisted = 0;
  let quarantined = 0;

  for (const raw of params.notes) {
    if (!isRecord(raw)) { quarantined += 1; continue; }
    const noteId = safeStr(raw.id, 80);
    if (!noteId) { quarantined += 1; continue; }
    const safeNote = allowPii ? raw : redactPiiRecursive(raw, maskedPaths, `note.${noteId}`);
    const sourceCreatedAt = normalizeTimestamp(raw.created_at ?? raw.updated_at);
    const occurredAt = sourceCreatedAt ?? nowIso;
    const messagePreview = safeStr(safeNote.message ?? safeNote.content, 240) ?? '';
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'customer_profile',
      nativeKey: `note:${params.customerNativeId}:${noteId}`, partitionDay: occurredAt.slice(0, 10),
      occurredAt, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-note', { noteId, messagePreview, sourceCreatedAt }), lifecycleAction: 'upsert',
      fields: {
        stream: 'pancake.customer_notes',
        recordKind: 'customer_note',
        countsAsCanonicalMessage: false,
        customerNativeId: params.customerNativeId,
        noteId,
        messagePreview,
        sourceTimeAuthority: sourceCreatedAt ? 'provider_timestamp' : 'observed_fallback_missing_source_time',
        piiAuthorized: allowPii,
        aiTrainingAuthorized: false,
      },
      rawPayload: safeNote,
    });
    persisted += 1;
  }

  return Object.freeze({
    streamId: 'pancake.customer_notes',
    acquiredCount: params.notes.length,
    persistedCount: persisted,
    quarantinedCount: quarantined,
    maskedPiiPathsCount: maskedPaths.length,
    canonicalMessagesInflated: 0,
    leadsCreated: 0,
  });
}

/**
 * W02-10 Ingests Pancake Page Posts metadata (`GET /api/public_api/v1/pages/{page_id}/posts`).
 * Stored under `ads_creative` (NOT `conversation_message`) so post metadata NEVER inflates message counts;
 * actual comment texts are acquired separately via `type=COMMENT` conversations + messages.
 */
export async function ingestPancakePostsStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly posts: readonly Record<string, unknown>[];
  readonly allowContactPii?: boolean;
}): Promise<PancakeExtendedStreamOutcome> {
  const nowIso = new Date().toISOString();
  const allowPii = params.allowContactPii === true;
  const maskedPaths: string[] = [];
  let persisted = 0;
  let quarantined = 0;

  for (const raw of params.posts) {
    if (!isRecord(raw)) { quarantined += 1; continue; }
    const postId = safeStr(raw.id ?? raw.post_id, 120);
    if (!postId) { quarantined += 1; continue; }
    const safeRaw = allowPii ? raw : redactPiiRecursive(raw, maskedPaths, `post.${postId}`);
    const sourceInsertedAt = normalizeTimestamp(raw.inserted_at ?? raw.created_time);
    const occurredAt = sourceInsertedAt ?? nowIso;
    const fields = {
      stream: 'pancake.posts_and_comments',
      recordKind: 'non_message_post',
      countsAsCanonicalMessage: false,
      postId,
      postType: safeStr(raw.type, 40) ?? '__UNKNOWN__',
      commentsCount: safeNum(raw.comment_count ?? raw.comments_count),
      messageExcerpt: safeStr(safeRaw.message, 200) ?? '',
      commentBodiesScope: 'separate_comment_conversations_stream',
      sourceTimeAuthority: sourceInsertedAt ? 'provider_timestamp' : 'observed_fallback_missing_source_time',
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'ads_creative',
      nativeKey: `post:${postId}`, partitionDay: occurredAt.slice(0, 10),
      occurredAt, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-post', fields), lifecycleAction: 'upsert',
      fields, rawPayload: safeRaw,
    });
    persisted += 1;
  }

  return Object.freeze({
    streamId: 'pancake.posts_and_comments',
    acquiredCount: params.posts.length,
    persistedCount: persisted,
    quarantinedCount: quarantined,
    maskedPiiPathsCount: maskedPaths.length,
    canonicalMessagesInflated: 0,
    leadsCreated: 0,
  });
}

/**
 * W02-11 Ingests Pancake SIP Call Logs metadata (`GET /api/public_api/v1/pages/{page_id}/sip_call_logs`
 * per pinned `openapi.yaml:2309-2404`). Strictly metadata-only: ZERO audio download, PII-masked `caller`/`callee`
 * when `allowContactPii === false`, preserved `null` for unknown duration, stored under `customer_profile`.
 */
export async function ingestPancakeCallLogsStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly sipPackageId: string;
  readonly callLogs: readonly Record<string, unknown>[];
  readonly allowContactPii?: boolean;
}): Promise<PancakeExtendedStreamOutcome> {
  const nowIso = new Date().toISOString();
  const allowPii = params.allowContactPii === true;
  const maskedPaths: string[] = [];
  let persisted = 0;
  let quarantined = 0;

  for (const raw of params.callLogs) {
    if (!isRecord(raw)) { quarantined += 1; continue; }
    const callId = safeStr(raw.call_id ?? raw.id, 120);
    const startTime = normalizeTimestamp(raw.start_time ?? raw.created_at ?? raw.inserted_at);
    if (!callId || !startTime) { quarantined += 1; continue; }
    const safeRaw = allowPii ? raw : redactPiiRecursive(raw, maskedPaths, `call.${callId}`);
    const fields = {
      stream: 'pancake.call_logs',
      recordKind: 'non_message_call_log',
      countsAsCanonicalMessage: false,
      sipPackageId: params.sipPackageId,
      callId,
      direction: safeStr(raw.direction ?? raw.type, 32) ?? '__UNKNOWN__',
      status: safeStr(raw.status ?? raw.call_status, 40) ?? '__UNKNOWN__',
      durationSeconds: safeNum(raw.duration ?? raw.duration_seconds),
      callerMasked: allowPii ? (safeStr(raw.caller, 64) ?? '__UNKNOWN__') : '[REDACTED_PII]',
      calleeMasked: allowPii ? (safeStr(raw.callee, 64) ?? '__UNKNOWN__') : '[REDACTED_PII]',
      audioDownloadAuthorized: false,
      piiAuthorized: allowPii,
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'customer_profile',
      nativeKey: `call:${params.sipPackageId}:${callId}`, partitionDay: startTime.slice(0, 10),
      occurredAt: startTime, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-call', fields), lifecycleAction: 'upsert',
      fields, rawPayload: safeRaw,
    });
    persisted += 1;
  }

  return Object.freeze({
    streamId: 'pancake.call_logs',
    acquiredCount: params.callLogs.length,
    persistedCount: persisted,
    quarantinedCount: quarantined,
    maskedPiiPathsCount: maskedPaths.length,
    canonicalMessagesInflated: 0,
    leadsCreated: 0,
  });
}

/**
 * W02-12 Ingests Pancake Staff Performance metrics (`GET /api/public_api/v1/pages/{page_id}/statistics/users`).
 * Preserves `null` for missing response time/counts (NEVER coerces to `-1` or `0`), stores under `ads_reporting_observation`.
 */
export async function ingestPancakeStaffPerformanceStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly partitionDay: string;
  readonly staffRows: readonly Record<string, unknown>[];
  readonly allowContactPii?: boolean;
}): Promise<PancakeExtendedStreamOutcome> {
  const nowIso = new Date().toISOString();
  const allowPii = params.allowContactPii === true;
  const maskedPaths: string[] = [];
  const validDay = parseStrictDayOrNull(params.partitionDay);
  let persisted = 0;
  let quarantined = 0;

  for (const raw of params.staffRows) {
    if (!isRecord(raw) || !validDay) { quarantined += 1; continue; }
    const staffId = safeStr(raw.user_id ?? raw.id, 80);
    if (!staffId) { quarantined += 1; continue; }
    const safeRaw = allowPii ? raw : redactPiiRecursive(raw, maskedPaths, `staff.${staffId}`);
    const fields = {
      stream: 'pancake.staff_performance',
      recordKind: 'non_message_staff_perf',
      countsAsCanonicalMessage: false,
      day: validDay,
      staffId,
      staffName: safeStr(safeRaw.name, 100) ?? '__UNKNOWN__',
      repliedConversations: safeNum(raw.replied_conversations ?? raw.inbox_count),
      avgResponseSeconds: safeNum(raw.avg_response_time ?? raw.average_response_time),
      ordersCreated: safeNum(raw.order_count),
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'ads_reporting_observation',
      nativeKey: `staff-perf:${validDay}:${staffId}`, partitionDay: validDay,
      occurredAt: `${validDay}T00:00:00.000Z`, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-staff-perf', fields), lifecycleAction: 'upsert',
      fields, rawPayload: safeRaw,
    });
    persisted += 1;
  }

  return Object.freeze({
    streamId: 'pancake.staff_performance',
    acquiredCount: params.staffRows.length,
    persistedCount: persisted,
    quarantinedCount: quarantined,
    maskedPiiPathsCount: maskedPaths.length,
    canonicalMessagesInflated: 0,
    leadsCreated: 0,
  });
}

/**
 * W02-16 Read-only structured import normalizer for legacy Pancake CRM customers
 * (`pancake.crm_customers_legacy`), enforcing I-01 (0 Leads), I-06 (no auto-merge),
 * and recursive fail-closed PII masking when `allowContactPii === false`.
 */
export async function ingestPancakeLegacyCrmCustomersStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly rows: readonly Record<string, unknown>[];
  readonly allowContactPii?: boolean;
}): Promise<PancakeExtendedStreamOutcome> {
  const nowIso = new Date().toISOString();
  const allowPii = params.allowContactPii === true;
  const maskedPaths: string[] = [];
  let persisted = 0;
  let quarantined = 0;

  for (const raw of params.rows) {
    if (!isRecord(raw)) { quarantined += 1; continue; }
    const legacyId = safeStr(raw.crm_customer_id ?? raw.id, 100);
    if (!legacyId) { quarantined += 1; continue; }
    const safeRow = allowPii ? raw : redactPiiRecursive(raw, maskedPaths, `legacy.${legacyId}`);
    const sourceUpdatedAt = normalizeTimestamp(raw.updated_at ?? raw.created_at);
    const occurredAt = sourceUpdatedAt ?? nowIso;
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'manual_controlled_import', authorityPrecedence: 50,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'customer_profile',
      nativeKey: `legacy-crm:${legacyId}`, partitionDay: occurredAt.slice(0, 10),
      occurredAt, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-legacy', { legacyId, safeRow }), lifecycleAction: 'upsert',
      fields: {
        stream: 'pancake.crm_customers_legacy',
        recordKind: 'legacy_crm_customer',
        countsAsCanonicalMessage: false,
        legacyCustomerId: legacyId,
        displayName: safeStr(safeRow.name, 120) ?? '__UNKNOWN__',
        mergeAuthority: 'EVIDENCE_ONLY_NO_AUTO_MERGE',
        sourceTimeAuthority: sourceUpdatedAt ? 'provider_timestamp' : 'observed_fallback_missing_source_time',
        piiAuthorized: allowPii,
        aiTrainingAuthorized: false,
      },
      rawPayload: safeRow,
    });
    persisted += 1;
  }

  return Object.freeze({
    streamId: 'pancake.crm_customers_legacy',
    acquiredCount: params.rows.length,
    persistedCount: persisted,
    quarantinedCount: quarantined,
    maskedPiiPathsCount: maskedPaths.length,
    canonicalMessagesInflated: 0,
    leadsCreated: 0,
  });
}
