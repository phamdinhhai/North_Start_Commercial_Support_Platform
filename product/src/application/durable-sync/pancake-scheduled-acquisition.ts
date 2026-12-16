import { runTikTokAdsRecurringSync } from '../ads/tiktok-ads-recurring-sync';
import type { ScheduledTikTokAdsTarget } from '../../ports/tiktok-ads-recurring-sync';
import { runMetaAdsRecurringSync } from '../ads/meta-ads-recurring-sync';
import type { ScheduledMetaAdsTarget } from '../../ports/meta-ads-recurring-sync';
import type { ScheduledGoogleAdsTarget } from '../../ports/google-ads-recurring-sync';
import { runGoogleAdsRecurringSync } from '../ads/google-ads-recurring-sync';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runPancakeSyntheticSync, type PancakeSyncPorts } from './pancake-fixture-sync';
import type { ProviderServicePrincipal } from '../../ports/provider-credentials';
import { SourceIntegrationError } from '../../ports/source-observation';
import type { TransportResponse } from '../../ports/provider-transport';
import type { DurablePageRequest, SyncCheckpointStore } from '../../ports/durable-sync';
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

export interface ScheduledMetaLeadTarget<Observation> {
  readonly streamId: string;
  readonly cadenceMs: number;
  readonly rescanCompleted: true;
  readonly metaLead: {
    readonly workspaceId: string; readonly connectionId: string; readonly pageId: string;
    readonly request: DurablePageRequest; readonly store: SyncCheckpointStore<Observation>;
  };
}

export interface ScheduledPancakeTechnicalTarget<Observation> {
  readonly streamId: string;
  readonly cadenceMs: number;
  readonly rescanCompleted: true;
  readonly pancakeTechnical: ScheduledMetaLeadTarget<Observation>['metaLead'];
}

type ScheduledOutcome = { readonly streamId: string; readonly status: string };

/** Fixture scheduler. The existing stream is the job and the checkpoint lease is the dispatch fence. */
export function createPancakeScheduledAcquisition<Observation = never, PancakeObservation = never>(targets: readonly (
  ScheduledPancakeTarget | ScheduledMetaLeadTarget<Observation> | ScheduledPancakeTechnicalTarget<PancakeObservation> | ScheduledGoogleAdsTarget | ScheduledMetaAdsTarget | ScheduledTikTokAdsTarget)[],
  ports: (PancakeSyncPorts & { readonly managedCheckpointStore?: (actorId: string) => SyncCheckpointStore }) | undefined,
  env: NodeJS.ProcessEnv = process.env) {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production' ||
      /^(prod|production|pilot)$/iu.test((env.APP_MODE ?? '').trim()) ||
      targets.some(job => 'tiktokAds' in job ? env.TIKTOK_ADS_SCHEDULE_FIXTURE_ENABLED !== 'true' : 'metaAds' in job ? env.META_ADS_SCHEDULE_FIXTURE_ENABLED !== 'true' : 'googleAds' in job ? env.GOOGLE_ADS_SCHEDULE_FIXTURE_ENABLED !== 'true'
        : 'metaLead' in job ? env.META_LEAD_SCHEDULE_FIXTURE_ENABLED !== 'true' : env.PANCAKE_SCHEDULE_FIXTURE_ENABLED !== 'true')) {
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
    if ('googleAds' in target && target.googleAds.target.streamId !== streamId) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    if (!('tiktokAds' in target) && !('metaAds' in target) && !('googleAds' in target) && !('metaLead' in target) && !('pancakeTechnical' in target) && (!ports || ('managed' in target && !ports.managedCheckpointStore))) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    ids.add(streamId);
    return target;
  });

  async function run(signal: AbortSignal, pollMs: number, observe: (result: ScheduledOutcome) => void): Promise<void> {
    if (!Number.isSafeInteger(pollMs) || pollMs < 50 || pollMs > 60_000) throw new SourceIntegrationError('INPUT_INVALID', 400);
    while (!signal.aborted) {
      for (const job of jobs) {
        if (signal.aborted) return;
        const { streamId, cadenceMs, rescanCompleted } = job;
        let status: string;
        try {
          const recurring = { maxPages: 1, maxItems: 100, minIntervalMs: cadenceMs, rescanCompleted, signal };
          const outcome = 'tiktokAds' in job
            ? await runTikTokAdsRecurringSync(job, owner, {
              ...recurring, requestTimeoutMs: 5_000, leaseMs: 12_000, maxElapsedMs: 6_000,
            })
            : 'metaAds' in job
            ? await runMetaAdsRecurringSync(job, owner, {
              ...recurring, requestTimeoutMs: 5_000, leaseMs: 12_000, maxElapsedMs: 6_000,
            })
            : 'googleAds' in job
            ? await runGoogleAdsRecurringSync(job.googleAds.target, owner, {
              ...recurring, requestTimeoutMs: 5_000, leaseMs: 12_000, maxElapsedMs: 6_000,
            }, job.googleAds.ports)
            : 'metaLead' in job ? await runManaged(job.streamId, job.cadenceMs, true,
            job.metaLead, job.metaLead.request, job.metaLead.store, owner, 'meta-page', signal)
            : 'pancakeTechnical' in job ? await runManaged(job.streamId, job.cadenceMs, true,
              job.pancakeTechnical, job.pancakeTechnical.request, job.pancakeTechnical.store, owner, 'pancake', signal)
            : 'managed' in job
            ? await runManaged(job.streamId, job.cadenceMs, job.rescanCompleted,
              job.managed, job.request, ports!.managedCheckpointStore!(job.managed.actorId), owner, 'pancake', signal)
            : await runPancakeSyntheticSync(job.principal, owner, {
              ...recurring, requestTimeoutMs: 2_000, leaseMs: 10_000, maxElapsedMs: 3_000,
            }, ports!, job.request, streamId);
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

async function runManaged<Observation>(streamId: string, cadenceMs: number, rescanCompleted: boolean | undefined,
  { workspaceId, connectionId, pageId }: { workspaceId: string; connectionId: string; pageId: string },
  request: DurablePageRequest, store: SyncCheckpointStore<Observation>, owner: string, provider: 'pancake' | 'meta-page', signal?: AbortSignal) {
  const stream = await store.getStream(workspaceId, streamId);
  if (!stream || stream.workspaceId !== workspaceId || stream.connectionId !== connectionId ||
      stream.provider !== provider || stream.accountId !== pageId) {
    throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  if (stream.completed && !rescanCompleted) return { status: 'complete' };
  return runDurableOfflineSync({ connectionId, provider, accountId: pageId, mode: 'offline-synthetic' },
    workspaceId, streamId, owner, { maxPages: 1, maxItems: 100, requestTimeoutMs: 5_000, leaseMs: 12_000,
      maxElapsedMs: 6_000, minIntervalMs: cadenceMs, rescanCompleted, signal,
      // Request resolves and refreshes the managed grant under the due lease and the request deadline.
      authorizeFetch: async () => {},
    }, request, store);
}
