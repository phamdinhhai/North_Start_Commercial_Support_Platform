/**
 * Synchronization Outcome Classification (§6 / W8-A2).
 *
 * Truthfully distinguishes real durable persistence from count-only reads,
 * acquisition previews, unsupported destinations, partial persistence, and failures.
 * NEVER classifies count-only acquisition (recordsPersisted === 0 with unconfigured
 * destination) as completed synchronization.
 */

import type { ConnectorSyncOutcome, IntegrationSyncJobState } from '../../ports/integration-sync';

export type { ConnectorSyncOutcome };

export interface ConnectorSyncOutcomeInput {
  readonly state?: IntegrationSyncJobState;
  readonly destinationConfigured: boolean;
  readonly destinationSupported?: boolean;
  readonly previewOnly?: boolean;
  readonly recordsFetched: number;
  readonly recordsPersisted: number;
  readonly newlyAdmitted: number;
  readonly duplicates?: number;
  readonly failedRecords?: number;
}

const DURABLE_SYNC_OUTCOMES: ReadonlySet<ConnectorSyncOutcome> = new Set([
  'persisted_new_records',
  'replayed_no_new_records',
  'empty_provider_result',
]);

function normalizeCount(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.trunc(value);
}

/**
 * Classifies a connector execution into an honest, operator-safe ConnectorSyncOutcome.
 */
export function classifyConnectorSyncOutcome(input: ConnectorSyncOutcomeInput): ConnectorSyncOutcome {
  if (input.state === 'REAUTHORIZATION_REQUIRED') {
    return 'reauthorization_required';
  }
  if (input.state === 'RETRY_SCHEDULED' || input.state === 'FAILED') {
    return 'retryable_failure';
  }
  if (input.destinationSupported === false) {
    return 'unsupported_destination';
  }

  const fetched = normalizeCount(input.recordsFetched);
  const persisted = normalizeCount(input.recordsPersisted);
  const admitted = normalizeCount(input.newlyAdmitted);
  const duplicates = normalizeCount(input.duplicates);
  const failed = normalizeCount(input.failedRecords);

  if (!input.destinationConfigured) {
    return input.previewOnly ? 'acquisition_preview' : 'fetch_only';
  }

  if (failed > 0) {
    return persisted > 0 || admitted > 0 || duplicates > 0
      ? 'partial_persistence'
      : 'retryable_failure';
  }

  if (input.state === 'PARTIAL') {
    return 'partial_persistence';
  }

  if (input.previewOnly && persisted === 0 && admitted === 0 && duplicates === 0) {
    return fetched === 0 ? 'empty_provider_result' : 'acquisition_preview';
  }

  if (fetched === 0 && persisted === 0 && admitted === 0 && duplicates === 0) {
    return 'empty_provider_result';
  }

  if (fetched > 0 && persisted === 0 && admitted === 0 && duplicates === 0) {
    return 'fetch_only';
  }

  if (admitted > 0) {
    return 'persisted_new_records';
  }

  return 'replayed_no_new_records';
}

/**
 * Returns true ONLY when the outcome represents a completed durable synchronization
 * (new records persisted, idempotent replay of already-persisted records, or
 * verified empty provider response against a configured destination).
 */
export function isCompletedSynchronizationOutcome(outcome: ConnectorSyncOutcome): boolean {
  return DURABLE_SYNC_OUTCOMES.has(outcome);
}

/**
 * Checkpoints MUST advance ONLY after durable synchronization succeeds without
 * partial persistence gaps or unconfigured/preview-only execution.
 */
export function canAdvanceSyncCheckpoint(outcome: ConnectorSyncOutcome): boolean {
  return DURABLE_SYNC_OUTCOMES.has(outcome);
}
