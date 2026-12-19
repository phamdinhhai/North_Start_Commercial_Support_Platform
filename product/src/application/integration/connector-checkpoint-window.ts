/**
 * Checkpoint-Driven Incremental Acquisition & Lease Fencing Helper (§8).
 *
 * Shared pure application helper for reading durable connector checkpoints
 * (`reporting_window` / `updated_at_watermark`) and fencing concurrent sync
 * executions with optimistic checkpoint leases (`claimLease` / `releaseLease`).
 */

import { randomUUID } from 'node:crypto';
import type {
  ConnectorCheckpointKey,
  ConnectorCheckpointLease,
  ConnectorCheckpointStorePort,
  ConnectorSyncCheckpoint,
} from '../../ports/connector-destination';

export const DEFAULT_CHECKPOINT_LEASE_TTL_MS = 60_000;
export const DEFAULT_REPORTING_LOOKBACK_DAYS = 2;
export const MAX_REPORTING_LOOKBACK_DAYS = 30;
export const MAX_SYNC_WINDOW_DAYS = 365;

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;
const SAFE_OWNER_RE = /^[^\x00-\x1f\x7f]{1,128}$/u;

export class CheckpointLeaseConflictError extends Error {
  readonly code = 'CHECKPOINT_LEASE_CONFLICT' as const;

  constructor(message = 'CHECKPOINT_LEASE_CONFLICT: checkpoint lease is held by another active sync') {
    super(message);
    this.name = 'CheckpointLeaseConflictError';
  }
}

export function isCheckpointLeaseConflict(error: unknown): boolean {
  if (error instanceof CheckpointLeaseConflictError) return true;
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return msg.includes('CHECKPOINT_LEASE_CONFLICT');
}

export interface ReadIncrementalWindowOptions {
  readonly strategy: 'reporting_window' | 'updated_at_watermark';
  readonly now?: Date;
  readonly lookbackDays?: number;
}

export interface IncrementalWindow {
  readonly checkpoint: ConnectorSyncCheckpoint | null;
  readonly cursorWatermark: string | null;
  /** Parsed YYYY-MM-DD watermark day for `reporting_window` strategy. */
  readonly watermarkDate: string | null;
  /** Incremental reporting start day (`watermarkDate - lookbackDays`), or null on cold start. */
  readonly reportingSinceDate: string | null;
  /** Reporting end day (`max(nowDay, watermarkDate)`). */
  readonly reportingUntilDate: string;
  /** Parsed ISO-8601 timestamp for `updated_at_watermark` strategy, or null on cold start. */
  readonly updatedSince: string | null;
  readonly lookbackDays: number;
  readonly incremental: boolean;
}

function isValidIsoDay(value: string): boolean {
  if (!ISO_DAY_RE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export function parseReportingWatermarkDay(watermark: string | null | undefined): string | null {
  if (typeof watermark !== 'string' || !watermark.trim()) return null;
  const trimmed = watermark.trim();
  const sep = trimmed.lastIndexOf(':');
  const candidate = sep >= 0 ? trimmed.slice(sep + 1) : trimmed;
  return isValidIsoDay(candidate) ? candidate : null;
}

export function subtractIsoDays(isoDay: string, days: number): string {
  const baseMs = Date.parse(`${isoDay}T00:00:00.000Z`);
  const safeDays = Math.max(0, Math.min(MAX_SYNC_WINDOW_DAYS, Math.trunc(days)));
  return new Date(baseMs - safeDays * 86_400_000).toISOString().slice(0, 10);
}

export function normalizeLookbackDays(raw: number | undefined): number {
  if (raw === undefined) return DEFAULT_REPORTING_LOOKBACK_DAYS;
  if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_REPORTING_LOOKBACK_DAYS) {
    throw new Error(`INPUT_INVALID:lookbackDays must be an integer between 0 and ${MAX_REPORTING_LOOKBACK_DAYS}`);
  }
  return raw;
}

export function buildSyncLeaseOwner(connectorId: string, actorUserId: string, explicitOwner?: string): string {
  if (typeof explicitOwner === 'string' && explicitOwner.trim()) {
    const trimmed = explicitOwner.trim();
    if (SAFE_OWNER_RE.test(trimmed)) return trimmed;
  }
  const safeUser = actorUserId.replace(/[\x00-\x1f\x7f\s]/g, '').slice(0, 48) || 'system';
  return `${connectorId}:${safeUser}:${randomUUID().slice(0, 8)}`.slice(0, 128);
}

/**
 * Reads persisted connector checkpoint and computes the incremental acquisition window.
 */
export async function readIncrementalWindow(
  checkpoints: ConnectorCheckpointStorePort | null,
  key: ConnectorCheckpointKey,
  options: ReadIncrementalWindowOptions,
): Promise<IncrementalWindow> {
  const nowDate = options.now ?? new Date();
  const nowDay = nowDate.toISOString().slice(0, 10);
  const lookbackDays = normalizeLookbackDays(options.lookbackDays);

  const checkpoint = checkpoints ? await checkpoints.getCheckpoint(key) : null;
  const cursorWatermark = checkpoint?.cursorWatermark ?? null;

  if (options.strategy === 'reporting_window') {
    const watermarkDate = parseReportingWatermarkDay(cursorWatermark);
    if (!watermarkDate) {
      return {
        checkpoint,
        cursorWatermark,
        watermarkDate: null,
        reportingSinceDate: null,
        reportingUntilDate: nowDay,
        updatedSince: null,
        lookbackDays,
        incremental: false,
      };
    }
    const reportingSinceDate = subtractIsoDays(watermarkDate, lookbackDays);
    const reportingUntilDate = watermarkDate > nowDay ? watermarkDate : nowDay;
    return {
      checkpoint,
      cursorWatermark,
      watermarkDate,
      reportingSinceDate,
      reportingUntilDate,
      updatedSince: null,
      lookbackDays,
      incremental: true,
    };
  }

  const parsedMs = cursorWatermark ? Date.parse(cursorWatermark) : Number.NaN;
  const updatedSince = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : null;
  return {
    checkpoint,
    cursorWatermark,
    watermarkDate: null,
    reportingSinceDate: null,
    reportingUntilDate: nowDay,
    updatedSince,
    lookbackDays,
    incremental: updatedSince !== null,
  };
}

/**
 * Acquires a checkpoint lease before running `fn` and releases it in `finally`.
 * Throws `CheckpointLeaseConflictError` if another worker currently holds the lease.
 */
export async function withCheckpointLease<T>(
  checkpoints: ConnectorCheckpointStorePort | null,
  key: ConnectorCheckpointKey,
  owner: string,
  ttlMs: number,
  fn: (lease: ConnectorCheckpointLease | null) => Promise<T>,
  now?: Date,
): Promise<T> {
  if (!checkpoints || typeof checkpoints.claimLease !== 'function') {
    return fn(null);
  }
  const lease = await checkpoints.claimLease(key, {
    leaseOwner: owner,
    ttlMs: Number.isSafeInteger(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_CHECKPOINT_LEASE_TTL_MS,
    ...(now ? { now } : {}),
  });
  if (!lease) {
    throw new CheckpointLeaseConflictError();
  }
  let primaryError: unknown = null;
  let hasPrimaryError = false;
  try {
    return await fn(lease);
  } catch (error) {
    primaryError = error;
    hasPrimaryError = true;
    throw error;
  } finally {
    if (typeof checkpoints.releaseLease === 'function') {
      try {
        await checkpoints.releaseLease(key, lease.leaseToken);
      } catch (releaseError) {
        if (!hasPrimaryError) throw releaseError;
        void primaryError;
      }
    }
  }
}
