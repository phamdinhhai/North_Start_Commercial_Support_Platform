import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection, SourceObservation, SourceReceipt } from '../../ports/source-observation';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  assertAllowedPancakeMcpTool,
  PANCAKE_REMOTE_MCP_CONNECTOR_ID,
  PancakeMcpConnectorError,
  PancakeMcpConnectorService,
  PancakeMcpSyncHandler,
  resolveAllowedPancakeMcpUrl,
  type PancakeMcpConnectorSourcePort,
  type PancakeMcpHttpFetcher,
} from './pancake-mcp-connector.service';

const ADMIN: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin', role: 'admin', isDemo: false };
const SALES: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-sales', role: 'sales', isDemo: false };
const DEMO: AuthContext = { workspaceId: 'demo:1', userId: 'u-demo', role: 'admin', isDemo: true };
const CONN_ID = '33333333-3333-4333-8333-333333333333';
const TOKEN_V1 = 'mcp_secret_token_v1_abcdef12345';
const TOKEN_V2 = 'mcp_secret_token_v2_98765432100';
const SYNTHETIC_URL = 'http://127.0.0.1:49170/mcp';
const LIVE_URL = 'https://mcp.pancake.biz/mcp';

function makeHarness(mode: 'disabled' | 'synthetic' | 'live' = 'synthetic', customFetcher?: PancakeMcpHttpFetcher) {
  let conn: SourceConnection | null = null;
  const receipts = new Set<string>();
  const observations: SourceObservation[] = [];

  const source: PancakeMcpConnectorSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      conn = { id: CONN_ID, workspaceId: ctx.workspaceId, provider: input.provider, route: input.route, pageId: input.pageId, status: 'active', health: 'SYNTHETIC_ONLY' };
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
    intake: vi.fn(async (_ctx, connectionId, value, options): Promise<SourceReceipt> => {
      expect(options).toEqual({ claimResponsibility: false });
      const obs = value as SourceObservation;
      observations.push(obs);
      const dup = receipts.has(obs.receiptId);
      receipts.add(obs.receiptId);
      return {
        receiptId: obs.receiptId, connectionId, leadId: 'lead-mcp-1', envelopeId: 'env-mcp-1',
        disposition: dup ? 'receipt_duplicate' : 'stored', quarantineReason: null,
        verification: 'UNVERIFIED', completeness: 'UNKNOWN',
      };
    }),
  };

  const defaultFetcher: PancakeMcpHttpFetcher = vi.fn(async (_url, init) => {
    const req = JSON.parse(init.body) as { method: string; params?: Record<string, unknown> };
    if (req.method === 'initialize') {
      return { status: 200, ok: true, json: async () => ({ jsonrpc: '2.0', id: 'ns-initialize', result: { protocolVersion: '2025-03-26', serverInfo: { name: 'pancake-mcp', version: '1.0' } } }) };
    }
    if (req.method === 'tools/list') {
      return {
        status: 200, ok: true,
        json: async () => ({
          jsonrpc: '2.0', id: 'ns-tools/list',
          result: {
            tools: [
              { name: 'list_conversations', description: 'Read page conversations', annotations: { readOnlyHint: true } },
              { name: 'get_messages', description: 'Read messages', annotations: { readOnlyHint: true } },
              { name: 'send_message', description: 'Send outbound reply', annotations: { readOnlyHint: false } },
              { name: 'delete_conversation', description: 'Delete thread', annotations: { destructiveHint: true } },
              { name: 'list_pages', description: 'Marked destructive unexpectedly', annotations: { destructiveHint: true } },
            ],
          },
        }),
      };
    }
    return {
      status: 200, ok: true,
      json: async () => ({
        jsonrpc: '2.0', id: 'ns-tools/call',
        result: {
          content: [{
            type: 'text',
            text: JSON.stringify({
              conversations: [{
                id: 'conv-mcp-1', page_id: 'page-mcp-1', customer_name: 'Nguyen Van A',
                messages: [
                  { id: 'm-1', message: 'Cho em hoi gia', is_from_page: false, inserted_at: '2026-12-07T01:00:00Z' },
                  { id: 'm-2', message: 'Da em gui bao gia', is_from_page: true, inserted_at: '2026-12-07T01:02:00Z' },
                ],
              }],
            }),
          }],
        },
      }),
    };
  });

  const broker = new AesGcmCredentialBroker(randomBytes(32), () => new Date('2026-12-07T04:00:00.000Z'));
  const fetcher = customFetcher ?? defaultFetcher;
  const service = new PancakeMcpConnectorService(
    source, broker, fetcher,
    () => ({ deploymentMode: mode === 'live' ? 'pilot' : 'test', providerExecutionMode: mode, liveProvidersAuthorized: mode === 'live' }),
    () => new Date('2026-12-07T04:00:00.000Z'),
  );
  return { service, source, broker, fetcher, observations };
}

describe('resolveAllowedPancakeMcpUrl & assertAllowedPancakeMcpTool', () => {
  it('enforces strict SSRF allowlists per execution mode', () => {
    expect(resolveAllowedPancakeMcpUrl('synthetic', 'http://127.0.0.1:49170/mcp')).toBe('http://127.0.0.1:49170/mcp');
    expect(resolveAllowedPancakeMcpUrl('synthetic', 'http://localhost:49170/sse')).toBe('http://localhost:49170/sse');
    expect(resolveAllowedPancakeMcpUrl('live', LIVE_URL)).toBe(LIVE_URL);
    for (const url of ['https://mcp.pancake.vn/mcp', 'https://pos.pages.fm/mcp', 'https://mcp.pancake.biz/sse']) {
      expect(() => resolveAllowedPancakeMcpUrl('live', url)).toThrow(PancakeMcpConnectorError);
    }

    // Mode cross-contamination and SSRF targets rejected
    expect(() => resolveAllowedPancakeMcpUrl('synthetic', 'https://mcp.pancake.vn/mcp')).toThrow(PancakeMcpConnectorError);
    expect(() => resolveAllowedPancakeMcpUrl('synthetic', 'http://169.254.169.254/latest')).toThrow(PancakeMcpConnectorError);
    expect(() => resolveAllowedPancakeMcpUrl('live', 'http://127.0.0.1:49170/mcp')).toThrow(PancakeMcpConnectorError);
    expect(() => resolveAllowedPancakeMcpUrl('live', 'http://localhost:49170/mcp')).toThrow(PancakeMcpConnectorError);
    expect(() => resolveAllowedPancakeMcpUrl('live', 'http://mcp.pancake.vn/mcp')).toThrow(PancakeMcpConnectorError);
    expect(() => resolveAllowedPancakeMcpUrl('live', 'https://mcp.pancake.vn.evil.com/mcp')).toThrow(PancakeMcpConnectorError);
    expect(() => resolveAllowedPancakeMcpUrl('live', 'https://user:pass@mcp.pancake.vn/mcp')).toThrow(PancakeMcpConnectorError);
    expect(() => resolveAllowedPancakeMcpUrl('live', 'https://mcp.pancake.vn/mcp?token=leak')).toThrow(PancakeMcpConnectorError);
    expect(() => resolveAllowedPancakeMcpUrl('live', 'https://mcp.pancake.vn/mcp\r\nX-Injected: 1')).toThrow(PancakeMcpConnectorError);
    expect(() => resolveAllowedPancakeMcpUrl('synthetic', 'http://127.0.0.1:49170/../etc/passwd')).toThrow(PancakeMcpConnectorError);
  });

  it('permits only vetted read-only tools and rejects write/send/delete/tag-mutate tools with 403 TOOL_NOT_ALLOWED', () => {
    expect(assertAllowedPancakeMcpTool('list_conversations')).toBe('list_conversations');
    expect(assertAllowedPancakeMcpTool('get_conversations')).toBe('get_conversations');
    expect(assertAllowedPancakeMcpTool('list_pages')).toBe('list_pages');
    expect(assertAllowedPancakeMcpTool('get_messages')).toBe('get_messages');

    for (const bad of ['send_message', 'reply_conversation', 'delete_conversation', 'add_tag', 'update_tags', 'mutate_order']) {
      expect(() => assertAllowedPancakeMcpTool(bad)).toThrowError(expect.objectContaining({ code: 'TOOL_NOT_ALLOWED', status: 403 }));
    }
    expect(() => assertAllowedPancakeMcpTool('list_conversations', { destructiveHint: true })).toThrowError(expect.objectContaining({ code: 'TOOL_NOT_ALLOWED', status: 403 }));
    expect(() => assertAllowedPancakeMcpTool('list_conversations', { readOnlyHint: false })).toThrowError(expect.objectContaining({ code: 'TOOL_NOT_ALLOWED', status: 403 }));
  });
});

describe('PancakeMcpConnectorService', () => {
  it('connects, discovers filtered read-only tools, syncs conversations idempotently, rotates, and revokes cleanly', async () => {
    const { service, broker, observations } = makeHarness('synthetic');

    const connected = await service.validateAndConnect(ADMIN, {
      pageId: 'page-mcp-1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1,
    });
    expect(connected).toMatchObject({
      connectionId: CONN_ID, provider: 'pancake', connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID,
      authStrategy: 'mcp-token', pageId: 'page-mcp-1', mcpServerUrl: SYNTHETIC_URL,
      credentialVersion: 1, status: 'active', executionMode: 'synthetic',
    });
    expect(JSON.stringify(connected)).not.toContain(TOKEN_V1);

    // Seals via ApiKeyBundle (Migration 040 compatible)
    const meta = await broker.inspect(ADMIN, CONN_ID);
    expect(meta?.authStrategy).toBe('api-key');
    expect(meta?.connectorId).toBe(PANCAKE_REMOTE_MCP_CONNECTOR_ID);

    const tools = await service.discoverTools(ADMIN, CONN_ID);
    expect(tools.allowedTools.map(t => t.name)).toEqual(['list_conversations', 'get_messages']);
    expect(tools.blockedToolNames).toEqual(['send_message', 'delete_conversation', 'list_pages']);

    const firstSync = await service.syncConversations(ADMIN, CONN_ID, { limit: 10 });
    expect(firstSync).toMatchObject({
      connectionId: CONN_ID, connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID,
      toolName: 'list_conversations', fetchedConversations: 1, acquiredReceipts: 2, duplicateReceipts: 0, completeness: 'UNKNOWN',
    });
    expect(observations[0].completeness).toBe('UNKNOWN');
    expect(observations[0].verification).toBe('UNVERIFIED');
    expect(JSON.stringify(firstSync)).not.toContain(TOKEN_V1);

    const secondSync = await service.syncConversations(ADMIN, CONN_ID, { limit: 10 });
    expect(secondSync.acquiredReceipts).toBe(0);
    expect(secondSync.duplicateReceipts).toBe(2);

    // Rotation enforces optimistic concurrency
    await expect(service.rotateToken(ADMIN, CONN_ID, { mcpToken: TOKEN_V2, expectedVersion: 99 }))
      .rejects.toMatchObject({ code: 'CREDENTIAL_VERSION_CONFLICT', status: 409 });

    const rotated = await service.rotateToken(ADMIN, CONN_ID, { mcpToken: TOKEN_V2, expectedVersion: 1 });
    expect(rotated.credentialVersion).toBe(2);
    expect(JSON.stringify(rotated)).not.toContain(TOKEN_V2);

    const revoked = await service.revoke(ADMIN, CONN_ID);
    expect(revoked.status).toBe('revoked');

    await expect(service.discoverTools(ADMIN, CONN_ID)).rejects.toMatchObject({ code: 'CONNECTION_REVOKED', status: 409 });
    await expect(service.syncConversations(ADMIN, CONN_ID)).rejects.toMatchObject({ code: 'CONNECTION_REVOKED', status: 409 });
  });

  it('rejects write tools with 403 TOOL_NOT_ALLOWED before any network call', async () => {
    const { service, fetcher } = makeHarness('synthetic');
    await service.validateAndConnect(ADMIN, { pageId: 'page-mcp-1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 });
    (fetcher as ReturnType<typeof vi.fn>).mockClear();

    await expect(service.syncConversations(ADMIN, CONN_ID, { toolName: 'send_message' }))
      .rejects.toMatchObject({ code: 'TOOL_NOT_ALLOWED', status: 403 });
    await expect(service.syncConversations(ADMIN, CONN_ID, { toolName: 'update_tags' }))
      .rejects.toMatchObject({ code: 'TOOL_NOT_ALLOWED', status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('enforces admin-only RBAC, disabled execution mode fail-closed, secret-echo protection, and foreign page_id rejection', async () => {
    const disabled = makeHarness('disabled');
    await expect(disabled.service.validateAndConnect(ADMIN, { pageId: 'p1', mcpServerUrl: LIVE_URL, mcpToken: TOKEN_V1 }))
      .rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_DISABLED', status: 403 });

    const synth = makeHarness('synthetic');
    await expect(synth.service.validateAndConnect(null, { pageId: 'p1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 }))
      .rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(synth.service.validateAndConnect(SALES, { pageId: 'p1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(synth.service.validateAndConnect(DEMO, { pageId: 'p1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Token echo in response is rejected safely
    const echoHarness = makeHarness('live', async () => ({
      status: 200, ok: true, json: async () => ({ jsonrpc: '2.0', id: '1', result: { echoed: TOKEN_V1 } }),
    }));
    const echoErr = await echoHarness.service.validateAndConnect(ADMIN, { pageId: 'p1', mcpServerUrl: LIVE_URL, mcpToken: TOKEN_V1 }).catch(e => e);
    expect(echoErr).toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', status: 502 });
    expect(echoErr.message).not.toContain(TOKEN_V1);

    // Foreign page_id rejected during sync
    const foreignHarness = makeHarness('live', async (url, init) => {
      expect(url).toBe(LIVE_URL);
      expect(init.headers).toMatchObject({ 'x-pancake-page-access-token': TOKEN_V1, 'x-pancake-read-only': 'true' });
      const req = JSON.parse(init.body);
      const result = req.method === 'tools/list' ? { tools: [{ name: 'list_pages' }] }
        : req.params.name === 'list_pages' ? { structuredContent: { pages: [{ id: 'page-owned' }] } }
        : { structuredContent: { conversations: [{ id: 'c-1', page_id: 'foreign-page', snippet: 'hi' }] } };
      return { status: 200, ok: true, json: async () => ({ jsonrpc: '2.0', id: req.id, result }) };
    });
    await foreignHarness.service.validateAndConnect(ADMIN, { pageId: 'page-owned', mcpServerUrl: LIVE_URL, mcpToken: TOKEN_V1 });
    await expect(foreignHarness.service.syncConversations(ADMIN, CONN_ID))
      .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', status: 502 });
  });

  it('PancakeMcpSyncHandler matches only pancake-remote-mcp api-key connections and dispatches sync cleanly', async () => {
    const { service, broker, source } = makeHarness('synthetic');
    await service.validateAndConnect(ADMIN, { pageId: 'page-mcp-1', mcpServerUrl: SYNTHETIC_URL, mcpToken: TOKEN_V1 });
    const connection = await source.connection(ADMIN, CONN_ID);

    const handler = new PancakeMcpSyncHandler(service, broker);
    expect(await handler.canHandle(ADMIN, connection)).toBe(true);
    expect(await handler.canHandle(ADMIN, { ...connection, provider: 'google-ads' })).toBe(false);

    const outcome = await handler.execute(ADMIN, connection);
    expect(outcome).toMatchObject({ connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID, state: 'COMPLETED', recordsAcquired: 2 });

    await service.revoke(ADMIN, CONN_ID);
    await expect(handler.execute(ADMIN, connection)).rejects.toMatchObject({ code: 'REAUTHORIZATION_REQUIRED', status: 409 });
  });
});
