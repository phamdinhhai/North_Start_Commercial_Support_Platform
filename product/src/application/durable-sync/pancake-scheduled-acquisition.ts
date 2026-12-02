import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runPancakeSyntheticSync, type PancakeSyncPorts } from './pancake-fixture-sync';
import type { ProviderServicePrincipal } from '../../ports/provider-credentials';
import { SourceIntegrationError } from '../../ports/source-observation';
import type { TransportResponse } from '../../ports/provider-transport';
import type { SyncCheckpointStore } from '../../ports/durable-sync';
import { runDurableOfflineSync } from './offline-sync';

interface ScheduledPancakeJob {
  readonly streamId: string;
  readonly request: (cursor: string | null, signal: AbortSignal) => Promise<TransportResponse>;
  readonly cadenceMs: number;
  readonly rescanCompleted?: boolean;
}

type ScheduledPancakeTarget = ScheduledPancakeJob & (
  | { readonly principal: ProviderServicePrincipal }
  | { readonly managed: { readonly workspaceId: string; readonly connectionId: string;
      readonly pageId: string; readonly actorId: string } }
);

type ScheduledOutcome = { readonly streamId: string; readonly status: string };

/** Fixture scheduler. The existing stream is the job and the checkpoint lease is the dispatch fence. */
export function createPancakeScheduledAcquisition(targets: readonly ScheduledPancakeTarget[],
  ports: PancakeSyncPorts & { readonly managedCheckpointStore?: (actorId: string) => SyncCheckpointStore },
  env: NodeJS.ProcessEnv = process.env) {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production' || env.PANCAKE_SCHEDULE_FIXTURE_ENABLED !== 'true') {
    throw new SourceIntegrationError('PANCAKE_SCHEDULE_FIXTURE_DISABLED', 404);
  }
  const ids = new Set<string>();
  if (targets.length < 1 || targets.length > 8) throw new SourceIntegrationError('INPUT_INVALID', 400);
  const owner = 'scheduled-pancake:' + randomUUID();
  const jobs = targets.map(target => {
    const { streamId, cadenceMs, rescanCompleted } = target;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(streamId) || ids.has(streamId) ||
        !Number.isSafeInteger(cadenceMs) || cadenceMs < 100 || cadenceMs > 86_400_000 ||
        (rescanCompleted !== undefined && typeof rescanCompleted !== 'boolean')) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    if ('managed' in target && !ports.managedCheckpointStore) throw new SourceIntegrationError('INPUT_INVALID', 400);
    ids.add(streamId);
    return target;
  });

  async function run(signal: AbortSignal, pollMs: number, observe: (result: ScheduledOutcome) => void): Promise<void> {
    if (!Number.isSafeInteger(pollMs) || pollMs < 50 || pollMs > 60_000) throw new SourceIntegrationError('INPUT_INVALID', 400);
    while (!signal.aborted) {
      for (const job of jobs) {
        if (signal.aborted) return;
        const { streamId, cadenceMs, request, rescanCompleted } = job;
        let status: string;
        try {
          const recurring = { maxPages: 1, maxItems: 100, minIntervalMs: cadenceMs, rescanCompleted };
          const outcome = 'managed' in job
            ? await runManaged(job, ports.managedCheckpointStore!(job.managed.actorId), owner)
            : await runPancakeSyntheticSync(job.principal, owner, {
              ...recurring, requestTimeoutMs: 2_000, leaseMs: 10_000, maxElapsedMs: 3_000,
            }, ports, request, streamId);
          status = outcome.status;
        } catch (error) {
          status = error instanceof SourceIntegrationError && [401, 403].includes(error.status)
            ? 'auth-revoked' : 'unavailable';
        }
        // Metadata only. The cursor, provider response and exceptions stay within the worker.
        observe({ streamId, status });
      }
      try {
        await delay(pollMs, undefined, { signal });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    }
  }
  return { run };
}

async function runManaged(job: ScheduledPancakeJob & Extract<ScheduledPancakeTarget, { managed: unknown }>,
  store: SyncCheckpointStore, owner: string) {
  const { workspaceId, connectionId, pageId } = job.managed;
  const stream = await store.getStream(workspaceId, job.streamId);
  if (!stream || stream.workspaceId !== workspaceId || stream.connectionId !== connectionId ||
      stream.provider !== 'pancake' || stream.accountId !== pageId) {
    throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  if (stream.completed && !job.rescanCompleted) return { status: 'complete' };
  return runDurableOfflineSync({ connectionId, provider: 'pancake', accountId: pageId, mode: 'offline-synthetic' },
    workspaceId, job.streamId, owner, { maxPages: 1, maxItems: 100, requestTimeoutMs: 5_000, leaseMs: 12_000,
      maxElapsedMs: 6_000, minIntervalMs: job.cadenceMs, rescanCompleted: job.rescanCompleted,
      // Request resolves and refreshes the managed grant under the due lease and the request deadline.
      authorizeFetch: async () => {},
    }, job.request, store);
}
