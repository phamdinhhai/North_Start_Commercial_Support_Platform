import { describe, expect, it } from 'vitest';
import {
  canAdvanceSyncCheckpoint,
  classifyConnectorSyncOutcome,
  isCompletedSynchronizationOutcome,
  type ConnectorSyncOutcome,
} from './connector-sync-outcome';

describe('classifyConnectorSyncOutcome (§6)', () => {
  it('never classifies unconfigured count-only acquisition as completed synchronization', () => {
    const fetchOnly = classifyConnectorSyncOutcome({
      state: 'COMPLETED',
      destinationConfigured: false,
      recordsFetched: 12,
      recordsPersisted: 0,
      newlyAdmitted: 0,
    });
    expect(fetchOnly).toBe('fetch_only');
    expect(isCompletedSynchronizationOutcome(fetchOnly)).toBe(false);
    expect(canAdvanceSyncCheckpoint(fetchOnly)).toBe(false);

    const preview = classifyConnectorSyncOutcome({
      state: 'COMPLETED',
      destinationConfigured: false,
      previewOnly: true,
      recordsFetched: 5,
      recordsPersisted: 0,
      newlyAdmitted: 0,
    });
    expect(preview).toBe('acquisition_preview');
    expect(isCompletedSynchronizationOutcome(preview)).toBe(false);
    expect(canAdvanceSyncCheckpoint(preview)).toBe(false);

    const emptyUnconfigured = classifyConnectorSyncOutcome({
      state: 'COMPLETED',
      destinationConfigured: false,
      recordsFetched: 0,
      recordsPersisted: 0,
      newlyAdmitted: 0,
    });
    expect(emptyUnconfigured).toBe('fetch_only');
    expect(isCompletedSynchronizationOutcome(emptyUnconfigured)).toBe(false);
  });

  it('classifies unsupported destination honestly without claiming completion', () => {
    const outcome = classifyConnectorSyncOutcome({
      state: 'COMPLETED',
      destinationConfigured: false,
      destinationSupported: false,
      recordsFetched: 4,
      recordsPersisted: 0,
      newlyAdmitted: 0,
    });
    expect(outcome).toBe('unsupported_destination');
    expect(isCompletedSynchronizationOutcome(outcome)).toBe(false);
    expect(canAdvanceSyncCheckpoint(outcome)).toBe(false);
  });

  it('classifies durable destination outcomes truthfully (new, replayed, empty, preview, fetch_only)', () => {
    expect(
      classifyConnectorSyncOutcome({
        state: 'COMPLETED',
        destinationConfigured: true,
        recordsFetched: 3,
        recordsPersisted: 3,
        newlyAdmitted: 2,
        duplicates: 1,
      }),
    ).toBe('persisted_new_records');

    expect(
      classifyConnectorSyncOutcome({
        state: 'COMPLETED',
        destinationConfigured: true,
        recordsFetched: 3,
        recordsPersisted: 3,
        newlyAdmitted: 0,
        duplicates: 3,
      }),
    ).toBe('replayed_no_new_records');

    expect(
      classifyConnectorSyncOutcome({
        state: 'COMPLETED',
        destinationConfigured: true,
        recordsFetched: 0,
        recordsPersisted: 0,
        newlyAdmitted: 0,
      }),
    ).toBe('empty_provider_result');

    expect(
      classifyConnectorSyncOutcome({
        state: 'COMPLETED',
        destinationConfigured: true,
        previewOnly: true,
        recordsFetched: 4,
        recordsPersisted: 0,
        newlyAdmitted: 0,
      }),
    ).toBe('acquisition_preview');

    expect(
      classifyConnectorSyncOutcome({
        state: 'COMPLETED',
        destinationConfigured: true,
        recordsFetched: 4,
        recordsPersisted: 0,
        newlyAdmitted: 0,
        duplicates: 0,
      }),
    ).toBe('fetch_only');

    for (const durable of ['persisted_new_records', 'replayed_no_new_records', 'empty_provider_result'] as ConnectorSyncOutcome[]) {
      expect(isCompletedSynchronizationOutcome(durable)).toBe(true);
      expect(canAdvanceSyncCheckpoint(durable)).toBe(true);
    }
  });

  it('classifies partial persistence, retryable failures, and reauthorization required', () => {
    const partial = classifyConnectorSyncOutcome({
      state: 'PARTIAL',
      destinationConfigured: true,
      recordsFetched: 5,
      recordsPersisted: 3,
      newlyAdmitted: 3,
      failedRecords: 2,
    });
    expect(partial).toBe('partial_persistence');
    expect(canAdvanceSyncCheckpoint(partial)).toBe(false);

    const allFailed = classifyConnectorSyncOutcome({
      state: 'COMPLETED',
      destinationConfigured: true,
      recordsFetched: 2,
      recordsPersisted: 0,
      newlyAdmitted: 0,
      failedRecords: 2,
    });
    expect(allFailed).toBe('retryable_failure');
    expect(canAdvanceSyncCheckpoint(allFailed)).toBe(false);

    expect(
      classifyConnectorSyncOutcome({
        state: 'RETRY_SCHEDULED',
        destinationConfigured: true,
        recordsFetched: 0,
        recordsPersisted: 0,
        newlyAdmitted: 0,
      }),
    ).toBe('retryable_failure');

    expect(
      classifyConnectorSyncOutcome({
        state: 'REAUTHORIZATION_REQUIRED',
        destinationConfigured: true,
        recordsFetched: 0,
        recordsPersisted: 0,
        newlyAdmitted: 0,
      }),
    ).toBe('reauthorization_required');
  });
});
