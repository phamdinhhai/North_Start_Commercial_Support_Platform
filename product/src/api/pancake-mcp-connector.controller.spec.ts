import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import type { AuthContextResolver } from '../ports/auth';
import type { SourceConnection, SourceReceipt } from '../ports/source-observation';
import { AesGcmCredentialBroker } from '../application/integration/aes-gcm-credential-broker';
import {
  PANCAKE_REMOTE_MCP_CONNECTOR_ID,
  PancakeMcpConnectorService,
  type PancakeMcpConnectorSourcePort,
  type PancakeMcpHttpFetcher,
} from '../application/integration/pancake-mcp-connector.service';
import { PancakeMcpConnectorController } from './pancake-mcp-connector.controller';

const CONNECTION_ID = '44444444-4444-4444-8444-444444444444';
const TOKEN_V1 = 'mcp_ctrl_secret_token_v1_abc1234';
const TOKEN_V2 = 'mcp_ctrl_secret_token_v2_xyz9876';
const SYNTHETIC_URL = 'http://127.0.0.1:49175/mcp';

function makeController(
  mode: 'disabled' | 'synthetic' | 'live' = 'synthetic',
  authResolver: AuthContextResolver = {
    resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-admin', role: 'admin', isDemo: false }),
  },
) {
  let conn: SourceConnection | null = null;
  const receipts = new Set<string>();

  const source: PancakeMcpConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = { id: CONNECTION_ID, workspaceId: ctx.workspaceId, provider: input.provider, route: input.route, pageId: input.pageId, status: 'active', health: 'SYNTHETIC_ONLY' };
      return conn;
    }),
    connection: vi.fn(async () => {
      if (!conn) throw new Error('missing');
      return conn;
    }),
    revokeConnection: vi.fn(async () => {
      if (!conn) throw new Error('missing');
      conn = { ...conn, status: 'revoked' };
      return conn;
    }),
    intake: vi.fn(async (_ctx, connectionId, value): Promise<SourceReceipt> => {
      const obs = value as { receiptId: string };
      const dup = receipts.has(obs.receiptId);
      receipts.add(obs.receiptId);
      return {
        receiptId: obs.receiptId, connectionId, leadId: 'lead-mcp-ctrl-1', envelopeId: 'env-mcp-ctrl-1',
        disposition: dup ? 'receipt_duplicate' : 'stored', quarantineReason: null,
        verification: 'UNVERIFIED', completeness: 'UNKNOWN',
      };
    }),
  };

  const fetcher = vi.fn<PancakeMcpHttpFetcher>(async (_url, init) => {
    const req = JSON.parse(init.body) as { method: string; params?: { name?: string } };
    if (req.method === 'initialize') {
      return { status: 200, ok: true, json: async () => ({ jsonrpc: '2.0', id: '1', result: { protocolVersion: '2025-03-26' } }) };
    }
    if (req.method === 'tools/list') {
      return {
        status: 200, ok: true,
        json: async () => ({
          jsonrpc: '2.0', id: '2',
          result: { tools: [{ name: 'list_conversations', description: 'List conversations' }, { name: 'list_pages' }, { name: 'send_message', description: 'Blocked write' }] },
        }),
      };
    }
    if (req.params?.name === 'list_pages') {
      const result = { structuredContent: { pages: [{ id: 'page-mcp-ctrl', name: 'Fixture page' }] } };
      return { status: 200, ok: true, json: async () => ({ jsonrpc: '2.0', id: '3', result }) };
    }
    return {
      status: 200, ok: true,
      json: async () => ({
        jsonrpc: '2.0', id: '3',
        result: { conversations: [{ id: 'conv-1', page_id: 'page-mcp-ctrl', customer_name: 'Le C', messages: [{ id: 'message-1', message: 'Xin chao' }] }] },
      }),
    };
  });

  const service = new PancakeMcpConnectorService(
    source,
    new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T04:30:00.000Z')),
    fetcher,
    () => ({ deploymentMode: mode === 'live' ? 'pilot' : 'test', providerExecutionMode: mode, liveProvidersAuthorized: mode === 'live' }),
    () => new Date('2026-12-07T04:30:00.000Z'),
  );
  return { controller: new PancakeMcpConnectorController(authResolver, service), service, fetcher };
}

describe('PancakeMcpConnectorController', () => {
  it('discovers pages read-only before connection creation', async () => {
    const { controller, fetcher } = makeController();
    const input = { mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 };
    await expect(controller.discoverPages({}, input)).resolves.toEqual({
      pages: [{ pageId: 'page-mcp-ctrl', name: 'Fixture page', platform: 'pancake' }],
    });
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(init.body).method)).toEqual(['tools/list', 'tools/call']);
    const nonAdmin = makeController('synthetic', { resolve: () => ({
      workspaceId: 'ws-prod', userId: 'u-sales', role: 'sales', isDemo: false,
    }) });
    await expect(nonAdmin.controller.discoverPages({}, input)).rejects.toMatchObject({ status: 403 });
    expect(nonAdmin.fetcher).not.toHaveBeenCalled();
  });

  it('enforces 401 unauthenticated, 403 non-admin, and 403 demo callers on all endpoints', async () => {
    const unauth = makeController('synthetic', { resolve: () => null }).controller;
    const sales = makeController('synthetic', { resolve: () => ({ workspaceId: 'ws-prod', userId: 'u-s', role: 'sales', isDemo: false }) }).controller;
    const demo = makeController('synthetic', { resolve: () => ({ workspaceId: 'demo:1', userId: 'u-d', role: 'admin', isDemo: true }) }).controller;

    await expect(unauth.connect({}, { pageId: 'p1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 })).rejects.toMatchObject({ status: 401 });
    await expect(sales.connect({}, { pageId: 'p1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 })).rejects.toMatchObject({ status: 403 });
    await expect(demo.connect({}, { pageId: 'p1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 })).rejects.toMatchObject({ status: 403 });
    await expect(sales.rotate({}, CONNECTION_ID, { mcpToken: TOKEN_V2 })).rejects.toMatchObject({ status: 403 });
    await expect(demo.revoke({}, CONNECTION_ID)).rejects.toMatchObject({ status: 403 });
    await expect(sales.discoverTools({}, CONNECTION_ID)).rejects.toMatchObject({ status: 403 });
    await expect(demo.sync({}, CONNECTION_ID, {})).rejects.toMatchObject({ status: 403 });
  });

  it('rejects unknown body keys, non-object bodies, and invalid field values with 400 INPUT_INVALID', async () => {
    const { controller } = makeController('synthetic');
    await expect(controller.connect({}, { pageId: 'p1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1, extra: true }))
      .rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'INPUT_INVALID' }) });
    await expect(controller.connect({}, ['bad'])).rejects.toMatchObject({ status: 400 });
    await expect(controller.rotate({}, CONNECTION_ID, { mcpToken: TOKEN_V2, expectedVersion: 0 })).rejects.toMatchObject({ status: 400 });
    await expect(controller.sync({}, CONNECTION_ID, { limit: 0 })).rejects.toMatchObject({ status: 400 });
    await expect(controller.sync({}, CONNECTION_ID, { unexpected: 'x' })).rejects.toMatchObject({ status: 400 });
  });

  it('fails closed with 403 PROVIDER_EXECUTION_DISABLED and never echoes secrets in errors', async () => {
    const { controller } = makeController('disabled');
    const err = await controller.connect({}, { pageId: 'p1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 }).catch(e => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(403);
    expect(JSON.stringify(err.getResponse())).toContain('PROVIDER_EXECUTION_DISABLED');
    expect(JSON.stringify(err.getResponse())).not.toContain(TOKEN_V1);
  });

  it('executes connect, discoverTools, sync, write-tool rejection, rotate, and revoke with zero secret echo', async () => {
    const { controller } = makeController('synthetic');

    const connected = await controller.connect(
      { authorization: 'Bearer admin' },
      { pageId: 'page-mcp-ctrl', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 },
    );
    expect(connected).toMatchObject({
      connectionId: CONNECTION_ID, connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID,
      authStrategy: 'mcp-token', credentialVersion: 1, status: 'active',
    });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);

    const tools = await controller.discoverTools({ authorization: 'Bearer admin' }, CONNECTION_ID);
    expect(tools.allowedTools.map(t => t.name)).toEqual(['list_conversations', 'list_pages']);
    expect(tools.blockedToolNames).toEqual(['send_message']);

    await expect(controller.sync({ authorization: 'Bearer admin' }, CONNECTION_ID, { toolName: 'send_message' }))
      .rejects.toMatchObject({ status: 403, response: expect.objectContaining({ code: 'TOOL_NOT_ALLOWED' }) });

    const synced = await controller.sync({ authorization: 'Bearer admin' }, CONNECTION_ID, { limit: 10 });
    expect(synced).toMatchObject({ fetchedConversations: 1, acquiredReceipts: 1, duplicateReceipts: 0, completeness: 'UNKNOWN' });
    expect(JSON.stringify(synced)).not.toContain(TOKEN_V1);

    const rotated = await controller.rotate({ authorization: 'Bearer admin' }, CONNECTION_ID, { mcpToken: TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);
    expect(JSON.stringify(rotated)).not.toContain(TOKEN_V2);

    const revoked = await controller.revoke({ authorization: 'Bearer admin' }, CONNECTION_ID);
    expect(revoked.status).toBe('revoked');
    expect(JSON.stringify(revoked)).not.toContain(TOKEN_V2);
  });
});
