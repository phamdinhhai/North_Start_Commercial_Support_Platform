import { describe, expect, it, vi } from 'vitest';
import type { AdsReportingObservation, AdsReportingObservationInput, AdsReportingStore } from '../../ports/ads-reporting';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';

function makeInMemoryAdsStore() {
  const observations: AdsReportingObservation[] = [];
  const deliveries = new Set<string>();
  const store: AdsReportingStore = {
    record: vi.fn(async (input: AdsReportingObservationInput) => {
      const existing = observations.find(
        (o) =>
          o.workspaceId === input.workspaceId &&
          o.connectionId === input.connectionId &&
          o.nativeResourceId === input.nativeResourceId &&
          o.periodStart === input.periodStart &&
          o.periodEnd === input.periodEnd,
      );
      if (existing) return existing;
      const created: AdsReportingObservation = {
        ...input,
        id: `obs-${observations.length + 1}`,
        observedAt: '2026-12-08T10:00:00.000Z',
      };
      observations.push(created);
      return created;
    }),
    recordDelivery: vi.fn(async (_obsId: string, workspaceId: string, nativeDeliveryId: string) => {
      const key = `${workspaceId}:${nativeDeliveryId}`;
      const duplicate = deliveries.has(key);
      deliveries.add(key);
      return { duplicate };
    }),
    revise: vi.fn(async () => ({ revision: 1, conflict: false })),
    list: vi.fn(async () => []),
  };
  return { store, observations, deliveries };
}

describe('AdsConnectorDestinationBridge (§4)', () => {
  it('returns fetch_only and never advances checkpoint when AdsReportingStore is unconfigured', async () => {
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new AdsConnectorDestinationBridge(null, checkpoints);
    const res = await bridge.persistBatch({
      workspaceId: 'ws-1',
      connectionId: '11111111-1111-4111-8111-111111111111',
      connectorId: 'meta-ads-oauth',
      provider: 'meta-ads',
      advertiserScope: 'act_1001',
      credentialVersion: 1,
      executionMode: 'live',
      rows: [{ campaign_id: 'c1', date_start: '2026-12-07', date_stop: '2026-12-07', impressions: '120', spend: '10.5' }],
      accountCurrency: 'VND',
      queryShape: 'meta.insights.daily',
      syncedAt: '2026-12-08T10:00:00.000Z',
    });

    expect(res).toMatchObject({
      recordsFetched: 1,
      recordsPersisted: 0,
      newlyAdmitted: 0,
      syncOutcome: 'fetch_only',
      cursorWatermark: null,
      checkpointAdvanced: false,
      destinationConfigured: false,
      mode: 'unconfigured_destination',
    });
    expect(await bridge.readCheckpointWatermark('ws-1', '11111111-1111-4111-8111-111111111111', 'meta-ads-oauth', 'act_1001')).toBeNull();
  });

  it('never fabricates metrics or dates from campaign discovery metadata (returns acquisition_preview)', async () => {
    const { store, observations } = makeInMemoryAdsStore();
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new AdsConnectorDestinationBridge(store, checkpoints);

    const res = await bridge.persistBatch({
      workspaceId: 'ws-1',
      connectionId: '11111111-1111-4111-8111-111111111112',
      connectorId: 'google-ads-oauth',
      provider: 'google-ads',
      advertiserScope: '1234567890',
      credentialVersion: 1,
      executionMode: 'live',
      rows: [{ campaign: { id: 'cmp-1', name: 'Search Brand', status: 'ENABLED' } }],
      queryShape: 'google_ads.campaign_discovery',
      syncedAt: '2026-12-08T10:00:00.000Z',
    });

    expect(res).toMatchObject({
      recordsFetched: 1,
      reportingRowsDetected: 0,
      recordsPersisted: 0,
      newlyAdmitted: 0,
      syncOutcome: 'acquisition_preview',
      cursorWatermark: null,
      checkpointAdvanced: false,
      mode: 'campaign_discovery_preview',
    });
    expect(observations).toHaveLength(0);
    expect(store.record).not.toHaveBeenCalled();
  });

  it('persists typed reporting observations for Meta, Google Ads (OAuth/MCP/SA), and TikTok, replays idempotently, and advances checkpoint strictly post-persistence', async () => {
    const { store, observations } = makeInMemoryAdsStore();
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new AdsConnectorDestinationBridge(store, checkpoints);

    // 1. Meta System User insights
    const metaFirst = await bridge.persistBatch({
      workspaceId: 'ws-1',
      connectionId: '22222222-2222-4222-8222-222222222201',
      connectorId: 'meta-system-user-token',
      provider: 'meta-ads',
      advertiserScope: 'act_9001',
      credentialVersion: 1,
      executionMode: 'live',
      rows: [
        { campaign_id: 'mc-1', campaign_name: 'Meta Launch', date_start: '2026-12-06', date_stop: '2026-12-06', impressions: '100', clicks: '8', spend: '15.25' },
        { campaign_id: 'mc-2', campaign_name: 'Meta Retarget', date_start: '2026-12-07', date_stop: '2026-12-07', impressions: '250', clicks: '14', spend: '30.00' },
      ],
      accountCurrency: 'VND',
      accountTimezone: 'Asia/Ho_Chi_Minh',
      queryShape: 'meta.insights.daily',
      syncedAt: '2026-12-08T10:00:00.000Z',
    });
    expect(metaFirst).toMatchObject({
      recordsFetched: 2,
      reportingRowsDetected: 2,
      recordsPersisted: 2,
      newlyAdmitted: 2,
      duplicates: 0,
      syncOutcome: 'persisted_new_records',
      cursorWatermark: 'meta-ads:period:2026-12-07',
      checkpointAdvanced: true,
    });
    expect(observations[0]).toMatchObject({
      provider: 'meta-ads',
      nativeResourceId: 'act_9001/campaigns/mc-1',
      currency: 'VND',
      periodStart: '2026-12-06',
      periodEnd: '2026-12-06',
      completeness: 'unknown',
      contextDigest: expect.objectContaining({ connectorId: 'meta-system-user-token', attributionState: 'UNKNOWN' }),
    });

    // Replay same Meta batch -> replayed_no_new_records
    const metaReplay = await bridge.persistBatch({
      workspaceId: 'ws-1',
      connectionId: '22222222-2222-4222-8222-222222222201',
      connectorId: 'meta-system-user-token',
      provider: 'meta-ads',
      advertiserScope: 'act_9001',
      credentialVersion: 1,
      executionMode: 'live',
      rows: [
        { campaign_id: 'mc-1', campaign_name: 'Meta Launch', date_start: '2026-12-06', date_stop: '2026-12-06', impressions: '100', clicks: '8', spend: '15.25' },
        { campaign_id: 'mc-2', campaign_name: 'Meta Retarget', date_start: '2026-12-07', date_stop: '2026-12-07', impressions: '250', clicks: '14', spend: '30.00' },
      ],
      accountCurrency: 'VND',
      accountTimezone: 'Asia/Ho_Chi_Minh',
      queryShape: 'meta.insights.daily',
      syncedAt: '2026-12-08T10:05:00.000Z',
    });
    expect(metaReplay).toMatchObject({
      recordsPersisted: 2,
      newlyAdmitted: 0,
      duplicates: 2,
      syncOutcome: 'replayed_no_new_records',
      cursorWatermark: 'meta-ads:period:2026-12-07',
    });

    // 2. Google Ads Service Account reporting row
    const gadsRes = await bridge.persistBatch({
      workspaceId: 'ws-1',
      connectionId: '22222222-2222-4222-8222-222222222202',
      connectorId: 'google-ads-service-account',
      provider: 'google-ads',
      advertiserScope: '1234567890',
      credentialVersion: 2,
      executionMode: 'live',
      rows: [
        {
          campaign: { id: 'gc-1', name: 'Search', status: 'ENABLED' },
          segments: { date: '2026-12-07' },
          customer: { currencyCode: 'USD', timeZone: 'America/Los_Angeles' },
          metrics: { impressions: '500', clicks: '25', costMicros: '1500000' },
        },
      ],
      queryShape: 'google_ads.campaign_daily',
      syncedAt: '2026-12-08T10:00:00.000Z',
    });
    expect(gadsRes).toMatchObject({
      recordsPersisted: 1,
      newlyAdmitted: 1,
      syncOutcome: 'persisted_new_records',
      cursorWatermark: 'google-ads:period:2026-12-07',
      checkpointAdvanced: true,
    });

    // 3. TikTok Ads reporting row
    const ttRes = await bridge.persistBatch({
      workspaceId: 'ws-1',
      connectionId: '22222222-2222-4222-8222-222222222203',
      connectorId: 'tiktok-ads-oauth',
      provider: 'tiktok-ads',
      advertiserScope: '70000001',
      credentialVersion: 1,
      executionMode: 'live',
      rows: [
        {
          dimensions: { campaign_id: 'tc-1', stat_time_day: '2026-12-07 00:00:00' },
          metrics: { impressions: '800', clicks: '32', spend: '44.50' },
          currency: 'VND',
        },
      ],
      queryShape: 'tiktok.campaign_daily',
      syncedAt: '2026-12-08T10:00:00.000Z',
    });
    expect(ttRes).toMatchObject({
      recordsPersisted: 1,
      newlyAdmitted: 1,
      syncOutcome: 'persisted_new_records',
      cursorWatermark: 'tiktok-ads:period:2026-12-07',
      checkpointAdvanced: true,
    });
  });

  it('does not advance checkpoint when persistence partially fails or hits credential fence conflict', async () => {
    const { store } = makeInMemoryAdsStore();
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new AdsConnectorDestinationBridge(store, checkpoints);

    let callCount = 0;
    (store.record as ReturnType<typeof vi.fn>).mockImplementation(async (input: AdsReportingObservationInput) => {
      callCount += 1;
      if (callCount === 2) throw new Error('DB_WRITE_FAILED');
      return { ...input, id: 'obs-ok', observedAt: '2026-12-08T10:00:00.000Z' };
    });

    const partial = await bridge.persistBatch({
      workspaceId: 'ws-1',
      connectionId: '22222222-2222-4222-8222-222222222204',
      connectorId: 'google-ads-mcp',
      provider: 'google-ads',
      advertiserScope: '1234567890',
      credentialVersion: 1,
      executionMode: 'live',
      rows: [
        { campaign: { id: 'g1' }, segments: { date: '2026-12-06' }, customer: { currencyCode: 'USD' }, metrics: { clicks: '3' } },
        { campaign: { id: 'g2' }, segments: { date: '2026-12-07' }, customer: { currencyCode: 'USD' }, metrics: { clicks: '4' } },
      ],
      queryShape: 'google_ads.mcp.daily',
      syncedAt: '2026-12-08T10:00:00.000Z',
    });

    expect(partial).toMatchObject({
      recordsPersisted: 1,
      newlyAdmitted: 1,
      failedRecords: 1,
      syncOutcome: 'partial_persistence',
      cursorWatermark: null,
      checkpointAdvanced: false,
    });
    expect(await bridge.readCheckpointWatermark('ws-1', '22222222-2222-4222-8222-222222222204', 'google-ads-mcp', '1234567890')).toBeNull();

    (store.record as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('CREDENTIAL_FENCE_CONFLICT'));
    const reauth = await bridge.persistBatch({
      workspaceId: 'ws-1',
      connectionId: '22222222-2222-4222-8222-222222222205',
      connectorId: 'meta-ads-oauth',
      provider: 'meta-ads',
      advertiserScope: 'act_2002',
      credentialVersion: 1,
      executionMode: 'live',
      rows: [{ campaign_id: 'm1', date_start: '2026-12-07', date_stop: '2026-12-07', clicks: '2', currency: 'USD' }],
      queryShape: 'meta.insights.daily',
      syncedAt: '2026-12-08T10:00:00.000Z',
    });
    expect(reauth.syncOutcome).toBe('reauthorization_required');
    expect(reauth.checkpointAdvanced).toBe(false);
  });

  it('revises metrics on late updates, keeps campaign renames deduplicated in stable dimensions, and records currency/attribution context conflicts (§5)', async () => {
    const observations: AdsReportingObservation[] = [];
    const deliveries = new Set<string>();
    const revisions: Array<{ observationId: string; metrics: Record<string, unknown>; contextDigest: Record<string, unknown> }> = [];
    const conflicts: Array<{ observationId: string; expected: Record<string, unknown>; actual: Record<string, unknown> }> = [];

    const store: AdsReportingStore = {
      record: vi.fn(async (input) => {
        const existing = observations.find(
          (o) =>
            o.workspaceId === input.workspaceId &&
            o.connectionId === input.connectionId &&
            o.nativeResourceId === input.nativeResourceId &&
            o.periodStart === input.periodStart &&
            o.periodEnd === input.periodEnd &&
            JSON.stringify(o.dimensions) === JSON.stringify(input.dimensions),
        );
        if (existing) {
          const latestRev = [...revisions].reverse().find((r) => r.observationId === existing.id);
          return latestRev ? { ...existing, metrics: latestRev.metrics } : existing;
        }
        const created: AdsReportingObservation = { ...input, id: `obs-${observations.length + 1}`, observedAt: '2026-12-08T10:00:00.000Z' };
        observations.push(created);
        return created;
      }),
      recordDelivery: vi.fn(async (_obsId, workspaceId, nativeDeliveryId) => {
        const key = `${workspaceId}:${nativeDeliveryId}`;
        const duplicate = deliveries.has(key);
        deliveries.add(key);
        return { duplicate };
      }),
      revise: vi.fn(async (observationId, metrics, contextDigest) => {
        const base = observations.find((o) => o.id === observationId)!;
        const latestRev = [...revisions].reverse().find((r) => r.observationId === observationId);
        const currentMetrics = latestRev ? latestRev.metrics : base.metrics;
        const conflict = JSON.stringify(base.contextDigest) !== JSON.stringify(contextDigest);
        if (conflict) conflicts.push({ observationId, expected: base.contextDigest, actual: contextDigest });
        if (JSON.stringify(currentMetrics) === JSON.stringify(metrics)) {
          return { revision: revisions.filter((r) => r.observationId === observationId).length, conflict };
        }
        revisions.push({ observationId, metrics, contextDigest });
        return { revision: revisions.filter((r) => r.observationId === observationId).length, conflict };
      }),
      list: vi.fn(async () => []),
    };

    const bridge = new AdsConnectorDestinationBridge(store, new InMemoryConnectorCheckpointStore());
    const baseBatch = {
      workspaceId: 'ws-rev',
      connectionId: '33333333-3333-4333-8333-333333333301',
      connectorId: 'meta-ads-oauth' as const,
      provider: 'meta-ads' as const,
      advertiserScope: 'act_7001',
      credentialVersion: 1,
      executionMode: 'live' as const,
      queryShape: 'meta_ads.oauth.insights.daily',
      syncedAt: '2026-12-08T10:00:00.000Z',
    };

    // 1. Initial observation
    const first = await bridge.persistBatch({
      ...baseBatch,
      rows: [{ campaign_id: 'c-rev', campaign_name: 'Launch Original', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '100', clicks: '5', spend: '10.00' }],
    });
    expect(first).toMatchObject({ newlyAdmitted: 1, duplicates: 0, revisedObservations: 0, contextConflicts: 0 });
    expect(observations).toHaveLength(1);
    expect(observations[0]!.dimensions).toEqual({ entityLevel: 'campaign', nativeResourceId: 'act_7001/campaigns/c-rev' });

    // 2. Campaign rename only -> NO duplicate observation row, NO spurious revision or conflict
    const renamed = await bridge.persistBatch({
      ...baseBatch,
      rows: [{ campaign_id: 'c-rev', campaign_name: 'Launch Renamed Winner', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '100', clicks: '5', spend: '10.00' }],
    });
    expect(observations).toHaveLength(1);
    expect(renamed).toMatchObject({ revisedObservations: 0, contextConflicts: 0 });

    // 3. Late conversion / spend update -> store.revise() called, revisedObservations=1
    const revised = await bridge.persistBatch({
      ...baseBatch,
      rows: [{ campaign_id: 'c-rev', campaign_name: 'Launch Renamed Winner', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '120', clicks: '7', spend: '14.50' }],
    });
    expect(observations).toHaveLength(1);
    expect(revised).toMatchObject({ revisedObservations: 1, contextConflicts: 0 });
    expect(revisions).toHaveLength(1);
    expect(revisions[0]!.metrics).toMatchObject({ spend: 14.5, impressions: 120, clicks: 7 });

    // 4. Currency context drift -> contextConflicts=1
    const conflicted = await bridge.persistBatch({
      ...baseBatch,
      rows: [{ campaign_id: 'c-rev', campaign_name: 'Launch Renamed Winner', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'EUR', impressions: '120', clicks: '7', spend: '14.50' }],
    });
    expect(observations).toHaveLength(1);
    expect(conflicted).toMatchObject({ contextConflicts: 1 });
    expect(conflicts).toHaveLength(1);
  });

  it('classifies malformed reporting rows separately from campaign discovery metadata and NEVER advances checkpoint when invalidReportingRows/quarantinedRows > 0 (§8)', async () => {
    const { store, observations } = makeInMemoryAdsStore();
    const checkpoints = new InMemoryConnectorCheckpointStore();
    const bridge = new AdsConnectorDestinationBridge(store, checkpoints);
    const connId = '44444444-4444-4444-8444-444444444401';

    // Mixed batch: 1 valid row + 4 malformed reporting rows (missing ID, bad date, bad currency, negative/NaN metrics)
    const mixed = await bridge.persistBatch({
      workspaceId: 'ws-q',
      connectionId: connId,
      connectorId: 'meta-ads-oauth',
      provider: 'meta-ads',
      advertiserScope: 'act_5555',
      credentialVersion: 1,
      executionMode: 'live',
      rows: [
        { campaign_id: 'mc-ok', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '500', clicks: '12', spend: '9.50' },
        { date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '100', spend: '5.00' }, // missing campaign_id
        { campaign_id: 'mc-bad-date', date_start: '2026-13-99', date_stop: '2026-12-07', account_currency: 'USD', impressions: '100' }, // invalid date
        { campaign_id: 'mc-bad-cur', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'DOLLAR', impressions: '100' }, // non-ISO currency
        { campaign_id: 'mc-neg', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '100', spend: '-4.25' }, // negative metric
        { campaign_id: 'mc-nan', date_start: '2026-12-07', date_stop: '2026-12-07', account_currency: 'USD', impressions: '100', clicks: 'NaN' }, // NaN metric
      ],
      queryShape: 'meta_ads.oauth.insights.daily',
      syncedAt: '2026-12-08T10:00:00.000Z',
    });

    expect(mixed).toMatchObject({
      recordsFetched: 6,
      validReportingRows: 1,
      reportingRowsDetected: 1,
      invalidReportingRows: 5,
      quarantinedRows: 5,
      recordsPersisted: 1,
      newlyAdmitted: 1,
      failedRecords: 0,
      syncOutcome: 'partial_persistence',
      cursorWatermark: null,
      checkpointAdvanced: false,
      mode: 'reporting_observations',
    });
    expect(observations).toHaveLength(1);
    expect(await bridge.readCheckpointWatermark('ws-q', connId, 'meta-ads-oauth', 'act_5555')).toBeNull();

    // All-malformed Google Ads reporting batch -> NOT classified as campaign_discovery_preview, checkpoint NOT advanced
    const allBad = await bridge.persistBatch({
      workspaceId: 'ws-q',
      connectionId: '44444444-4444-4444-8444-444444444402',
      connectorId: 'google-ads-oauth',
      provider: 'google-ads',
      advertiserScope: '1234567890',
      credentialVersion: 1,
      executionMode: 'live',
      rows: [
        { campaign: { id: 'g-bad' }, segments: { date: '2026-12-07' }, customer: { currencyCode: 'USD' }, metrics: { clicks: '-1' } },
      ],
      queryShape: 'google_ads.oauth.campaign_search',
      syncedAt: '2026-12-08T10:05:00.000Z',
    });
    expect(allBad).toMatchObject({
      recordsFetched: 1,
      validReportingRows: 0,
      invalidReportingRows: 1,
      quarantinedRows: 1,
      recordsPersisted: 0,
      syncOutcome: 'retryable_failure',
      checkpointAdvanced: false,
      mode: 'reporting_observations',
    });
  });
});
