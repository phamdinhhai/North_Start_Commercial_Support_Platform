/**
 * R4.16.4 Native Conversation Attention — Local Wall-Clock & DST Gap/Fold Resolution.
 *
 * Pure domain helper module (zero imports outside `domain/attention/*`).
 * Resolves local schedule boundaries onto UTC instants using Node 22 ICU `Intl.DateTimeFormat`,
 * explicitly surfacing DST spring-forward gaps and fall-back folds for ATT-POL-03 handling.
 */

import type { DeadlineUnknownReason } from './attention-types';
import type {
  AttentionDstAmbiguityPolicy,
  AttentionSlaPolicySnapshot,
  IsoWeekday,
  LocalTimeInterval,
} from './timezone-policy';

export interface LocalDateParts {
  readonly year: number;
  readonly month: number; // 1..12
  readonly day: number; // 1..31
}

export interface LocalDateTimeParts extends LocalDateParts {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

export interface UtcInterval {
  readonly startMs: number;
  readonly endMs: number;
}

export type WallClockResolution =
  | { readonly kind: 'exact'; readonly utcMs: number }
  | { readonly kind: 'gap'; readonly earlierMs: number; readonly laterMs: number }
  | { readonly kind: 'fold'; readonly earlierMs: number; readonly laterMs: number };

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function toLocalDateTimeParts(utcMs: number, timeZone: string): LocalDateTimeParts {
  const parts = getPartsFormatter(timeZone).formatToParts(new Date(utcMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const p of parts) {
    switch (p.type) {
      case 'year':
        year = Number(p.value);
        break;
      case 'month':
        month = Number(p.value);
        break;
      case 'day':
        day = Number(p.value);
        break;
      case 'hour':
        hour = Number(p.value) % 24;
        break;
      case 'minute':
        minute = Number(p.value);
        break;
      case 'second':
        second = Number(p.value);
        break;
    }
  }
  return { year, month, day, hour, minute, second };
}

export function formatYmd(d: LocalDateParts): string {
  return `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}

export function addDays(d: LocalDateParts, deltaDays: number): LocalDateParts {
  const dt = new Date(Date.UTC(d.year, d.month - 1, d.day + deltaDays));
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
}

export function isoWeekdayOf(d: LocalDateParts): IsoWeekday {
  const jsDay = new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
  return (jsDay === 0 ? 7 : jsDay) as IsoWeekday;
}

function wallClockAsUtcNumber(p: LocalDateTimeParts): number {
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

function offsetMinutesAt(utcMs: number, timeZone: string): number {
  const local = toLocalDateTimeParts(utcMs, timeZone);
  return Math.round((wallClockAsUtcNumber(local) - utcMs) / 60_000);
}

/**
 * Resolve a local wall-clock (Y-M-D + minuteOfDay 0..1440) into UTC instant(s).
 * minuteOfDay === 1440 represents 00:00 of the next local calendar date.
 */
export function resolveLocalWallClock(
  date: LocalDateParts,
  minuteOfDay: number,
  timeZone: string,
): WallClockResolution {
  const targetDate = minuteOfDay === 1440 ? addDays(date, 1) : date;
  const normalizedMin = minuteOfDay === 1440 ? 0 : minuteOfDay;
  const hour = Math.floor(normalizedMin / 60);
  const minute = normalizedMin % 60;
  const targetWallMs = Date.UTC(
    targetDate.year,
    targetDate.month - 1,
    targetDate.day,
    hour,
    minute,
    0,
  );

  const candidateOffsets = new Set<number>();
  for (
    let delta = -18 * 60 * 60 * 1000;
    delta <= 18 * 60 * 60 * 1000;
    delta += 6 * 60 * 60 * 1000
  ) {
    candidateOffsets.add(offsetMinutesAt(targetWallMs + delta, timeZone));
  }

  const exactMatches: number[] = [];
  for (const offsetMin of candidateOffsets) {
    const candidateUtc = targetWallMs - offsetMin * 60_000;
    const roundTrip = toLocalDateTimeParts(candidateUtc, timeZone);
    if (
      roundTrip.year === targetDate.year &&
      roundTrip.month === targetDate.month &&
      roundTrip.day === targetDate.day &&
      roundTrip.hour === hour &&
      roundTrip.minute === minute &&
      roundTrip.second === 0
    ) {
      exactMatches.push(candidateUtc);
    }
  }

  exactMatches.sort((a, b) => a - b);
  if (exactMatches.length === 1) return { kind: 'exact', utcMs: exactMatches[0] };
  if (exactMatches.length >= 2) {
    return {
      kind: 'fold',
      earlierMs: exactMatches[0],
      laterMs: exactMatches[exactMatches.length - 1],
    };
  }

  // Spring-forward gap: binary search exact UTC transition boundary.
  // `laterMs` is the exact transition instant (first valid instant after the gap, e.g. 03:00 EDT = 07:00Z).
  // `earlierMs` is `targetWallMs - postOffset` (clamped <= laterMs): e.g. 02:30 in America/New_York
  // (postOffset = -240m) maps to 06:30Z (01:30 EST). Thus:
  //   - 01:30..02:30 -> [06:30Z, 06:30Z) (0m, empty — does not retroactively invent work before 01:30)
  //   - 02:30..05:00 -> [06:30Z, 09:00Z) (2.5h, strictly earlier than later_instant [07:00Z, 09:00Z)).
  let lo = targetWallMs - 16 * 60 * 60 * 1000;
  let hi = targetWallMs + 16 * 60 * 60 * 1000;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    const localMid = wallClockAsUtcNumber(toLocalDateTimeParts(mid, timeZone));
    if (localMid < targetWallMs) lo = mid;
    else hi = mid;
  }
  const laterMs = Math.ceil(hi / 1000) * 1000;
  const postOffset = offsetMinutesAt(laterMs, timeZone);
  const earlierMs = Math.min(laterMs, targetWallMs - postOffset * 60_000);
  return { kind: 'gap', earlierMs, laterMs };
}

function resolveBoundaryWithPolicy(
  res: WallClockResolution,
  dstPolicy: AttentionDstAmbiguityPolicy,
): { readonly ok: true; readonly utcMs: number } | { readonly ok: false; readonly reason: DeadlineUnknownReason } {
  if (res.kind === 'exact') return { ok: true, utcMs: res.utcMs };
  if (dstPolicy === 'reject_unknown') {
    return { ok: false, reason: res.kind === 'gap' ? 'DST_GAP_AMBIGUOUS' : 'DST_FOLD_AMBIGUOUS' };
  }
  return { ok: true, utcMs: dstPolicy === 'earlier_instant' ? res.earlierMs : res.laterMs };
}

/** Normalize working intervals for a local date including overnight spillover from D-1. */
export function normalizedIntervalsForLocalDate(
  date: LocalDateParts,
  policy: AttentionSlaPolicySnapshot,
  holidayMap: ReadonlyMap<string, readonly LocalTimeInterval[]>,
): LocalTimeInterval[] {
  const rawForDate = (d: LocalDateParts): readonly LocalTimeInterval[] => {
    const key = formatYmd(d);
    return holidayMap.has(key) ? holidayMap.get(key)! : policy.weeklySchedule[isoWeekdayOf(d)] ?? [];
  };

  const result: LocalTimeInterval[] = [];
  for (const iv of rawForDate(addDays(date, -1))) {
    if (iv.startMinute > iv.endMinute) result.push({ startMinute: 0, endMinute: iv.endMinute });
  }
  for (const iv of rawForDate(date)) {
    if (iv.startMinute < iv.endMinute) result.push(iv);
    else if (iv.startMinute > iv.endMinute) result.push({ startMinute: iv.startMinute, endMinute: 1440 });
  }

  if (result.length <= 1) return result;
  result.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
  const merged: LocalTimeInterval[] = [result[0]];
  for (let i = 1; i < result.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = result[i];
    if (curr.startMinute <= prev.endMinute) {
      merged[merged.length - 1] = {
        startMinute: prev.startMinute,
        endMinute: Math.max(prev.endMinute, curr.endMinute),
      };
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

export function projectDayIntervalsToUtc(
  date: LocalDateParts,
  intervals: readonly LocalTimeInterval[],
  timeZone: string,
  dstPolicy: AttentionDstAmbiguityPolicy,
): { readonly ok: true; readonly intervals: UtcInterval[] } | { readonly ok: false; readonly reason: DeadlineUnknownReason } {
  const utcIntervals: UtcInterval[] = [];
  for (const iv of intervals) {
    const startRes = resolveBoundaryWithPolicy(
      resolveLocalWallClock(date, iv.startMinute, timeZone),
      dstPolicy,
    );
    if (!startRes.ok) return startRes;
    const endRes = resolveBoundaryWithPolicy(
      resolveLocalWallClock(date, iv.endMinute, timeZone),
      dstPolicy,
    );
    if (!endRes.ok) return endRes;
    if (endRes.utcMs > startRes.utcMs) {
      utcIntervals.push({ startMs: startRes.utcMs, endMs: endRes.utcMs });
    }
  }
  utcIntervals.sort((a, b) => a.startMs - b.startMs);
  return { ok: true, intervals: utcIntervals };
}
