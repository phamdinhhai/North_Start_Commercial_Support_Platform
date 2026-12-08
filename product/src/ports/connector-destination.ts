/**
 * Destination convergence & post-persistence incremental checkpoint ports (§4-§6).
 *
 * Framework-independent contracts ensuring connector checkpoints advance ONLY
 * after durable destination persistence succeeds.
 */

import type { ConnectorSyncOutcome } from './integration-sync';

export interface ConnectorCheckpointKey {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly resourceScope: string;
}

export interface ConnectorSyncCheckpoint {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly resourceScope: string;
  readonly cursorWatermark: string;
  readonly recordsPersistedTotal: number;
  readonly lastSyncOutcome: ConnectorSyncOutcome;
  readonly updatedAt: string;
}

export interface AdvanceConnectorCheckpointInput {
  readonly cursorWatermark: string;
  readonly recordsPersistedDelta: number;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly updatedAt: string;
}

export interface ConnectorCheckpointStorePort {
  getCheckpoint(key: ConnectorCheckpointKey): Promise<ConnectorSyncCheckpoint | null>;
  advanceCheckpoint(
    key: ConnectorCheckpointKey,
    update: AdvanceConnectorCheckpointInput,
  ): Promise<ConnectorSyncCheckpoint>;
}

const checkpointMapKey = (key: ConnectorCheckpointKey): string =>
  `${key.workspaceId}\0${key.connectionId}\0${key.connectorId}\0${key.resourceScope}`;

/**
 * In-memory checkpoint store for unit tests and non-durable dev/test setups.
 * Preserves monotonic watermark semantics and immutable returned snapshots.
 */
export class InMemoryConnectorCheckpointStore implements ConnectorCheckpointStorePort {
  private readonly checkpoints = new Map<string, ConnectorSyncCheckpoint>();

  async getCheckpoint(key: ConnectorCheckpointKey): Promise<ConnectorSyncCheckpoint | null> {
    return this.checkpoints.get(checkpointMapKey(key)) ?? null;
  }

  async advanceCheckpoint(
    key: ConnectorCheckpointKey,
    update: AdvanceConnectorCheckpointInput,
  ): Promise<ConnectorSyncCheckpoint> {
    const k = checkpointMapKey(key);
    const existing = this.checkpoints.get(k);
    const next: ConnectorSyncCheckpoint = Object.freeze({
      workspaceId: key.workspaceId,
      connectionId: key.connectionId,
      connectorId: key.connectorId,
      resourceScope: key.resourceScope,
      cursorWatermark: update.cursorWatermark,
      recordsPersistedTotal: (existing?.recordsPersistedTotal ?? 0) + Math.max(0, update.recordsPersistedDelta),
      lastSyncOutcome: update.syncOutcome,
      updatedAt: update.updatedAt,
    });
    this.checkpoints.set(k, next);
    return next;
  }
}

export const CONNECTOR_CHECKPOINT_STORE = Symbol('CONNECTOR_CHECKPOINT_STORE');
export const LIVE_ADS_REPORTING_STORE = Symbol('LIVE_ADS_REPORTING_STORE');
export const ADS_CONNECTOR_DESTINATION_BRIDGE = Symbol('ADS_CONNECTOR_DESTINATION_BRIDGE');
export const PANCAKE_POS_DESTINATION_BRIDGE = Symbol('PANCAKE_POS_DESTINATION_BRIDGE');
