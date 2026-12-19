import type { AuthContext } from '../../ports/auth';
import type { ConnectorSyncDispatcherPort } from '../../ports/integration-sync';
import type { SourceConnection } from '../../ports/source-observation';
import type { PostgresService } from '../postgres/postgres.service';
import type { PgAdaptiveAcquisitionStore } from '../acquisition/pg-adaptive-acquisition.store';
import type { PgMediaAssetStore } from '../media/pg-media-asset.store';

export interface AdaptiveQueuedJobDrainerPort {
  drainQueuedJobs(workerId: string, batchLimit: number): Promise<number>;
}

export interface AdaptiveConnectionReaderPort {
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}

export interface MediaReferenceRegistrationInput {
  readonly domain: 'avatar' | 'conversation_attachment';
  readonly provider: string;
  readonly sourceObjectRef: string;
  readonly sourceUrl?: string | null;
  readonly mimeType?: string | null;
}

export type MediaReferenceRegistrarPort = (
  actor: AuthContext,
  input: MediaReferenceRegistrationInput,
) => Promise<void>;

/**
 * Registers canonical metadata-only media references (`storageMode: 'reference_only'`)
 * deduplicated per `(workspace_id, provider, source_object_ref)` with zero outbound binary fetch.
 */
export function createPgMediaReferenceRegistrar(
  db: PostgresService,
  mediaStore: PgMediaAssetStore,
): MediaReferenceRegistrarPort {
  return async (actor, input) => {
    const ref = input.sourceObjectRef.trim();
    if (!ref) return;
    const exists = await db.query<{ asset_id: string }>(
      `SELECT asset_id FROM media_asset_record
        WHERE workspace_id=$1 AND provider=$2 AND source_object_ref=$3 AND revoked_at IS NULL
        LIMIT 1`,
      [actor.workspaceId, input.provider, ref],
    );
    if (exists.rows.length > 0) return;
    await mediaStore.registerOrFetch(actor, {
      domain: input.domain,
      storageMode: 'reference_only',
      provider: input.provider,
      sourceObjectRef: ref,
      sourceUrl: input.sourceUrl ?? null,
      mimeType: input.mimeType ?? null,
    });
  };
}

interface QueuedAdaptiveJobRow {
  readonly job_id: string;
  readonly workspace_id: string;
  readonly route_id: string;
  readonly connection_id: string;
  readonly provider: string;
  readonly checkpoint_cursor: string | null;
  readonly partition_start: string | null;
  readonly partition_end: string | null;
}

/**
 * Bounded lease-fenced drainer for queued `adaptive_acquisition_job` rows (e.g. webhook-enqueued
 * targeted Pancake refresh jobs) invoked inside `RecurringSyncWorkerService.runTick`.
 */
export function createPgAdaptiveQueuedJobDrainer(
  db: PostgresService,
  acquisition: PgAdaptiveAcquisitionStore,
  dispatcher: ConnectorSyncDispatcherPort,
  sourceConnections: AdaptiveConnectionReaderPort,
  workspaceScope?: string,
): AdaptiveQueuedJobDrainerPort {
  return {
    async drainQueuedJobs(workerId: string, batchLimit: number): Promise<number> {
      const limit = Math.max(1, Math.min(25, Math.trunc(batchLimit)));
      const params: unknown[] = workspaceScope ? [workspaceScope, limit] : [limit];
      const workspaceClause = workspaceScope ? 'AND j.workspace_id = $1' : '';
      const limitParam = workspaceScope ? '$2' : '$1';
      const rows = (
        await db.query<QueuedAdaptiveJobRow>(
          `SELECT j.job_id, j.workspace_id, j.route_id, r.connection_id, j.provider,
                  j.checkpoint_cursor, j.partition_start, j.partition_end
             FROM adaptive_acquisition_job j
             JOIN adaptive_acquisition_route r
               ON r.workspace_id = j.workspace_id AND r.route_id = j.route_id
            WHERE j.status = 'queued'
              ${workspaceClause}
              AND r.connection_id IS NOT NULL
              AND r.qualification_state NOT IN ('revoked', 'unsupported')
            ORDER BY j.priority_rank ASC, j.created_at ASC
            LIMIT ${limitParam}`,
          params,
        )
      ).rows;

      let drained = 0;
      for (const row of rows) {
        const actor: AuthContext = {
          workspaceId: row.workspace_id,
          userId: `worker:${workerId}`.slice(0, 128),
          role: 'admin',
          isDemo: false,
        };
        try {
          const connection = await sourceConnections.connection(actor, row.connection_id);
          const isSynthetic = connection.route.includes('synthetic');
          const leased = await acquisition.claimLease(actor, row.job_id, workerId, {
            ttlSeconds: 120,
            executionMode: isSynthetic ? 'offline_fixture' : 'live_authorized',
          });
          try {
            if (connection.status !== 'active') {
              await acquisition.advanceCheckpoint(actor, {
                jobId: leased.jobId,
                workerId,
                fencingToken: leased.fencingToken,
                cursor: leased.checkpointCursor ?? 'connection-inactive',
                nextStatus: 'failed',
                failureReason: 'CONNECTION_INACTIVE',
              });
              continue;
            }
            const outcome = await dispatcher.dispatch(actor, connection, {
              mode: 'scheduled',
              executionMode: isSynthetic ? 'synthetic' : 'live',
              sinceDate: row.partition_start ?? undefined,
              untilDate: row.partition_end ?? undefined,
              continuationCursor: row.checkpoint_cursor ?? undefined,
            });
            if (!outcome) {
              await acquisition.advanceCheckpoint(actor, {
                jobId: leased.jobId,
                workerId,
                fencingToken: leased.fencingToken,
                cursor: leased.checkpointCursor ?? 'no-handler',
                nextStatus: 'failed',
                failureReason: 'NO_CONNECTOR_HANDLER',
              });
              continue;
            }
            const nextStatus = outcome.state === 'PARTIAL' ? 'partial' : outcome.state === 'COMPLETED' ? 'completed' : 'failed';
            await acquisition.advanceCheckpoint(actor, {
              jobId: leased.jobId,
              workerId,
              fencingToken: leased.fencingToken,
              cursor: outcome.continuationCursor ?? leased.checkpointCursor ?? `drained:${new Date().toISOString()}`,
              nextStatus,
              failureReason: outcome.errorCode ?? null,
              executionReceipt: {
                connectorId: outcome.connectorId,
                recordsAcquired: outcome.recordsAcquired,
                state: outcome.state,
              },
            });
            drained += 1;
          } catch (err) {
            await acquisition.advanceCheckpoint(actor, {
              jobId: leased.jobId,
              workerId,
              fencingToken: leased.fencingToken,
              cursor: leased.checkpointCursor ?? 'dispatch-error',
              nextStatus: 'failed',
              failureReason: err instanceof Error ? err.message.slice(0, 200) : 'ADAPTIVE_DRAIN_FAILED',
            }).catch(() => undefined);
          }
        } catch {
          /* skip job if lease already held, denied, or terminal */
        }
      }
      return drained;
    },
  };
}
