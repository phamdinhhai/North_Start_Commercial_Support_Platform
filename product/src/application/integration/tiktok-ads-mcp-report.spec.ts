import { describe, expect, it, vi } from 'vitest';
import { OFFICIAL_MCP_PROFILES } from './official-mcp-profiles';
import {
  TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL,
  TIKTOK_OFFICIAL_REPORT_TOOL,
  syncTikTokMcpCampaignReport,
} from './tiktok-ads-mcp-report';

describe('TikTok MCP campaign reporting (GR02-E-01 / Official Allowlist Parity)', () => {
  const officialAllowed = OFFICIAL_MCP_PROFILES['tiktok-ads-mcp'].allowedReadOnlyTools;

  it('uses ONLY tools present in OFFICIAL_MCP_PROFILES[tiktok-ads-mcp].allowedReadOnlyTools', () => {
    expect(officialAllowed.has(TIKTOK_OFFICIAL_REPORT_TOOL)).toBe(true);
    expect(officialAllowed.has(TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL)).toBe(true);
  });

  it('resolves empty discovery metadata via advertiser_info_get, parses MCP content[0].text JSON + stat_time_day timestamps + multi-page pagination', async () => {
    const persistBatch = vi.fn(async () => ({
      recordsFetched: 2, reportingRowsDetected: 2, validReportingRows: 2, invalidReportingRows: 0,
      quarantinedRows: 0, recordsPersisted: 2, newlyAdmitted: 2, duplicates: 0, revisedObservations: 0,
      contextConflicts: 0, failedRecords: 0, syncOutcome: 'completed', cursorWatermark: 'tiktok-ads:period:2026-12-13',
      checkpointAdvanced: true, destinationConfigured: true, mode: 'reporting_observations',
    } as never));

    const call = vi.fn(async (tool: string, args: Record<string, unknown>) => {
      expect(officialAllowed.has(tool)).toBe(true);
      if (tool === TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              code: 0,
              data: { list: [{ advertiser_id: '7100000123', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' }] },
            }),
          }],
        };
      }
      if (tool === TIKTOK_OFFICIAL_REPORT_TOOL && args.page === 1) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              code: 0,
              data: {
                list: [{ dimensions: { campaign_id: '123', stat_time_day: '2026-12-13 00:00:00' }, metrics: { impressions: '10', clicks: '2', spend: '1200.50' } }],
                page_info: { page: 1, page_size: 100, total_page: 2 },
              },
            }),
          }],
        };
      }
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            code: 0,
            data: {
              list: [{ dimensions: { campaign_id: '456', stat_time_day: '2026-12-13 00:00:00' }, metrics: { impressions: '25', clicks: '5', spend: '3500' } }],
              page_info: { page: 2, page_size: 100, total_page: 2 },
            },
          }),
        }],
      };
    });

    const result = await syncTikTokMcpCampaignReport({
      actor: { workspaceId: 'ws', userId: 'admin', role: 'admin', isDemo: false },
      connectionId: 'conn',
      advertiserId: '7100000123',
      mode: 'synthetic',
      destination: {
        withCheckpointLease: async (_key: unknown, _owner: string, _ttl: number, fn: (lease: null) => Promise<unknown>) => fn(null),
        persistBatch,
      } as never,
      binding: { bindReportingAccount: vi.fn(async () => undefined) } as never,
      credentialVersion: 2,
      now: () => new Date('2026-12-14T12:00:00Z'),
      requireSyncGrant: vi.fn(),
      discover: vi.fn(async () => ({
        connectorId: 'tiktok-ads-mcp' as const,
        endpointUrl: 'http://127.0.0.1:3419/mcp',
        authHeaderMode: 'authorization-bearer' as const,
        allowedReadOnlyTools: [
          { name: TIKTOK_OFFICIAL_ADVERTISER_INFO_TOOL, description: 'info', readOnly: true as const },
          { name: TIKTOK_OFFICIAL_REPORT_TOOL, description: 'report', readOnly: true as const },
        ],
        blockedToolNames: [],
        resources: [{
          resourceId: '7100000123',
          displayName: 'Fixture Advertiser',
          resourceName: 'Fixture Advertiser',
          resourceType: 'tiktok_advertiser' as const,
          metadata: {},
        }],
      })),
      call,
    });

    expect(result.toolName).toBe('report_integrated_get');
    expect(result.recordsAcquired).toBe(2);
    expect(result.report.pages).toBe(2);
    expect(call).toHaveBeenCalledWith('advertiser_info_get', expect.objectContaining({ advertiser_ids: ['7100000123'] }));
    expect(call).toHaveBeenCalledWith('report_integrated_get', expect.objectContaining({ advertiser_id: '7100000123', start_date: '2026-12-13', page: 1 }));
    expect(call).toHaveBeenCalledWith('report_integrated_get', expect.objectContaining({ advertiser_id: '7100000123', start_date: '2026-12-13', page: 2 }));
    expect(persistBatch).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'tiktok-ads',
      connectorId: 'tiktok-ads-mcp',
      rows: [
        expect.objectContaining({ campaign_id: '123', stat_time_day: '2026-12-13', currency: 'VND' }),
        expect.objectContaining({ campaign_id: '456', stat_time_day: '2026-12-13', currency: 'VND' }),
      ],
    }));
  });

  it('fails closed when MCP tool response sets isError: true', async () => {
    await expect(syncTikTokMcpCampaignReport({
      actor: { workspaceId: 'ws', userId: 'admin', role: 'admin', isDemo: false },
      connectionId: 'conn',
      advertiserId: '7100000123',
      mode: 'synthetic',
      destination: {
        withCheckpointLease: async (_k: unknown, _o: string, _t: number, fn: (lease: null) => Promise<unknown>) => fn(null),
      } as never,
      binding: {} as never,
      credentialVersion: 1,
      now: () => new Date('2026-12-14T12:00:00Z'),
      requireSyncGrant: vi.fn(),
      discover: vi.fn(async () => ({
        connectorId: 'tiktok-ads-mcp' as const,
        endpointUrl: 'http://127.0.0.1:3419/mcp',
        authHeaderMode: 'authorization-bearer' as const,
        allowedReadOnlyTools: [{ name: TIKTOK_OFFICIAL_REPORT_TOOL, description: 'report', readOnly: true as const }],
        blockedToolNames: [],
        resources: [{
          resourceId: '7100000123',
          displayName: 'Fixture',
          resourceName: 'Fixture',
          resourceType: 'tiktok_advertiser' as const,
          metadata: { currency: 'USD', timezoneName: 'UTC' },
        }],
      })),
      call: vi.fn(async () => ({ isError: true, content: [{ type: 'text', text: 'rate limited' }] })),
    })).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', status: 502 });
  });

  it('rejects an advertiser-mismatched discovery result before provider reporting', async () => {
    const call = vi.fn();
    await expect(syncTikTokMcpCampaignReport({
      actor: { workspaceId: 'ws', userId: 'admin', role: 'admin', isDemo: false },
      connectionId: 'conn',
      advertiserId: '7100000123',
      mode: 'synthetic',
      destination: {
        withCheckpointLease: async (_k: unknown, _o: string, _t: number, fn: (lease: null) => Promise<unknown>) => fn(null),
      } as never,
      binding: {} as never,
      credentialVersion: 1,
      now: () => new Date('2026-12-14T12:00:00Z'),
      requireSyncGrant: vi.fn(),
      discover: vi.fn(async () => ({
        allowedReadOnlyTools: [],
        resources: [{ resourceId: '999', displayName: 'Foreign', resourceType: 'tiktok_advertiser', metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh' } }],
      })) as never,
      call,
    })).rejects.toMatchObject({ code: 'OAUTH_RESOURCE_NOT_AUTHORIZED' });
    expect(call).not.toHaveBeenCalled();
  });

  it('dispatches paginated campaign_get through layeredTool (call_tool) and enriches multi-page TikTok campaign names + optional metrics', async () => {
    const persistBatch = vi.fn(async () => ({
      recordsFetched: 2, reportingRowsDetected: 2, validReportingRows: 2, invalidReportingRows: 0,
      quarantinedRows: 0, recordsPersisted: 2, newlyAdmitted: 2, duplicates: 0, revisedObservations: 0,
      contextConflicts: 0, failedRecords: 0, syncOutcome: 'persisted_new_records', cursorWatermark: 'tiktok-ads:period:2026-12-13',
      checkpointAdvanced: true, destinationConfigured: true, mode: 'reporting_observations',
    } as never));

    const call = vi.fn(async (tool: string, args: Record<string, unknown>) => {
      expect(tool).toBe('call_tool');
      const innerTool = String(args.tool_name);
      const innerArgs = (args.arguments ?? {}) as Record<string, unknown>;
      if (innerTool === TIKTOK_OFFICIAL_REPORT_TOOL) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              code: 0,
              data: {
                list: [
                  { dimensions: { campaign_id: '1001', stat_time_day: '2026-12-13 00:00:00' }, metrics: { impressions: '1000', clicks: '20', spend: '50000', conversion: '3', reach: '800' } },
                  { dimensions: { campaign_id: '2002', stat_time_day: '2026-12-13 00:00:00' }, metrics: { impressions: '2000', clicks: '40', spend: '80000', conversion: '5' } },
                ],
                page_info: { page: 1, page_size: 100, total_page: 1 },
              },
            }),
          }],
        };
      }
      if (innerTool === 'campaign_get' && innerArgs.page === 1) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              code: 0,
              data: {
                list: [{ campaign_id: '1001', campaign_name: 'TIKTOK_mess_xuandt_P130_PAGE1', operation_status: 'ENABLE' }],
                page_info: { page: 1, page_size: 100, total_page: 2 },
              },
            }),
          }],
        };
      }
      if (innerTool === 'campaign_get' && innerArgs.page === 2) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              code: 0,
              data: {
                list: [{ campaign_id: '2002', campaign_name: 'TIKTOK_mess_nhannv_P132_PAGE2', operation_status: 'ENABLE' }],
                page_info: { page: 2, page_size: 100, total_page: 2 },
              },
            }),
          }],
        };
      }
      return { content: [{ type: 'text', text: JSON.stringify({ code: 0, data: { list: [], page_info: { page: 1, total_page: 1 } } }) }] };
    });

    await syncTikTokMcpCampaignReport({
      actor: { workspaceId: 'ws', userId: 'admin', role: 'admin', isDemo: false },
      connectionId: 'conn',
      advertiserId: '7100000123',
      mode: 'synthetic',
      destination: {
        withCheckpointLease: async (_key: unknown, _owner: string, _ttl: number, fn: (lease: null) => Promise<unknown>) => fn(null),
        persistBatch,
      } as never,
      binding: { bindReportingAccount: vi.fn(async () => undefined) } as never,
      credentialVersion: 1,
      now: () => new Date('2026-12-14T12:00:00Z'),
      requireSyncGrant: vi.fn(),
      discover: vi.fn(async () => ({
        connectorId: 'tiktok-ads-mcp' as const,
        endpointUrl: 'http://127.0.0.1:3419/mcp',
        authHeaderMode: 'authorization-bearer' as const,
        allowedReadOnlyTools: [],
        blockedToolNames: [],
        layeredDispatchTool: 'call_tool' as const,
        resources: [{
          resourceId: '7100000123',
          displayName: 'Layered Advertiser',
          resourceName: 'Layered Advertiser',
          resourceType: 'tiktok_advertiser' as const,
          metadata: { currency: 'VND', timezoneName: 'Asia/Ho_Chi_Minh' },
        }],
      })),
      call,
    });

    const persistedRows = (persistBatch.mock.calls[0] as unknown as [{ rows: Array<{ campaign_id: string; campaign_name?: string; metrics: Record<string, unknown> }> }])[0].rows;
    expect(persistedRows[0]).toMatchObject({ campaign_id: '1001', campaign_name: 'TIKTOK_mess_xuandt_P130_PAGE1' });
    expect(persistedRows[0].metrics).toMatchObject({ conversion: '3', reach: '800' });
    expect(persistedRows[1]).toMatchObject({ campaign_id: '2002', campaign_name: 'TIKTOK_mess_nhannv_P132_PAGE2' });
  });
});
