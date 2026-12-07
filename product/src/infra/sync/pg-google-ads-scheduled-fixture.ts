import type { GoogleAdsRecurringPage, ScheduledGoogleAdsTarget } from '../../ports/google-ads-recurring-sync';
import type { AuthContext, MembershipReader } from '../../ports/auth';
import type { ManagedFixtureCredential } from '../../ports/hybrid-fixture-reader';
import type { IntegrationScope } from '../../ports/integration';
import { SourceIntegrationError } from '../../ports/source-observation';
import type { PostgresService } from '../postgres/postgres.service';
import { createPgGoogleAdsCheckpointStore } from './pg-google-ads-checkpoint';

interface JobConfig {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly advertiserScope: string;
  readonly campaignId: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly accountTimezone: string;
  readonly actorId: string;
  readonly cadenceMs: number;
}

export async function configurePgGoogleAdsSchedule(
  db: PostgresService, membership: MembershipReader, managed: ManagedFixtureCredential,
  config: JobConfig, env: NodeJS.ProcessEnv,
  readPeriodPage: (input: { baseUrl: string; accessToken: string; customerId: string; signal: AbortSignal;
    campaignId: string; periodStart: string; periodEnd: string; accountTimezone: string; pageToken?: string }) =>
    Promise<Omit<GoogleAdsRecurringPage, 'credentialFence'>>,
): Promise<ScheduledGoogleAdsTarget> {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production' ||
      /^(prod|production|pilot)$/iu.test((env.APP_MODE ?? '').trim()) ||
      env.GOOGLE_ADS_SCHEDULE_FIXTURE_ENABLED !== 'true') {
    throw new SourceIntegrationError('GOOGLE_ADS_SCHEDULE_FIXTURE_DISABLED', 404);
  }
  const day = (value: string) => /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
  if (!/^[1-9]\d{0,18}$/u.test(config.campaignId) || BigInt(config.campaignId) > 9_223_372_036_854_775_807n ||
      !/^\d{10}$/u.test(config.advertiserScope) || !day(config.periodStart) || !day(config.periodEnd) ||
      config.periodStart > config.periodEnd || !/^[A-Za-z0-9_+\-/]{1,64}$/u.test(config.accountTimezone) ||
      !Number.isSafeInteger(config.cadenceMs) || config.cadenceMs < 100 || config.cadenceMs > 86_400_000) {
    throw new SourceIntegrationError('INPUT_INVALID', 400);
  }
  const scope: IntegrationScope = {
    workspaceId: config.workspaceId, connectionId: config.connectionId,
    accountId: config.advertiserScope, pageId: config.advertiserScope,
    providerSurface: 'google-ads', target: { campaignId: 'fixture-' + config.campaignId },
  };
  const endpoint = managed.endpoint(scope);
  if (!endpoint || !managed.supports(scope)) throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  const check = async (): Promise<AuthContext> => {
    const current = (await membership.listActive(config.actorId)).find(
      entry => entry.workspaceId === config.workspaceId && entry.baseRole === 'admin',
    );
    if (!current) throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
    return { workspaceId: config.workspaceId, userId: config.actorId, role: 'admin', isDemo: false };
  };
  const current = await managed.status(await check(), scope);
  if ((current.state !== 'READY' && current.state !== 'EXPIRED') ||
      current.scopes.length !== 1 || current.scopes[0] !== 'ads.reporting.read') throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
  const targetScope = { ...config, queryShape: 'campaign.metrics.period.v25' };
  const store = createPgGoogleAdsCheckpointStore(db, config.actorId, targetScope);
  const stream = await store.createStream(config.workspaceId, config.connectionId);
  return {
    streamId: stream.id, cadenceMs: config.cadenceMs, rescanCompleted: true,
    googleAds: {
      target: { ...targetScope, streamId: stream.id, credentialVersion: current.version, credentialId: current.credentialId },
      ports: {
        store,
        authorizeFetch: async () => { await check(); },
        reader: {
          async readPage({ pageToken, signal }) {
            const credential = await managed.resolve(scope, check);
            const credentialFence = { credentialId: credential.credentialId, version: credential.version };
            await managed.verify(scope, credentialFence, check);
            const binding = await db.query(`SELECT 1 FROM ads_provider_binding
              WHERE workspace_id=$1 AND connection_id=$2 AND provider='google-ads'
                AND purpose='acquisition-reporting' AND advertiser_scope=$3 AND credential_version=$4`,
            [config.workspaceId, config.connectionId, config.advertiserScope, credentialFence.version]);
            if (credential.provider !== 'google-ads' || credential.accountId !== config.advertiserScope ||
                credential.scopes.length !== 1 || credential.scopes[0] !== 'ads.reporting.read' || !binding.rowCount) {
              throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
            }
            signal.throwIfAborted();
            const page = await readPeriodPage({
              baseUrl: endpoint, accessToken: credential.secret, customerId: config.advertiserScope, signal,
              campaignId: config.campaignId, periodStart: config.periodStart, periodEnd: config.periodEnd,
              accountTimezone: config.accountTimezone, pageToken,
            });
            return { ...page, credentialFence };
          },
        },
      },
    },
  };
}

