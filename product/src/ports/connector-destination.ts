/**
 * Destination convergence & post-persistence incremental checkpoint ports (§4-§6).
 *
 * Framework-independent contracts ensuring connector checkpoints advance ONLY
 * after durable destination persistence succeeds.
 */

import { randomUUID } from 'node:crypto';
import type { ConnectorSyncOutcome } from './integration-sync';

export type ConnectorCheckpointCursorStrategy =
  | 'opaque_token'
  | 'updated_at_watermark'
  | 'composite_cursor'
  | 'reporting_window'
  | 'watermark';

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
  readonly cursorStrategy?: ConnectorCheckpointCursorStrategy;
  readonly recordsPersistedTotal: number;
  readonly lastSyncOutcome: ConnectorSyncOutcome;
  readonly leaseOwner?: string | null;
  readonly leaseToken?: string | null;
  readonly leaseUntil?: string | null;
  readonly updatedAt: string;
}

export interface AdvanceConnectorCheckpointInput {
  readonly cursorWatermark: string;
  readonly cursorStrategy?: ConnectorCheckpointCursorStrategy;
  readonly recordsPersistedDelta: number;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly leaseOwner?: string | null;
  readonly leaseToken?: string | null;
  readonly updatedAt: string;
}

export interface ClaimConnectorCheckpointLeaseInput {
  readonly leaseOwner: string;
  readonly ttlMs: number;
  readonly now?: Date;
}

export interface ConnectorCheckpointLease {
  readonly leaseOwner: string;
  readonly leaseToken: string;
  readonly leaseUntil: string;
}

export interface ConnectorCheckpointStorePort {
  getCheckpoint(key: ConnectorCheckpointKey): Promise<ConnectorSyncCheckpoint | null>;
  advanceCheckpoint(
    key: ConnectorCheckpointKey,
    update: AdvanceConnectorCheckpointInput,
  ): Promise<ConnectorSyncCheckpoint>;
  claimLease?(
    key: ConnectorCheckpointKey,
    input: ClaimConnectorCheckpointLeaseInput,
  ): Promise<ConnectorCheckpointLease | null>;
  releaseLease?(
    key: ConnectorCheckpointKey,
    leaseToken: string,
  ): Promise<boolean>;
}

const checkpointMapKey = (key: ConnectorCheckpointKey): string =>
  `${key.workspaceId}\0${key.connectionId}\0${key.connectorId}\0${key.resourceScope}`;

export function resolveMonotonicWatermark(
  existingWatermark: string | null,
  candidateWatermark: string,
  strategy: ConnectorCheckpointCursorStrategy,
): string {
  if (!existingWatermark) return candidateWatermark;
  if (strategy === 'updated_at_watermark') {
    const existingMs = Date.parse(existingWatermark);
    const candidateMs = Date.parse(candidateWatermark);
    if (Number.isFinite(existingMs) && Number.isFinite(candidateMs) && candidateMs < existingMs) {
      return existingWatermark;
    }
    return candidateWatermark;
  }
  if (strategy === 'reporting_window') {
    const existingSep = existingWatermark.lastIndexOf(':');
    const candidateSep = candidateWatermark.lastIndexOf(':');
    if (
      existingSep > 0 &&
      existingSep === candidateSep &&
      existingWatermark.slice(0, existingSep) === candidateWatermark.slice(0, candidateSep) &&
      candidateWatermark < existingWatermark
    ) {
      return existingWatermark;
    }
  }
  return candidateWatermark;
}

interface InMemoryCheckpointEntry {
  checkpoint: ConnectorSyncCheckpoint | null;
  leaseOwner: string | null;
  leaseToken: string | null;
  leaseUntilMs: number | null;
}

/**
 * In-memory checkpoint store for unit tests and non-durable dev/test setups.
 * Preserves monotonic watermark semantics, lease fencing, and immutable snapshots.
 */
export class InMemoryConnectorCheckpointStore implements ConnectorCheckpointStorePort {
  private readonly entries = new Map<string, InMemoryCheckpointEntry>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  async getCheckpoint(key: ConnectorCheckpointKey): Promise<ConnectorSyncCheckpoint | null> {
    return this.entries.get(checkpointMapKey(key))?.checkpoint ?? null;
  }

  async claimLease(
    key: ConnectorCheckpointKey,
    input: ClaimConnectorCheckpointLeaseInput,
  ): Promise<ConnectorCheckpointLease | null> {
    const nowDate = input.now ?? this.now();
    const nowMs = nowDate.getTime();
    if (!input.leaseOwner.trim() || !Number.isSafeInteger(input.ttlMs) || input.ttlMs <= 0) {
      throw new Error('CHECKPOINT_LEASE_INVALID');
    }
    const k = checkpointMapKey(key);
    const entry = this.entries.get(k);
    if (
      entry &&
      entry.leaseToken !== null &&
      entry.leaseUntilMs !== null &&
      entry.leaseUntilMs > nowMs &&
      entry.leaseOwner !== input.leaseOwner
    ) {
      return null;
    }
    const leaseToken = randomUUID();
    const leaseUntilMs = nowMs + input.ttlMs;
    const leaseUntil = new Date(leaseUntilMs).toISOString();
    const nextCheckpoint = entry?.checkpoint
      ? Object.freeze({
          ...entry.checkpoint,
          leaseOwner: input.leaseOwner,
          leaseToken,
          leaseUntil,
        })
      : null;
    this.entries.set(k, {
      checkpoint: nextCheckpoint,
      leaseOwner: input.leaseOwner,
      leaseToken,
      leaseUntilMs,
    });
    return Object.freeze({ leaseOwner: input.leaseOwner, leaseToken, leaseUntil });
  }

  async releaseLease(key: ConnectorCheckpointKey, leaseToken: string): Promise<boolean> {
    const k = checkpointMapKey(key);
    const entry = this.entries.get(k);
    if (!entry || entry.leaseToken !== leaseToken) return false;
    entry.leaseOwner = null;
    entry.leaseToken = null;
    entry.leaseUntilMs = null;
    if (entry.checkpoint) {
      entry.checkpoint = Object.freeze({
        ...entry.checkpoint,
        leaseOwner: null,
        leaseToken: null,
        leaseUntil: null,
      });
    }
    return true;
  }

  async advanceCheckpoint(
    key: ConnectorCheckpointKey,
    update: AdvanceConnectorCheckpointInput,
  ): Promise<ConnectorSyncCheckpoint> {
    const k = checkpointMapKey(key);
    const entry = this.entries.get(k);
    const nowMs = this.now().getTime();
    if (
      entry &&
      entry.leaseToken !== null &&
      entry.leaseUntilMs !== null &&
      entry.leaseUntilMs > nowMs
    ) {
      const tokenMatch = update.leaseToken === entry.leaseToken;
      const ownerMatch = !update.leaseOwner || update.leaseOwner === entry.leaseOwner;
      if (!tokenMatch || !ownerMatch) {
        throw new Error('CHECKPOINT_LEASE_CONFLICT');
      }
    }
    const existing = entry?.checkpoint ?? null;
    const strategy: ConnectorCheckpointCursorStrategy = update.cursorStrategy ?? existing?.cursorStrategy ?? 'watermark';
    const cursorWatermark = resolveMonotonicWatermark(
      existing?.cursorWatermark ?? null,
      update.cursorWatermark,
      strategy,
    );
    const next: ConnectorSyncCheckpoint = Object.freeze({
      workspaceId: key.workspaceId,
      connectionId: key.connectionId,
      connectorId: key.connectorId,
      resourceScope: key.resourceScope,
      cursorWatermark,
      cursorStrategy: strategy,
      recordsPersistedTotal: (existing?.recordsPersistedTotal ?? 0) + Math.max(0, Math.trunc(update.recordsPersistedDelta)),
      lastSyncOutcome: update.syncOutcome,
      leaseOwner: entry?.leaseOwner ?? update.leaseOwner ?? null,
      leaseToken: entry?.leaseToken ?? update.leaseToken ?? null,
      leaseUntil: entry?.leaseUntilMs ? new Date(entry.leaseUntilMs).toISOString() : null,
      updatedAt: update.updatedAt,
    });
    this.entries.set(k, {
      checkpoint: next,
      leaseOwner: entry?.leaseOwner ?? null,
      leaseToken: entry?.leaseToken ?? null,
      leaseUntilMs: entry?.leaseUntilMs ?? null,
    });
    return next;
  }
}

export const CONNECTOR_CHECKPOINT_STORE = Symbol('CONNECTOR_CHECKPOINT_STORE');
export const LIVE_ADS_REPORTING_STORE = Symbol('LIVE_ADS_REPORTING_STORE');
export const ADS_CONNECTOR_DESTINATION_BRIDGE = Symbol('ADS_CONNECTOR_DESTINATION_BRIDGE');
export const PANCAKE_POS_DESTINATION_BRIDGE = Symbol('PANCAKE_POS_DESTINATION_BRIDGE');
