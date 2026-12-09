import type { GovernedMcpRead } from '../../ports/governed-mcp-read';
import { McpRuntimeError } from '../../ports/mcp-runtime';
import { openStreamableHttpMcpSession } from './mcp-client-transport';
import { StreamableHttpRpcChannel } from './remote-mcp-http-client';

export function createGovernedMcpReader(
  origins: ReadonlySet<string>,
  allowedTools: ReadonlySet<string>,
): GovernedMcpRead {
  return async (url, token, method, params) => {
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' || !origins.has(endpoint.origin) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new McpRuntimeError('MCP_LIVE_TRANSPORT_FORBIDDEN', 403, 'Unapproved MCP endpoint');
    }
    const options = { timeoutMs: 10_000, signal: AbortSignal.timeout(10_000) };
    const session = await openStreamableHttpMcpSession(
      new StreamableHttpRpcChannel(endpoint, { authorization: 'Bearer ' + token }), options,
    );
    try {
      const tools = await session.listTools(options);
      const approved = tools.filter((tool) =>
        allowedTools.has(tool.name) && tool.annotations?.readOnlyHint !== false && tool.annotations?.destructiveHint !== true);
      let result: Record<string, unknown>;
      if (method === 'initialize') {
        if (!approved.length) throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'No approved read tools');
        result = { protocolVersion: session.protocolVersion };
      } else if (method === 'tools/list') {
        result = { tools };
      } else {
        const name = params.name;
        const args = params.arguments;
        if (typeof name !== 'string' || tools.filter((tool) => tool.name === name).length !== 1 ||
          !approved.some((tool) => tool.name === name) || !args || typeof args !== 'object' || Array.isArray(args)) {
          throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Tool is outside the read-only contract');
        }
        result = await session.callTool(name, args as Record<string, unknown>, options);
      }
      if (JSON.stringify(result).includes(token)) {
        throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'MCP response failed safety check');
      }
      return result;
    } finally {
      await session.close();
    }
  };
}
