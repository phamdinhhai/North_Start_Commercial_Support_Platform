import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SystemUserTokenBundle } from '../../ports/connector-credential-bundle';
import { AdsConnectorDestinationBridge } from '../../application/integration/ads-connector-destination.bridge';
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
    partialStore.record = async (input) => {
      callIdx += 1;
      if (callIdx === 2) throw new Error('SIMULATED_PG_TRANSIENT_FAILURE');
      return adsStore2.record(input);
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
});
