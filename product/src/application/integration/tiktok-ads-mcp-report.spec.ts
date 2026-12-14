import { describe, expect, it, vi } from 'vitest';
import { syncTikTokMcpCampaignReport } from './tiktok-ads-mcp-report';

describe('TikTok MCP campaign reporting', () => {
  it('reads a campaign day through the MCP tool and persists one native Ads row', async () => {
    const persistBatch = vi.fn(async () => ({
      recordsFetched: 1, reportingRowsDetected: 1, validReportingRows: 1, invalidReportingRows: 0,
      quarantinedRows: 0, recordsPersisted: 1, newlyAdmitted: 1, duplicates: 0, revisedObservations: 0,
      contextConflicts: 0, failedRecords: 0, syncOutcome: 'completed', cursorWatermark: 'tiktok-ads:period:2026-12-13',
      checkpointAdvanced: true, destinationConfigured: true, mode: 'reporting_observations',
    } as never));
    const input: any = {
      actor: { workspaceId: 'ws', userId: 'admin', role: 'admin' as const, isDemo: false }, connectionId: 'conn', advertiserId: '7100000123', mode: 'synthetic' as const,
      destination: { withCheckpointLease: async (_key: unknown, _owner: string, _ttl: number, fn: (lease: null) => Promise<unknown>) => fn(null), persistBatch } as never,
      binding: { bindReportingAccount: vi.fn(async () => undefined) } as never, credentialVersion: 2,
      now: () => new Date('2026-12-14T12:00:00Z'), requireSyncGrant: vi.fn(),
      discover: vi.fn(async () => ({ connectorId: 'tiktok-ads-mcp', endpointUrl: 'http://127.0.0.1:3419/mcp', authHeaderMode: 'authorization-bearer', allowedReadOnlyTools: [{ name: 'read_tiktok_campaign_report', description: 'fixture', readOnly: true }], blockedToolNames: [], resources: [{ resourceId: '7100000123', displayName: 'Fixture Advertiser', resourceName: 'Fixture Advertiser', resourceType: 'tiktok_advertiser', metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh' } }] })),
      call: vi.fn(async () => ({ rows: [{ dimensions: { campaign_id: '123', stat_time_day: '2026-12-13' }, metrics: { impressions: '10', clicks: '2', spend: '1200.50' } }] })),
    };
    const result = await syncTikTokMcpCampaignReport(input);
    expect(result.recordsAcquired).toBe(1);
    expect(input.call).toHaveBeenCalledWith('read_tiktok_campaign_report', expect.objectContaining({ advertiser_id: '7100000123', start_date: '2026-12-13' }));
    expect(persistBatch).toHaveBeenCalledWith(expect.objectContaining({ provider: 'tiktok-ads', connectorId: 'tiktok-ads-mcp', rows: [expect.objectContaining({ campaign_id: '123' })] }));
  });

  it('rejects an advertiser-mismatched discovery result before provider reporting', async () => {
    const call = vi.fn();
    await expect(syncTikTokMcpCampaignReport({
      actor: { workspaceId: 'ws', userId: 'admin', role: 'admin' as const, isDemo: false }, connectionId: 'conn', advertiserId: '7100000123', mode: 'synthetic',
      destination: { withCheckpointLease: async (_k: unknown, _o: string, _t: number, fn: (lease: null) => Promise<unknown>) => fn(null) } as never,
      binding: {} as never, credentialVersion: 1, now: () => new Date('2026-12-14T12:00:00Z'), requireSyncGrant: vi.fn(),
      discover: vi.fn(async () => ({ allowedReadOnlyTools: [], resources: [{ resourceId: '999', displayName: 'Foreign', resourceType: 'tiktok_advertiser', metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh' } }] })) as never, call,
    })).rejects.toMatchObject({ code: 'OAUTH_RESOURCE_NOT_AUTHORIZED' });
    expect(call).not.toHaveBeenCalled();
  });
});

