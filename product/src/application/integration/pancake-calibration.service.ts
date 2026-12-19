import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError } from '../../ports/adaptive-acquisition';
import type { CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';
import type { PancakeCurrentCountMode } from './pancake-resumable-history.helpers';
import { normalizeTimestamp } from './pancake-token-normalize';

export const PANCAKE_CALIBRATION_NATIVE_KEY = 'calibration:current_count:v1';
export const PANCAKE_CALIBRATION_OFFLINE_NATIVE_KEY = 'calibration:current_count:offline_fixture:v1';
export const PANCAKE_CALIBRATION_PROTOCOL_VERSION = 'pancake_public_api_v1';
export const DEFAULT_CALIBRATION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface PancakeCalibrationEvidence {
  readonly workspaceId: string;
  readonly pageId: string;
  readonly protocolVersion: string;
  readonly executionMode?: 'live_authorized' | 'offline_fixture';
  readonly grantId: string | null;
  readonly probeReceiptIds: readonly string[];
  readonly verifiedMode: Exclude<PancakeCurrentCountMode, 'uncalibrated_single_page'>;
  readonly probeConversationId: string;
  readonly probeMessageCount: number;
  readonly probePage0Count: number;
  readonly probePage1Count: number;
  readonly probeDisjointCount: number;
  readonly probeRequestsUsed: number;
  readonly calibratedAt: string;
  readonly expiresAt: string;
  readonly evidenceDigest: string;
}

export interface PancakeProbePage {
  readonly messageIds: readonly string[];
  readonly newestTimestampMs: number | null;
  readonly oldestTimestampMs: number | null;
  readonly reportedMessageCount?: number | null;
}

export function pancakeCalibrationCanonicalKey(pageId: string): string {
  return `pancake|conversation_message|${pageId}|${PANCAKE_CALIBRATION_NATIVE_KEY}`;
}

function hasValidChronology(page: PancakeProbePage): boolean {
  return (
    typeof page.newestTimestampMs === 'number' &&
    Number.isFinite(page.newestTimestampMs) &&
    typeof page.oldestTimestampMs === 'number' &&
    Number.isFinite(page.oldestTimestampMs) &&
    page.newestTimestampMs >= page.oldestTimestampMs
  );
}

/**
 * W02-17 Deterministic, fail-closed evaluator for the minimal Pancake `current_count` read-only
 * calibration probe (<= 3 GETs).
 * Rejects:
 * - Threads <= 30 messages or page0 < 30 messages.
 * - Indistinguishable `probeMessageCount === 60` (`offset 30 === total - 30 === 30`).
 * - Missing or inverted timestamps on page0 or probed pages.
 * - Concurrent `message_count` drift across probes.
 * - One-sided / ambiguous probes where only one candidate offset was tested or both yield disjoint rows.
 */
export function evaluatePancakeCurrentCountProbe(input: {
  readonly probeMessageCount: number;
  readonly page0: PancakeProbePage;
  readonly probeAtOffset30?: PancakeProbePage | null;
  readonly probeAtTotalMinus30?: PancakeProbePage | null;
}): {
  readonly mode: PancakeCurrentCountMode;
  readonly disjointCount: number;
  readonly reason: string;
} {
  if (!Number.isSafeInteger(input.probeMessageCount) || input.probeMessageCount <= 30 || input.page0.messageIds.length < 30) {
    return { mode: 'uncalibrated_single_page', disjointCount: 0, reason: 'PROBE_THREAD_TOO_SHORT_FOR_CALIBRATION' };
  }
  if (input.probeMessageCount - 30 === 30) {
    return { mode: 'uncalibrated_single_page', disjointCount: 0, reason: 'INDISTINGUISHABLE_PROBE_TOTAL_60' };
  }
  if (!hasValidChronology(input.page0)) {
    return { mode: 'uncalibrated_single_page', disjointCount: 0, reason: 'INVALID_OR_NULL_PAGE0_TIMESTAMPS' };
  }
  if (!input.probeAtOffset30 || !input.probeAtTotalMinus30) {
    return { mode: 'uncalibrated_single_page', disjointCount: 0, reason: 'BOTH_CANDIDATE_PROBES_REQUIRED' };
  }
  const baseCount = input.page0.reportedMessageCount ?? input.probeMessageCount;
  if (typeof input.page0.reportedMessageCount === 'number' && input.page0.reportedMessageCount !== input.probeMessageCount) {
    return { mode: 'uncalibrated_single_page', disjointCount: 0, reason: 'CONCURRENT_MESSAGE_COUNT_DRIFT' };
  }
  for (const p of [input.probeAtOffset30, input.probeAtTotalMinus30]) {
    if (typeof p.reportedMessageCount === 'number' && p.reportedMessageCount !== baseCount) {
      return { mode: 'uncalibrated_single_page', disjointCount: 0, reason: 'CONCURRENT_MESSAGE_COUNT_DRIFT' };
    }
    if (p.messageIds.length > 0 && !hasValidChronology(p)) {
      return { mode: 'uncalibrated_single_page', disjointCount: 0, reason: 'INVALID_OR_NULL_PROBE_TIMESTAMPS' };
    }
  }

  const page0Set = new Set(input.page0.messageIds);
  const scoreProbe = (p: PancakeProbePage) => {
    if (p.messageIds.length === 0) {
      return { disjoint: 0, olderValid: false };
    }
    const disjoint = p.messageIds.filter((id) => !page0Set.has(id)).length;
    const olderValid = (p.newestTimestampMs as number) <= (input.page0.oldestTimestampMs as number);
    return { disjoint, olderValid };
  };

  const off = scoreProbe(input.probeAtOffset30);
  const back = scoreProbe(input.probeAtTotalMinus30);

  if (off.disjoint > 0 && off.olderValid && back.disjoint === 0) {
    return { mode: 'offset_from_newest', disjointCount: off.disjoint, reason: 'CALIBRATED_OFFSET_FROM_NEWEST' };
  }
  if (back.disjoint > 0 && back.olderValid && off.disjoint === 0) {
    return { mode: 'backward_index_from_total', disjointCount: back.disjoint, reason: 'CALIBRATED_BACKWARD_INDEX_FROM_TOTAL' };
  }
  return { mode: 'uncalibrated_single_page', disjointCount: 0, reason: 'AMBIGUOUS_OR_NON_DISJOINT_CALIBRATION_PROBE' };
}

/**
 * Extracts a `PancakeProbePage` from raw Pancake `messages` response rows.
 */
export function buildPancakeProbePageFromMessages(
  messages: readonly Record<string, unknown>[],
  reportedMessageCount?: number | null,
): PancakeProbePage {
  const messageIds: string[] = [];
  let newestTimestampMs: number | null = null;
  let oldestTimestampMs: number | null = null;
  for (const m of messages) {
    const id = typeof m.id === 'string' ? m.id.trim() : typeof m.id === 'number' ? String(m.id) : '';
    if (id) messageIds.push(id);
    const iso = normalizeTimestamp(m.inserted_at ?? m.created_at ?? m.updated_at);
    if (iso) {
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) {
        if (newestTimestampMs === null || ms > newestTimestampMs) newestTimestampMs = ms;
        if (oldestTimestampMs === null || ms < oldestTimestampMs) oldestTimestampMs = ms;
      }
    }
  }
  return Object.freeze({
    messageIds: Object.freeze(messageIds),
    newestTimestampMs,
    oldestTimestampMs,
    reportedMessageCount: reportedMessageCount ?? null,
  });
}

/**
 * W02-17 Server-side metered calibration harness: executes <= 3 metered GET probes
 * (page0, current_count=30, current_count=total-30) against the authorized Pancake boundary
 * and persists durable evidence ONLY when the evaluator produces an unambiguous verdict.
 */
export async function executeServerPancakeCalibrationProbe(params: {
  readonly actor: AuthContext;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly routeId: string;
  readonly pageId: string;
  readonly conversationId: string;
  readonly reportedMessageCount: number;
  readonly grantId: string | null;
  readonly executionMode?: 'live_authorized' | 'offline_fixture';
  readonly fetchMessagesPage: (currentCount: number) => Promise<{
    readonly messages: readonly Record<string, unknown>[];
    readonly messageCount?: number | null;
    readonly receiptId?: string;
  }>;
  readonly now?: () => Date;
  readonly ttlMs?: number;
}): Promise<{
  readonly mode: PancakeCurrentCountMode;
  readonly reason: string;
  readonly evidence: PancakeCalibrationEvidence | null;
}> {
  if (!Number.isSafeInteger(params.reportedMessageCount) || params.reportedMessageCount <= 30) {
    return { mode: 'uncalibrated_single_page', reason: 'PROBE_THREAD_TOO_SHORT_FOR_CALIBRATION', evidence: null };
  }
  if (params.reportedMessageCount === 60) {
    return { mode: 'uncalibrated_single_page', reason: 'INDISTINGUISHABLE_PROBE_TOTAL_60', evidence: null };
  }
  const r0 = await params.fetchMessagesPage(0);
  const rOff = await params.fetchMessagesPage(30);
  const rBack = await params.fetchMessagesPage(params.reportedMessageCount - 30);

  const page0 = buildPancakeProbePageFromMessages(r0.messages, r0.messageCount ?? params.reportedMessageCount);
  const probeAtOffset30 = buildPancakeProbePageFromMessages(rOff.messages, rOff.messageCount ?? params.reportedMessageCount);
  const probeAtTotalMinus30 = buildPancakeProbePageFromMessages(rBack.messages, rBack.messageCount ?? params.reportedMessageCount);
  const verdict = evaluatePancakeCurrentCountProbe({
    probeMessageCount: params.reportedMessageCount,
    page0,
    probeAtOffset30,
    probeAtTotalMinus30,
  });
  if (verdict.mode === 'uncalibrated_single_page') {
    return { mode: 'uncalibrated_single_page', reason: verdict.reason, evidence: null };
  }

  const nowDate = (params.now ?? (() => new Date()))();
  const calibratedAt = nowDate.toISOString();
  const expiresAt = new Date(nowDate.getTime() + (params.ttlMs ?? DEFAULT_CALIBRATION_TTL_MS)).toISOString();
  const probeReceiptIds = [r0.receiptId ?? 'probe:0', rOff.receiptId ?? 'probe:30', rBack.receiptId ?? `probe:${params.reportedMessageCount - 30}`];
  const digest = createHash('sha256')
    .update(JSON.stringify({
      workspaceId: params.actor.workspaceId,
      pageId: params.pageId,
      conversationId: params.conversationId,
      protocolVersion: PANCAKE_CALIBRATION_PROTOCOL_VERSION,
      grantId: params.grantId,
      mode: verdict.mode,
      page0Count: page0.messageIds.length,
      disjointCount: verdict.disjointCount,
      probeReceiptIds,
    }), 'utf8')
    .digest('hex');

  const evidence = await recordPancakeCalibrationEvidence(params.reconciler, params.actor, params.routeId, {
    pageId: params.pageId,
    protocolVersion: PANCAKE_CALIBRATION_PROTOCOL_VERSION,
    executionMode: params.executionMode,
    grantId: params.grantId,
    probeReceiptIds,
    verifiedMode: verdict.mode,
    probeConversationId: params.conversationId,
    probeMessageCount: params.reportedMessageCount,
    probePage0Count: page0.messageIds.length,
    probePage1Count: verdict.mode === 'offset_from_newest' ? probeAtOffset30.messageIds.length : probeAtTotalMinus30.messageIds.length,
    probeDisjointCount: verdict.disjointCount,
    probeRequestsUsed: 3,
    calibratedAt,
    expiresAt,
    evidenceDigest: digest,
  });
  return { mode: verdict.mode, reason: verdict.reason, evidence };
}

/**
 * Persists server-verified Pancake `current_count` calibration proof durably in PostgreSQL
 * (`adaptive_reconciled_record`), surviving process restarts and bound to `(workspaceId, pageId, protocolVersion, grantId, expiresAt)`.
 */
export async function recordPancakeCalibrationEvidence(
  reconciler: CrossRouteReconcilerPort,
  actor: AuthContext,
  routeId: string,
  evidence: Omit<PancakeCalibrationEvidence, 'workspaceId' | 'protocolVersion' | 'grantId' | 'probeReceiptIds' | 'expiresAt'> & {
    readonly protocolVersion?: string;
    readonly grantId?: string | null;
    readonly probeReceiptIds?: readonly string[];
    readonly expiresAt?: string;
  },
): Promise<PancakeCalibrationEvidence> {
  if (evidence.probeRequestsUsed < 1 || evidence.probeRequestsUsed > 3 || evidence.probeDisjointCount <= 0) {
    throw new DurableAdaptiveError('PANCAKE_CALIBRATION_INVALID', 400, 'Calibration evidence must prove disjoint messages within <= 3 GET probes');
  }
  if (evidence.probeMessageCount === 60 || evidence.probeMessageCount <= 30) {
    throw new DurableAdaptiveError('PANCAKE_CALIBRATION_INVALID', 400, 'Calibration probe message_count must be > 30 and != 60');
  }
  const protocolVersion = evidence.protocolVersion ?? PANCAKE_CALIBRATION_PROTOCOL_VERSION;
  const grantId = evidence.grantId ?? null;
  const executionMode: 'live_authorized' | 'offline_fixture' =
    evidence.executionMode ?? (grantId ? 'live_authorized' : 'offline_fixture');
  const nativeKey = executionMode === 'offline_fixture'
    ? PANCAKE_CALIBRATION_OFFLINE_NATIVE_KEY
    : PANCAKE_CALIBRATION_NATIVE_KEY;
  const probeReceiptIds = Object.freeze([...(evidence.probeReceiptIds ?? [])]);
  const calibratedMs = Date.parse(evidence.calibratedAt);
  const expiresAt = evidence.expiresAt ?? new Date((Number.isFinite(calibratedMs) ? calibratedMs : Date.now()) + DEFAULT_CALIBRATION_TTL_MS).toISOString();

  await reconciler.ingest(actor, {
    routeId,
    routeFamily: 'official_rest_sdk_mcp',
    authorityPrecedence: 100,
    provider: 'pancake',
    accountOrResource: evidence.pageId,
    objectType: 'conversation_message',
    nativeKey,
    partitionDay: evidence.calibratedAt.slice(0, 10),
    occurredAt: evidence.calibratedAt,
    effectiveAt: evidence.calibratedAt,
    sourceVersion: `cal:${executionMode}:${evidence.verifiedMode}:${evidence.evidenceDigest.slice(0, 16)}`,
    lifecycleAction: 'upsert',
    fields: {
      calibrationKind: 'pancake_current_count',
      protocolVersion,
      executionMode,
      grantId: grantId ?? '__UNBOUND__',
      verifiedMode: evidence.verifiedMode,
      probeConversationId: evidence.probeConversationId,
      probeMessageCount: evidence.probeMessageCount,
      probePage0Count: evidence.probePage0Count,
      probePage1Count: evidence.probePage1Count,
      probeDisjointCount: evidence.probeDisjointCount,
      probeRequestsUsed: evidence.probeRequestsUsed,
      probeReceiptsCount: probeReceiptIds.length,
      calibratedAt: evidence.calibratedAt,
      expiresAt,
      evidenceDigest: evidence.evidenceDigest,
    },
    rawPayload: { ...evidence, protocolVersion, executionMode, grantId, probeReceiptIds, expiresAt, workspaceId: actor.workspaceId },
  });
  return Object.freeze({
    ...evidence,
    workspaceId: actor.workspaceId,
    protocolVersion,
    executionMode,
    grantId,
    probeReceiptIds,
    expiresAt,
  });
}

/**
 * Loads server-verified LIVE Pancake `current_count` calibration mode for `(workspaceId, pageId)` from PostgreSQL.
 * Strictly refuses `offline_fixture`, unbound (`grantId = null`), malformed, protocol-mismatched, or expired evidence (W02-17 AC2).
 */
export async function loadVerifiedPancakeCalibrationMode(
  reconciler: CrossRouteReconcilerPort,
  actor: AuthContext,
  pageId: string,
  nowMs: number = Date.now(),
): Promise<Exclude<PancakeCurrentCountMode, 'uncalibrated_single_page'> | null> {
  if (!reconciler.getRecord) return null;
  const rec = await reconciler.getRecord(actor, pancakeCalibrationCanonicalKey(pageId));
  if (!rec) return null;
  const mode = rec.resolvedFields.verifiedMode;
  const disjoint = Number(rec.resolvedFields.probeDisjointCount ?? 0);
  const protocolVersion = rec.resolvedFields.protocolVersion;
  const executionMode = rec.resolvedFields.executionMode;
  const grantId = rec.resolvedFields.grantId;
  if (protocolVersion !== PANCAKE_CALIBRATION_PROTOCOL_VERSION) {
    return null;
  }
  if (executionMode !== 'live_authorized' || typeof grantId !== 'string' || !grantId.trim() || grantId === '__UNBOUND__') {
    return null;
  }
  const expiresAt = typeof rec.resolvedFields.expiresAt === 'string' ? Date.parse(rec.resolvedFields.expiresAt) : NaN;
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) {
    return null;
  }
  if ((mode === 'offset_from_newest' || mode === 'backward_index_from_total') && disjoint > 0) {
    return mode;
  }
  return null;
}

/**
 * W02-17 Binds live Pancake `current_count` execution mode strictly to verified server-side calibration evidence.
 * Unrestricted caller selection is rejected fail-closed.
 */
export function resolveBoundPancakeCurrentCountMode(params: {
  readonly isLive: boolean;
  readonly callerRequestedMode?: PancakeCurrentCountMode;
  readonly verifiedServerMode: Exclude<PancakeCurrentCountMode, 'uncalibrated_single_page'> | null;
}): PancakeCurrentCountMode {
  if (!params.isLive) {
    return params.callerRequestedMode ?? params.verifiedServerMode ?? 'offset_from_newest';
  }
  if (!params.verifiedServerMode) {
    if (params.callerRequestedMode && params.callerRequestedMode !== 'uncalibrated_single_page') {
      throw new DurableAdaptiveError(
        'PANCAKE_CURRENT_COUNT_UNCALIBRATED',
        403,
        `Live Pancake dispatch cannot select currentCountMode=${params.callerRequestedMode} without verified server-side calibration evidence`,
      );
    }
    return 'uncalibrated_single_page';
  }
  if (params.callerRequestedMode && params.callerRequestedMode !== params.verifiedServerMode && params.callerRequestedMode !== 'uncalibrated_single_page') {
    throw new DurableAdaptiveError(
      'PANCAKE_CALIBRATION_MODE_MISMATCH',
      403,
      `Caller currentCountMode=${params.callerRequestedMode} conflicts with server-verified calibration=${params.verifiedServerMode}`,
    );
  }
  return params.callerRequestedMode === 'uncalibrated_single_page' ? 'uncalibrated_single_page' : params.verifiedServerMode;
}
