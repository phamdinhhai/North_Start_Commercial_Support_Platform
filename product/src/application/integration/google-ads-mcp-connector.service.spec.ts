import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AdsReportingObservation, AdsReportingStore } from '../../ports/ads-reporting';
import type { AuthContext } from '../../ports/auth';
import { InMemoryConnectorCheckpointStore } from '../../ports/connector-destination';
import type { SourceConnection } from '../../ports/source-observation';
import { AdsConnectorDestinationBridge } from './ads-connector-destination.bridge';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import type { GoogleAdsConnectorSourcePort, GoogleAdsHttpFetcher, GoogleAdsLiveBindingRecorder } from './google-ads-oauth-connector.service';
import {
  GOOGLE_ADS_MCP_CONNECTOR_ID,
  GoogleAdsMcpConnectorService,
  GoogleAdsMcpSyncHandler,
  assertAllowedGoogleAdsMcpTool,
  resolveAllowedGoogleAdsMcpUrl,
} from './google-ads-mcp-connector.service';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999931';
const TOKEN_V1 = 'gads_mcp_tok_v1_0123456789';
const TOKEN_V2 = 'gads_mcp_tok_v2_9876543210';
const SYNTHETIC_URL = 'http://127.0.0.1:49184/mcp';
const LIVE_URL = 'https://ads-mcp.operator-sidecar.example/mcp';
const adminCtx: AuthContext = { workspaceId: 'ws-gads-mcp', userId: 'u-admin', role: 'admin', isDemo: false };

function makeHarness(mode: 'disabled' | 'synthetic' | 'live' = 'synthetic', withRecorder = true) {
  let conn: SourceConnection | null = null;
  const source: GoogleAdsConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = {
        id: CONNECTION_ID, workspaceId: ctx.workspaceId, provider: input.provider, route: input.route,
        pageId: input.pageId, status: 'active',
        health: input.route === 'google-ads-live' ? 'LIVE_READ_ONLY' : 'SYNTHETIC_ONLY',
      };
      return conn;
    }),
    connection: vi.fn(async () => { if (!conn) throw new Error('missing'); return conn; }),
    revokeConnection: vi.fn(async () => { if (!conn) throw new Error('missing'); conn = { ...conn, status: 'revoked' }; return conn; }),
  };

  const fetcher = vi.fn<GoogleAdsHttpFetcher>(async (_url, init) => {
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    const req = JSON.parse(init.body) as { method: string; id: string };
    if (req.method === 'tools/list') {
      return {
        status: 200,
        ok: true,
        json: async () => ({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            tools: [
              { name: 'search', description: 'Read-only GAQL search', annotations: { readOnlyHint: true } },
              { name: 'mutate_campaign', description: 'Mutate campaign', annotations: { destructiveHint: true } },
            ],
          },
        }),
      };
    }
    return {
      status: 200,
      ok: true,
      json: async () => ({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          structuredContent: {
            results: [{ campaign: { id: 'c-1' } }, { campaign: { id: 'c-2' } }, { campaign: { id: 'c-3' } }],
          },
        },
      }),
    };
  });

  const recorder: GoogleAdsLiveBindingRecorder | null = withRecorder
    ? { bindReportingAccount: vi.fn(async () => ({ status: 'active' })), revokeBinding: vi.fn(async () => ({ status: 'revoked' })) }
    : null;

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-08T02:00:00.000Z'));
  const service = new GoogleAdsMcpConnectorService(
    source, broker, fetcher,
    () => ({ deploymentMode: mode === 'live' ? 'pilot' : 'test', providerExecutionMode: mode, liveProvidersAuthorized: mode === 'live' }),
    () => new Date('2026-12-08T02:00:00.000Z'),
    recorder,
  );
  const handler = new GoogleAdsMcpSyncHandler(service, broker);
  return { service, handler, source, broker, fetcher, recorder };
}

describe('GoogleAdsMcpConnectorService', () => {
  it('enforces SSRF URL allowlist and read-only MCP tool allowlist', () => {
    expect(resolveAllowedGoogleAdsMcpUrl('live', LIVE_URL)).toBe(LIVE_URL);
    expect(resolveAllowedGoogleAdsMcpUrl('synthetic', SYNTHETIC_URL)).toBe(SYNTHETIC_URL);
    expect(() => resolveAllowedGoogleAdsMcpUrl('live', 'https://mcp.googleads.googleapis.com/mcp')).toThrowError();
    expect(() => resolveAllowedGoogleAdsMcpUrl('live', 'https://evil.invalid/mcp')).toThrowError();
    expect(() => resolveAllowedGoogleAdsMcpUrl('synthetic', LIVE_URL)).toThrowError();

    expect(assertAllowedGoogleAdsMcpTool('search')).toBe('search');
    expect(() => assertAllowedGoogleAdsMcpTool('mutate_campaign')).toThrowError();
    expect(() => assertAllowedGoogleAdsMcpTool('search', { destructiveHint: true })).toThrowError();
  });

  it('connects via tools/list probe, stores McpTokenBundle, binds live authority, discovers tools, syncs read-only, rotates, and revokes', async () => {
    const { service, handler, source, recorder } = makeHarness('live', true);
    const connected = await service.validateAndConnect(adminCtx, {
      customerId: '1234567890', mcpServerUrl: LIVE_URL, mcpToken: TOKEN_V1,
    });
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID, provider: 'google-ads', connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
      authStrategy: 'mcp-token', customerId: '1234567890', mcpServerUrl: LIVE_URL,
      credentialVersion: 1, status: 'active', executionMode: 'live', liveBindingRecorded: true,
    });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);
    expect(recorder!.bindReportingAccount).toHaveBeenCalledWith(adminCtx, expect.objectContaining({
      provider: 'google-ads', connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID, accountScope: '1234567890',
    }));

    const discovered = await service.discoverTools(adminCtx, CONNECTION_ID);
    expect(discovered.allowedTools.map((t) => t.name)).toEqual(['search']);
    expect(discovered.blockedToolNames).toEqual(['mutate_campaign']);

    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10, toolName: 'search' });
    expect(synced).toMatchObject({
      campaignsCount: 3, attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN',
    });

    await expect(service.syncCampaigns(adminCtx, CONNECTION_ID, { toolName: 'mutate_campaign' }))
      .rejects.toMatchObject({ code: 'TOOL_NOT_ALLOWED', status: 403 });

    const conn = await source.connection(adminCtx, CONNECTION_ID);
    expect(await handler.canHandle(adminCtx, conn)).toBe(true);
    expect(await handler.execute(adminCtx, conn)).toMatchObject({
      connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID, state: 'COMPLETED', recordsAcquired: 3, completeness: 'UNKNOWN',
    });

    const rotated = await service.rotateToken(adminCtx, CONNECTION_ID, { mcpToken: TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);

    const revoked = await service.revoke(adminCtx, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    expect(recorder!.revokeBinding).toHaveBeenCalledWith(adminCtx, CONNECTION_ID);
  });

  it('sends protocol-faithful GAQL reporting query over MCP tools/call, persists reporting rows, and classifies discovery-only rows truthfully', async () => {
    const observations: AdsReportingObservation[] = [];
    const store: AdsReportingStore = {
      record: vi.fn(async (input) => {
        const created: AdsReportingObservation = { ...input, id: `obs-${observations.length + 1}`, observedAt: '2026-12-08T02:00:00.000Z' };
        observations.push(created);
        return created;
      }),
      recordDelivery: vi.fn(async () => ({ duplicate: false })),
      revise: vi.fn(async () => ({ revision: 1, conflict: false })),
      list: vi.fn(async () => []),
    };
    const bridge = new AdsConnectorDestinationBridge(store, new InMemoryConnectorCheckpointStore());
    const { source, broker, recorder } = makeHarness('live', true);
    let capturedQuery = '';
    const fetcher = vi.fn<GoogleAdsHttpFetcher>(async (_url, init) => {
      const req = JSON.parse(init.body) as { method: string; id: string; params?: { arguments?: { query?: string } } };
      if (req.method === 'tools/list') {
        return {
          status: 200,
          ok: true,
          json: async () => ({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'search', annotations: { readOnlyHint: true } }] } }),
        };
      }
      capturedQuery = req.params?.arguments?.query ?? '';
      return {
        status: 200,
        ok: true,
        json: async () => ({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            structuredContent: {
              results: [
                {
                  campaign: { id: 'mcp-c1', name: 'MCP Search', status: 'ENABLED' },
                  segments: { date: '2026-12-07' },
                  customer: { currencyCode: 'USD', timeZone: 'UTC' },
                  metrics: { impressions: '640', clicks: '28', costMicros: '2100000', conversions: '3' },
                },
              ],
            },
          },
        }),
      };
    });

    const service = new GoogleAdsMcpConnectorService(
      source, broker, fetcher,
      () => ({ deploymentMode: 'pilot', providerExecutionMode: 'live', liveProvidersAuthorized: true }),
      () => new Date('2026-12-08T02:00:00.000Z'),
      recorder,
      bridge,
    );
    await service.validateAndConnect(adminCtx, { customerId: '1234567890', mcpServerUrl: LIVE_URL, mcpToken: TOKEN_V1 });
    const synced = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10, toolName: 'search' });
    expect(capturedQuery).toContain('segments.date');
    expect(capturedQuery).toContain('customer.currency_code');
    expect(capturedQuery).toContain('customer.time_zone');
    expect(capturedQuery).toContain('metrics.conversions');
    expect(synced.persistence.recordsPersisted).toBe(1);
    expect(synced.syncOutcome).toBe('persisted_new_records');
    expect(synced.persistence.mode).toBe('reporting_observations');
    expect(observations).toHaveLength(1);

    fetcher.mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({
        jsonrpc: '2.0',
        id: 'ns-gads-tools/call',
        result: { structuredContent: { results: [{ campaign: { id: 'mcp-c2', name: 'Discovery Only', status: 'PAUSED' } }] } },
      }),
    });
    const preview = await service.syncCampaigns(adminCtx, CONNECTION_ID, { limit: 10, toolName: 'search' });
    expect(preview.persistence.recordsPersisted).toBe(0);
    expect(preview.persistence.mode).toBe('campaign_discovery_preview');
    expect(preview.syncOutcome).toBe('acquisition_preview');
  });
});
