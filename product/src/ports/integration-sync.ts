/** Server-authoritative integration sync trigger contract (EP-SYNC / UIF-C08). */

import type { AuthContext } from './auth';
import type { ProviderExecutionMode } from './runtime-policy';
import type { SourceConnection } from './source-observation';

export type IntegrationSyncMode = 'initial' | 'manual';

export type IntegrationSyncJobState =
  | 'QUEUED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'REAUTHORIZATION_REQUIRED';

export interface IntegrationSyncRequest {
  readonly idempotencyKey?: string;
  readonly mode?: IntegrationSyncMode;
}

export interface IntegrationSyncResponse {
  readonly syncJobId: string;
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly provider: string;
  readonly connectorId?: string;
  readonly mode: IntegrationSyncMode;
  readonly state: IntegrationSyncJobState;
  readonly executionMode: ProviderExecutionMode;
  readonly completeness: 'UNKNOWN';
  readonly recordsAcquired: number | null;
  readonly idempotentReplay: boolean;
  readonly requestedAt: string;
  readonly nextAction: string;
}

export interface ConnectorSyncDispatchOutcome {
  readonly connectorId: string;
  readonly state: Extract<IntegrationSyncJobState, 'COMPLETED' | 'RUNNING' | 'FAILED' | 'REAUTHORIZATION_REQUIRED'>;
  readonly recordsAcquired: number | null;
  readonly nextAction: string;
}

/**
 * Connector sync handler/dispatcher port (UIF-C08).
 * Dispatches generic `/v1/integrations/connections/:connectionId/sync` triggers
 * to concrete connector implementations rather than fabricating QUEUED responses.
 */
export interface ConnectorSyncHandler {
  readonly connectorId: string;
  canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> | boolean;
  execute(
    ctx: AuthContext,
    connection: SourceConnection,
    request: { readonly mode: IntegrationSyncMode; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'> },
  ): Promise<ConnectorSyncDispatchOutcome>;
}

export interface ConnectorSyncDispatcherPort {
  dispatch(
    ctx: AuthContext,
    connection: SourceConnection,
    request: { readonly mode: IntegrationSyncMode; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'> },
  ): Promise<ConnectorSyncDispatchOutcome | null>;
}

export class IntegrationSyncError extends Error {
  constructor(
    readonly code:
      | 'UNAUTHORIZED'
      | 'FORBIDDEN'
      | 'INPUT_INVALID'
      | 'PROVIDER_EXECUTION_DISABLED'
      | 'CONNECTION_NOT_FOUND'
      | 'REAUTHORIZATION_REQUIRED'
      | 'SOURCE_INTEGRATION_DISABLED'
      | 'SYNC_NOT_SUPPORTED'
      | 'SYNC_UNAVAILABLE',
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'IntegrationSyncError';
  }
}

export const INTEGRATION_SYNC_SERVICE = Symbol('INTEGRATION_SYNC_SERVICE');
export const CONNECTOR_SYNC_DISPATCHER = Symbol('CONNECTOR_SYNC_DISPATCHER');
