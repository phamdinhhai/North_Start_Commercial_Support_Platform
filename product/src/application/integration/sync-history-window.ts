import {
  IntegrationSyncError,
  MAX_SYNC_WINDOW_DAYS,
  MIN_SYNC_WINDOW_DAYS,
  type IntegrationHistoryMode,
  type IntegrationSyncDateCoverage,
  type IntegrationSyncRequest,
} from '../../ports/integration-sync';
import { subtractIsoDays } from './connector-checkpoint-window';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_HISTORY_MODES = new Set<IntegrationHistoryMode>([
  'preset_7d',
  'preset_30d',
  'preset_90d',
  'preset_365d',
  'custom_range',
  'all_available',
]);

export interface ResolvedHistoryWindow {
  readonly syncWindowDays: number | undefined;
  readonly historyMode: IntegrationHistoryMode;
  readonly dateCoverage: IntegrationSyncDateCoverage;
}

function parseIsoDayUtc(raw: string): number {
  if (!ISO_DATE_RE.test(raw)) {
    throw new IntegrationSyncError('INPUT_INVALID', 400, 'sinceDate/untilDate must use YYYY-MM-DD format');
  }
  const ms = Date.parse(`${raw}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) {
    throw new IntegrationSyncError('INPUT_INVALID', 400, 'sinceDate/untilDate is not a valid calendar date');
  }
  const roundTrip = new Date(ms).toISOString().slice(0, 10);
  if (roundTrip !== raw) {
    throw new IntegrationSyncError('INPUT_INVALID', 400, 'sinceDate/untilDate is not a valid calendar date');
  }
  return ms;
}

function presetDaysForMode(mode: IntegrationHistoryMode): number | null {
  if (mode === 'preset_7d') return 7;
  if (mode === 'preset_30d') return 30;
  if (mode === 'preset_90d') return 90;
  if (mode === 'preset_365d') return 365;
  return null;
}

/**
 * Resolves flexible historical acquisition requests (§8):
 * - Presets: 7 / 30 / 90 / 365 days
 * - Custom range: explicit `sinceDate`..`untilDate` bounded to 1..365 days
 * - All available: bounded 365-day chunked backfill explicitly marked `boundedByProviderLimit: true`
 */
export function resolveSyncHistoryWindow(
  request: Pick<IntegrationSyncRequest, 'syncWindowDays' | 'historyMode' | 'sinceDate' | 'untilDate'>,
  now: Date,
): ResolvedHistoryWindow {
  const historyMode = request.historyMode;
  if (historyMode !== undefined && !ALLOWED_HISTORY_MODES.has(historyMode)) {
    throw new IntegrationSyncError('INPUT_INVALID', 400, 'historyMode is invalid');
  }

  const todayIso = now.toISOString().slice(0, 10);
  const defaultUntil = subtractIsoDays(todayIso, 1);

  if (historyMode === 'custom_range' || request.sinceDate !== undefined || request.untilDate !== undefined) {
    if (!request.sinceDate || !request.untilDate) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'custom_range requires both sinceDate and untilDate');
    }
    const sinceMs = parseIsoDayUtc(request.sinceDate.trim());
    const untilMs = parseIsoDayUtc(request.untilDate.trim());
    if (sinceMs > untilMs) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'sinceDate must be on or before untilDate');
    }
    const spanDays = Math.floor((untilMs - sinceMs) / 86_400_000) + 1;
    if (spanDays < MIN_SYNC_WINDOW_DAYS || spanDays > MAX_SYNC_WINDOW_DAYS) {
      throw new IntegrationSyncError(
        'INPUT_INVALID',
        400,
        `Custom date range must span between ${MIN_SYNC_WINDOW_DAYS} and ${MAX_SYNC_WINDOW_DAYS} days`,
      );
    }
    return Object.freeze({
      syncWindowDays: spanDays,
      historyMode: 'custom_range',
      dateCoverage: Object.freeze({
        historyMode: 'custom_range',
        requestedSince: request.sinceDate.trim(),
        requestedUntil: request.untilDate.trim(),
        effectiveSince: request.sinceDate.trim(),
        effectiveUntil: request.untilDate.trim(),
        effectiveWindowDays: spanDays,
        boundedByProviderLimit: false,
      }),
    });
  }

  if (historyMode === 'all_available') {
    const effectiveSince = subtractIsoDays(defaultUntil, MAX_SYNC_WINDOW_DAYS - 1);
    return Object.freeze({
      syncWindowDays: MAX_SYNC_WINDOW_DAYS,
      historyMode: 'all_available',
      dateCoverage: Object.freeze({
        historyMode: 'all_available',
        requestedSince: null,
        requestedUntil: defaultUntil,
        effectiveSince,
        effectiveUntil: defaultUntil,
        effectiveWindowDays: MAX_SYNC_WINDOW_DAYS,
        boundedByProviderLimit: true,
      }),
    });
  }

  const presetDays = historyMode ? presetDaysForMode(historyMode) : null;
  const effectiveDays = request.syncWindowDays ?? presetDays ?? undefined;
  if (
    effectiveDays !== undefined &&
    (typeof effectiveDays !== 'number' ||
      !Number.isSafeInteger(effectiveDays) ||
      effectiveDays < MIN_SYNC_WINDOW_DAYS ||
      effectiveDays > MAX_SYNC_WINDOW_DAYS)
  ) {
    throw new IntegrationSyncError(
      'INPUT_INVALID',
      400,
      `syncWindowDays must be an integer between ${MIN_SYNC_WINDOW_DAYS} and ${MAX_SYNC_WINDOW_DAYS}`,
    );
  }

  const windowDays = effectiveDays ?? 30;
  const resolvedMode: IntegrationHistoryMode =
    historyMode ??
    (windowDays === 7 ? 'preset_7d' : windowDays === 90 ? 'preset_90d' : windowDays === 365 ? 'preset_365d' : 'preset_30d');
  const effectiveSince = subtractIsoDays(defaultUntil, windowDays - 1);
  return Object.freeze({
    syncWindowDays: effectiveDays,
    historyMode: resolvedMode,
    dateCoverage: Object.freeze({
      historyMode: resolvedMode,
      requestedSince: effectiveSince,
      requestedUntil: defaultUntil,
      effectiveSince,
      effectiveUntil: defaultUntil,
      effectiveWindowDays: windowDays,
      boundedByProviderLimit: false,
    }),
  });
}
