import { afterEach, describe, expect, it, vi } from 'vitest';
import { callStreamableHttpMcp, clearGovernedMcpCatalogCache, createGovernedMcpReader } from './governed-mcp-read';

const endpoint = 'https://mcp.example.test/ads';
const token = 'fixture-mcp-secret';
const allowed = new Set(['list_pages', 'get_pages']);
const read = createGovernedMcpReader(new Set([new URL(endpoint).origin]), allowed);

function useFixture() {
  const requests: { method: string; headers: Headers }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: URL, init: RequestInit) => {
    const headers = new Headers(init.headers);
    expect(init.redirect).toBe('manual');
    expect(headers.get('authorization')).toBe('Bearer ' + token);
    if (init.method === 'DELETE') {
      requests.push({ method: 'DELETE', headers });
      return new Response(null, { status: 204 });
    }
    const { id, method } = JSON.parse(init.body as string) as { id: number; method: string };
    requests.push({ method, headers });
    if (method === 'initialize') {
      return Response.json({ jsonrpc: '2.0', id, result: {
        protocolVersion: '2025-03-26', serverInfo: { name: 'fixture', version: '1' }, capabilities: { tools: {} },
      } }, { headers: { 'mcp-session-id': 'session-fixture' } });
    }
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (method === 'tools/list') {
      return Response.json({ jsonrpc: '2.0', id, result: { tools: [
        { name: 'list_pages', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
        { name: 'get_pages', inputSchema: { type: 'object' }, annotations: { destructiveHint: true } },
        { name: 'send_message', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
      ] } });
    }
    const answer = { jsonrpc: '2.0', id, result: { structuredContent: { pages: [{ id: 'page-1' }] } } };
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(
          'data: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n' +
          'data: ' + JSON.stringify(answer) + '\r\n\r\n',
        ));
      },
    });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
  }));
  return requests;
}

afterEach(() => {
  clearGovernedMcpCatalogCache();
  vi.unstubAllGlobals();
});

describe('governed Streamable HTTP MCP reader', () => {
  it('negotiates a session and reads the matching event without waiting for stream closure', async () => {
    const calls = useFixture();
    await expect(read(endpoint, token, 'tools/call', { name: 'list_pages', arguments: {} }))
      .resolves.toMatchObject({ structuredContent: { pages: [{ id: 'page-1' }] } });
    expect(calls.map(({ method }) => method)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'DELETE']);
    for (const call of calls.slice(1)) {
      expect(call.headers.get('mcp-session-id')).toBe('session-fixture');
      expect(call.headers.get('mcp-protocol-version')).toBe('2025-03-26');
    }
  });

  it.each(['send_message', 'get_pages', 'missing_tool'])('rejects %s before tools/call', async (name) => {
    const calls = useFixture();
    await expect(read(endpoint, token, 'tools/call', { name, arguments: {} })).rejects.toThrow('read-only contract');
    expect(calls.map(({ method }) => method)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'DELETE']);
  });

  it('rejects unapproved origins and URLs containing secrets without an outbound request', async () => {
    const calls = useFixture();
    for (const url of ['http://127.0.0.1/mcp', endpoint + '?token=value', 'https://mcp.example.test.invalid/mcp']) {
      await expect(read(url, token, 'initialize', {})).rejects.toThrow('Unapproved MCP endpoint');
    }
    expect(calls).toEqual([]);
  });

  it('handles >256KB tools/list catalogs, caches catalog across calls, and enforces layered meta-tool governance', async () => {
    const methods: string[] = [];
    const padding = 'x'.repeat(3000);
    const largeTools = Array.from({ length: 110 }, (_, i) => ({
      name: `meta_read_tool_${i}`,
      description: padding,
      inputSchema: { type: 'object' },
      annotations: { readOnlyHint: true },
    }));
    largeTools.push(
      { name: 'auth_advertiser_get', description: 'read advertisers', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
      { name: 'call_tool', description: 'layered dispatcher', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
    );

    vi.stubGlobal('fetch', vi.fn(async (_url: URL, init: RequestInit) => {
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      const { id, method, params } = JSON.parse(init.body as string) as { id: number; method: string; params?: Record<string, unknown> };
      methods.push(method);
      if (method === 'initialize') {
        return Response.json({
          jsonrpc: '2.0', id,
          result: { protocolVersion: '2025-03-26', serverInfo: { name: 'large-mcp' }, capabilities: { tools: {} } },
        });
      }
      if (method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (method === 'tools/list') {
        return Response.json({ jsonrpc: '2.0', id, result: { tools: largeTools } });
      }
      return Response.json({ jsonrpc: '2.0', id, result: { structuredContent: { ok: true, invoked: params?.name } } });
    }));

    const res1 = await callStreamableHttpMcp({
      url: endpoint,
      allowedOrigins: new Set([new URL(endpoint).origin]),
      allowedTools: new Set(['auth_advertiser_get']),
      token,
      allowLayeredMetaTools: true,
      method: 'tools/call',
      params: { name: 'call_tool', arguments: { tool_name: 'auth_advertiser_get', arguments: {} } },
    });
    expect(res1).toMatchObject({ structuredContent: { ok: true, invoked: 'call_tool' } });
    expect(methods.filter((m) => m === 'tools/list')).toHaveLength(1);

    // Second call uses cached catalog and avoids a redundant tools/list round-trip.
    await callStreamableHttpMcp({
      url: endpoint,
      allowedOrigins: new Set([new URL(endpoint).origin]),
      allowedTools: new Set(['auth_advertiser_get']),
      token,
      allowLayeredMetaTools: true,
      method: 'tools/call',
      params: { name: 'call_tool', arguments: { tool_name: 'auth_advertiser_get', arguments: {} } },
    });
    expect(methods.filter((m) => m === 'tools/list')).toHaveLength(1);

    // Mutating nested target via layered call_tool MUST be rejected fail-closed.
    await expect(callStreamableHttpMcp({
      url: endpoint,
      allowedOrigins: new Set([new URL(endpoint).origin]),
      allowedTools: new Set(['auth_advertiser_get']),
      token,
      allowLayeredMetaTools: true,
      method: 'tools/call',
      params: { name: 'call_tool', arguments: { tool_name: 'campaign_update_status', arguments: {} } },
    })).rejects.toThrow('read-only');
  });

  it('allows bounded same-origin 307 redirects and rejects cross-origin redirects fail-closed', async () => {
    let hop = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: URL, init: RequestInit) => {
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      if (url.pathname === '/ads' && hop === 0) {
        hop += 1;
        return new Response(null, { status: 307, headers: { location: '/ads-v2' } });
      }
      if (url.pathname === '/evil-redirect') {
        return new Response(null, { status: 307, headers: { location: 'https://evil.example.net/steal' } });
      }
      const { id, method } = JSON.parse(init.body as string) as { id: number; method: string };
      if (method === 'initialize') {
        return Response.json({ jsonrpc: '2.0', id, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'redir', version: '1' }, capabilities: { tools: {} } } });
      }
      if (method === 'notifications/initialized') return new Response(null, { status: 202 });
      return Response.json({ jsonrpc: '2.0', id, result: { tools: [] } });
    }));

    await expect(read(endpoint, token, 'tools/list', {})).resolves.toMatchObject({ tools: [] });
    await expect(read('https://mcp.example.test/evil-redirect', token, 'tools/list', {})).rejects.toThrow('Cross-origin');
  });
});
