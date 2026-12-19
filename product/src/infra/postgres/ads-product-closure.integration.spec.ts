import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdsReportingController } from '../../api/ads-reporting.controller';
import { PgAdsReportingStore } from './pg-ads-reporting.store';
import { PgLiveAdsReportingAdapter } from '../integration/pg-live-ads-reporting.adapter';
import { queryRevenueIntelligence } from '../revenue/pg-revenue-continuity.intelligence';
import { Migrator, loadMigrations } from './migrator';
import { PostgresService } from './postgres.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('Track 1 — Migration 096 & 2,100+ Observation Server-Side Ads Closure (PostgreSQL 16)', () => {
  const ws = `ads-closure-${randomUUID()}`;
  let db: PostgresService;
  let store: PgAdsReportingStore;
  let controller: AdsReportingController;

  const metaLiveVndConn = randomUUID();
  const metaLiveUsdConn = randomUUID();
  const tiktokLiveVndConn = randomUUID();
  const googleLiveUsdConn = randomUUID();
  const metaSynVndConn = randomUUID();

  // Exact ground-truth accumulators for the 70 live campaigns across 30 days (2,100 base observations)
  let expectedMetaVndSpend = 0;
  let expectedMetaVndImp = 0;
  let expectedMetaVndClicks = 0;
  let expectedMetaVndLeads = 0;
  let expectedMetaUsdSpend = 0;
  let expectedTikTokVndSpend = 0;
  let expectedGoogleUsdSpend = 0;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1, $2)', [ws, 'Ads Closure 2100 Test']);
    await db.query(
      `INSERT INTO source_connection(id, workspace_id, provider, route, page_id, status) VALUES
        ($1::uuid, $6, 'meta-ads', 'meta-ads-live', 'act_live_vnd', 'active'),
        ($2::uuid, $6, 'meta-ads', 'meta-ads-live', 'act_live_usd', 'active'),
        ($3::uuid, $6, 'tiktok-ads', 'tiktok-ads-live', '77009999', 'active'),
        ($4::uuid, $6, 'google-ads', 'google-ads-live', '999111222', 'active'),
        ($5::uuid, $6, 'meta-ads', 'meta-ads-synthetic', 'act_syn_vnd', 'active')`,
      [metaLiveVndConn, metaLiveUsdConn, tiktokLiveVndConn, googleLiveUsdConn, metaSynVndConn, ws],
    );

    store = new PgAdsReportingStore(db);
    controller = new AdsReportingController(
      { resolve: () => ({ workspaceId: ws, userId: 'u-1', role: 'admin', isDemo: false }) },
      store,
    );

    // Build 70 live campaigns x 30 days = 2,100 campaign daily observations:
    // - 30 Meta VND campaigns (act_live_vnd)
    // - 15 Meta USD campaigns (act_live_usd)
    // - 15 TikTok VND campaigns (77009999)
    // - 10 Google USD campaigns (999111222, units = 'cost_micros')
    const metaEntries: Parameters<PgAdsReportingStore['upsertEntityMetadata']>[0][number][] = [];
    const insertRows: Array<unknown[]> = [];

    const dayIso = (d: number) => `2026-11-${String(d).padStart(2, '0')}`;
    for (let c = 1; c <= 70; c += 1) {
      const isMetaVnd = c <= 30;
      const isMetaUsd = c > 30 && c <= 45;
      const isTikTok = c > 45 && c <= 60;
      const provider = isMetaVnd || isMetaUsd ? 'meta-ads' : isTikTok ? 'tiktok-ads' : 'google-ads';
      const conn = isMetaVnd ? metaLiveVndConn : isMetaUsd ? metaLiveUsdConn : isTikTok ? tiktokLiveVndConn : googleLiveUsdConn;
      const scope = isMetaVnd ? 'act_live_vnd' : isMetaUsd ? 'act_live_usd' : isTikTok ? '77009999' : '999111222';
      const currency = isMetaVnd || isTikTok ? 'VND' : 'USD';
      const units = provider === 'google-ads' ? 'cost_micros' : `${provider}-standard`;
      const queryShape = `${provider}.daily.v1`;
      const entityId = `cmp_${c}`;
      const nativeRes = provider === 'meta-ads'
        ? `${scope}/campaigns/${entityId}`
        : provider === 'tiktok-ads'
          ? `advertisers/${scope}/campaigns/${entityId}`
          : `customers/${scope}/campaigns/${entityId}`;

      // Populate metadata for 65 campaigns; leave 5 intentionally unresolved (c = 26..30)
      if (c <= 25 || c > 30) {
        metaEntries.push({
          workspaceId: ws, provider, advertiserScope: scope, entityLevel: 'campaign', entityId,
          nativeResourceId: nativeRes, campaignId: entityId,
          entityName: `Resolved Campaign #${c} (${provider})`,
          status: 'ACTIVE', objective: 'OUTCOME_LEADS', currency, accountTimezone: 'Asia/Ho_Chi_Minh',
        });
      }

      for (let d = 1; d <= 30; d += 1) {
        const day = dayIso(d);
        const spendVal = isMetaVnd ? 10000 + c * 100 : isMetaUsd ? 10 + c : isTikTok ? 5000 + c * 50 : 2 + c * 0.5;
        const impVal = 1000 + c * 10 + d;
        const clkVal = 20 + (c % 10);
        const leadsVal = c % 5 === 0 ? 0 : 2; // some campaigns have 0 leads to verify cpl === null
        const convVal = 1;
        const convAmt = spendVal * 2;
        const missingSpend = c === 1 && d <= 5; // 5 rows missing spend in Meta VND bucket

        const metrics = provider === 'google-ads'
          ? { impressions: impVal, clicks: clkVal, cost_micros: Math.round(spendVal * 1_000_000), leads: leadsVal, conversions: convVal, conversions_value: convAmt, reach: 500, frequency: 2 }
          : { impressions: impVal, clicks: clkVal, ...(missingSpend ? {} : { spend: spendVal }), leads: leadsVal, conversions: convVal, conversion_value: convAmt, reach: 500, frequency: 2 };

        if (isMetaVnd) {
          if (!missingSpend) expectedMetaVndSpend += spendVal;
          expectedMetaVndImp += impVal;
          expectedMetaVndClicks += clkVal;
          expectedMetaVndLeads += leadsVal;
        } else if (isMetaUsd) {
          expectedMetaUsdSpend += spendVal;
        } else if (isTikTok) {
          expectedTikTokVndSpend += spendVal;
        } else {
          expectedGoogleUsdSpend += spendVal;
        }

        insertRows.push([
          randomUUID(), ws, conn, provider, 1, nativeRes, scope, day, day,
          'Asia/Ho_Chi_Minh', currency, units, queryShape,
          JSON.stringify({ entityLevel: 'campaign', nativeResourceId: nativeRes }),
          JSON.stringify(metrics),
          JSON.stringify({ executionMode: 'live' }),
          'complete', 'live', '2026-12-01T00:00:00Z',
        ]);
      }
    }

    // Add 20 duplicate-period observations for Meta VND cmp_2 (days 1..20) with OLDER observed_at and bogus spend=999999
    // (different query_shape so unique constraint allows both rows; dedup MUST pick the newer observed_at!)
    for (let d = 1; d <= 20; d += 1) {
      const day = dayIso(d);
      insertRows.push([
        randomUUID(), ws, metaLiveVndConn, 'meta-ads', 1, 'act_live_vnd/campaigns/cmp_2', 'act_live_vnd', day, day,
        'Asia/Ho_Chi_Minh', 'VND', 'meta-ads-standard', 'meta-ads.legacy.v0',
        JSON.stringify({ entityLevel: 'campaign', nativeResourceId: 'act_live_vnd/campaigns/cmp_2' }),
        JSON.stringify({ impressions: 999999, clicks: 99999, spend: 999999, leads: 999 }),
        JSON.stringify({ executionMode: 'live' }),
        'complete', 'live', '2026-11-30T00:00:00Z',
      ]);
    }

    // Add 100 ad_set-level observations (MUST NOT double-count into campaign queries or Revenue Intelligence!)
    for (let a = 1; a <= 100; a += 1) {
      const day = dayIso(((a - 1) % 30) + 1);
      const res = `act_live_vnd/adsets/as_${a}`;
      insertRows.push([
        randomUUID(), ws, metaLiveVndConn, 'meta-ads', 1, res, 'act_live_vnd', day, day,
        'Asia/Ho_Chi_Minh', 'VND', 'meta-ads-standard', 'meta-ads.adset.v1',
        JSON.stringify({ entityLevel: 'ad_set', parentEntityId: 'cmp_1', nativeResourceId: res, adSetName: `AdSet ${a}` }),
        JSON.stringify({ impressions: 500, clicks: 10, spend: 50000, reach: 300, frequency: 1.5 }),
        JSON.stringify({ executionMode: 'live' }),
        'complete', 'live', '2026-12-01T00:00:00Z',
      ]);
    }

    // Add 10 synthetic campaign observations (MUST NOT leak into dataOrigin='live' or Revenue Intelligence!)
    for (let s = 1; s <= 10; s += 1) {
      const day = dayIso(s);
      const res = `act_syn_vnd/campaigns/syn_${s}`;
      insertRows.push([
        randomUUID(), ws, metaSynVndConn, 'meta-ads', 1, res, 'act_syn_vnd', day, day,
        'Asia/Ho_Chi_Minh', 'VND', 'meta-ads-standard', 'meta-ads.daily.v1',
        JSON.stringify({ entityLevel: 'campaign', nativeResourceId: res, campaignName: `Synthetic Seed ${s}` }),
        JSON.stringify({ impressions: 80000, clicks: 2000, spend: 4500000, reach: 40000, frequency: 2.0 }),
        JSON.stringify({ executionMode: 'synthetic' }),
        'complete', 'synthetic', '2026-12-01T00:00:00Z',
      ]);
    }

    // Add 1 single-day live campaign to verify reach & frequency ARE preserved when dayCount === 1
    const singleDayRes = 'act_live_vnd/campaigns/cmp_single_day';
    insertRows.push([
      randomUUID(), ws, metaLiveVndConn, 'meta-ads', 1, singleDayRes, 'act_live_vnd', '2026-12-18', '2026-12-18',
      'Asia/Ho_Chi_Minh', 'VND', 'meta-ads-standard', 'meta-ads.daily.v1',
      JSON.stringify({ entityLevel: 'campaign', nativeResourceId: singleDayRes }),
      JSON.stringify({ impressions: 400, clicks: 8, spend: 20000, leads: 1, conversion_value: 80000, reach: 320, frequency: 1.25 }),
      JSON.stringify({ executionMode: 'live' }),
      'complete', 'live', '2026-12-18T12:00:00Z',
    ]);
    expectedMetaVndSpend += 20000;
    expectedMetaVndImp += 400;
    expectedMetaVndClicks += 8;
    expectedMetaVndLeads += 1;
    metaEntries.push({
      workspaceId: ws, provider: 'meta-ads', advertiserScope: 'act_live_vnd', entityLevel: 'campaign',
      entityId: 'cmp_single_day', nativeResourceId: singleDayRes, campaignId: 'cmp_single_day',
      entityName: 'Single Day Campaign', status: 'ACTIVE', currency: 'VND', accountTimezone: 'Asia/Ho_Chi_Minh',
    });

    // Batch insert all 2,231 observations in chunks of 200
    for (let i = 0; i < insertRows.length; i += 200) {
      const slice = insertRows.slice(i, i + 200);
      const placeholders = slice.map((_, idx) => {
        const b = idx * 19;
        return `($${b+1}::uuid,$${b+2},$${b+3}::uuid,$${b+4},'acquisition-reporting',$${b+5},$${b+6},$${b+7},$${b+8}::date,$${b+9}::date,$${b+10},$${b+11},$${b+12},$${b+13},$${b+14}::jsonb,$${b+15}::jsonb,$${b+16}::jsonb,$${b+17},$${b+18},$${b+19}::timestamptz)`;
      }).join(',');
      await db.query(
        `INSERT INTO ads_reporting_observation (
          id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,
          period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness,data_origin,observed_at
        ) VALUES ${placeholders}`,
        slice.flat(),
      );
    }

    await store.upsertEntityMetadata(metaEntries);
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('GET /v1/ads/reporting/entities totals === KPI summarize totals across 2,100+ rows with zero double-counting, resolved names, and non-additive reach/frequency guards', async () => {
    const page1 = await controller.listEntities({}, { dataOrigin: 'live', entityLevel: 'campaign', limit: '50', offset: '0' });
    const page2 = await controller.listEntities({}, { dataOrigin: 'live', entityLevel: 'campaign', limit: '50', offset: '50' });
    expect(page1.totalEntities).toBe(71); // 70 30-day campaigns + 1 single-day campaign
    expect(page1.totalObservations).toBe(2121); // 2,100 + 20 older duplicates + 1 single-day
    expect(page1.nextOffset).toBe(50);
    expect(page2.nextOffset).toBeNull();
    expect(page1.attribution).toBe('UNKNOWN');
    expect(page1.revenue).toBe('UNKNOWN');

    const allEntities = [...page1.items, ...page2.items];
    expect(allEntities).toHaveLength(71);
    expect(allEntities.every(e => e.entityLevel === 'campaign')).toBe(true);
    expect(allEntities.every(e => e.dataOrigin === 'live')).toBe(true);

    // Resolved vs unresolved names (66 resolved, 5 unresolved — NEVER fabricated!)
    const unresolved = allEntities.filter(e => e.metadataStatus === 'unresolved');
    expect(unresolved).toHaveLength(5);
    expect(unresolved.every(e => e.displayName === null)).toBe(true);
    const resolved = allEntities.filter(e => e.metadataStatus === 'resolved');
    expect(resolved).toHaveLength(66);

    // Entity totals MUST EXACTLY equal ground truth AND KPI summarize() totals
    const sumBy = (pred: (e: typeof allEntities[number]) => boolean, key: 'spend' | 'impressions' | 'clicks' | 'leads') =>
      allEntities.filter(pred).reduce((acc, e) => acc + (e[key] ?? 0), 0);

    expect(sumBy(e => e.provider === 'meta-ads' && e.currency === 'VND', 'spend')).toBeCloseTo(expectedMetaVndSpend, 2);
    expect(sumBy(e => e.provider === 'meta-ads' && e.currency === 'VND', 'impressions')).toBe(expectedMetaVndImp);
    expect(sumBy(e => e.provider === 'meta-ads' && e.currency === 'VND', 'clicks')).toBe(expectedMetaVndClicks);
    expect(sumBy(e => e.provider === 'meta-ads' && e.currency === 'VND', 'leads')).toBe(expectedMetaVndLeads);
    expect(sumBy(e => e.provider === 'meta-ads' && e.currency === 'USD', 'spend')).toBeCloseTo(expectedMetaUsdSpend, 2);
    expect(sumBy(e => e.provider === 'tiktok-ads' && e.currency === 'VND', 'spend')).toBeCloseTo(expectedTikTokVndSpend, 2);
    expect(sumBy(e => e.provider === 'google-ads' && e.currency === 'USD', 'spend')).toBeCloseTo(expectedGoogleUsdSpend, 2);

    const summary = await store.summarize(ws, { dataOrigin: 'live', entityLevel: 'campaign' });
    const metaVndBucket = summary.buckets.find(b => b.provider === 'meta-ads' && b.currency === 'VND' && b.queryShape === 'meta-ads.daily.v1');
    const googleUsdBucket = summary.buckets.find(b => b.provider === 'google-ads' && b.currency === 'USD');
    expect(metaVndBucket?.spend).toBe(expectedMetaVndSpend);
    expect(metaVndBucket?.impressions).toBe(expectedMetaVndImp);
    expect(metaVndBucket?.missingSpendRows).toBe(5);
    expect(googleUsdBucket?.spend).toBeCloseTo(expectedGoogleUsdSpend, 2);
    const totalDupResolved = summary.buckets.reduce((s, b) => s + (b.duplicatePeriodsResolved ?? 0), 0);
    expect(totalDupResolved).toBe(20);

    // Multi-day entities MUST null out reach/frequency and list nonAdditiveMetricsSkipped
    const multiDay = allEntities.find(e => e.entityId === 'cmp_2')!;
    expect(multiDay.dayCount).toBe(30);
    expect(multiDay.reach).toBeNull();
    expect(multiDay.frequency).toBeNull();
    expect(multiDay.nonAdditiveMetricsSkipped).toEqual(['reach', 'frequency']);
    expect(multiDay.ctr).toBeCloseTo(multiDay.clicks! / multiDay.impressions!, 6);
    expect(multiDay.cpc).toBeCloseTo(multiDay.spend! / multiDay.clicks!, 6);
    expect(multiDay.cpm).toBeCloseTo((multiDay.spend! / multiDay.impressions!) * 1000, 6);

    // Zero-leads campaign MUST return cpl: null
    const zeroLeads = allEntities.find(e => e.entityId === 'cmp_5')!;
    expect(zeroLeads.leads).toBe(0);
    expect(zeroLeads.cpl).toBeNull();

    // Single-day entity MUST preserve reach & frequency with empty nonAdditiveMetricsSkipped
    const singleDay = allEntities.find(e => e.entityId === 'cmp_single_day')!;
    expect(singleDay.dayCount).toBe(1);
    expect(singleDay.reach).toBe(320);
    expect(singleDay.frequency).toBe(1.25);
    expect(singleDay.nonAdditiveMetricsSkipped).toEqual([]);
    expect(singleDay.roas).toBeCloseTo(4, 6);

    // campaignSearch matches ads_entity_metadata.entity_name even though dimensions has NO campaignName
    const searched = await controller.listEntities({}, { dataOrigin: 'live', campaignSearch: 'Resolved Campaign #12' });
    expect(searched.items).toHaveLength(1);
    expect(searched.items[0].entityId).toBe('cmp_12');

    // ad_set drilldown returns ONLY ad_set rows and never campaign rows
    const adSets = await controller.listEntities({}, { dataOrigin: 'live', entityLevel: 'ad_set', parentEntityId: 'cmp_1', limit: '100' });
    expect(adSets.totalEntities).toBe(100);
    expect(adSets.items.every(e => e.entityLevel === 'ad_set')).toBe(true);

    // Synthetic filter returns ONLY synthetic rows
    const syn = await controller.listEntities({}, { dataOrigin: 'synthetic', entityLevel: 'campaign' });
    expect(syn.totalEntities).toBe(10);
    expect(syn.items.every(e => e.dataOrigin === 'synthetic')).toBe(true);
  });

  it('queryRevenueIntelligence excludes ad_set double-counting and synthetic seed spend when live rows exist', async () => {
    const report = await queryRevenueIntelligence(db, { workspaceId: ws, window: 'all' });
    const metaChannel = report.acquisitionToRevenue.find(r => r.channel === 'meta');
    expect(metaChannel?.adSpendByCurrency.VND).toBe(expectedMetaVndSpend);
    expect(metaChannel?.adSpendByCurrency.USD).toBe(Math.round(expectedMetaUsdSpend * 100));
  });

  it('PgLiveAdsReportingAdapter.admitReportingRow sets data_origin and populates ads_entity_metadata automatically', async () => {
    const adapter = new PgLiveAdsReportingAdapter(db);
    await db.query(
      `INSERT INTO connector_credential
        (workspace_id, connection_id, connector_id, auth_strategy, resource_id, credential_version, state, allowed_capabilities, allowed_execution_modes, rotated_at, ciphertext)
       VALUES ($1, $2::uuid, 'meta-ads-oauth', 'oauth2-bundle', 'act_live_vnd', 1, 'active', ARRAY['read','sync'], ARRAY['live'], now(), repeat('x', 48)::bytea)`,
      [ws, metaLiveVndConn],
    );
    await db.query(
      `INSERT INTO live_ads_provider_binding
        (workspace_id, connection_id, provider, purpose, connector_id, account_scope, credential_version, execution_mode, status)
       VALUES ($1, $2::uuid, 'meta-ads', 'acquisition-reporting', 'meta-ads-oauth', 'act_live_vnd', 1, 'live', 'active')`,
      [ws, metaLiveVndConn],
    );

    const admit = await adapter.admitReportingRow({
      workspaceId: ws, connectionId: metaLiveVndConn, provider: 'meta-ads', credentialVersion: 1,
      nativeResourceId: 'act_live_vnd/campaigns/cmp_admitted', advertiserScope: 'act_live_vnd',
      periodStart: '2026-12-19', periodEnd: '2026-12-19', accountTimezone: 'Asia/Ho_Chi_Minh',
      currency: 'VND', units: 'meta-standard', queryShape: 'meta_ads.oauth.insights.daily',
      dimensions: { entityLevel: 'campaign', nativeResourceId: 'act_live_vnd/campaigns/cmp_admitted' },
      metrics: { spend: 75000, impressions: 1500, clicks: 45 },
      contextDigest: { executionMode: 'live' }, completeness: 'complete', dataOrigin: 'live',
    }, `del-admit-${randomUUID()}`, { campaignName: 'Live Admitted Campaign', campaignStatus: 'ACTIVE', objective: 'OUTCOME_SALES' });
    expect(admit.duplicate).toBe(false);

    const rows = await store.listPage(ws, { provider: 'meta-ads', campaignSearch: 'Live Admitted Campaign', limit: 10 });
    expect(rows.items).toHaveLength(1);
    expect(rows.items[0].dataOrigin).toBe('live');
    expect(rows.items[0].resolvedMetadata?.entityName).toBe('Live Admitted Campaign');
    expect(rows.items[0].resolvedMetadata?.objective).toBe('OUTCOME_SALES');
  });
});
