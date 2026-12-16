import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SystemUserTokenBundle } from '../../ports/connector-credential-bundle';
import { AdsConnectorDestinationBridge } from '../../application/integration/ads-connector-destination.bridge';
import {
  GOOGLE_ADS_OAUTH_CONNECTOR_ID,
  GoogleAdsOAuthConnectorService,
} from '../../application/integration/google-ads-oauth-connector.service';
import {
  META_ADS_OAUTH_CONNECTOR_ID,
  MetaAdsOAuthConnectorService,
} from '../../application/integration/meta-ads-oauth-connector.service';
import { PgCredentialBroker } from '../integration/pg-credential-broker';
import { PgLiveAdsAuthority } from '../integration/pg-live-ads-authority';
import { PgLiveAdsReportingAdapter } from '../integration/pg-live-ads-reporting.adapter';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { PgConnectorCheckpointStore } from './pg-connector-checkpoint.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgConnectorCheckpointStore & Ads Reporting Revision PG16 integration (migration 053 / §§5-6)', () => {
  const workspaceId = `cp-ads-int-${randomUUID()}`;
  const foreignWorkspaceId = `cp-ads-foreign-${randomUUID()}`;
  const custodyKey = randomBytes(32);
  let db: PostgresService;
  let source: PgSourceIntegrationStore;
  let broker: PgCredentialBroker;
  let authority: PgLiveAdsAuthority;
  let adminCtx: AuthContext;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [workspaceId, foreignWorkspaceId]);
    const members = new PgMembershipStore(db);
    const admin = await members.grant({
      workspaceId,
      issuer: 'https://fixture.invalid',
      subject: 'cp-ads-admin',
      baseRole: 'admin',
    });
    adminCtx = { workspaceId, userId: admin.userId, role: 'admin', isDemo: false };
    source = new PgSourceIntegrationStore(db);
    broker = new PgCredentialBroker(db, custodyKey);
    authority = new PgLiveAdsAuthority(db);
  }, 30_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  async function createAuthorizedLiveMetaConnection(accountScope: string) {
    const conn = await source.createConnection(adminCtx, {
      provider: 'meta-ads',
      route: 'meta-ads-live',
      pageId: accountScope,
    });
    const bundle: SystemUserTokenBundle = {
      strategy: 'system-user-token',
      systemUserToken: `EAA_live_cp_test_${randomUUID().replace(/-/g, '')}`,
      businessId: 'biz-cp-1',
      scopes: ['ads_read'],
    };
    const stored = await broker.store(adminCtx, {
      workspaceId,
      connectionId: conn.id,
      connectorId: 'meta-system-user-token',
      resourceId: accountScope,
      bundle,
      allowedCapabilities: ['read', 'validate', 'sync'],
      allowedExecutionModes: ['live'],
    });
    await authority.bindReportingAccount(db, adminCtx, {
      connectionId: conn.id,
      provider: 'meta-ads',
      connectorId: 'meta-system-user-token',
      accountScope,
      credentialVersion: stored.credentialVersion,
      executionMode: 'live',
    });
    return { conn, credentialVersion: stored.credentialVersion };
  }

  it('persists Ads reporting + PG checkpoint, survives independent restart, revises metrics without duplicating renamed campaigns, records context conflicts, refuses partial/revoked advancement, and fences leases', async () => {
    const accountScope = 'act_8800101';
    const { conn, credentialVersion } = await createAuthorizedLiveMetaConnection(accountScope);

    // 1. Initial Ads reporting acquisition -> durable PG persistence + durable PG checkpoint commit
    const cpStore1 = new PgConnectorCheckpointStore(db);
    const adsStore1 = new PgLiveAdsReportingAdapter(db);
    const bridge1 = new AdsConnectorDestinationBridge(adsStore1, cpStore1);

    const initial = await bridge1.persistBatch({
      workspaceId,
      connectionId: conn.id,
      connectorId: 'meta-system-user-token',
      provider: 'meta-ads',
      advertiserScope: accountScope,
      credentialVersion,
      executionMode: 'live',
      rows: [
        {
          campaign_id: 'cmp-pg-1',
          campaign_name: 'Q4 Acquisition Original',
          date_start: '2026-12-06',
          date_stop: '2026-12-06',
          account_currency: 'USD',
          account_timezone: 'UTC',
          impressions: '1000',
          clicks: '40',
          spend: '25.50',
        },
        {
          campaign_id: 'cmp-pg-2',
          campaign_name: 'Q4 Retargeting',
          date_start: '2026-12-07',
          date_stop: '2026-12-07',
          account_currency: 'USD',
          account_timezone: 'UTC',
          impressions: '2000',
          clicks: '95',
          spend: '60.00',
        },
      ],
      queryShape: 'meta_ads.system_user.insights',
      syncedAt: '2026-12-08T01:00:00.000Z',
    });

    expect(initial).toMatchObject({
      recordsFetched: 2,
      recordsPersisted: 2,
      newlyAdmitted: 2,
      duplicates: 0,
      revisedObservations: 0,
      contextConflicts: 0,
      failedRecords: 0,
      syncOutcome: 'persisted_new_records',
      cursorWatermark: 'meta-ads:period:2026-12-07',
      checkpointAdvanced: true,
    });

    // 2. Independent restart: brand-new PG store/bridge instances -> resume & prevent duplicates
    const cpStore2 = new PgConnectorCheckpointStore(db);
    const adsStore2 = new PgLiveAdsReportingAdapter(db);
    const bridge2 = new AdsConnectorDestinationBridge(adsStore2, cpStore2);

    expect(
      await bridge2.readCheckpointWatermark(workspaceId, conn.id, 'meta-system-user-token', accountScope),
    ).toBe('meta-ads:period:2026-12-07');
    expect(
      await cpStore2.getCheckpoint({
        workspaceId: foreignWorkspaceId,
        connectionId: conn.id,
        connectorId: 'meta-system-user-token',
        resourceScope: accountScope,
      }),
    ).toBeNull();

    const replay = await bridge2.persistBatch({
      workspaceId,
      connectionId: conn.id,
      connectorId: 'meta-system-user-token',
      provider: 'meta-ads',
      advertiserScope: accountScope,
      credentialVersion,
      executionMode: 'live',
      rows: [
        {
          campaign_id: 'cmp-pg-1',
          campaign_name: 'Q4 Acquisition Original',
          date_start: '2026-12-06',
          date_stop: '2026-12-06',
          account_currency: 'USD',
          account_timezone: 'UTC',
          impressions: '1000',
          clicks: '40',
          spend: '25.50',
        },
      ],
      queryShape: 'meta_ads.system_user.insights',
      syncedAt: '2026-12-08T01:05:00.000Z',
    });
    expect(replay).toMatchObject({
      recordsPersisted: 1,
      newlyAdmitted: 0,
      duplicates: 1,
      revisedObservations: 0,
      syncOutcome: 'replayed_no_new_records',
    });
    // Monotonic reporting_window watermark MUST NOT regress from 2026-12-07 back to 2026-12-06
    expect(
      await bridge2.readCheckpointWatermark(workspaceId, conn.id, 'meta-system-user-token', accountScope),
    ).toBe('meta-ads:period:2026-12-07');

    // 3. Campaign rename + changed spend/clicks -> NO duplicate observation, metric revision incremented, latest readback reflects rev 1
    const revised = await bridge2.persistBatch({
      workspaceId,
      connectionId: conn.id,
      connectorId: 'meta-system-user-token',
      provider: 'meta-ads',
      advertiserScope: accountScope,
      credentialVersion,
      executionMode: 'live',
      rows: [
        {
          campaign_id: 'cmp-pg-1',
          campaign_name: 'Q4 Acquisition RENAMED Winner',
          date_start: '2026-12-06',
          date_stop: '2026-12-06',
          account_currency: 'USD',
          account_timezone: 'UTC',
          impressions: '1150',
          clicks: '52',
          spend: '31.75',
        },
      ],
      queryShape: 'meta_ads.system_user.insights',
      syncedAt: '2026-12-08T01:10:00.000Z',
    });
    expect(revised).toMatchObject({
      recordsPersisted: 1,
      revisedObservations: 1,
      contextConflicts: 0,
      syncOutcome: 'persisted_new_records',
    });

    const obsCount = await db.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM ads_reporting_observation WHERE workspace_id = $1 AND connection_id = $2::uuid',
      [workspaceId, conn.id],
    );
    expect(obsCount.rows[0]!.count).toBe(2);

    const listed = await adsStore2.list(workspaceId, { provider: 'meta-ads' });
    const cmp1Projection = listed.find((o) => o.nativeResourceId === `${accountScope}/campaigns/cmp-pg-1`);
    expect(cmp1Projection).toBeDefined();
    expect(cmp1Projection!.revision).toBe(1);
    expect(cmp1Projection!.latestMetrics).toMatchObject({ impressions: 1150, clicks: 52, spend: 31.75 });

    // Currency context conflict -> recorded in ads_reporting_context_conflict
    const conflicted = await bridge2.persistBatch({
      workspaceId,
      connectionId: conn.id,
      connectorId: 'meta-system-user-token',
      provider: 'meta-ads',
      advertiserScope: accountScope,
      credentialVersion,
      executionMode: 'live',
      rows: [
        {
          campaign_id: 'cmp-pg-1',
          campaign_name: 'Q4 Acquisition RENAMED Winner',
          date_start: '2026-12-06',
          date_stop: '2026-12-06',
          account_currency: 'EUR',
          account_timezone: 'UTC',
          impressions: '1150',
          clicks: '52',
          spend: '31.75',
        },
      ],
      queryShape: 'meta_ads.system_user.insights',
      syncedAt: '2026-12-08T01:15:00.000Z',
    });
    expect(conflicted.contextConflicts).toBe(1);
    const conflictCount = await db.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM ads_reporting_context_conflict WHERE observation_id = $1::uuid',
      [cmp1Projection!.id],
    );
    expect(conflictCount.rows[0]!.count).toBe(1);

    // 4. Partial batch failure -> checkpoint MUST NOT advance over failed rows
    let callIdx = 0;
    const partialStore: typeof adsStore2 = Object.create(adsStore2);
    partialStore.admitReportingRow = async (...args) => {
      callIdx += 1;
      if (callIdx === 2) throw new Error('SIMULATED_PG_TRANSIENT_FAILURE');
      return adsStore2.admitReportingRow(...args);
    };
    const partialBridge = new AdsConnectorDestinationBridge(partialStore, cpStore2);
    const partial = await partialBridge.persistBatch({
      workspaceId,
      connectionId: conn.id,
      connectorId: 'meta-system-user-token',
      provider: 'meta-ads',
      advertiserScope: accountScope,
      credentialVersion,
      executionMode: 'live',
      rows: [
        {
          campaign_id: 'cmp-pg-3',
          date_start: '2026-12-08',
          date_stop: '2026-12-08',
          account_currency: 'USD',
          impressions: '300',
          spend: '10.00',
        },
        {
          campaign_id: 'cmp-pg-4',
          date_start: '2026-12-09',
          date_stop: '2026-12-09',
          account_currency: 'USD',
          impressions: '400',
          spend: '12.00',
        },
      ],
      queryShape: 'meta_ads.system_user.insights',
      syncedAt: '2026-12-08T01:20:00.000Z',
    });
    expect(partial).toMatchObject({
      recordsPersisted: 1,
      failedRecords: 1,
      syncOutcome: 'partial_persistence',
      checkpointAdvanced: false,
    });
    expect(
      await bridge2.readCheckpointWatermark(workspaceId, conn.id, 'meta-system-user-token', accountScope),
    ).toBe('meta-ads:period:2026-12-07');

    // 5. Lease fencing on PgConnectorCheckpointStore
    const cpKey = { workspaceId, connectionId: conn.id, connectorId: 'meta-system-user-token', resourceScope: accountScope };
    const leaseA = await cpStore2.claimLease(cpKey, { leaseOwner: 'worker-a', ttlMs: 30_000 });
    expect(leaseA).not.toBeNull();
    expect(await cpStore2.claimLease(cpKey, { leaseOwner: 'worker-b', ttlMs: 30_000 })).toBeNull();
    await expect(
      cpStore2.advanceCheckpoint(cpKey, {
        cursorWatermark: 'meta-ads:period:2026-12-10',
        cursorStrategy: 'reporting_window',
        recordsPersistedDelta: 1,
        syncOutcome: 'persisted_new_records',
        leaseOwner: 'worker-b',
        leaseToken: randomUUID(),
        updatedAt: '2026-12-08T01:22:00.000Z',
      }),
    ).rejects.toThrow('CHECKPOINT_LEASE_CONFLICT');
    expect(await cpStore2.releaseLease(cpKey, leaseA!.leaseToken)).toBe(true);

    // 6. Revoked binding -> fail-closed refusal (reauthorization_required), checkpoint unchanged
    await authority.revokeBinding(adminCtx, conn.id);
    const revokedRes = await bridge2.persistBatch({
      workspaceId,
      connectionId: conn.id,
      connectorId: 'meta-system-user-token',
      provider: 'meta-ads',
      advertiserScope: accountScope,
      credentialVersion,
      executionMode: 'live',
      rows: [
        {
          campaign_id: 'cmp-pg-revoked',
          date_start: '2026-12-11',
          date_stop: '2026-12-11',
          account_currency: 'USD',
          impressions: '50',
          spend: '2.00',
        },
      ],
      queryShape: 'meta_ads.system_user.insights',
      syncedAt: '2026-12-08T01:25:00.000Z',
    });
    expect(revokedRes).toMatchObject({
      recordsPersisted: 0,
      failedRecords: 1,
      syncOutcome: 'reauthorization_required',
      checkpointAdvanced: false,
    });
    expect(
      await bridge2.readCheckpointWatermark(workspaceId, conn.id, 'meta-system-user-token', accountScope),
    ).toBe('meta-ads:period:2026-12-07');
  });

  it('proves PG16 incremental acquisition resume after restart, malformed row quarantine preventing checkpoint advance, and lease fencing (§8)', async () => {
    const runtime = () => ({ deploymentMode: 'pilot' as const, providerExecutionMode: 'live' as const, liveProvidersAuthorized: true });
    const sourcePort = {
      createConnection: (ctx: AuthContext, input: Parameters<PgSourceIntegrationStore['createConnection']>[1]) => source.createConnection(ctx, input),
      connection: async (ctx: AuthContext, id: string) => {
        const found = await source.getConnection(ctx.workspaceId, id);
        if (!found) throw new Error('CONNECTION_NOT_FOUND');
        return found;
      },
      revokeConnection: (ctx: AuthContext, id: string) => source.revokeConnection(ctx, id),
    };
    const liveRecorder = {
      bindReportingAccount: (ctx: AuthContext, input: Parameters<PgLiveAdsAuthority['bindReportingAccount']>[2]) => authority.bindReportingAccount(db, ctx, input),
      revokeBinding: (ctx: AuthContext, connectionId: string) => authority.revokeBinding(ctx, connectionId),
    };

    // A. Meta Ads OAuth: Run 1 commits durable PG checkpoint, malformed row refuses advance, independent restart resumes with time_range, lease fenced
    const metaUrls: string[] = [];
    const metaFetcher = async (url: string) => {
      if (url.includes('/insights')) {
        metaUrls.push(url);
        return {
          status: 200, ok: true,
          json: async () => ({ data: [{ campaign_id: 'cmp-m-int', campaign_name: 'Meta PG Inc', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '800', clicks: '30', spend: '22.00' }] }),
        };
      }
      return { status: 200, ok: true, json: async () => ({ data: [{ id: 'cmp-m-int', name: 'Meta PG Inc', status: 'ACTIVE' }] }) };
    };

    const metaBridge1 = new AdsConnectorDestinationBridge(new PgLiveAdsReportingAdapter(db), new PgConnectorCheckpointStore(db));
    const metaSvc1 = new MetaAdsOAuthConnectorService(sourcePort, broker, metaFetcher, runtime, () => new Date('2026-12-08T01:00:00.000Z'), liveRecorder, metaBridge1);
    const metaConn = await metaSvc1.validateAndConnect(adminCtx, { adAccountId: '8800202', accessToken: `EAA_pg_inc_${randomUUID().replace(/-/g, '')}` });
    const metaRun1 = await metaSvc1.syncCampaigns(adminCtx, metaConn.connectionId, { limit: 10 });
    expect(metaRun1.cursorWatermark).toBe('meta-ads:period:2026-12-07');
    expect(new URL(metaUrls[0]!).searchParams.get('time_range')).toBeNull();

    // Malformed row batch on PG bridge MUST increment invalidReportingRows/quarantinedRows and NOT advance PG checkpoint
    const badBatch = await metaBridge1.persistBatch({
      workspaceId, connectionId: metaConn.connectionId, connectorId: META_ADS_OAUTH_CONNECTOR_ID, provider: 'meta-ads',
      advertiserScope: 'act_8800202', credentialVersion: metaConn.credentialVersion, executionMode: 'live',
      rows: [
        { campaign_id: 'cmp-m-ok', date_start: '2026-12-10', date_stop: '2026-12-10', account_currency: 'USD', impressions: '100', spend: '5.00' },
        { campaign_id: 'cmp-m-bad', date_start: '2026-12-10', date_stop: '2026-12-10', account_currency: 'USD', spend: '-99.00' },
      ],
      queryShape: 'meta_ads.oauth.insights.daily', syncedAt: '2026-12-10T01:00:00.000Z',
    });
    expect(badBatch).toMatchObject({ validReportingRows: 1, invalidReportingRows: 1, quarantinedRows: 1, checkpointAdvanced: false, cursorWatermark: null });

    // Independent restart: brand-new PG stores + connector reads persisted 2026-12-07 checkpoint -> sends incremental time_range
    const cpStoreFresh = new PgConnectorCheckpointStore(db);
    const metaSvc2 = new MetaAdsOAuthConnectorService(sourcePort, broker, metaFetcher, runtime, () => new Date('2026-12-09T01:00:00.000Z'), liveRecorder, new AdsConnectorDestinationBridge(new PgLiveAdsReportingAdapter(db), cpStoreFresh));
    await metaSvc2.syncCampaigns(adminCtx, metaConn.connectionId, { limit: 10, lookbackDays: 2 });
    expect(new URL(metaUrls[1]!).searchParams.get('time_range')).toBe(JSON.stringify({ since: '2026-12-05', until: '2026-12-09' }));

    // Concurrent lease contention on PG checkpoint store -> fenced with CHECKPOINT_LEASE_CONFLICT
    const metaKey = { workspaceId, connectionId: metaConn.connectionId, connectorId: META_ADS_OAUTH_CONNECTOR_ID, resourceScope: 'act_8800202' };
    const heldLease = await cpStoreFresh.claimLease(metaKey, { leaseOwner: 'pg-worker-1', ttlMs: 30_000 });
    expect(heldLease).not.toBeNull();
    await expect(metaSvc2.syncCampaigns(adminCtx, metaConn.connectionId, { limit: 10 })).rejects.toMatchObject({ code: 'CHECKPOINT_LEASE_CONFLICT', status: 409 });
    expect(await cpStoreFresh.releaseLease(metaKey, heldLease!.leaseToken)).toBe(true);

    // B. Google Ads OAuth: Run 1 commits durable PG checkpoint, independent restart sends a bounded GAQL reporting window
    const gaqlQueries: string[] = [];
    const gadsFetcher = async (_url: string, init: { readonly body: string }) => {
      const parsed = JSON.parse(init.body) as { query: string };
      gaqlQueries.push(parsed.query);
      if (parsed.query.endsWith('LIMIT 1')) return { status: 200, ok: true, json: async () => ({ results: [{ campaign: { id: 'g-int', name: 'Search', status: 'ENABLED' } }] }) };
      return {
        status: 200, ok: true,
        json: async () => ({ results: [{ campaign: { id: 'g-int', name: 'Search', status: 'ENABLED' }, segments: { date: '2026-12-07' }, customer: { currencyCode: 'USD', timeZone: 'UTC' }, metrics: { impressions: '300', clicks: '15', costMicros: '900000' } }] }),
      };
    };
    const gadsSvc1 = new GoogleAdsOAuthConnectorService(sourcePort, broker, gadsFetcher, runtime, () => new Date('2026-12-08T02:00:00.000Z'), liveRecorder, new AdsConnectorDestinationBridge(new PgLiveAdsReportingAdapter(db), new PgConnectorCheckpointStore(db)));
    const gadsConn = await gadsSvc1.validateAndConnect(adminCtx, { customerId: '8800202020', developerToken: 'gads_pg_dev_token_012345', accessToken: `ya29_pg_inc_${randomUUID().replace(/-/g, '')}` });
    const gadsRun1 = await gadsSvc1.syncCampaigns(adminCtx, gadsConn.connectionId, { limit: 10 });
    expect(gadsRun1.cursorWatermark).toBe('google-ads:period:2026-12-07');
    expect(gaqlQueries[1]).not.toContain('WHERE segments.date');

    const gadsSvc2 = new GoogleAdsOAuthConnectorService(sourcePort, broker, gadsFetcher, runtime, () => new Date('2026-12-09T02:00:00.000Z'), liveRecorder, new AdsConnectorDestinationBridge(new PgLiveAdsReportingAdapter(db), new PgConnectorCheckpointStore(db)));
    await gadsSvc2.syncCampaigns(adminCtx, gadsConn.connectionId, { limit: 10, lookbackDays: 2 });
    expect(gaqlQueries[2]).toContain("WHERE segments.date BETWEEN '2026-12-05' AND '2026-12-09'");
    expect(await cpStoreFresh.getCheckpoint({ workspaceId, connectionId: gadsConn.connectionId, connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID, resourceScope: '8800202020' })).not.toBeNull();
  });
});
