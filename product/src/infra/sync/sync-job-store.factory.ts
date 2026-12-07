import {
  InMemoryIntegrationSyncJobStore,
  IntegrationSyncError,
  type IntegrationSyncJobStorePort,
} from '../../ports/integration-sync';
import { PostgresService, resolvePilotStoreMode } from '../postgres/postgres.service';
import { PgIntegrationSyncJobStore } from './pg-integration-sync-job.store';

function requiresDurableSyncStore(env: NodeJS.ProcessEnv): { readonly required: boolean; readonly label: string } {
  const deployment = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  const providerMode = (env.PROVIDER_EXECUTION_MODE ?? '').trim().toLowerCase();
  const durableDeployment = deployment === 'pilot' || deployment === 'staging' || deployment === 'stage' || deployment === 'production' || deployment === 'prod';
  const liveProvider = providerMode === 'live';
  return {
    required: durableDeployment || liveProvider,
    label: `${deployment || 'unknown'}/${providerMode || 'default'}`,
  };
}

/**
 * Fail-closed factory for IntegrationSyncJobStorePort (§5.1 / §6.3).
 * Never silently downgrades invalid PostgreSQL configuration or durable runtime
 * modes (`live`, `pilot`, `staging`, `production`) to in-memory job state.
 */
export function createIntegrationSyncJobStore(
  db: PostgresService,
  env: NodeJS.ProcessEnv = process.env,
): IntegrationSyncJobStorePort {
  const storeMode = resolvePilotStoreMode(env);
  if (storeMode === 'postgres') {
    return new PgIntegrationSyncJobStore(db);
  }
  const check = requiresDurableSyncStore(env);
  if (check.required) {
    throw new IntegrationSyncError(
      'SYNC_UNAVAILABLE',
      503,
      `Durable PostgreSQL sync job store is required in ${check.label} mode`,
    );
  }
  return new InMemoryIntegrationSyncJobStore();
}
