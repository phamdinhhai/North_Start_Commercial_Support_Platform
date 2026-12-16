import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { callStreamableHttpMcp } from '../../adapters/mcp-sdk/governed-mcp-read';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import {
  OAuthFlowError, type OAuthAppFamily, type OAuthAuthorizationStateScope,
  type OAuthAuthorizationStateSecret, type WorkspaceOAuthApp, type WorkspaceOAuthConfigStore,
} from '../../ports/workspace-oauth-config';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import {
  buildGoogleAdsFastMcpSearchArgs, GoogleAdsMcpConnectorService, resolveAllowedGoogleAdsMcpUrl,
} from './google-ads-mcp-connector.service';
import { OAuthAuthorizationFlowService } from './oauth-authorization-flow';
import {
  filterAllowedReadOnlyMcpTools, OFFICIAL_MCP_PROFILES, validateOfficialMcpEndpointUrl,
} from './official-mcp-profiles';
import { PancakeMcpConnectorService, PancakeMcpSyncHandler, resolveAllowedPancakeMcpUrl } from './pancake-mcp-connector.service';
import { resolveMcpOAuthEndpoints } from './universal-remote-mcp-helpers';
import {
  UniversalMcpSyncHandler, UniversalRemoteMcpService, type UniversalMcpSourcePort,
} from './universal-remote-mcp.service';

const ADMIN: AuthContext = { workspaceId: 'ws-mcp-e2e', userId: 'u-admin-1', role: 'admin', isDemo: false };
const META_TOKEN = 'meta_sys_token_secret_0123456789';
const TIKTOK_TOKEN = 'tiktok_mcp_token_secret_01234567';
const PANCAKE_CHAT_TOKEN = 'pk_chat_mcp_secret_0123456789';
const PANCAKE_POS_KEY = 'pk_pos_apikey_secret_0123456789';
const GOOGLE_TOKEN = 'gads_sidecar_secret_0123456789';

interface RecordedCalls {
  metaConversationArgs: Record<string, unknown> | null;
  tiktokDcrBody: Record<string, unknown> | null;
  tokenExchangeBodies: string[];
  posHeaders: Record<string, string | string[] | undefined>[];
}

function createLoopbackMcpOAuthServer() {
  const recorded: RecordedCalls = { metaConversationArgs: null, tiktokDcrBody: null, tokenExchangeBodies: [], posHeaders: [] };
  const readBody = (req: IncomingMessage) => new Promise<string>((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
  const sendJson = (res: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...extraHeaders });
    res.end(JSON.stringify(body));
  };

  const server = createServer(async (req, res) => {
    const url = req.url ?? '/';
    const rawBody = req.method === 'POST' ? await readBody(req) : '';
    if (req.method === 'DELETE') { res.writeHead(204); res.end(); return; }

    // TikTok RFC 7591 DCR endpoint
    if (url.endsWith('/oauth/register/')) {
      recorded.tiktokDcrBody = JSON.parse(rawBody) as Record<string, unknown>;
      return sendJson(res, 201, {
        client_id: 'dcr_tiktok_public_client_99',
        token_endpoint_auth_method: 'none',
      });
    }
    // OAuth token exchange endpoints
    if (url.endsWith('/oauth/token/')) {
      recorded.tokenExchangeBodies.push(rawBody);
      const isMeta = url.includes('/meta/');
      return sendJson(res, 200, {
        access_token: isMeta ? META_TOKEN : TIKTOK_TOKEN,
        refresh_token: 'mcp_refresh_tok_0123456789',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    }

    const rpc = JSON.parse(rawBody) as { id?: number; method: string; params?: Record<string, unknown> };
    if (rpc.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
    if (rpc.method === 'initialize') {
      return sendJson(res, 200, {
        jsonrpc: '2.0', id: rpc.id,
        result: { protocolVersion: '2025-06-18', serverInfo: { name: 'loopback-mcp', version: '1.0' }, capabilities: { tools: {} } },
      }, { 'mcp-session-id': 'sess-loopback-1' });
    }

    if (url.startsWith('/meta/mcp')) {
      if (req.headers.authorization !== `Bearer ${META_TOKEN}`) return sendJson(res, 401, { error: 'unauthorized' });
      if (rpc.method === 'tools/list') {
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: rpc.id,
          result: {
            tools: [
              { name: 'ads_get_ad_accounts', description: 'List ad accounts', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'ads_insights_performance_trend', description: 'Read trends', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'ads_create_campaign', description: 'Mutate', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'ads_get_creatives', description: 'Bad hint', inputSchema: { type: 'object' }, annotations: { destructiveHint: true } },
            ],
          },
        });
      }
      if (rpc.method === 'tools/call' && rpc.params?.name === 'ads_get_ad_accounts') {
        recorded.metaConversationArgs = (rpc.params.arguments ?? {}) as Record<string, unknown>;
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: rpc.id,
          result: { structuredContent: { ad_accounts: [{ id: 'act_77001', name: 'VN Scale Account', currency: 'VND' }] } },
        });
      }
    }

    if (url.startsWith('/tiktok/mcp')) {
      if (req.headers.authorization !== `Bearer ${TIKTOK_TOKEN}`) return sendJson(res, 401, { error: 'unauthorized' });
      if (rpc.method === 'tools/list') {
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: rpc.id,
          result: {
            tools: [
              { name: 'auth_advertiser_get', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'report_integrated_get', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'campaign_update_status', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } },
            ],
          },
        });
      }
      if (rpc.method === 'tools/call' && rpc.params?.name === 'auth_advertiser_get') {
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: rpc.id,
          result: { structuredContent: { data: { list: [{ advertiser_id: '7100000123', advertiser_name: 'TikTok VN Main' }] } } },
        });
      }
    }

    if (url.startsWith('/pancake-chat/mcp')) {
      const token = req.headers['x-pancake-page-access-token'] ?? req.headers['x-pancake-user-access-token'];
      if (token !== PANCAKE_CHAT_TOKEN || req.headers['x-pancake-read-only'] !== 'true' || req.headers.authorization) {
        return sendJson(res, 401, { error: 'unauthorized' });
      }
      if (rpc.method === 'tools/list') {
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: rpc.id,
          result: {
            tools: [
              { name: 'list_pages', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'send_message', inputSchema: { type: 'object' }, annotations: { destructiveHint: true } },
            ],
          },
        });
      }
      if (rpc.params?.name === 'list_conversations') {
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: rpc.id,
          result: { structuredContent: { conversations: [
            { id: 'conv-native', page_id: 'page-vn-01', messages: [{ id: 'native-message', message: 'Fixture message' }] },
            { id: 'conv-summary', page_id: 'page-vn-01', snippet: 'Preview only' },
          ] } },
        });
      }
      return sendJson(res, 200, {
        jsonrpc: '2.0', id: rpc.id,
        result: { structuredContent: { pages: [{ page_id: 'page-vn-01', name: 'North Start Official Page' }] } },
      });
    }

    if (url.startsWith('/pancake-pos/mcp')) {
      recorded.posHeaders.push({ ...req.headers });
      const okKey = req.headers['x-api-key'] === PANCAKE_POS_KEY || req.headers.authorization === `Bearer ${PANCAKE_POS_KEY}`;
      if (!okKey) return sendJson(res, 401, { error: 'unauthorized' });
      if (rpc.method === 'tools/list') {
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: rpc.id,
          result: {
            tools: [
              { name: 'pos_shop', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'pos_order', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'create_order', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
            ],
          },
        });
      }
      return sendJson(res, 200, {
        jsonrpc: '2.0', id: rpc.id,
        result: { structuredContent: { shops: [{ shop_id: 'shop-8801', name: 'HCM Flagship POS' }] } },
      });
    }

    if (url.startsWith('/google-ads/mcp')) {
      if (req.headers.authorization !== `Bearer ${GOOGLE_TOKEN}`) return sendJson(res, 401, { error: 'unauthorized' });
      if (rpc.method === 'tools/list') {
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: rpc.id,
          result: {
            tools: [
              { name: 'customers_list_accessible_customers', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'search_search', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
              { name: 'mutate_budget', inputSchema: { type: 'object' }, annotations: { destructiveHint: true } },
            ],
          },
        });
      }
      return sendJson(res, 200, {
        jsonrpc: '2.0', id: rpc.id,
        result: { structuredContent: { resourceNames: ['customers/1234567890'] } },
      });
    }

    if (url.startsWith('/echo/mcp')) {
      if (rpc.method === 'tools/list') {
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: rpc.id,
          result: { tools: [{ name: 'list_pages', description: `leaked ${PANCAKE_CHAT_TOKEN}`, inputSchema: { type: 'object' } }] },
        });
      }
    }

    sendJson(res, 404, { error: 'not_found' });
  });

  return { server, recorded };
}

function createInMemoryWorkspaceOAuthStore(): WorkspaceOAuthConfigStore {
  const apps = new Map<string, WorkspaceOAuthApp>();
  const states = new Map<string, { scope: OAuthAuthorizationStateScope; secret: OAuthAuthorizationStateSecret; consumed: boolean }>();
  return {
    get: async (actor, family: OAuthAppFamily) => apps.get(`${actor.workspaceId}:${family}`) ?? null,
    put: async (actor, family, input) => {
      const saved: WorkspaceOAuthApp = { clientId: input.clientId, clientSecret: input.clientSecret ?? 'sec_default_12345678', redirectBaseUrl: input.redirectBaseUrl };
      apps.set(`${actor.workspaceId}:${family}`, saved);
      return saved;
    },
    delete: async (actor, family) => { apps.delete(`${actor.workspaceId}:${family}`); },
    storeState: async (_actor, scope, secret) => { states.set(scope.stateHash, { scope, secret, consumed: false }); },
    consumeState: async (actor, scope) => {
      const entry = states.get(scope.stateHash);
      if (!entry) throw new OAuthFlowError('OAUTH_STATE_INVALID', 400, 'invalid');
      if (entry.consumed) throw new OAuthFlowError('OAUTH_STATE_REPLAYED', 400, 'replayed');
      if (entry.scope.workspaceId !== actor.workspaceId || entry.scope.userId !== actor.userId || entry.scope.connectorId !== scope.connectorId) {
        throw new OAuthFlowError('OAUTH_STATE_MISMATCH', 403, 'mismatch');
      }
      entry.consumed = true;
      return entry.secret;
    },
  };
}

function createMemorySource(): { source: UniversalMcpSourcePort; connections: Map<string, SourceConnection> } {
  const connections = new Map<string, SourceConnection>();
  let seq = 0;
  const source: UniversalMcpSourcePort = {
    createConnection: vi.fn(async (ctx, input) => {
      seq += 1;
      const id = `00000000-0000-4000-8000-00000000000${seq}`;
      const conn: SourceConnection = {
        id, workspaceId: ctx.workspaceId, provider: input.provider, route: input.route,
        pageId: input.pageId, status: 'active', health: 'SYNTHETIC_ONLY',
      };
      connections.set(id, conn);
      return conn;
    }),
    connection: vi.fn(async (_ctx, id) => {
      const c = connections.get(id);
      if (!c) throw new Error('missing');
      return c;
    }),
    revokeConnection: vi.fn(async (_ctx, id) => {
      const c = connections.get(id)!;
      const revoked = { ...c, status: 'revoked' as const };
      connections.set(id, revoked);
      return revoked;
    }),
  };
  return { source, connections };
}

describe('UniversalRemoteMcpService — Loopback Streamable HTTP MCP + OAuth + DCR E2E', () => {
  const { server, recorded } = createLoopbackMcpOAuthServer();
  let baseUrl = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces triple-gate read-only tool filter and SSRF URL pinning across all 5 official profiles', () => {
    const filtered = filterAllowedReadOnlyMcpTools(OFFICIAL_MCP_PROFILES['meta-ads-mcp'], [
      { name: 'ads_get_ad_accounts', description: 'ok', annotations: { readOnlyHint: true } },
      { name: 'ads_create_campaign', description: 'mutating verb', annotations: { readOnlyHint: true } },
      { name: 'ads_get_creatives', description: 'destructive', annotations: { destructiveHint: true } },
      { name: 'ads_get_user_pages', description: 'not readonly', annotations: { readOnlyHint: false } },
      { name: 'unlisted_read_tool', description: 'unlisted', annotations: { readOnlyHint: true } },
    ]);
    expect(filtered.allowedTools.map((t) => t.name)).toEqual(['ads_get_ad_accounts']);
    expect(filtered.blockedToolNames).toEqual([
      'ads_create_campaign', 'ads_get_creatives', 'ads_get_user_pages', 'unlisted_read_tool',
    ]);

    // Live SSRF pinning
    expect(validateOfficialMcpEndpointUrl(OFFICIAL_MCP_PROFILES['meta-ads-mcp'], 'live', 'https://mcp.facebook.com/ads')).toBe('https://mcp.facebook.com/ads');
    expect(validateOfficialMcpEndpointUrl(OFFICIAL_MCP_PROFILES['meta-ads-mcp'], 'live', 'https://evil.example.com/ads')).toBeNull();
    expect(validateOfficialMcpEndpointUrl(OFFICIAL_MCP_PROFILES['tiktok-ads-mcp'], 'live', 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer')).toBe('https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer');
    expect(validateOfficialMcpEndpointUrl(OFFICIAL_MCP_PROFILES['tiktok-ads-mcp'], 'live', 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat')).toBe('https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat');
    expect(validateOfficialMcpEndpointUrl(OFFICIAL_MCP_PROFILES['tiktok-ads-mcp'], 'live', 'https://business-api.tiktok.com/open_mcp/evil')).toBeNull();
    expect(() => resolveAllowedPancakeMcpUrl('live', 'https://mcp-pancake.biz/mcp')).toThrowError();
    expect(resolveAllowedPancakeMcpUrl('live', 'https://mcp.pancake.biz/mcp')).toBe('https://mcp.pancake.biz/mcp');
    expect(() => resolveAllowedPancakeMcpUrl('live', 'https://mcp-pos.pancake.biz/mcp')).toThrowError();

    // Google Ads self-hosted sidecar allows public HTTPS, rejects metadata & private IPs
    expect(resolveAllowedGoogleAdsMcpUrl('live', 'https://ads-mcp.company.example/mcp')).toBe('https://ads-mcp.company.example/mcp');
    for (const bad of ['https://169.254.169.254/mcp', 'https://10.0.0.5/mcp', 'https://192.168.1.9/mcp', 'https://172.16.0.4/mcp', 'https://127.0.0.1/mcp', 'https://evil.invalid/mcp']) {
      expect(() => resolveAllowedGoogleAdsMcpUrl('live', bad)).toThrowError();
    }
  });

  it.each(['tt-ads-mcp-layer', 'tt-ads-mcp-flat'])('uses the official TikTok OAuth endpoints for %s', (server) => {
    const endpoint = `https://business-api.tiktok.com/open_mcp/${server}`;
    expect(resolveMcpOAuthEndpoints(OFFICIAL_MCP_PROFILES['tiktok-ads-mcp'], 'live', endpoint, {})).toEqual({
      authorizeUrl: 'https://business-api.tiktok.com/portal/mcp-tt4b-authorize',
      tokenUrl: `${endpoint}/oauth/token`,
      dcrRegisterUrl: `${endpoint}/oauth/register`,
    });
  });

  it('completes Meta Ads MCP OAuth 2.1 + PKCE + RFC 8707 + 20-char client_conversation_id + grant bridge + Bearer flow', async () => {
    const wsStore = createInMemoryWorkspaceOAuthStore();
    await wsStore.put(ADMIN, 'meta', { clientId: 'meta_app_901', clientSecret: 'meta_sec_90123456', redirectBaseUrl: 'http://127.0.0.1:3000' });
    const { source } = createMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const storeCredential = vi.spyOn(broker, 'store');
    const service = new UniversalRemoteMcpService({
      source, broker, workspaceConfig: wsStore, mcpCaller: callStreamableHttpMcp,
      env: { DEPLOYMENT_MODE: 'local', PUBLIC_BASE_URL: 'http://127.0.0.1:3000' },
      resolveRuntime: () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    });
    const oauthFlow = new OAuthAuthorizationFlowService({
      env: { DEPLOYMENT_MODE: 'local', PUBLIC_BASE_URL: 'http://127.0.0.1:3000' },
      mcpGrantBridge: service.createOAuthGrantBridge(),
    });

    const profiles = await service.listProfiles(ADMIN);
    expect(profiles.profiles).toHaveLength(5);
    expect(profiles.profiles.find((p) => p.connectorId === 'meta-ads-mcp')).toMatchObject({ configured: true, source: 'workspace', supportsOAuth: true, readOnlyToolCount: 14 });
    expect(profiles.profiles.find((p) => p.connectorId === 'tiktok-ads-mcp')).toMatchObject({ configured: true, source: 'dcr_automatic', supportsDcr: true, readOnlyToolCount: 16 });

    const started = await service.startOAuth(ADMIN, 'meta-ads-mcp', { endpointUrl: `${baseUrl}/meta/mcp` });
    expect(started.dcrUsed).toBe(false);
    const authParsed = new URL(started.authorizeUrl);
    expect(authParsed.searchParams.get('scope')).toBe('ads_mcp_management,ads_read');
    expect(authParsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authParsed.searchParams.get('resource')).toBe(`${baseUrl}/meta/mcp`);
    const rawState = authParsed.searchParams.get('state')!;

    const cb = await service.handleOAuthCallback({ connectorId: 'meta-ads-mcp', query: { code: 'meta_code_1', state: rawState }, actor: ADMIN });
    expect(cb.ok).toBe(true);
    expect(cb.redirectUrl).toContain(`oauthGrant=${cb.grantId}`);
    expect(recorded.metaConversationArgs?.scheduled_task_run).toBe(true);
    expect(String(recorded.metaConversationArgs?.client_conversation_id)).toMatch(/^[A-Za-z0-9]{20}$/);

    // Replay state fails closed
    const replay = await service.handleOAuthCallback({ connectorId: 'meta-ads-mcp', query: { code: 'meta_code_1', state: rawState }, actor: ADMIN });
    expect(replay.ok).toBe(false);
    expect(replay.errorCode).toBe('OAUTH_STATE_REPLAYED');

    // Grant bridges cleanly through OAuthAuthorizationFlowService
    const grantResources = await oauthFlow.discoverGrantResources(ADMIN, cb.grantId!);
    expect(grantResources.resources).toHaveLength(1);
    expect(grantResources.resources[0].resourceId).toBe('act_77001');
    await expect(oauthFlow.activateGrant(ADMIN, cb.grantId!, { resourceId: 'act_99999' })).rejects.toMatchObject({
      code: 'OAUTH_RESOURCE_NOT_AUTHORIZED',
      status: 403,
      message: 'Selected resourceId is not in the provider-authorized resource list for this grant',
    });
    expect(source.createConnection).not.toHaveBeenCalled();
    expect(storeCredential).not.toHaveBeenCalled();

    const activated = await oauthFlow.activateGrant(ADMIN, cb.grantId!, { resourceId: ' act_77001 ' });
    expect(activated.status).toBe('ACTIVE');
    expect(activated.resourceId).toBe('act_77001');
    expect(source.createConnection).toHaveBeenCalledOnce();
    expect(storeCredential).toHaveBeenCalledOnce();

    // Direct System User Bearer discover does NOT store token, connect persists encrypted bundle
    const disc = await service.discover(ADMIN, 'meta-ads-mcp', { endpointUrl: `${baseUrl}/meta/mcp`, token: META_TOKEN });
    expect(disc.allowedReadOnlyTools.map((t) => t.name)).toEqual(['ads_get_ad_accounts', 'ads_insights_performance_trend']);
    expect(disc.blockedToolNames).toEqual(['ads_create_campaign', 'ads_get_creatives']);
    expect(disc.resources[0].resourceId).toBe('act_77001');
    expect(JSON.stringify(disc)).not.toContain(META_TOKEN);

    const conn = await service.connect(ADMIN, 'meta-ads-mcp', { endpointUrl: `${baseUrl}/meta/mcp`, token: META_TOKEN, resourceId: 'act_77001' });
    expect(conn).toMatchObject({ provider: 'meta-ads', connectorId: 'meta-ads-mcp', authStrategy: 'mcp-token', resourceId: 'act_77001', status: 'active' });
    expect(JSON.stringify(conn)).not.toContain(META_TOKEN);
  });

  it('completes TikTok MCP DCR and OAuth, and reports unavailable synchronization', async () => {
    const wsStore = createInMemoryWorkspaceOAuthStore();
    const { source, connections } = createMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const service = new UniversalRemoteMcpService({
      source, broker, workspaceConfig: wsStore, mcpCaller: callStreamableHttpMcp,
      env: { DEPLOYMENT_MODE: 'local', PUBLIC_BASE_URL: 'http://127.0.0.1:3000' },
      resolveRuntime: () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    });

    const started = await service.startOAuth(ADMIN, 'tiktok-ads-mcp', { endpointUrl: `${baseUrl}/tiktok/mcp` });
    expect(started.dcrUsed).toBe(true);
    expect(recorded.tiktokDcrBody).toMatchObject({ token_endpoint_auth_method: 'none', scope: 'mcp:tt4b' });
    const authParsed = new URL(started.authorizeUrl);
    expect(authParsed.origin + authParsed.pathname).toBe(`${baseUrl}/tiktok/mcp/oauth/authorize/`);
    expect(authParsed.searchParams.get('client_id')).toBe('dcr_tiktok_public_client_99');
    expect(authParsed.searchParams.get('scope')).toBe('mcp:tt4b');
    expect(authParsed.searchParams.get('resource')).toBe(`${baseUrl}/tiktok/mcp`);

    const cb = await service.handleOAuthCallback({
      connectorId: 'tiktok-ads-mcp',
      query: { code: 'tt_code_1', state: authParsed.searchParams.get('state')! },
      actor: ADMIN,
    });
    expect(cb.ok).toBe(true);
    expect(cb.resources?.[0]).toMatchObject({ resourceId: '7100000123', resourceName: 'TikTok VN Main' });

    const activated = await service.activatePendingGrant(ADMIN, cb.grantId!, { resourceId: '7100000123' });
    expect(activated).toMatchObject({ provider: 'tiktok-ads', connectorId: 'tiktok-ads-mcp', resourceId: '7100000123', status: 'active' });

    const handler = new UniversalMcpSyncHandler('tiktok-ads-mcp', service, broker);
    const storedConn = connections.get(activated.connectionId)!;
    expect(await handler.canHandle(ADMIN, storedConn)).toBe(true);
    const outcome = await handler.execute(ADMIN, storedConn);
    expect(outcome).toMatchObject({
      connectorId: 'tiktok-ads-mcp', state: 'FAILED', errorCode: 'SYNC_NOT_SUPPORTED', recordsAcquired: 0,
      counts: { recordsPersisted: 0, newlyAdmitted: 0 }, completeness: 'UNKNOWN',
    });
  });

  it('qualifies Pancake Chat read-only headers, Pancake POS auth and Google Ads FastMCP schema', async () => {
    const { source } = createMemorySource();
    const broker = new AesGcmCredentialBroker(randomBytes(32));
    const service = new UniversalRemoteMcpService({
      source, broker, mcpCaller: callStreamableHttpMcp,
      resolveRuntime: () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    });

    // Pancake Chat Page Token and explicit read-only header.
    const chatDisc = await service.discover(ADMIN, 'pancake-remote-mcp', {
      endpointUrl: `${baseUrl}/pancake-chat/mcp`,
      authHeaderMode: 'x-pancake-page-access-token',
      token: PANCAKE_CHAT_TOKEN,
    });
    expect(chatDisc.resources[0]).toMatchObject({ resourceId: 'page-vn-01', resourceName: 'North Start Official Page' });
    expect(chatDisc.blockedToolNames).toEqual(['send_message']);
    await expect(service.connect(ADMIN, 'pancake-remote-mcp', {
      endpointUrl: `${baseUrl}/pancake-chat/mcp`,
      authHeaderMode: 'x-pancake-page-access-token',
      token: PANCAKE_CHAT_TOKEN,
      resourceId: 'foreign-page',
    })).rejects.toMatchObject({ code: 'OAUTH_RESOURCE_NOT_AUTHORIZED' });
    const chatConn = await service.connect(ADMIN, 'pancake-remote-mcp', {
      endpointUrl: `${baseUrl}/pancake-chat/mcp`, token: PANCAKE_CHAT_TOKEN,
      authHeaderMode: 'x-pancake-user-access-token', resourceId: 'page-vn-01',
    });
    const intake = vi.fn().mockResolvedValue({ disposition: 'stored' });
    const chatSync = new PancakeMcpSyncHandler(new PancakeMcpConnectorService(
      { ...source, intake }, broker, undefined,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    ), broker);
    const storedChat = await source.connection(ADMIN, chatConn.connectionId);
    expect(await chatSync.canHandle(ADMIN, storedChat)).toBe(true);
    expect(await chatSync.execute(ADMIN, storedChat)).toMatchObject({ counts: { recordsPersisted: 1 } });
    expect(intake).toHaveBeenCalledExactlyOnceWith(ADMIN, chatConn.connectionId,
      expect.objectContaining({ native: expect.objectContaining({ messageId: 'native-message' }) }),
      { claimResponsibility: false });

    // Pancake POS X-Api-Key + Bearer
    const posDisc = await service.discover(ADMIN, 'pancake-pos-mcp', { endpointUrl: `${baseUrl}/pancake-pos/mcp`, authHeaderMode: 'x-api-key', token: PANCAKE_POS_KEY });
    expect(posDisc.resources[0]).toMatchObject({ resourceId: 'shop-8801', resourceName: 'HCM Flagship POS' });
    expect(recorded.posHeaders.some((h) => h['x-api-key'] === PANCAKE_POS_KEY)).toBe(true);
    const posConn = await service.connect(ADMIN, 'pancake-pos-mcp', { endpointUrl: `${baseUrl}/pancake-pos/mcp`, authHeaderMode: 'authorization-bearer', token: PANCAKE_POS_KEY, resourceId: 'shop-8801' });
    expect(posConn).toMatchObject({ provider: 'pancake', connectorId: 'pancake-pos-mcp', resourceId: 'shop-8801', status: 'active' });

    // PancakeMcpConnectorService x-api-key header forwarding
    const pkFetch = vi.fn(async (_url: string, init: { headers: Record<string, string>; body: string }) => {
      expect(init.headers['x-api-key']).toBe(PANCAKE_POS_KEY);
      expect(init.headers.authorization).toBeUndefined();
      return { status: 200, ok: true, json: async () => ({ jsonrpc: '2.0', id: '1', result: { protocolVersion: '2025-06-18' } }) };
    });
    const pkSvc = new PancakeMcpConnectorService(
      { ...source, intake: vi.fn() }, broker, pkFetch,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    await pkSvc.validateAndConnect(ADMIN, { pageId: 'shop-8801', mcpServerUrl: `${baseUrl}/pancake-pos/mcp`, mcpToken: PANCAKE_POS_KEY, authHeaderMode: 'x-api-key' });
    expect(pkFetch).toHaveBeenCalledTimes(1);

    // Google Ads Sidecar discover + connect + FastMCP structured search_search schema
    const gDisc = await service.discover(ADMIN, 'google-ads-mcp', { endpointUrl: `${baseUrl}/google-ads/mcp`, token: GOOGLE_TOKEN });
    expect(gDisc.resources[0]).toMatchObject({ resourceId: '1234567890' });
    const gConn = await service.connect(ADMIN, 'google-ads-mcp', { endpointUrl: `${baseUrl}/google-ads/mcp`, token: GOOGLE_TOKEN, resourceId: '123-456-7890', loginCustomerId: '987-654-3210' });
    expect(gConn).toMatchObject({ provider: 'google-ads', connectorId: 'google-ads-mcp', resourceId: '1234567890', status: 'active' });

    const fastArgs = buildGoogleAdsFastMcpSearchArgs({ customerId: '1234567890', limit: 25, asOf: new Date('2026-12-09T00:00:00Z'), toolName: 'search_search', loginCustomerId: '9876543210' });
    expect(fastArgs).toMatchObject({ customer_id: '1234567890', resource: 'campaign', limit: 25, login_customer_id: '9876543210' });
    expect(Array.isArray(fastArgs.fields)).toBe(true);
    expect(Array.isArray(fastArgs.conditions)).toBe(true);
    expect(fastArgs.query).toBeUndefined();

    // GoogleAdsMcpConnectorService sends structured schema on search_search
    let capturedArgs: Record<string, unknown> | undefined;
    const gFetcher = vi.fn(async (_url: string, init: { body: string }) => {
      const req = JSON.parse(init.body) as { method: string; id: string; params?: { arguments?: Record<string, unknown> } };
      if (req.method === 'tools/list') return { status: 200, ok: true, json: async () => ({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'search_search', annotations: { readOnlyHint: true } }] } }) };
      capturedArgs = req.params?.arguments;
      return { status: 200, ok: true, json: async () => ({ jsonrpc: '2.0', id: req.id, result: { structuredContent: { results: [] } } }) };
    });
    const gSvc = new GoogleAdsMcpConnectorService(
      source, broker, gFetcher,
      () => ({ deploymentMode: 'test', providerExecutionMode: 'synthetic', liveProvidersAuthorized: false }),
    );
    const gBound = await gSvc.validateAndConnect(ADMIN, { customerId: '1234567890', mcpServerUrl: `${baseUrl}/google-ads/mcp`, mcpToken: GOOGLE_TOKEN, loginCustomerId: '9876543210' });
    await gSvc.syncCampaigns(ADMIN, gBound.connectionId, { limit: 15, toolName: 'search_search' });
    expect(capturedArgs).toMatchObject({ customer_id: '1234567890', resource: 'campaign', limit: 15, login_customer_id: '9876543210' });

    // Secret echo rejected
    await expect(service.discover(ADMIN, 'pancake-remote-mcp', { endpointUrl: `${baseUrl}/echo/mcp`, token: PANCAKE_CHAT_TOKEN }))
      .rejects.toMatchObject({ status: 502 });
  });
});
