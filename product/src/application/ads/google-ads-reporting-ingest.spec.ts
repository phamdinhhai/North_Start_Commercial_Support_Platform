import { describe, expect, it, vi } from 'vitest';
import { GoogleAdsReportingIngestService, type GoogleAdsReportingReader } from './google-ads-reporting-ingest';

describe('Google Ads reporting ingestion', () => {
  it('normalizes a scoped provider page into durable typed observations and deliveries', async () => {
    const reader: GoogleAdsReportingReader = { readPage: vi.fn(async () => ({
      records: [{ customerId: '1234567890', campaignId: '42', currencyCode: 'USD', impressions: '7', clicks: null, costMicros: '1200' }],
      nextCursor: 'next', completeness: 'UNKNOWN' as const,
    })) };
    const store = {
      record: vi.fn(async (input: any) => ({ ...input, id: 'obs-1', observedAt: '2026-12-05T00:00:00.000Z' })),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
      revise: vi.fn(), list: vi.fn(),
    };
    const result = await new GoogleAdsReportingIngestService(reader, store as never).ingestPage({
      workspaceId: 'ws-a', connectionId: '00000000-0000-4000-8000-000000000001', credentialVersion: 2,
      advertiserScope: 'customers/1234567890', periodStart: '2026-12-01', periodEnd: '2026-12-01',
      accountTimezone: 'UTC', queryShape: 'campaign-v25', contextDigest: { kid: 'k1', value: 'ctx' },
    });
    expect(result.nextCursor).toBe('next');
    expect(store.record).toHaveBeenCalledWith(expect.objectContaining({ provider: 'google-ads', nativeResourceId: 'customers/1234567890/campaigns/42', metrics: { impressions: '7', clicks: null, costMicros: '1200' }, completeness: 'unknown' }));
    expect(store.recordDelivery).toHaveBeenCalledWith(
      'obs-1',
      'ws-a',
      expect.stringMatching(/^google-ads:00000000-0000-4000-8000-000000000001:customers\/1234567890:1234567890:42:2026-12-01:2026-12-01:[a-f0-9]{64}$/u),
      expect.any(Object),
    );
  });

  it('scopes delivery IDs by connectionId, queryShape, currency, and timezone to avoid workspace collisions', async () => {
    const reader: GoogleAdsReportingReader = {
      readPage: vi.fn(async () => ({
        records: [{ customerId: '1234567890', campaignId: '42', currencyCode: 'USD', impressions: '7', clicks: '1', costMicros: '1200' }],
        nextCursor: null,
        completeness: 'UNKNOWN' as const,
      })),
    };
    const deliveryIds: string[] = [];
    const store = {
      recordWithDelivery: vi.fn(async (input: any, deliveryId: string) => {
        deliveryIds.push(deliveryId);
        return { ...input, id: 'obs-1', observedAt: '2026-12-05T00:00:00.000Z' };
      }),
      record: vi.fn(),
      recordDelivery: vi.fn(),
      revise: vi.fn(),
      list: vi.fn(),
    };
    const svc = new GoogleAdsReportingIngestService(reader, store as never);
    const base = {
      workspaceId: 'ws-a',
      connectionId: 'conn-1',
      credentialVersion: 2,
      advertiserScope: '1234567890',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-01',
      accountTimezone: 'UTC',
      queryShape: 'campaign-v25',
      contextDigest: { kid: 'k1', value: 'ctx' },
    };
    await svc.ingestPage(base);
    await svc.ingestPage({ ...base, connectionId: 'conn-2' });
    await svc.ingestPage({ ...base, queryShape: 'campaign-v26' });
    await svc.ingestPage({ ...base, accountTimezone: 'Asia/Ho_Chi_Minh' });
    expect(new Set(deliveryIds).size).toBe(4);
  });
});
