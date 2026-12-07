/** Server-authoritative integration sync trigger contract (EP-SYNC). */

import type { ProviderExecutionMode } from './runtime-policy';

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
  readonly mode: IntegrationSyncMode;
  readonly state: IntegrationSyncJobState;
  readonly executionMode: ProviderExecutionMode;
  readonly completeness: 'UNKNOWN';
  readonly recordsAcquired: number | null;
  readonly idempotentReplay: boolean;
  readonly requestedAt: string;
  readonly nextAction: string;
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
      | 'SYNC_UNAVAILABLE',
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'IntegrationSyncError';
  }
}

export const INTEGRATION_SYNC_SERVICE = Symbol('INTEGRATION_SYNC_SERVICE');
