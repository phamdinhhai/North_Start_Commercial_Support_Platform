import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';
import { isRecord, normalizeTimestamp } from './pancake-token-normalize';
import { redactPiiRecursive } from './pancake-native-customer-context';

export interface PancakeFeedbackStreamOutcome {
  readonly streamId: 'pancake.customer_feedbacks';
  readonly acquiredCount: number;
  readonly persistedCount: number;
  readonly quarantinedCount: number;
  readonly maskedPiiPathsCount: number;
  readonly canonicalMessagesInflated: 0;
  readonly leadsCreated: 0;
}

const safeStr = (v: unknown, max = 160): string | null => {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
  return s.length > 0 ? s : null;
};

const safeNum = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
};

/**
 * §6 Ingests Pancake Customer Feedback & Staff Satisfaction Ratings
 * (`GET /api/public_api/v1/pages/{page_id}/statistics/customer_feedbacks`, pinned openapi.yaml:1238).
 * Enforces <= 31-day native provider window, preserves null ratings (never coerces missing scores to 0),
 * redacts PII recursively when unauthorized, and never inflates canonical message or Lead counts.
 */
export async function ingestPancakeCustomerFeedbacksStream(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly sinceSec: number;
  readonly untilSec: number;
  readonly feedbackRows: readonly Record<string, unknown>[];
  readonly allowContactPii?: boolean;
}): Promise<PancakeFeedbackStreamOutcome> {
  if (params.untilSec < params.sinceSec || params.untilSec - params.sinceSec > 31 * 86_400) {
    throw new Error('PANCAKE_FEEDBACK_WINDOW_EXCEEDS_ONE_MONTH');
  }
  const nowIso = new Date().toISOString();
  const allowPii = params.allowContactPii === true;
  const maskedPaths: string[] = [];
  let persisted = 0;
  let quarantined = 0;

  for (const raw of params.feedbackRows) {
    if (!isRecord(raw)) { quarantined += 1; continue; }
    const feedbackId = safeStr(raw.id ?? raw.feedback_id ?? raw.conversation_id, 120);
    const createdAt = normalizeTimestamp(raw.inserted_at ?? raw.created_at) ?? new Date(params.untilSec * 1000).toISOString();
    if (!feedbackId) { quarantined += 1; continue; }
    const safeRaw = allowPii ? raw : redactPiiRecursive(raw, maskedPaths, `feedback.${feedbackId}`);
    const fields = {
      stream: 'pancake.customer_feedbacks',
      recordKind: 'non_message_feedback',
      countsAsCanonicalMessage: false,
      feedbackId,
      conversationId: safeStr(raw.conversation_id, 120),
      staffId: safeStr(raw.user_id ?? raw.admin_id, 80),
      rating: safeNum(raw.rating ?? raw.score ?? raw.average_rating),
      commentExcerpt: safeStr(safeRaw.comment ?? safeRaw.message, 300) ?? '',
      piiAuthorized: allowPii,
      aiTrainingAuthorized: false,
    };
    const ver = `pk-fb:${createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 16)}`;
    await params.reconciler.ingest(params.actor, {
      routeId: params.routeId, routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: params.pageId, objectType: 'ads_reporting_observation',
      nativeKey: `feedback:${feedbackId}`, partitionDay: createdAt.slice(0, 10),
      occurredAt: createdAt, effectiveAt: nowIso,
      sourceVersion: ver, lifecycleAction: 'upsert',
      fields, rawPayload: safeRaw,
    });
    persisted += 1;
  }

  return Object.freeze({
    streamId: 'pancake.customer_feedbacks',
    acquiredCount: params.feedbackRows.length,
    persistedCount: persisted,
    quarantinedCount: quarantined,
    maskedPiiPathsCount: maskedPaths.length,
    canonicalMessagesInflated: 0,
    leadsCreated: 0,
  });
}
