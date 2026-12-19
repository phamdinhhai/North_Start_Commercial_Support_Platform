import type { ConnectorSyncDispatchOutcome, IntegrationSyncError } from '../../ports/integration-sync';
import type { AdsBridgePersistResult } from './ads-connector-destination.bridge';
import { formatAdsSyncNextAction } from './ads-connector-destination.bridge';
import { splitIsoDateRangeIntoChunks, type IsoDateChunk } from './ads-protocol-helpers';
import { subtractIsoDays } from './connector-checkpoint-window';

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;

export const MAX_ADS_WINDOW_CHUNKS = 13;

export const SHARED_ADS_BROKER_ERROR_MAP: Readonly<Record<string, [string, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};

export const SHARED_ADS_SOURCE_ERROR_MAP: Readonly<Record<string, [string, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], INPUT_INVALID: ['INPUT_INVALID', 400], SOURCE_SCOPE_MISMATCH: ['PROVIDER_EXECUTION_DISABLED', 403],
};

export const SHARED_ADS_SYNC_ERROR_MAP: Readonly<Record<string, [IntegrationSyncError['code'], number]>> = {
  CREDENTIAL_REVOKED: ['REAUTHORIZATION_REQUIRED', 409], CONNECTION_REVOKED: ['REAUTHORIZATION_REQUIRED', 409],
  TOKEN_VALIDATION_FAILED: ['REAUTHORIZATION_REQUIRED', 409], RATE_LIMITED: ['SYNC_UNAVAILABLE', 429],
  PROVIDER_EXECUTION_DISABLED: ['PROVIDER_EXECUTION_DISABLED', 403],
  CHECKPOINT_LEASE_CONFLICT: ['SYNC_LEASE_CONFLICT', 409],
  UNAUTHORIZED: ['UNAUTHORIZED', 401], FORBIDDEN: ['FORBIDDEN', 403],
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404],
};

export interface AdsSyncWindowInput {
  readonly syncWindowDays?: number;
  readonly sinceDate?: string;
  readonly untilDate?: string;
}

export interface ResolvedAdsSyncWindow {
  readonly since: string;
  readonly until: string;
  readonly chunks: readonly IsoDateChunk[];
  readonly chunkCapReached: boolean;
}

function parseValidIsoDay(raw: string, label: string): string {
  const s = raw.trim();
  if (!ISO_DAY_RE.test(s)) throw new Error(`${label} must be YYYY-MM-DD`);
  const ms = Date.parse(`${s}T00:00:00.000Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== s) {
    throw new Error(`${label} is not a valid calendar day`);
  }
  return s;
}

/**
 * Resolves an explicit `{ syncWindowDays, sinceDate, untilDate }` or checkpoint-derived
 * reporting window into 30-day chunks (up to 13 chunks for full 365-day coverage).
 */
export function resolveAdsSyncWindow(input: {
  readonly explicit: AdsSyncWindowInput;
  readonly incrementalSince: string | null;
  readonly incrementalUntil: string | null;
  readonly nowDate: Date;
  readonly fallbackDays?: number;
}): ResolvedAdsSyncWindow | null {
  const { explicit, incrementalSince, incrementalUntil, nowDate } = input;
  let syncWindowDays: number | undefined;
  if (explicit.syncWindowDays !== undefined) {
    if (!Number.isSafeInteger(explicit.syncWindowDays) || explicit.syncWindowDays < 1 || explicit.syncWindowDays > 365) {
      throw new Error('syncWindowDays must be an integer between 1 and 365');
    }
    syncWindowDays = explicit.syncWindowDays;
  }
  const explicitSince = explicit.sinceDate !== undefined ? parseValidIsoDay(explicit.sinceDate, 'sinceDate') : null;
  const explicitUntil = explicit.untilDate !== undefined ? parseValidIsoDay(explicit.untilDate, 'untilDate') : null;
  if (explicitSince && explicitUntil && explicitSince > explicitUntil) {
    throw new Error('sinceDate must be <= untilDate');
  }

  let since: string | null = null;
  let until: string | null = null;

  if (explicitSince || explicitUntil) {
    until = explicitUntil ?? nowDate.toISOString().slice(0, 10);
    since = explicitSince ?? subtractIsoDays(until, (syncWindowDays ?? input.fallbackDays ?? 30) - 1);
    if (since > until) throw new Error('sinceDate must be <= untilDate');
  } else if (syncWindowDays !== undefined) {
    until = nowDate.toISOString().slice(0, 10);
    since = subtractIsoDays(until, syncWindowDays - 1);
  } else if (incrementalSince) {
    since = incrementalSince;
    until = incrementalUntil ?? nowDate.toISOString().slice(0, 10);
  } else if (input.fallbackDays !== undefined) {
    until = incrementalUntil ?? nowDate.toISOString().slice(0, 10);
    since = subtractIsoDays(until, Math.max(1, input.fallbackDays) - 1);
  } else {
    return null;
  }

  const chunks = splitIsoDateRangeIntoChunks(since, until, 30, MAX_ADS_WINDOW_CHUNKS);
  const chunkCapReached = chunks.length > 0 && chunks[0].startDate > since;
  return { since, until, chunks, chunkCapReached };
}

export function metaRowsNeedCampaignMetadata(rows: readonly unknown[]): boolean {
  return rows.some((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
    const rec = row as Record<string, unknown>;
    return typeof rec.campaign_name !== 'string' || rec.campaign_name.trim().length === 0;
  });
}

export function buildAdsSyncDispatchOutcome(params: {
  readonly connectorId: string;
  readonly label: string;
  readonly campaignsCount: number;
  readonly completeness: 'UNKNOWN' | 'PARTIAL' | 'COMPLETE';
  readonly credentialVersion: number | null;
  readonly persistence: AdsBridgePersistResult;
  readonly truncated?: boolean;
  readonly continuationCursor?: string | null;
  readonly cursorWatermark: string | null;
}): ConnectorSyncDispatchOutcome {
  const p = params.persistence;
  const state = p.syncOutcome === 'reauthorization_required'
    ? 'REAUTHORIZATION_REQUIRED'
    : (params.truncated || p.syncOutcome === 'partial_persistence')
      ? 'PARTIAL'
      : 'COMPLETED';
  return {
    connectorId: params.connectorId,
    state,
    recordsAcquired: params.campaignsCount,
    counts: {
      pagesProcessed: 1,
      recordsAcquired: params.campaignsCount,
      recordsPersisted: p.recordsPersisted,
      newlyAdmitted: p.newlyAdmitted,
      duplicates: p.duplicates,
      failedRecords: p.failedRecords + p.invalidReportingRows,
    },
    completeness: params.truncated ? 'PARTIAL' : params.completeness,
    credentialVersion: params.credentialVersion,
    syncOutcome: p.syncOutcome,
    cursorWatermark: params.continuationCursor ?? params.cursorWatermark,
    nextAction: formatAdsSyncNextAction(params.label, p),
  };
}
