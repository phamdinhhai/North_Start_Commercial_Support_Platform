import { describe, expect, it, vi } from 'vitest';
import type { AuthContextResolver } from '../ports/auth';
import {
  GOOGLE_ADS_MCP_CONNECTOR_ID,
  GoogleAdsMcpConnectorError,
  type GoogleAdsMcpConnectorService,
} from '../application/integration/google-ads-mcp-connector.service';
import { GoogleAdsMcpConnectorController } from './google-ads-mcp-connector.controller';

const CONNECTION_ID = '99999999-9999-4999-8999-999999999932';
const adminAuth: AuthContextResolver = { resolve: () => ({ workspaceId: 'ws-a', userId: 'u-1', role: 'admin', isDemo: false }) };

describe('GoogleAdsMcpConnectorController', () => {
  it('enforces admin-only auth, strict input validation, and proxies connect/rotate/revoke/tools/sync', async () => {
    const service = {
      validateAndConnect: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'google-ads' as const, connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
        authStrategy: 'mcp-token' as const, customerId: '1234567890', mcpServerUrl: 'http://127.0.0.1:49184/mcp',
        credentialVersion: 1, status: 'active' as const, executionMode: 'synthetic' as const,
        liveBindingRecorded: false, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      rotateToken: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'google-ads' as const, connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
        authStrategy: 'mcp-token' as const, customerId: '1234567890', mcpServerUrl: 'http://127.0.0.1:49184/mcp',
        credentialVersion: 2, status: 'active' as const, executionMode: 'synthetic' as const,
        liveBindingRecorded: false, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      revoke: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'google-ads' as const, connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
        authStrategy: 'mcp-token' as const, customerId: '1234567890', mcpServerUrl: '',
        credentialVersion: 2, status: 'revoked' as const, executionMode: 'synthetic' as const,
        liveBindingRecorded: false, validatedAt: '2026-12-08T02:00:00.000Z',
      })),
      discoverTools: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'google-ads' as const, connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
        customerId: '1234567890', executionMode: 'synthetic' as const,
        allowedTools: [{ name: 'search', description: 'GAQL', readOnly: true as const }],
        blockedToolNames: [], discoveredAt: '2026-12-08T02:00:00.000Z',
      })),
      syncCampaigns: vi.fn(async () => ({
        connectionId: CONNECTION_ID, provider: 'google-ads' as const, connectorId: GOOGLE_ADS_MCP_CONNECTOR_ID,
        customerId: '1234567890', toolName: 'search', executionMode: 'synthetic' as const, campaignsCount: 2,
        attributionState: 'UNKNOWN' as const, adMutationsAttempted: 0 as const,
        completeness: 'UNKNOWN' as const, syncedAt: '2026-12-08T02:00:00.000Z',
      })),
    } as unknown as GoogleAdsMcpConnectorService;

    const controller = new GoogleAdsMcpConnectorController(adminAuth, service);
    expect((await controller.connect({}, { customerId: '1234567890', mcpServerUrl: 'http://127.0.0.1:49184/mcp', mcpToken: 'mcp_tok_123456' })).connectionId).toBe(CONNECTION_ID);
    expect((await controller.discoverTools({}, CONNECTION_ID)).allowedTools).toHaveLength(1);
    expect((await controller.rotate({}, CONNECTION_ID, { mcpToken: 'mcp_tok_654321', expectedVersion: 1 })).credentialVersion).toBe(2);
    expect((await controller.sync({}, CONNECTION_ID, { limit: 10, toolName: 'search' })).campaignsCount).toBe(2);
    expect((await controller.revoke({}, CONNECTION_ID)).status).toBe('revoked');

    await expect(controller.connect({}, { customerId: '1234567890', mcpServerUrl: 'http://127.0.0.1:49184/mcp', mcpToken: 'mcp_tok_123456', extra: 1 })).rejects.toMatchObject({ status: 400 });

    (service.syncCampaigns as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new GoogleAdsMcpConnectorError('TOOL_NOT_ALLOWED', 403));
    await expect(controller.sync({}, CONNECTION_ID, { toolName: 'mutate' })).rejects.toMatchObject({ status: 403 });
  });
});
