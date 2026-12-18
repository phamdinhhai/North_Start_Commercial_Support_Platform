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
    | 'pancake.staff_performance'
    | 'pancake.crm_customers_legacy';
  readonly acquiredCount: number;
  readonly persistedCount: number;
  readonly maskedPiiPathsCount: number;
  readonly leadsCreated: 0;
}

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

function stableVer(prefix: string, payload: unknown): string {
  return `${prefix}:${createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex').slice(0, 16)}`;
}

/**
 * §3 Ingests Pancake Page & Tag Statistics (`GET /api/public_api/v1/pages/{page_id}/statistics/pages` & `/statistics/tags`)
 * durably into `adaptive_reconciled_record` without fabricating commercial Leads.
 */
export async function ingestPancakeStatisticsStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly partitionDay: string;
  readonly pageStatsRows: readonly Record<string, unknown>[];
  readonly tagStatsRows?: readonly Record<string, unknown>[];
}): Promise<PancakeExtendedStreamOutcome> {
  const nowIso = new Date().toISOString();
  let persisted = 0;
  for (const row of params.pageStatsRows) {
    if (!isRecord(row)) continue;
    const day = safeStr(row.date ?? row.day, 32) ?? params.partitionDay;
    const fields = {
      stream: 'pancake.statistics',
      metricScope: 'page_daily',
      day,
      newConversations: safeNum(row.new_conversations ?? row.conversation_count) ?? 0,
      messagesCount: safeNum(row.messages_count ?? row.message_count) ?? 0,
      phoneNumbersCount: safeNum(row.phone_number_count) ?? 0,
      ordersCount: safeNum(row.order_count) ?? 0,
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'conversation_message',
      nativeKey: `stats:page:${day}`, partitionDay: day.slice(0, 10),
      occurredAt: `${day.slice(0, 10)}T00:00:00.000Z`, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-stats', fields), lifecycleAction: 'upsert',
      fields, rawPayload: row,
    });
    persisted += 1;
  }
  for (const row of params.tagStatsRows ?? []) {
    if (!isRecord(row)) continue;
    const tagId = safeStr(row.tag_id ?? row.id, 64) ?? 'unknown';
    const fields = {
      stream: 'pancake.statistics',
      metricScope: 'tag_daily',
      tagId,
      tagName: safeStr(row.name ?? row.text, 80) ?? '__UNKNOWN__',
      taggedCount: safeNum(row.count ?? row.total) ?? 0,
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'conversation_message',
      nativeKey: `stats:tag:${params.partitionDay}:${tagId}`, partitionDay: params.partitionDay,
      occurredAt: `${params.partitionDay}T00:00:00.000Z`, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-tag-stats', fields), lifecycleAction: 'upsert',
      fields, rawPayload: row,
    });
    persisted += 1;
  }
  return Object.freeze({
    streamId: 'pancake.statistics',
    acquiredCount: params.pageStatsRows.length + (params.tagStatsRows?.length ?? 0),
    persistedCount: persisted,
    maskedPiiPathsCount: 0,
    leadsCreated: 0,
  });
}

/**
 * §3 Ingests Pancake Customer Notes (`page_customers.notes` & `MessagesResponse.notes`)
 * with mandatory recursive PII masking when `allowContactPii === false`.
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
  for (let i = 0; i < params.notes.length; i += 1) {
    const raw = params.notes[i];
    if (!isRecord(raw)) continue;
    const noteId = safeStr(raw.id, 80) ?? `idx-${i}`;
    const safeNote = allowPii ? raw : redactPiiRecursive(raw, maskedPaths, `note.${noteId}`);
    const createdAt = normalizeTimestamp(raw.created_at ?? raw.updated_at) ?? nowIso;
    const messagePreview = safeStr(safeNote.message ?? safeNote.content, 240) ?? '';
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'customer_profile',
      nativeKey: `note:${params.customerNativeId}:${noteId}`, partitionDay: createdAt.slice(0, 10),
      occurredAt: createdAt, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-note', { noteId, messagePreview }), lifecycleAction: 'upsert',
      fields: {
        stream: 'pancake.customer_notes',
        customerNativeId: params.customerNativeId,
        noteId,
        messagePreview,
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
    maskedPiiPathsCount: maskedPaths.length,
    leadsCreated: 0,
  });
}

/**
 * §3 Ingests Pancake Page Posts & Comment metadata (`GET /api/public_api/v1/pages/{page_id}/posts`).
 */
export async function ingestPancakePostsStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly posts: readonly Record<string, unknown>[];
}): Promise<PancakeExtendedStreamOutcome> {
  const nowIso = new Date().toISOString();
  let persisted = 0;
  for (const raw of params.posts) {
    if (!isRecord(raw)) continue;
    const postId = safeStr(raw.id ?? raw.post_id, 120);
    if (!postId) continue;
    const insertedAt = normalizeTimestamp(raw.inserted_at ?? raw.created_time) ?? nowIso;
    const fields = {
      stream: 'pancake.posts_and_comments',
      postId,
      postType: safeStr(raw.type, 40) ?? 'unknown',
      commentsCount: safeNum(raw.comment_count ?? raw.comments_count) ?? 0,
      messageExcerpt: safeStr(raw.message, 200) ?? '',
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'conversation_message',
      nativeKey: `post:${postId}`, partitionDay: insertedAt.slice(0, 10),
      occurredAt: insertedAt, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-post', fields), lifecycleAction: 'upsert',
      fields, rawPayload: raw,
    });
    persisted += 1;
  }
  return Object.freeze({
    streamId: 'pancake.posts_and_comments',
    acquiredCount: params.posts.length,
    persistedCount: persisted,
    maskedPiiPathsCount: 0,
    leadsCreated: 0,
  });
}

/**
 * §3 Ingests Pancake Staff Performance metrics (`GET /api/public_api/v1/pages/{page_id}/statistics/users`).
 */
export async function ingestPancakeStaffPerformanceStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly partitionDay: string;
  readonly staffRows: readonly Record<string, unknown>[];
}): Promise<PancakeExtendedStreamOutcome> {
  const nowIso = new Date().toISOString();
  let persisted = 0;
  for (const raw of params.staffRows) {
    if (!isRecord(raw)) continue;
    const staffId = safeStr(raw.user_id ?? raw.id, 80);
    if (!staffId) continue;
    const fields = {
      stream: 'pancake.staff_performance',
      staffId,
      staffName: safeStr(raw.name, 100) ?? '__UNKNOWN__',
      repliedConversations: safeNum(raw.replied_conversations ?? raw.inbox_count) ?? 0,
      avgResponseSeconds: safeNum(raw.avg_response_time ?? raw.average_response_time) ?? -1,
      ordersCreated: safeNum(raw.order_count) ?? 0,
    };
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'conversation_message',
      nativeKey: `staff-perf:${params.partitionDay}:${staffId}`, partitionDay: params.partitionDay,
      occurredAt: `${params.partitionDay}T00:00:00.000Z`, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-staff-perf', fields), lifecycleAction: 'upsert',
      fields, rawPayload: raw,
    });
    persisted += 1;
  }
  return Object.freeze({
    streamId: 'pancake.staff_performance',
    acquiredCount: params.staffRows.length,
    persistedCount: persisted,
    maskedPiiPathsCount: 0,
    leadsCreated: 0,
  });
}

/**
 * §3 Read-only structured import normalizer for legacy Pancake CRM customers
 * (`pancake.crm_customers_legacy`), enforcing I-01 (0 Leads), I-06 (no auto-merge),
 * and recursive PII masking when `allowContactPii === false`.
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
  for (const raw of params.rows) {
    if (!isRecord(raw)) continue;
    const legacyId = safeStr(raw.crm_customer_id ?? raw.id, 100);
    if (!legacyId) continue;
    const safeRow = allowPii ? raw : redactPiiRecursive(raw, maskedPaths, `legacy.${legacyId}`);
    const updatedAt = normalizeTimestamp(raw.updated_at ?? raw.created_at) ?? nowIso;
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'manual_controlled_import', authorityPrecedence: 50,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'customer_profile',
      nativeKey: `legacy-crm:${legacyId}`, partitionDay: updatedAt.slice(0, 10),
      occurredAt: updatedAt, effectiveAt: nowIso,
      sourceVersion: stableVer('pk-legacy', { legacyId, name: safeStr(safeRow.name, 120) }), lifecycleAction: 'upsert',
      fields: {
        stream: 'pancake.crm_customers_legacy',
        legacyCustomerId: legacyId,
        displayName: safeStr(safeRow.name, 120) ?? '__UNKNOWN__',
        mergeAuthority: 'EVIDENCE_ONLY_NO_AUTO_MERGE',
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
    maskedPiiPathsCount: maskedPaths.length,
    leadsCreated: 0,
  });
}
