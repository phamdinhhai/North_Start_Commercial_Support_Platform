import type { GovernedMcpRead } from '../../ports/governed-mcp-read';
import { McpRuntimeError } from '../../ports/mcp-runtime';
import { openStreamableHttpMcpSession } from './mcp-client-transport';
import { StreamableHttpRpcChannel } from './remote-mcp-http-client';

const MUTATING_VERB_RE = /(create|update|delete|remove|mutate|write|send|publish|pause|resume|set_|add_|edit_|tag_)/i;

export type McpHttpAuthHeaderMode =
  | 'authorization-bearer'
  | 'x-api-key'
  | 'x-pancake-page-access-token'
  | 'x-pancake-user-access-token';

export interface GovernedMcpReaderOptions {
  readonly authHeaderMode?: McpHttpAuthHeaderMode;
  readonly allowSelfHostedHttps?: boolean;
  readonly fixedHeaders?: Readonly<Record<string, string>>;
}

export interface StreamableHttpMcpCallInput {
  readonly url: string;
  readonly token: string;
  readonly authHeaderMode?: McpHttpAuthHeaderMode;
  readonly fixedHeaders?: Readonly<Record<string, string>>;
  readonly method: 'initialize' | 'tools/list' | 'tools/call';
  readonly params: Readonly<Record<string, unknown>>;
  readonly allowedOrigins?: ReadonlySet<string> | null;
  readonly allowSelfHostedHttps?: boolean;
  readonly allowLoopbackHttp?: boolean;
  readonly allowedTools: ReadonlySet<string>;
  readonly timeoutMs?: number;
}

function isForbiddenSelfHostedHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || (!host.includes('.') && !host.includes(':'))) return true;
  if (
    host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    host.endsWith('.internal') || host.endsWith('.invalid') || host === '169.254.169.254' ||
    host === 'mcp.googleads.googleapis.com' || host.endsWith('.googleapis.com')
  ) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return true;
  }
  if (host.includes(':') && (host === '::1' || host === '::' || /^(?:fc|fd|fe8|fe9|fea|feb|::ffff:)/i.test(host))) return true;
  return false;
}

function resolveGovernedEndpoint(input: StreamableHttpMcpCallInput): URL {
  let endpoint: URL;
  try {
    endpoint = new URL(input.url);
  } catch {
    throw new McpRuntimeError('MCP_LIVE_TRANSPORT_FORBIDDEN', 403, 'Unapproved MCP endpoint');
  }
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname.includes('..')) {
    throw new McpRuntimeError('MCP_LIVE_TRANSPORT_FORBIDDEN', 403, 'Unapproved MCP endpoint');
  }
  if (input.allowLoopbackHttp && endpoint.protocol === 'http:' && (endpoint.hostname === '127.0.0.1' || endpoint.hostname === 'localhost')) {
    return endpoint;
  }
  if (endpoint.protocol !== 'https:') {
    throw new McpRuntimeError('MCP_LIVE_TRANSPORT_FORBIDDEN', 403, 'Unapproved MCP endpoint');
  }
  const inOrigins = Boolean(input.allowedOrigins?.has(endpoint.origin));
  const selfHostedOk = Boolean(input.allowSelfHostedHttps && !isForbiddenSelfHostedHost(endpoint.hostname));
  if (!inOrigins && !selfHostedOk) {
    throw new McpRuntimeError('MCP_LIVE_TRANSPORT_FORBIDDEN', 403, 'Unapproved MCP endpoint');
  }
  return endpoint;
}

export async function callStreamableHttpMcp(input: StreamableHttpMcpCallInput): Promise<Record<string, unknown>> {
  const endpoint = resolveGovernedEndpoint(input);
  const timeoutMs = input.timeoutMs ?? 10_000;
  const options = { timeoutMs, signal: AbortSignal.timeout(timeoutMs) };
  const authHeaders: Record<string, string> = {
    ...(input.fixedHeaders ?? {}),
    ...(input.authHeaderMode === 'x-api-key'
      ? { 'x-api-key': input.token }
      : input.authHeaderMode === 'x-pancake-page-access-token'
        ? { 'x-pancake-page-access-token': input.token }
        : input.authHeaderMode === 'x-pancake-user-access-token'
          ? { 'x-pancake-user-access-token': input.token }
          : { authorization: 'Bearer ' + input.token }),
  };
  const session = await openStreamableHttpMcpSession(new StreamableHttpRpcChannel(endpoint, authHeaders), options);
  try {
    const tools = await session.listTools(options);
    const approved = tools.filter((tool) =>
      input.allowedTools.has(tool.name) &&
      !MUTATING_VERB_RE.test(tool.name) &&
      tool.annotations?.readOnlyHint !== false &&
      tool.annotations?.destructiveHint !== true);
    let result: Record<string, unknown>;
    if (input.method === 'initialize') {
      if (!approved.length) throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'No approved read tools');
      result = { protocolVersion: session.protocolVersion, serverInfo: session.server };
    } else if (input.method === 'tools/list') {
      result = { tools };
    } else {
      const name = input.params.name;
      const args = input.params.arguments;
      if (typeof name !== 'string' || tools.filter((tool) => tool.name === name).length !== 1 ||
        !approved.some((tool) => tool.name === name) || !args || typeof args !== 'object' || Array.isArray(args)) {
        throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Tool is outside the read-only contract');
      }
      result = await session.callTool(name, args as Record<string, unknown>, options);
    }
    if (JSON.stringify(result).includes(input.token)) {
      throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'MCP response failed safety check');
    }
    return result;
  } finally {
    await session.close();
  }
}

export function createGovernedMcpReader(
  origins: ReadonlySet<string>,
  allowedTools: ReadonlySet<string>,
  options: GovernedMcpReaderOptions = {},
): GovernedMcpRead {
  return (url, token, method, params) =>
    callStreamableHttpMcp({
      url,
      token,
      authHeaderMode: options.authHeaderMode ?? 'authorization-bearer',
      fixedHeaders: options.fixedHeaders,
      method,
      params,
      allowedOrigins: origins,
      allowSelfHostedHttps: options.allowSelfHostedHttps ?? false,
      allowedTools,
    });
}
