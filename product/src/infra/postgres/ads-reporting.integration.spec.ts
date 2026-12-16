import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Migrator, loadMigrations } from './migrator';
import { PostgresService } from './postgres.service';
import { PgAdsReportingStore } from './pg-ads-reporting.store';
import type { AdsReportingObservationInput } from '../../ports/ads-reporting';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite('typed Ads reporting PostgreSQL persistence', () => {
  let db: PostgresService;
  let store: PgAdsReportingStore;
  const workspaceId = 'ads-reporting-' + randomUUID();
  const connectionId = randomUUID();
  const base: AdsReportingObservationInput = {
    workspaceId, connectionId, provider: 'google-ads', credentialVersion: 3,
    nativeResourceId: 'customer/123', advertiserScope: 'customer/123',
    periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'Asia/Ho_Chi_Minh',
    currency: 'VND', units: 'micros', queryShape: 'campaign-day-v1',
    dimensions: { campaignId: 'cmp-1' }, metrics: { costMicros: '1200000' },
    contextDigest: { kid: 'test', value: 'ctx-1' }, completeness: 'complete',
  };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$2)', [workspaceId, 'Ads reporting test']);
    await db.query("INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status) VALUES($1,$2,'google-ads','google-ads-reporting','customer/123','active')", [connectionId, workspaceId]);
    await db.query("INSERT INTO ads_provider_binding(workspace_id,connection_id,provider,purpose,advertiser_scope,credential_version) VALUES($1,$2,'google-ads','acquisition-reporting','customer/123',3)", [workspaceId, connectionId]);
    await db.query("INSERT INTO synthetic_provider_credential(workspace_id,connection_id,credential_id,provider,account_id,scopes,version,expires_at,rotated_at,ciphertext) VALUES($1,$2,$3,'google-ads','customer/123',ARRAY['ads.read'],3,'2099-01-01T00:00:00Z',now(),repeat('x',32)::bytea)", [workspaceId, connectionId, randomUUID()]);
    store = new PgAdsReportingStore(db);
  });
  afterAll(async () => { await db?.onModuleDestroy(); });

  it('persists observations and deduplicates exact delivery replay', async () => {
    const observation = await store.record(base);
    expect(observation.id).toBeTruthy();
    await expect(store.recordDelivery(observation.id, workspaceId, 'delivery-1', { receiptId: 'r1' })).resolves.toEqual({ duplicate: false });
    await expect(store.recordDelivery(observation.id, workspaceId, 'delivery-1', { receiptId: 'r1' })).resolves.toEqual({ duplicate: true });
    expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_delivery WHERE observation_id=$1', [observation.id])).rows[0].count).toBe(1);
  });

  it('continues past 100 observations across providers with tied timestamps', async () => {
    const pageWorkspace = `${workspaceId}-paging`;
    const pageConnection = randomUUID();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)', [pageWorkspace]);
    await db.query("INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status) VALUES($1,$2,'google-ads','google-ads-reporting','fixture','active')", [pageConnection, pageWorkspace]);
    await db.query(`INSERT INTO ads_reporting_observation (
      id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,
      period_start,period_end,account_timezone,currency,units,query_shape,context_digest,completeness,observed_at
    ) SELECT gen_random_uuid(),$1,$2,CASE WHEN n<=105 THEN 'tiktok-ads' ELSE 'meta-ads' END,
      'acquisition-reporting',1,n::text,'fixture',CASE WHEN n<=105 THEN date '2026-12-16' ELSE date '2026-12-15' END,
      date '2026-12-16','Asia/Ho_Chi_Minh','VND','units','fixture','{}','unknown','2026-12-16T01:02:03.987654Z'
    FROM generate_series(1,130) n`, [pageWorkspace, pageConnection]);

    const first = await store.listPage(pageWorkspace, { limit: 100 });
    expect(first.items).toHaveLength(100);
    expect(first.items.every(row => row.provider === 'tiktok-ads')).toBe(true);
    expect(first.nextCursor).toBe(first.items[99].id);
    const second = await store.listPage(pageWorkspace, { limit: 100, after: first.nextCursor! });
    expect(second.items).toHaveLength(30);
    expect(second.items.filter(row => row.provider === 'meta-ads')).toHaveLength(25);
    expect(new Set([...first.items, ...second.items].map(row => row.id)).size).toBe(130);
    expect(second.nextCursor).toBeNull();

    const meta = await store.listPage(pageWorkspace, { limit: 100, provider: 'meta-ads' });
    expect(meta.items).toHaveLength(25);
    expect(await store.listPage(workspaceId, { limit: 100, after: first.nextCursor! })).toEqual({ items: [], nextCursor: null });
  });

  it('records append-only revisions and immutable-context conflicts', async () => {
    const observation = await store.record({ ...base, nativeResourceId: 'customer/124' });
    await expect(store.revise(observation.id, { costMicros: '2' }, base.contextDigest)).resolves.toEqual({ revision: 1, conflict: false });
    await expect(store.revise(observation.id, { costMicros: '3' }, { kid: 'test', value: 'ctx-2' })).resolves.toEqual({ revision: 2, conflict: true });
    expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_context_conflict WHERE observation_id=$1', [observation.id])).rows[0].count).toBe(1);
    await expect(db.query('UPDATE ads_reporting_metric_revision SET revision=revision WHERE observation_id=$1', [observation.id])).rejects.toThrow('append-only');
  });

  it('keeps metric revisions minimal across repeated and returning values', async () => {
    const observation = await store.record({ ...base, nativeResourceId: 'customer-revision-lifecycle' });
    await expect(store.revise(observation.id, { costMicros: '1200000' }, base.contextDigest)).resolves.toEqual({ revision: 0, conflict: false });
    await expect(store.revise(observation.id, { costMicros: '2' }, base.contextDigest)).resolves.toEqual({ revision: 1, conflict: false });
    await expect(store.revise(observation.id, { costMicros: '2' }, base.contextDigest)).resolves.toEqual({ revision: 1, conflict: false });
    await expect(store.revise(observation.id, { costMicros: '1200000' }, base.contextDigest)).resolves.toEqual({ revision: 2, conflict: false });
    const projection = await store.list(workspaceId, { provider: 'google-ads' });
    expect(projection.find(item => item.id === observation.id)?.latestMetrics).toEqual({ costMicros: '1200000' });
  });

  it('rejects a changed payload for an existing delivery identity without adding a revision', async () => {
    const observation = await store.record({ ...base, nativeResourceId: 'customer-delivery-conflict' });
    await expect(store.recordDelivery(observation.id, workspaceId, 'delivery-conflict', { payload: 'A' })).resolves.toEqual({ duplicate: false });
    await expect(store.recordDelivery(observation.id, workspaceId, 'delivery-conflict', { payload: 'B' })).rejects.toThrow('DELIVERY_PAYLOAD_CONFLICT');
    expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_metric_revision WHERE observation_id=$1', [observation.id])).rows[0].count).toBe(0);
  });

  it('handles atomic recordWithDelivery A->A, A->B, A->B->B, A->B->A, context conflict, and duplicate delivery conflict', async () => {
    const slice = { ...base, nativeResourceId: 'customer-atomic-lifecycle' };
    const metricsA = { costMicros: '1200000' };
    const metricsB = { costMicros: '2500000' };
    const provenance = { provider: 'google-ads', queryShape: slice.queryShape };

    const first = await store.recordWithDelivery({ ...slice, metrics: metricsA }, 'atomic-del-1', provenance);
    expect(first.metrics).toEqual(metricsA);
    const repeatA = await store.recordWithDelivery({ ...slice, metrics: metricsA }, 'atomic-del-2', provenance);
    expect(repeatA.id).toBe(first.id);
    expect(repeatA.metrics).toEqual(metricsA);
    const toB = await store.recordWithDelivery({ ...slice, metrics: metricsB }, 'atomic-del-3', provenance);
    expect(toB.metrics).toEqual(metricsB);
    const repeatB = await store.recordWithDelivery({ ...slice, metrics: metricsB }, 'atomic-del-4', provenance);
    expect(repeatB.metrics).toEqual(metricsB);
    const backToA = await store.recordWithDelivery({ ...slice, metrics: metricsA }, 'atomic-del-5', provenance);
    expect(backToA.metrics).toEqual(metricsA);

    const projection = await store.list(workspaceId, { provider: 'google-ads' });
    expect(projection.find(item => item.id === first.id)).toMatchObject({ latestMetrics: metricsA, revision: 2 });

    await expect(
      store.recordWithDelivery({ ...slice, metrics: metricsB }, 'atomic-del-3', { provider: 'google-ads', queryShape: 'other' }),
    ).rejects.toThrow('DELIVERY_PAYLOAD_CONFLICT');

    await store.recordWithDelivery(
      { ...slice, metrics: metricsA, contextDigest: { kid: 'test', value: 'ctx-drifted' } },
      'atomic-del-6',
      provenance,
    );
    expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_context_conflict WHERE observation_id=$1', [first.id])).rows[0].count).toBe(1);
    expect((await db.query('SELECT count(*)::int AS count FROM ads_reporting_metric_revision WHERE observation_id=$1', [first.id])).rows[0].count).toBe(2);
  });

  it('rejects superseded or revoked credentials in shared transaction authority', async () => {
    await expect(
      store.recordWithDelivery({ ...base, nativeResourceId: 'customer-stale-version', credentialVersion: 2 }, 'stale-ver-del', {}),
    ).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');
  });

  it('rejects an active connection or credential whose account no longer matches the binding', async () => {
    const replacement = 'customer/foreign';
    await db.query('UPDATE source_connection SET page_id=$3 WHERE workspace_id=$1 AND id=$2', [workspaceId, connectionId, replacement]);
    try {
      await expect(store.record(base)).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');
    } finally {
      await db.query('UPDATE source_connection SET page_id=$3 WHERE workspace_id=$1 AND id=$2', [workspaceId, connectionId, base.advertiserScope]);
    }
    await db.query('UPDATE synthetic_provider_credential SET account_id=$3 WHERE workspace_id=$1 AND connection_id=$2', [workspaceId, connectionId, replacement]);
    try {
      await expect(store.recordWithDelivery(base, 'foreign-credential-delivery')).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');
    } finally {
      await db.query('UPDATE synthetic_provider_credential SET account_id=$3 WHERE workspace_id=$1 AND connection_id=$2', [workspaceId, connectionId, base.advertiserScope]);
    }
    const delivery = await db.query('SELECT id FROM ads_reporting_delivery WHERE workspace_id=$1 AND native_delivery_id=$2', [workspaceId, 'foreign-credential-delivery']);
    expect(delivery.rowCount).toBe(0);
  });

  it('enforces scope, provider and period constraints', async () => {
    await expect(store.record({ ...base, nativeResourceId: 'customer/125', periodEnd: '2026-11-30' })).rejects.toThrow();
    await expect(store.record({ ...base, nativeResourceId: 'customer/126', provider: 'facebook-ads' as never })).rejects.toThrow();
    await expect(store.recordDelivery(randomUUID(), workspaceId, 'orphan-delivery')).rejects.toThrow('OBSERVATION_NOT_FOUND');
    await expect(db.query('UPDATE ads_reporting_observation SET currency=currency WHERE workspace_id=$1', [workspaceId])).rejects.toThrow('append-only');
  });
});
