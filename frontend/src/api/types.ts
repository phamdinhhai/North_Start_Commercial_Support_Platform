/** Server-authoritative integration synchronization job readback types (§6-§8). */

export type IntegrationSyncMode = 'initial' | 'manual' | 'scheduled';
export type IntegrationSyncTriggerMode = 'initial' | 'manual';
export type IntegrationSyncExecutionMode = 'synthetic' | 'live';
export type IntegrationSyncCompleteness = 'UNKNOWN' | 'PARTIAL' | 'COMPLETE';

export type IntegrationSyncJobState =
  | 'REQUESTED'
  | 'QUEUED'
  | 'RUNNING'
  | 'PARTIAL'
  | 'COMPLETED'
  | 'FAILED'
  | 'RETRY_SCHEDULED'
  | 'REAUTHORIZATION_REQUIRED'
  | 'PAUSED';

export interface IntegrationSyncJobCounts {
  readonly pagesProcessed: number;
  readonly recordsAcquired: number | null;
  readonly recordsPersisted: number | null;
  readonly newlyAdmitted: number | null;
  readonly duplicates: number | null;
  readonly failedRecords: number;
}

export interface IntegrationSyncJobRecord {
  readonly syncJobId: string;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly provider: string;
  readonly connectorId: string | null;
  readonly mode: IntegrationSyncMode;
  readonly executionMode: IntegrationSyncExecutionMode;
  readonly idempotencyKey: string | null;
  readonly requestFingerprint: string;
  readonly state: IntegrationSyncJobState;
  readonly attemptCount: number;
  readonly credentialVersion: number | null;
  readonly counts: IntegrationSyncJobCounts;
  readonly completeness: IntegrationSyncCompleteness;
  readonly continuationCursor?: string | null;
  readonly truncationReason?: string | null;
  readonly checkpointCursor?: string | null;
  readonly dateCoverage?: {
    readonly historyMode: string;
    readonly effectiveSince: string;
    readonly effectiveUntil: string;
    readonly effectiveWindowDays: number;
    readonly boundedByProviderLimit?: boolean;
  } | null;
  readonly errorCode: string | null;
  readonly nextAction: string;
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly nextRetryAt: string | null;
  readonly updatedAt: string;
}

export interface IntegrationSyncJobListResponse {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly items: readonly IntegrationSyncJobRecord[];
  readonly latestSuccessful: IntegrationSyncJobRecord | null;
  readonly latestFailed: IntegrationSyncJobRecord | null;
}

export interface IntegrationSyncResponse {
  readonly syncJobId: string;
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly provider: string;
  readonly connectorId?: string;
  readonly mode: IntegrationSyncMode;
  readonly state: IntegrationSyncJobState;
  readonly executionMode: 'disabled' | 'synthetic' | 'live';
  readonly completeness: IntegrationSyncCompleteness;
  readonly recordsAcquired: number | null;
  readonly idempotentReplay: boolean;
  readonly requestedAt: string;
  readonly nextAction: string;
  readonly counts?: IntegrationSyncJobCounts;
  readonly attemptCount?: number;
  readonly startedAt?: string | null;
  readonly finishedAt?: string | null;
  readonly errorCode?: string | null;
  readonly continuationCursor?: string | null;
  readonly truncationReason?: string | null;
  readonly dateCoverage?: IntegrationSyncJobRecord['dateCoverage'];
}
