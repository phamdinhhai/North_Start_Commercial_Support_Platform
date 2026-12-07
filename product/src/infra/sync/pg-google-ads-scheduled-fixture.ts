import type { ScheduledTikTokAdsTarget, TikTokAdsRecurringPage } from '../../ports/tiktok-ads-recurring-sync';
import type { MetaAdsRecurringReadPage, ScheduledMetaAdsTarget } from '../../ports/meta-ads-recurring-sync';
import type { GoogleAdsRecurringPage, ScheduledGoogleAdsTarget } from '../../ports/google-ads-recurring-sync';
import type { AuthContext, MembershipReader } from '../../ports/auth';
import type { ManagedFixtureCredential } from '../../ports/hybrid-fixture-reader';
import type { IntegrationScope } from '../../ports/integration';
import { SourceIntegrationError } from '../../ports/source-observation';
import type { PostgresService } from '../postgres/postgres.service';
import { createPgGoogleAdsCheckpointStore, createPgMetaAdsCheckpointStore, createPgTikTokAdsCheckpointStore } from './pg-google-ads-checkpoint';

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
  const { endpoint, check, current, authorize } = await authorizeAdsJob(db, membership, managed, config, 'google-ads');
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
            const { credential, credentialFence } = await authorize();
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

export async function configurePgMetaAdsSchedule(
  db: PostgresService, membership: MembershipReader, managed: ManagedFixtureCredential,
  config: JobConfig & { readonly currency: string }, env: NodeJS.ProcessEnv,
  readPeriodPage: (input: { baseUrl: string; accessToken: string; accountId: string; signal: AbortSignal;
    campaignId: string; periodStart: string; periodEnd: string; timezone: string; currency: string; pageToken?: string }) =>
    Promise<MetaAdsRecurringReadPage>,
): Promise<ScheduledMetaAdsTarget> {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production' ||
      /^(prod|production|pilot)$/iu.test((env.APP_MODE ?? '').trim()) ||
      env.META_ADS_SCHEDULE_FIXTURE_ENABLED !== 'true') {
    throw new SourceIntegrationError('META_ADS_SCHEDULE_FIXTURE_DISABLED', 404);
  }
  const day = (value: string) => /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
  if (!/^[1-9]\d{0,19}$/u.test(config.campaignId) || !/^act_[1-9]\d{0,19}$/u.test(config.advertiserScope) ||
      !/^[A-Z]{3}$/u.test(config.currency) || !day(config.periodStart) || !day(config.periodEnd) ||
      config.periodStart > config.periodEnd || !/^[A-Za-z0-9_+\-/]{1,64}$/u.test(config.accountTimezone) ||
      !Number.isSafeInteger(config.cadenceMs) || config.cadenceMs < 100 || config.cadenceMs > 86_400_000) {
    throw new SourceIntegrationError('INPUT_INVALID', 400);
  }
  const { endpoint, check, authorize } = await authorizeAdsJob(db, membership, managed, config, 'meta-ads');
  const { workspaceId, connectionId, advertiserScope, campaignId, periodStart, periodEnd, accountTimezone, currency } = config;
  const scope = { workspaceId, connectionId, advertiserScope, campaignId, periodStart, periodEnd, accountTimezone,
    currency, queryShape: 'meta-insights.campaign.period.v1' };
  const store = createPgMetaAdsCheckpointStore(db, config.actorId, scope);
  const stream = await store.createStream(workspaceId, connectionId);
  return {
    streamId: stream.id, cadenceMs: config.cadenceMs, rescanCompleted: true,
    metaAds: {
      scope, store, authorizeFetch: async () => { await check(); },
      async readPage(cursor, signal) {
        const { credential, credentialFence } = await authorize();
        signal.throwIfAborted();
        const page = await readPeriodPage({ baseUrl: endpoint, accessToken: credential.secret, accountId: advertiserScope,
          signal, campaignId, periodStart, periodEnd, timezone: accountTimezone, currency, pageToken: cursor ?? undefined });
        return { ...page, credentialFence };
      },
    },
  };
}

async function authorizeAdsJob(db: PostgresService, membership: MembershipReader, managed: ManagedFixtureCredential,
  config: JobConfig, provider: 'google-ads' | 'meta-ads' | 'tiktok-ads') {
  const scope: IntegrationScope = {
    workspaceId: config.workspaceId, connectionId: config.connectionId,
    accountId: config.advertiserScope, pageId: config.advertiserScope,
    providerSurface: provider === 'tiktok-ads' ? 'tiktok-marketing' : provider,
    target: { campaignId: 'fixture-' + config.campaignId, ...(provider === 'tiktok-ads' ? { reportDate: config.periodStart } : {}) },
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
  const permission = provider === 'meta-ads' ? 'ads_read' : 'ads.reporting.read';
  const current = await managed.status(await check(), scope);
  if ((current.state !== 'READY' && current.state !== 'EXPIRED') ||
      current.scopes.length !== 1 || current.scopes[0] !== permission) throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
  async function authorize() {
    const credential = await managed.resolve(scope, check);
    const credentialFence = { credentialId: credential.credentialId, version: credential.version };
    await managed.verify(scope, credentialFence, check);
    const binding = await db.query(`SELECT 1 FROM ads_provider_binding
      WHERE workspace_id=$1 AND connection_id=$2 AND provider=$3
        AND purpose='acquisition-reporting' AND advertiser_scope=$4 AND credential_version=$5`,
    [config.workspaceId, config.connectionId, provider, config.advertiserScope, credentialFence.version]);
    if (credential.provider !== provider || credential.accountId !== config.advertiserScope ||
        credential.scopes.length !== 1 || credential.scopes[0] !== permission || !binding.rowCount) {
      throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
    }
    return { credential, credentialFence };
  }
  return { endpoint, check, current, authorize };
}

export async function configurePgTikTokAdsSchedule(
  db: PostgresService, membership: MembershipReader, managed: ManagedFixtureCredential,
  config: JobConfig & { readonly currency: string }, env: NodeJS.ProcessEnv,
  readReportPage: (input: { baseUrl: string; accessToken: string; advertiserId: string; signal: AbortSignal;
    campaignId: string; date: string; page: number; currency: string; timezone: string }) => Promise<TikTokAdsRecurringPage>,
): Promise<ScheduledTikTokAdsTarget> {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production' ||
      /^(prod|production|pilot)$/iu.test((env.APP_MODE ?? '').trim()) ||
      env.TIKTOK_ADS_SCHEDULE_FIXTURE_ENABLED !== 'true') {
    throw new SourceIntegrationError('TIKTOK_ADS_SCHEDULE_FIXTURE_DISABLED', 404);
  }
  const date = config.periodStart;
  if (!/^[1-9]\d{0,19}$/u.test(config.campaignId) || !/^\d{1,24}$/u.test(config.advertiserScope) ||
      !/^[A-Z]{3}$/u.test(config.currency) || config.periodEnd !== date ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      !/^[A-Za-z0-9_+\-/]{1,64}$/u.test(config.accountTimezone) ||
      !Number.isSafeInteger(config.cadenceMs) || config.cadenceMs < 100 || config.cadenceMs > 86_400_000) {
    throw new SourceIntegrationError('INPUT_INVALID', 400);
  }
  const { endpoint, check, authorize } = await authorizeAdsJob(db, membership, managed, config, 'tiktok-ads');
  const { workspaceId, connectionId, advertiserScope, campaignId, periodStart, periodEnd, accountTimezone, currency } = config;
  const scope = { workspaceId, connectionId, advertiserScope, campaignId, periodStart, periodEnd, accountTimezone,
    currency, queryShape: 'tiktok-campaign.daily.v1' };
  const store = createPgTikTokAdsCheckpointStore(db, config.actorId, scope);
  const stream = await store.createStream(workspaceId, connectionId);
  return {
    streamId: stream.id, cadenceMs: config.cadenceMs, rescanCompleted: true,
    tiktokAds: {
      scope, store, authorizeFetch: async () => { await check(); },
      async readPage(page, signal) {
        const { credential, credentialFence } = await authorize();
        signal.throwIfAborted();
        const result = await readReportPage({ baseUrl: endpoint, accessToken: credential.secret,
          advertiserId: advertiserScope, campaignId, date, page, signal, currency, timezone: accountTimezone });
        return { ...result, credentialFence };
      },
    },
  };
}
