import type { AuthContext } from '../../ports/auth';
import { DurableAdaptiveError } from '../../ports/adaptive-acquisition';
import type { CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';
import type { PancakeCurrentCountMode } from './pancake-resumable-history.helpers';

export const PANCAKE_CALIBRATION_NATIVE_KEY = 'calibration:current_count:v1';

export interface PancakeCalibrationEvidence {
  readonly workspaceId: string;
  readonly pageId: string;
  readonly verifiedMode: Exclude<PancakeCurrentCountMode, 'uncalibrated_single_page'>;
  readonly probeConversationId: string;
  readonly probeMessageCount: number;
  readonly probePage0Count: number;
  readonly probePage1Count: number;
  readonly probeDisjointCount: number;
  readonly probeRequestsUsed: number;
  readonly calibratedAt: string;
  readonly evidenceDigest: string;
}

export interface PancakeProbePage {
  readonly messageIds: readonly string[];
  readonly newestTimestampMs: number | null;
  readonly oldestTimestampMs: number | null;
}

export function pancakeCalibrationCanonicalKey(pageId: string): string {
  return `pancake|conversation_message|${pageId}|${PANCAKE_CALIBRATION_NATIVE_KEY}`;
}

/**
 * §1 Deterministic evaluator for the minimal Pancake `current_count` read-only calibration probe (<= 3 GETs).
 * Never guesses: requires provably disjoint, strictly older (or non-overlapping) messages on the probed page
 * before classifying `offset_from_newest` vs `backward_index_from_total`; otherwise returns `uncalibrated_single_page`.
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
  const page0Set = new Set(input.page0.messageIds);
  const scoreProbe = (p: PancakeProbePage | null | undefined) => {
    if (!p || p.messageIds.length === 0) return { disjoint: 0, olderOrValid: false };
    const disjoint = p.messageIds.filter((id) => !page0Set.has(id)).length;
    const olderOrValid = input.page0.oldestTimestampMs === null || p.newestTimestampMs === null || p.newestTimestampMs <= input.page0.oldestTimestampMs;
    return { disjoint, olderOrValid };
  };

  const off = scoreProbe(input.probeAtOffset30);
  const back = scoreProbe(input.probeAtTotalMinus30);

  if (off.disjoint > 0 && off.olderOrValid && back.disjoint === 0) {
    return { mode: 'offset_from_newest', disjointCount: off.disjoint, reason: 'CALIBRATED_OFFSET_FROM_NEWEST' };
  }
  if (back.disjoint > 0 && back.olderOrValid && off.disjoint === 0) {
    return { mode: 'backward_index_from_total', disjointCount: back.disjoint, reason: 'CALIBRATED_BACKWARD_INDEX_FROM_TOTAL' };
  }
  if (off.disjoint > 0 && off.olderOrValid && input.probeAtTotalMinus30 === undefined) {
    return { mode: 'offset_from_newest', disjointCount: off.disjoint, reason: 'CALIBRATED_OFFSET_FROM_NEWEST' };
  }
  if (back.disjoint > 0 && back.olderOrValid && input.probeAtOffset30 === undefined) {
    return { mode: 'backward_index_from_total', disjointCount: back.disjoint, reason: 'CALIBRATED_BACKWARD_INDEX_FROM_TOTAL' };
  }
  return { mode: 'uncalibrated_single_page', disjointCount: 0, reason: 'AMBIGUOUS_OR_NON_DISJOINT_CALIBRATION_PROBE' };
}

/**
 * Persists server-verified Pancake `current_count` calibration proof durably in PostgreSQL
 * (`adaptive_reconciled_record`), surviving process restarts and workspace-scoped.
 */
export async function recordPancakeCalibrationEvidence(
  reconciler: CrossRouteReconcilerPort,
  actor: AuthContext,
  routeId: string,
  evidence: Omit<PancakeCalibrationEvidence, 'workspaceId'>,
): Promise<PancakeCalibrationEvidence> {
  if (evidence.probeRequestsUsed < 1 || evidence.probeRequestsUsed > 3 || evidence.probeDisjointCount <= 0) {
    throw new DurableAdaptiveError('PANCAKE_CALIBRATION_INVALID', 400, 'Calibration evidence must prove disjoint messages within <= 3 GET probes');
  }
  await reconciler.ingest(actor, {
    routeId,
    routeFamily: 'official_rest_sdk_mcp',
    authorityPrecedence: 100,
    provider: 'pancake',
    accountOrResource: evidence.pageId,
    objectType: 'conversation_message',
    nativeKey: PANCAKE_CALIBRATION_NATIVE_KEY,
    partitionDay: evidence.calibratedAt.slice(0, 10),
    occurredAt: evidence.calibratedAt,
    effectiveAt: evidence.calibratedAt,
    sourceVersion: `cal:${evidence.verifiedMode}:${evidence.evidenceDigest.slice(0, 16)}`,
    lifecycleAction: 'upsert',
    fields: {
      calibrationKind: 'pancake_current_count',
      verifiedMode: evidence.verifiedMode,
      probeConversationId: evidence.probeConversationId,
      probeMessageCount: evidence.probeMessageCount,
      probePage0Count: evidence.probePage0Count,
      probePage1Count: evidence.probePage1Count,
      probeDisjointCount: evidence.probeDisjointCount,
      probeRequestsUsed: evidence.probeRequestsUsed,
      calibratedAt: evidence.calibratedAt,
      evidenceDigest: evidence.evidenceDigest,
    },
    rawPayload: { ...evidence, workspaceId: actor.workspaceId },
  });
  return Object.freeze({ ...evidence, workspaceId: actor.workspaceId });
}

/**
 * Loads server-verified Pancake `current_count` calibration mode for `(workspaceId, pageId)` from PostgreSQL.
 * Returns `null` if no verified calibration exists.
 */
export async function loadVerifiedPancakeCalibrationMode(
  reconciler: CrossRouteReconcilerPort,
  actor: AuthContext,
  pageId: string,
): Promise<Exclude<PancakeCurrentCountMode, 'uncalibrated_single_page'> | null> {
  if (!reconciler.getRecord) return null;
  const rec = await reconciler.getRecord(actor, pancakeCalibrationCanonicalKey(pageId));
  if (!rec) return null;
  const mode = rec.resolvedFields.verifiedMode;
  const disjoint = Number(rec.resolvedFields.probeDisjointCount ?? 0);
  if ((mode === 'offset_from_newest' || mode === 'backward_index_from_total') && disjoint > 0) {
    return mode;
  }
  return null;
}

/**
 * §1 Binds live Pancake `current_count` execution mode strictly to verified server-side calibration evidence.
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
