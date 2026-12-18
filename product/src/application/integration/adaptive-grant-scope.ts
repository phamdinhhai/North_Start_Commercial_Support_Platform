import { DurableAdaptiveError } from '../../ports/adaptive-acquisition';
import type { AdaptiveGrantSnapshot } from '../../ports/adaptive-runtime-ports';
import { PANCAKE_CONSERVATIVE_MAX_CALLS_PER_SEC_PER_PAGE } from './pancake-resumable-history.helpers';

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ICT_OFFSET_MS = 7 * 60 * 60 * 1000;

export const PACKET1_DEFAULT_MAX_CONVERSATIONS = 25;
export const PACKET1_DEFAULT_MAX_MESSAGES = 300;
export const PACKET1_DEFAULT_CUSTOMER_MAX_PAGES = 4;

export interface ResolvedPancakeGrantScope {
  readonly grantId: string | null;
  readonly grantWindowStartUtc: string | null;
  readonly grantWindowEndExclusiveUtc: string | null;
  readonly sinceSec: number | undefined;
  readonly untilSec: number | undefined;
  readonly maxConversations: number | undefined;
  readonly maxMessages: number | undefined;
  readonly maxCallsPerSecondPerPage: number | undefined;
  readonly allowContactPii: boolean;
  readonly allowCustomerDirectory: boolean;
  readonly mediaRetrievalAuthorized: boolean;
}

/**
 * Converts inclusive local calendar days `[startDay, endDay]` in UTC+07:00 (`Asia/Ho_Chi_Minh`)
 * into an exact half-open UTC interval `[startUtcIso, endExclusiveUtcIso)`.
 */
export function localDaysToHalfOpenUtc(
  startDay: string,
  endDay: string,
  utcOffsetMs = ICT_OFFSET_MS,
): { readonly startUtcIso: string; readonly endExclusiveUtcIso: string; readonly sinceSec: number; readonly untilSec: number } {
  if (!ISO_DAY_RE.test(startDay) || !ISO_DAY_RE.test(endDay) || endDay < startDay) {
    throw new DurableAdaptiveError('GRANT_DATE_WINDOW_INVALID', 400, `Invalid calendar day window: ${startDay}..${endDay}`);
  }
  const startMidnightUtcMs = Date.parse(`${startDay}T00:00:00.000Z`);
  const endMidnightUtcMs = Date.parse(`${endDay}T00:00:00.000Z`);
  if (!Number.isFinite(startMidnightUtcMs) || !Number.isFinite(endMidnightUtcMs)) {
    throw new DurableAdaptiveError('GRANT_DATE_WINDOW_INVALID', 400, 'Calendar day timestamp parse failed');
  }
  const startMs = startMidnightUtcMs - utcOffsetMs;
  const endExclusiveMs = endMidnightUtcMs + 86_400_000 - utcOffsetMs;
  return Object.freeze({
    startUtcIso: new Date(startMs).toISOString(),
    endExclusiveUtcIso: new Date(endExclusiveMs).toISOString(),
    sinceSec: Math.floor(startMs / 1000),
    untilSec: Math.floor((endExclusiveMs - 1000) / 1000),
  });
}

function clampOptionalCap(requested: number | undefined, grantCeiling: number | undefined): number | undefined {
  if (grantCeiling === undefined) return requested;
  if (requested === undefined) return grantCeiling;
  if (!Number.isFinite(requested) || requested <= 0) {
    throw new DurableAdaptiveError('INPUT_INVALID', 400, 'Requested record limit must be positive');
  }
  if (requested > grantCeiling) {
    throw new DurableAdaptiveError('GRANT_SCOPE_WIDENING_DENIED', 403, `Requested limit ${requested} exceeds approved grant ceiling ${grantCeiling}`);
  }
  return Math.trunc(requested);
}

/**
 * §2 Derives immutable Pancake execution scope directly from the server-persisted grant.
 * Callers may narrow within the grant window/caps, NEVER widen outside them.
 */
export function resolveImmutablePancakeGrantScope(input: {
  readonly grant: AdaptiveGrantSnapshot | null;
  readonly isLive: boolean;
  readonly provider: string;
  readonly accountOrResource: string;
  readonly workspaceId: string;
  readonly callerPartitionStart?: string | null;
  readonly callerPartitionEnd?: string | null;
  readonly callerMaxConversations?: number;
  readonly callerMaxMessages?: number;
  readonly callerMaxCallsPerSecond?: number;
  readonly callerAllowContactPii?: boolean;
  readonly nowMs?: number;
}): ResolvedPancakeGrantScope {
  const nowMs = input.nowMs ?? Date.now();
  if (!input.grant) {
    if (input.isLive) {
      throw new DurableAdaptiveError('GRANT_REQUIRED', 403, 'Persisted adaptive_acquisition_grant required for live_authorized dispatch');
    }
    const startDay = input.callerPartitionStart ?? null;
    const endDay = input.callerPartitionEnd ?? null;
    if (startDay && endDay && ISO_DAY_RE.test(startDay) && ISO_DAY_RE.test(endDay)) {
      const halfOpen = localDaysToHalfOpenUtc(startDay, endDay);
      return Object.freeze({
        grantId: null, grantWindowStartUtc: halfOpen.startUtcIso, grantWindowEndExclusiveUtc: halfOpen.endExclusiveUtcIso,
        sinceSec: halfOpen.sinceSec, untilSec: halfOpen.untilSec,
        maxConversations: input.callerMaxConversations, maxMessages: input.callerMaxMessages,
        maxCallsPerSecondPerPage: input.callerMaxCallsPerSecond,
        allowContactPii: input.callerAllowContactPii === true, allowCustomerDirectory: true, mediaRetrievalAuthorized: false,
      });
    }
    return Object.freeze({
      grantId: null, grantWindowStartUtc: null, grantWindowEndExclusiveUtc: null,
      sinceSec: undefined, untilSec: undefined,
      maxConversations: input.callerMaxConversations, maxMessages: input.callerMaxMessages,
      maxCallsPerSecondPerPage: input.callerMaxCallsPerSecond,
      allowContactPii: input.callerAllowContactPii === true, allowCustomerDirectory: true, mediaRetrievalAuthorized: false,
    });
  }

  const g = input.grant;
  if (g.workspaceId !== input.workspaceId || g.provider !== input.provider || g.accountOrResource !== input.accountOrResource) {
    throw new DurableAdaptiveError('GRANT_RESOURCE_MISMATCH', 403, 'Persisted grant does not match route workspace/provider/resource');
  }
  if (g.status !== 'active') throw new DurableAdaptiveError('GRANT_INACTIVE', 403, `Grant status is ${g.status}`);
  if (nowMs < Date.parse(g.startsAt) || nowMs > Date.parse(g.expiresAt)) {
    throw new DurableAdaptiveError('GRANT_OUTSIDE_ACTIVE_WINDOW', 403, 'Grant is outside startsAt..expiresAt');
  }
  if (g.requestsUsed >= g.maxRequests) throw new DurableAdaptiveError('GRANT_REQUEST_BUDGET_EXHAUSTED', 403, 'Grant request budget already exhausted');
  if (g.bytesUsed >= g.maxBytes) throw new DurableAdaptiveError('GRANT_BYTE_BUDGET_EXHAUSTED', 403, 'Grant byte budget already exhausted');

  const effStartDay = input.callerPartitionStart ?? g.dateWindowStart;
  const effEndDay = input.callerPartitionEnd ?? g.dateWindowEnd;
  if (!ISO_DAY_RE.test(effStartDay) || !ISO_DAY_RE.test(effEndDay) || effEndDay < effStartDay) {
    throw new DurableAdaptiveError('GRANT_DATE_WINDOW_INVALID', 400, `Malformed date window ${effStartDay}..${effEndDay}`);
  }
  if (effStartDay < g.dateWindowStart || effEndDay > g.dateWindowEnd) {
    throw new DurableAdaptiveError('GRANT_DATE_WINDOW_EXCEEDED', 403, `Requested window ${effStartDay}..${effEndDay} widens grant ${g.dateWindowStart}..${g.dateWindowEnd}`);
  }

  const halfOpen = localDaysToHalfOpenUtc(effStartDay, effEndDay);
  const isQual = g.grantKind === 'bounded_live_qualification';
  const maxConvs = clampOptionalCap(input.callerMaxConversations, isQual ? PACKET1_DEFAULT_MAX_CONVERSATIONS : undefined);
  const maxMsgs = clampOptionalCap(input.callerMaxMessages, isQual ? PACKET1_DEFAULT_MAX_MESSAGES : undefined);
  const rateCap = clampOptionalCap(input.callerMaxCallsPerSecond, PANCAKE_CONSERVATIVE_MAX_CALLS_PER_SEC_PER_PAGE);
  const cats = new Set(g.allowedDataCategories);
  const allowContactPii = cats.has('customer_pii') && input.callerAllowContactPii !== false;
  const allowCustomerDirectory = cats.has('customer_directory') || cats.has('conversation_metadata') || cats.has('customer_pii');
  const mediaRetrievalAuthorized = cats.has('media_binary_temporary_cache');

  return Object.freeze({
    grantId: g.grantId,
    grantWindowStartUtc: halfOpen.startUtcIso,
    grantWindowEndExclusiveUtc: halfOpen.endExclusiveUtcIso,
    sinceSec: halfOpen.sinceSec,
    untilSec: halfOpen.untilSec,
    maxConversations: maxConvs,
    maxMessages: maxMsgs,
    maxCallsPerSecondPerPage: rateCap,
    allowContactPii,
    allowCustomerDirectory,
    mediaRetrievalAuthorized,
  });
}
