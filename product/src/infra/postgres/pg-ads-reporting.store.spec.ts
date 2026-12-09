import { describe, expect, it, vi } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import type { AdsReportingObservationInput } from '../../ports/ads-reporting';
import type { PostgresService, SqlExecutor } from './postgres.service';
import { PgAdsReportingStore } from './pg-ads-reporting.store';

interface AuthorityState {
  connectionActive: boolean; bindingVersion: number; bindingScope: string; bindingProvider: string;
  credentialVersion: number; credentialRevoked: boolean; credentialExpired: boolean;
}
interface ObservationRow {
  id: string; workspace_id: string; connection_id: string; provider: string; purpose: string;
  credential_version: number; native_resource_id: string; advertiser_scope: string; period_start: string;
  period_end: string; account_timezone: string; currency: string; units: string; query_shape: string;
  dimensions: Record<string, unknown>; metrics: Record<string, unknown>; context_digest: Record<string, unknown>;
  completeness: string; observed_at: string;
}
interface DeliveryRow {
  id: string; observation_id: string; workspace_id: string; native_delivery_id: string; provenance: Record<string, unknown>;
}
interface RevisionRow {
  id: string; observation_id: string; revision: number; metrics: Record<string, unknown>; context_digest: Record<string, unknown>;
}
interface ConflictRow {
  id: string; observation_id: string; expected_context: Record<string, unknown>; actual_context: Record<string, unknown>;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function createFakeAdsReportingDb(initialAuthority?: Partial<AuthorityState>) {
  const authority: AuthorityState = {
    connectionActive: true, bindingVersion: 3, bindingScope: '1234567890', bindingProvider: 'google-ads',
    credentialVersion: 3, credentialRevoked: false, credentialExpired: false, ...initialAuthority,
  };
  const observations: ObservationRow[] = [];
  const deliveries: DeliveryRow[] = [];
  const revisions: RevisionRow[] = [];
  const conflicts: ConflictRow[] = [];
  const executedSql: string[] = [];
  let onBeforeDeliveryInsert: (() => void) | undefined;

  const latestRevisionFor = (id: string) =>
    revisions.filter(r => r.observation_id === id).sort((a, b) => b.revision - a.revision)[0];
  const matchObservationKey = (row: ObservationRow, p: unknown[]): boolean =>
    row.workspace_id === p[0] && row.connection_id === p[1] && row.provider === p[2] && row.purpose === 'acquisition-reporting'
    && row.native_resource_id === p[3] && row.period_start === p[4] && row.period_end === p[5] && row.query_shape === p[6]
    && stableJson(row.dimensions) === stableJson(JSON.parse(String(p[7])));
  const makeResult = <T extends QueryResultRow>(rows: unknown[], rowCount = rows.length): QueryResult<T> => ({
    rows: rows as T[], rowCount, command: 'SELECT', oid: 0, fields: [],
  });

  const execute = async <T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> => {
    executedSql.push(sql);
    if (sql.includes('FROM ads_provider_binding b')) {
      const [ws, conn, provider, scope, ver] = params;
      const valid = authority.connectionActive && Boolean(ws) && Boolean(conn) && provider === authority.bindingProvider
        && scope === authority.bindingScope && ver === authority.bindingVersion
        && authority.credentialVersion === authority.bindingVersion && !authority.credentialRevoked && !authority.credentialExpired;
      return makeResult<T>(valid ? [{ credential_version: authority.bindingVersion }] : []);
    }
    if (sql.includes('JOIN ads_reporting_delivery d ON d.observation_id=o.id')) {
      const delivery = deliveries.find(d => d.workspace_id === params[0] && d.native_delivery_id === params[1]);
      const obs = delivery ? observations.find(o => o.id === delivery.observation_id) : undefined;
      if (!delivery || !obs) return makeResult<T>([]);
      const latest = latestRevisionFor(obs.id);
      return makeResult<T>([{
        ...obs, provenance: structuredClone(delivery.provenance),
        latest_metrics: structuredClone(latest?.metrics ?? obs.metrics), revision: latest?.revision ?? 0,
      }]);
    }
    if (sql.includes('INSERT INTO ads_reporting_observation')) {
      const [id, ws, conn, provider, ver, resId, scope, pStart, pEnd, tz, currency, units, shape, dims, metrics, ctx, completeness] = params;
      if (observations.some(r => matchObservationKey(r, [ws, conn, provider, resId, pStart, pEnd, shape, dims]))) return makeResult<T>([], 0);
      const created: ObservationRow = {
        id: String(id), workspace_id: String(ws), connection_id: String(conn), provider: String(provider), purpose: 'acquisition-reporting',
        credential_version: Number(ver), native_resource_id: String(resId), advertiser_scope: String(scope), period_start: String(pStart),
        period_end: String(pEnd), account_timezone: String(tz), currency: String(currency), units: String(units), query_shape: String(shape),
        dimensions: JSON.parse(String(dims)), metrics: JSON.parse(String(metrics)), context_digest: JSON.parse(String(ctx)),
        completeness: String(completeness), observed_at: '2026-12-06T00:00:00.000Z',
      };
      observations.push(created);
      return makeResult<T>([structuredClone(created)], 1);
    }
    if (sql.includes('SELECT * FROM ads_reporting_observation') && sql.includes('native_resource_id=$4')) {
      const found = observations.find(row => matchObservationKey(row, params));
      return makeResult<T>(found ? [structuredClone(found)] : []);
    }
    if (sql.includes('INSERT INTO ads_reporting_delivery')) {
      onBeforeDeliveryInsert?.();
      const [id, obsId, ws, deliveryId, provenanceJson] = params;
      if (!observations.some(o => o.id === obsId && o.workspace_id === ws)) return makeResult<T>([], 0);
      if (deliveries.some(d => d.workspace_id === ws && d.native_delivery_id === deliveryId)) {
        if (!sql.includes('ON CONFLICT')) throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
        return makeResult<T>([], 0);
      }
      deliveries.push({
        id: String(id), observation_id: String(obsId), workspace_id: String(ws),
        native_delivery_id: String(deliveryId), provenance: JSON.parse(String(provenanceJson)),
      });
      return makeResult<T>([], 1);
    }
    if (sql.includes('SELECT observation_id, provenance FROM ads_reporting_delivery')) {
      const dup = deliveries.find(d => d.workspace_id === params[0] && d.native_delivery_id === params[1]);
      return makeResult<T>(dup ? [{ observation_id: dup.observation_id, provenance: structuredClone(dup.provenance) }] : []);
    }
    if (sql.includes('FROM ads_reporting_observation WHERE id=$1 FOR UPDATE')) {
      const obs = observations.find(o => o.id === params[0]);
      if (!obs) return makeResult<T>([]);
      const latest = latestRevisionFor(obs.id);
      return makeResult<T>([{
        context_digest: structuredClone(obs.context_digest), latest_metrics: structuredClone(latest?.metrics ?? obs.metrics),
        revision: latest?.revision ?? 0, conflict: stableJson(obs.context_digest) !== stableJson(JSON.parse(String(params[1]))),
      }]);
    }
    if (sql.includes('COALESCE((SELECT metrics FROM ads_reporting_metric_revision WHERE observation_id=$1')) {
      const latest = latestRevisionFor(String(params[0]));
      return makeResult<T>([{ metrics: structuredClone(latest?.metrics ?? JSON.parse(String(params[1]))), revision: latest?.revision ?? 0 }]);
    }
    if (sql.includes('INSERT INTO ads_reporting_metric_revision')) {
      revisions.push({
        id: String(params[0]), observation_id: String(params[1]), revision: Number(params[2]),
        metrics: JSON.parse(String(params[3])), context_digest: JSON.parse(String(params[4])),
      });
      return makeResult<T>([], 1);
    }
    if (sql.includes('INSERT INTO ads_reporting_context_conflict')) {
      conflicts.push({
        id: String(params[0]), observation_id: String(params[1]),
        expected_context: JSON.parse(String(params[2])), actual_context: JSON.parse(String(params[3])),
      });
      return makeResult<T>([], 1);
    }
    if (sql.includes('FROM ads_reporting_observation o') && sql.includes('LEFT JOIN LATERAL')) {
      let rows = observations.filter(o => o.workspace_id === String(params[0]));
      let idx = 1;
      if (sql.includes('o.provider=$')) { const p = String(params[idx++]); rows = rows.filter(o => o.provider === p); }
      if (sql.includes('o.period_start >=')) { const s = String(params[idx++]); rows = rows.filter(o => o.period_start >= s); }
      if (sql.includes('o.period_end <=')) { const e = String(params[idx++]); rows = rows.filter(o => o.period_end <= e); }
      return makeResult<T>(rows.map(obs => {
        const latest = latestRevisionFor(obs.id);
        return { ...structuredClone(obs), latest_metrics: structuredClone(latest?.metrics ?? obs.metrics), revision: latest?.revision ?? 0 };
      }));
    }
    throw new Error(`Unexpected SQL in fake Ads DB: ${sql}`);
  };

  const tx: SqlExecutor = { query: vi.fn((sql: string, params?: unknown[]) => execute(sql, params)) as unknown as SqlExecutor['query'] };
  const db = {
    query: vi.fn((sql: string, params?: unknown[]) => execute(sql, params)),
    withTransaction: vi.fn(async <T>(fn: (executor: SqlExecutor) => Promise<T>) => {
      const [o, d, r, c] = [structuredClone(observations), structuredClone(deliveries), structuredClone(revisions), structuredClone(conflicts)];
      try { return await fn(tx); } catch (error) {
        observations.splice(0, observations.length, ...o); deliveries.splice(0, deliveries.length, ...d);
        revisions.splice(0, revisions.length, ...r); conflicts.splice(0, conflicts.length, ...c);
        throw error;
      }
    }),
  } as unknown as PostgresService;

  return {
    db, store: new PgAdsReportingStore(db), authority, observations, deliveries, revisions, conflicts, executedSql,
    setOnBeforeDeliveryInsert: (hook?: () => void) => { onBeforeDeliveryInsert = hook; },
  };
}

const WORKSPACE = 'ws-ads-integrity';
const CONNECTION = '11111111-1111-4111-8111-111111111111';
const baseInput = (patch: Partial<AdsReportingObservationInput> = {}): AdsReportingObservationInput => ({
  workspaceId: WORKSPACE, connectionId: CONNECTION, provider: 'google-ads', credentialVersion: 3,
  nativeResourceId: 'customers/1234567890/campaigns/42', advertiserScope: '1234567890',
  periodStart: '2026-12-01', periodEnd: '2026-12-01', accountTimezone: 'Asia/Ho_Chi_Minh',
  currency: 'USD', units: 'micros', queryShape: 'campaign.metrics.v1',
  dimensions: { customerId: '1234567890', campaignId: '42', campaignName: 'Launch Q4' },
  metrics: { impressions: '100', clicks: '5', costMicros: '1200000' },
  contextDigest: { provider: 'google-ads', credentialVersion: 3, periodStart: '2026-12-01', periodEnd: '2026-12-01' },
  completeness: 'unknown', ...patch,
});

describe('PgAdsReportingStore deterministic integrity', () => {
  it('handles effective metric transitions A->A, A->B, A->B->B, and A->B->A in recordWithDelivery and returns latest effective metrics', async () => {
    const fake = createFakeAdsReportingDb();
    const metricsA = { impressions: '100', clicks: '5', costMicros: '1200000' };
    const metricsB = { impressions: '150', clicks: '8', costMicros: '1800000' };
    const provenance = { provider: 'google-ads', queryShape: 'campaign.metrics.v1' };

    const first = await fake.store.recordWithDelivery(baseInput({ metrics: metricsA }), 'del-1', provenance);
    expect(first.metrics).toEqual(metricsA);
    expect(fake.revisions).toHaveLength(0);

    // A -> A (different JSON key order, new delivery)
    const repeatA = await fake.store.recordWithDelivery(
      baseInput({ metrics: { costMicros: '1200000', clicks: '5', impressions: '100' } }), 'del-2', provenance,
    );
    expect(repeatA).toMatchObject({ id: first.id, metrics: metricsA });
    expect(fake.revisions).toHaveLength(0);

    // A -> B
    const toB = await fake.store.recordWithDelivery(baseInput({ metrics: metricsB }), 'del-3', provenance);
    expect(toB.metrics).toEqual(metricsB);
    expect(fake.revisions).toHaveLength(1);
    expect(fake.revisions[0]).toMatchObject({ revision: 1, metrics: metricsB });

    // A -> B -> B and exact replay of del-3
    const repeatB = await fake.store.recordWithDelivery(baseInput({ metrics: metricsB }), 'del-4', provenance);
    expect(repeatB.metrics).toEqual(metricsB);
    const replayB = await fake.store.recordWithDelivery(baseInput({ metrics: metricsB }), 'del-3', provenance);
    expect(replayB.metrics).toEqual(metricsB);
    expect(fake.revisions).toHaveLength(1);

    // A -> B -> A appends revision 2 and returns A
    const backToA = await fake.store.recordWithDelivery(baseInput({ metrics: metricsA }), 'del-5', provenance);
    expect(backToA).toMatchObject({ id: first.id, metrics: metricsA });
    expect(fake.revisions).toHaveLength(2);
    expect(fake.revisions[1]).toMatchObject({ revision: 2, metrics: metricsA });

    const [projected] = await fake.store.list(WORKSPACE, { provider: 'google-ads' });
    expect(projected).toMatchObject({ latestMetrics: metricsA, revision: 2 });
    expect(fake.conflicts).toHaveLength(0);
  });

  it('records ads_reporting_context_conflict on context drift in both recordWithDelivery and revise (with or without metric change)', async () => {
    const fake = createFakeAdsReportingDb();
    const provenance = { provider: 'google-ads', queryShape: 'campaign.metrics.v1' };
    const ctx1 = { provider: 'google-ads', accountTimezone: 'Asia/Ho_Chi_Minh', credentialVersion: 3 };
    const ctx2 = { provider: 'google-ads', accountTimezone: 'UTC', credentialVersion: 3 };

    const first = await fake.store.recordWithDelivery(baseInput({ metrics: { impressions: '10' }, contextDigest: ctx1 }), 'del-ctx-1', provenance);
    const drifted = await fake.store.recordWithDelivery(baseInput({ metrics: { impressions: '20' }, contextDigest: ctx2 }), 'del-ctx-2', provenance);
    expect(drifted.metrics).toEqual({ impressions: '20' });
    expect(fake.revisions).toHaveLength(1);
    expect(fake.conflicts).toHaveLength(1);
    expect(fake.conflicts[0]).toMatchObject({ observation_id: first.id, expected_context: ctx1, actual_context: ctx2 });

    // Unchanged effective metrics + drifted context still records conflict without spurious revision
    const driftedSame = await fake.store.recordWithDelivery(
      baseInput({ metrics: { impressions: '20' }, contextDigest: { ...ctx2, queryShape: 'drifted' } }), 'del-ctx-3', provenance,
    );
    expect(driftedSame.metrics).toEqual({ impressions: '20' });
    expect(fake.revisions).toHaveLength(1);
    expect(fake.conflicts).toHaveLength(2);

    const direct = await fake.store.revise(first.id, { impressions: '20' }, { ...ctx2, currency: 'VND' });
    expect(direct).toEqual({ revision: 1, conflict: true });
    expect(fake.revisions).toHaveLength(1);
    expect(fake.conflicts).toHaveLength(3);
  });

  it('handles duplicate delivery conflicts and concurrent delivery ON CONFLICT race cleanly without raw 23505 or extra revisions', async () => {
    const fake = createFakeAdsReportingDb();
    const provenanceA = { provider: 'google-ads', queryShape: 'campaign.metrics.v1' };
    const provenanceB = { provider: 'google-ads', queryShape: 'campaign.metrics.v2' };
    const obs = await fake.store.recordWithDelivery(baseInput(), 'del-dup-1', provenanceA);

    await expect(fake.store.recordWithDelivery(baseInput({ metrics: { impressions: '999' } }), 'del-dup-1', provenanceB))
      .rejects.toThrow('DELIVERY_PAYLOAD_CONFLICT');
    await expect(fake.store.recordWithDelivery(
      baseInput({ nativeResourceId: 'customers/1234567890/campaigns/99', dimensions: { customerId: '1234567890', campaignId: '99' } }),
      'del-dup-1', provenanceA,
    )).rejects.toThrow('DELIVERY_PAYLOAD_CONFLICT');

    const otherObs = await fake.store.record(
      baseInput({ nativeResourceId: 'customers/1234567890/campaigns/99', dimensions: { customerId: '1234567890', campaignId: '99' } }),
    );
    await expect(fake.store.recordDelivery(otherObs.id, WORKSPACE, 'del-dup-1', provenanceA)).rejects.toThrow('DELIVERY_PAYLOAD_CONFLICT');
    expect(fake.revisions).toHaveLength(0);

    // Concurrent winner inserts same delivery with identical provenance -> idempotent replay
    fake.setOnBeforeDeliveryInsert(() => {
      fake.deliveries.push({ id: 'winner-1', observation_id: obs.id, workspace_id: WORKSPACE, native_delivery_id: 'del-race-1', provenance: provenanceA });
      fake.setOnBeforeDeliveryInsert(undefined);
    });
    const replayedRace = await fake.store.recordWithDelivery(baseInput({ metrics: { impressions: '222' } }), 'del-race-1', provenanceA);
    expect(replayedRace).toMatchObject({ id: obs.id, metrics: obs.metrics });
    expect(fake.revisions).toHaveLength(0);

    // Concurrent winner inserts same delivery with conflicting provenance -> DELIVERY_PAYLOAD_CONFLICT
    fake.setOnBeforeDeliveryInsert(() => {
      fake.deliveries.push({ id: 'winner-2', observation_id: obs.id, workspace_id: WORKSPACE, native_delivery_id: 'del-race-conflict', provenance: provenanceA });
      fake.setOnBeforeDeliveryInsert(undefined);
    });
    await expect(fake.store.recordWithDelivery(baseInput(), 'del-race-conflict', provenanceB)).rejects.toThrow('DELIVERY_PAYLOAD_CONFLICT');
    expect(fake.revisions).toHaveLength(0);
  });

  it('includes purpose=acquisition-reporting in observation lookup SQL and locks authority rows with FOR SHARE', async () => {
    const fake = createFakeAdsReportingDb();
    await fake.store.recordWithDelivery(baseInput(), 'del-sql-1', { provider: 'google-ads' });
    await fake.store.recordWithDelivery(baseInput({ metrics: { impressions: '101', clicks: '5', costMicros: '1200000' } }), 'del-sql-2', { provider: 'google-ads' });

    const lookupSql = fake.executedSql.find(sql => sql.includes('SELECT * FROM ads_reporting_observation') && sql.includes('FOR UPDATE'));
    expect(lookupSql).toContain("purpose='acquisition-reporting'");
    const authoritySql = fake.executedSql.find(sql => sql.includes('FROM ads_provider_binding b'));
    expect(authoritySql).toContain('FOR SHARE OF b, c, v');
    expect(authoritySql).toContain("b.purpose='acquisition-reporting'");
  });

  it('enforces credential revocation, expiration, connection deactivation, and version supersession in shared transaction authority', async () => {
    const fake = createFakeAdsReportingDb({ bindingVersion: 4, credentialVersion: 4 });
    await expect(fake.store.recordWithDelivery(baseInput({ credentialVersion: 4 }), 'del-auth-1', {})).resolves.toBeTruthy();

    await expect(fake.store.recordWithDelivery(baseInput({ credentialVersion: 3 }), 'del-auth-stale', {})).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');
    await expect(fake.store.record(baseInput({ credentialVersion: 3 }))).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');

    // Credential rotated to v5 while binding still pins v4 -> fail closed until binding advances to v5
    fake.authority.credentialVersion = 5;
    await expect(fake.store.recordWithDelivery(baseInput({ credentialVersion: 5 }), 'del-auth-unpinned', {})).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');
    await expect(fake.store.recordWithDelivery(baseInput({ credentialVersion: 4 }), 'del-auth-old-binding', {})).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');

    fake.authority.bindingVersion = 5;
    await expect(fake.store.recordWithDelivery(baseInput({ credentialVersion: 5 }), 'del-auth-v5', {})).resolves.toBeTruthy();
    await expect(fake.store.recordWithDelivery(baseInput({ credentialVersion: 4 }), 'del-auth-v4-after', {})).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');

    fake.authority.credentialRevoked = true;
    await expect(fake.store.recordWithDelivery(baseInput({ credentialVersion: 5 }), 'del-auth-revoked', {})).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');
    fake.authority.credentialRevoked = false;

    fake.authority.credentialExpired = true;
    await expect(fake.store.recordWithDelivery(baseInput({ credentialVersion: 5 }), 'del-auth-expired', {})).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');
    fake.authority.credentialExpired = false;

    fake.authority.connectionActive = false;
    await expect(fake.store.recordWithDelivery(baseInput({ credentialVersion: 5 }), 'del-auth-inactive', {})).rejects.toThrow('CREDENTIAL_FENCE_CONFLICT');
  });

  it('preserves immutable historical observations on campaign rename under dimensions-keyed uniqueness', async () => {
    const fake = createFakeAdsReportingDb();
    const first = await fake.store.recordWithDelivery(
      baseInput({ dimensions: { customerId: '1234567890', campaignId: '42', campaignName: 'Spring Sale' } }), 'del-rename-1', { provider: 'google-ads' },
    );
    const renamed = await fake.store.recordWithDelivery(
      baseInput({ dimensions: { customerId: '1234567890', campaignId: '42', campaignName: 'Spring Sale (Renamed)' } }), 'del-rename-2', { provider: 'google-ads' },
    );
    expect(renamed.id).not.toBe(first.id);
    expect(fake.observations).toHaveLength(2);
    expect(fake.observations[0].dimensions).toEqual({ customerId: '1234567890', campaignId: '42', campaignName: 'Spring Sale' });
    expect(fake.observations[1].dimensions).toEqual({ customerId: '1234567890', campaignId: '42', campaignName: 'Spring Sale (Renamed)' });
  });
});
