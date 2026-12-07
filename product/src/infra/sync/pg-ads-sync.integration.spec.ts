import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runGoogleAdsRecurringSync } from '../../application/ads/google-ads-recurring-sync';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { createPgGoogleAdsCheckpointStore } from './pg-google-ads-checkpoint';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('Google Ads recurring PostgreSQL checkpoint', () => {
  let db: PostgresService;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL, max: 4 });
    await new Migrator(db, loadMigrations()).up();
  });
  afterAll(async () => db?.onModuleDestroy());

  async function fixture() {
    const workspaceId = 'ads-sync-' + randomUUID();
    const advertiserScope = '1234567890';
    const credentialId = randomUUID();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [workspaceId]);
    const admin = await new PgMembershipStore(db).grant({
      workspaceId, issuer: 'https://issuer.example', subject: workspaceId, baseRole: 'admin',
    });
    const { id: connectionId } = await new PgSourceIntegrationStore(db).createConnection({
      workspaceId, userId: admin.userId, role: 'admin', isDemo: false,
    }, { provider: 'google-ads', route: 'google-ads-reporting', pageId: advertiserScope });

    // Synthetic initial authority for a persistence-boundary test; provider dispatch
    // is covered by the existing managed Google HTTP and browser acceptance.
    await db.withTransaction(async tx => {
      await tx.query(`INSERT INTO synthetic_provider_credential
        (workspace_id,connection_id,credential_id,provider,account_id,scopes,version,expires_at,rotated_at,ciphertext)
        VALUES($1,$2,$3,'google-ads',$4,ARRAY['ads.reporting.read'],1,now()+interval '1 hour',now(),$5)`,
      [workspaceId, connectionId, credentialId, advertiserScope, Buffer.alloc(32)]);
      await tx.query(`INSERT INTO ads_provider_binding
        (workspace_id,connection_id,provider,purpose,advertiser_scope,credential_version)
        VALUES($1,$2,'google-ads','acquisition-reporting',$3,1)`, [workspaceId, connectionId, advertiserScope]);
    });
    const scope = {
      workspaceId, connectionId, advertiserScope, periodStart: '2026-12-01', periodEnd: '2026-12-01',
      accountTimezone: 'UTC', queryShape: 'campaign.metrics.v25',
    };
    const makeStore = () => createPgGoogleAdsCheckpointStore(db, admin.userId, scope);
    const stream = await makeStore().createStream(workspaceId, connectionId);
    const target = { ...scope, streamId: stream.id, credentialVersion: 1, credentialId };
    const options = { maxPages: 1, maxItems: 100, requestTimeoutMs: 5000, leaseMs: 10000 };
    const fence = { credentialId, version: 1 };
    const row = (campaignId: string) => ({
      customerId: advertiserScope, campaignId, currencyCode: 'USD', impressions: '9007199254740993',
      clicks: null, costMicros: '0',
    });
    const verifyCounts = async (reports: number, ledger: number) => {
      const result = await db.query(`SELECT
        (SELECT count(*)::int FROM ads_reporting_observation WHERE workspace_id=$1) AS reports,
        (SELECT count(*)::int FROM ads_reporting_delivery WHERE workspace_id=$1) AS deliveries,
        (SELECT count(*)::int FROM sync_page_commit WHERE workspace_id=$1) AS ledger`, [workspaceId]);
      expect(result.rows[0]).toEqual({ reports, deliveries: reports, ledger });
    };
    return { workspaceId, connectionId, stream, makeStore, target, options, fence, row, verifyCounts };
  }

  it('fences simultaneous workers and resumes a persisted cursor from a new store', async () => {
    const f = await fixture();
    const firstStore = f.makeStore();
    expect(f.stream).toMatchObject({ provider: 'google-ads', capability: 'ads-reporting' });
    const claims = await Promise.all(['worker-a', 'worker-b'].map(name =>
      firstStore.claimLease(f.workspaceId, f.stream.id, name, 10000)));
    expect(claims.filter(Boolean)).toHaveLength(1);
    const lease = claims.find(value => value !== null)!;
    await firstStore.releaseLease(f.workspaceId, f.stream.id, lease.token);

    const readPage = vi.fn(async ({ pageToken }: { pageToken?: string }) => ({
      records: [f.row(pageToken ? '2' : '1')], nextCursor: pageToken ? null : 'second',
      completeness: 'UNKNOWN' as const, credentialFence: f.fence,
    }));
    const go = (store = f.makeStore()) => runGoogleAdsRecurringSync(f.target, 'worker', f.options, {
      store, reader: { readPage }, authorizeFetch: async () => {},
    });
    await expect(go(firstStore)).resolves.toMatchObject({ status: 'bounded', cursor: 'second' });
    await f.verifyCounts(1, 1);
    await expect(go()).resolves.toMatchObject({ status: 'complete', cursor: null });
    expect(readPage.mock.calls.map(([request]) => request.pageToken)).toEqual([undefined, 'second']);
    await f.verifyCounts(2, 2);
    expect(await f.makeStore().getStream(f.workspaceId, f.stream.id)).toMatchObject({
      cursorVersion: 2, completed: true, gapStatus: 'UNKNOWN',
    });
  });

  it.each(['revoked', 'superseded'] as const)('rejects a credential %s after acquisition started', async (change) => {
    const f = await fixture();
    const store = f.makeStore();
    const status = await runGoogleAdsRecurringSync(f.target, 'worker', f.options, {
      store, authorizeFetch: async () => {},
      reader: { async readPage() {
        if (change === 'revoked') {
          await db.query(`UPDATE synthetic_provider_credential SET revoked_at=now(),ciphertext=NULL
            WHERE workspace_id=$1 AND connection_id=$2`, [f.workspaceId, f.connectionId]);
        } else {
          await db.withTransaction(async tx => {
            await tx.query('UPDATE synthetic_provider_credential SET version=2 WHERE workspace_id=$1', [f.workspaceId]);
            await tx.query('UPDATE ads_provider_binding SET credential_version=2 WHERE workspace_id=$1', [f.workspaceId]);
          });
        }
        return { records: [f.row('1')], nextCursor: null, completeness: 'UNKNOWN', credentialFence: f.fence };
      } },
    });
    expect(status).toMatchObject({ status: change === 'revoked' ? 'auth-revoked' : 'credential-changed' });
    await f.verifyCounts(0, 0);
    expect(await store.getStream(f.workspaceId, f.stream.id)).toMatchObject({ cursorVersion: 0 });
  });

  it('rolls back earlier reporting writes and the cursor when a later delivery conflicts', async () => {
    const f = await fixture();
    const store = f.makeStore();
    const lease = (await store.claimLease(f.workspaceId, f.stream.id, 'worker', 10000))!;
    const makeRow = (campaignId: string, nativeDeliveryId: string) => ({
      nativeDeliveryId,
      observation: {
        workspaceId: f.workspaceId, connectionId: f.connectionId, provider: 'google-ads' as const,
        credentialVersion: 1, nativeResourceId: `customers/${f.target.advertiserScope}/campaigns/${campaignId}`,
        advertiserScope: f.target.advertiserScope, periodStart: f.target.periodStart, periodEnd: f.target.periodEnd,
        accountTimezone: 'UTC', currency: 'USD', units: 'micros', queryShape: f.target.queryShape,
        dimensions: { campaignId }, metrics: { impressions: '1' }, completeness: 'unknown' as const,
        contextDigest: { credentialId: f.fence.credentialId, credentialVersion: 1 },
      },
    });
    await expect(store.commitPage(f.workspaceId, f.stream.id, lease.token, {
      expectedVersion: 0, expectedCursor: null, nextCursor: 'next', completed: false, pageKey: 'first',
      observations: [makeRow('1', 'same-delivery'), makeRow('2', 'same-delivery')],
    }, false, f.fence)).rejects.toMatchObject({ code: 'SYNC_PAGE_COLLISION' });
    await f.verifyCounts(0, 0);
    expect(await store.getStream(f.workspaceId, f.stream.id)).toMatchObject({ cursorVersion: 0, cursor: null });
  });
});
