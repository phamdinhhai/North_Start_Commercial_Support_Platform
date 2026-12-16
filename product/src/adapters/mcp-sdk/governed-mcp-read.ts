import { createHash } from 'node:crypto';
import type { GovernedMcpRead } from '../../ports/governed-mcp-read';
import { McpRuntimeError, type McpDiscoveredTool } from '../../ports/mcp-runtime';
import { openStreamableHttpMcpSession } from './mcp-client-transport';
import { StreamableHttpRpcChannel } from './remote-mcp-http-client';

const MUTATING_VERB_RE = /(create|update|delete|remove|mutate|write|send|publish|pause|resume|set_|add_|edit_|tag_)/i;
const CATALOG_CACHE_TTL_MS = 5 * 60_000;
const CATALOG_CACHE_MAX_ENTRIES = 64;

/** Approved read-only layered meta-tools (e.g., TikTok Layered MCP) that require nested target-tool governance. */
export const LAYERED_META_TOOL_NAMES: ReadonlySet<string> = new Set([
  'list_tools',
  'get_tools',
  'get_tool_schema',
  'describe_tool',
  'call_tool',
  'execute_tool',
]);

interface CachedCatalogEntry {
  readonly tools: readonly McpDiscoveredTool[];
  readonly expiresAtMs: number;
}

const catalogCache = new Map<string, CachedCatalogEntry>();

export function clearGovernedMcpCatalogCache(): void {
  catalogCache.clear();
}

function catalogCacheKey(endpoint: URL, authHeaderMode: string, token: string): string {
  return createHash('sha256')
    .update(`${endpoint.origin}${endpoint.pathname}|${authHeaderMode}|${token}`, 'utf8')
    .digest('hex');
}

function readCachedTools(key: string): readonly McpDiscoveredTool[] | null {
  const entry = catalogCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAtMs) {
    catalogCache.delete(key);
    return null;
  }
  return entry.tools;
}

function writeCachedTools(key: string, tools: readonly McpDiscoveredTool[]): void {
  if (catalogCache.size >= CATALOG_CACHE_MAX_ENTRIES) {
    const oldest = catalogCache.keys().next().value;
    if (oldest) catalogCache.delete(oldest);
  }
  catalogCache.set(key, { tools, expiresAtMs: Date.now() + CATALOG_CACHE_TTL_MS });
}

function isApprovedReadTool(tool: McpDiscoveredTool, allowedTools: ReadonlySet<string>, allowLayeredMetaTools: boolean): boolean {
  if (tool.annotations?.readOnlyHint === false || tool.annotations?.destructiveHint === true) return false;
  if (allowLayeredMetaTools && LAYERED_META_TOOL_NAMES.has(tool.name)) return true;
  return allowedTools.has(tool.name) && !MUTATING_VERB_RE.test(tool.name);
}

function assertLayeredDispatchArgsAllowed(
  metaToolName: string,
  args: Record<string, unknown>,
  allowedTools: ReadonlySet<string>,
): void {
  if (metaToolName !== 'call_tool' && metaToolName !== 'execute_tool') return;
  const targetRaw = args.tool_name ?? args.toolName ?? args.tool ?? args.name;
  const target = typeof targetRaw === 'string' ? targetRaw.trim() : '';
  if (!target || !allowedTools.has(target) || MUTATING_VERB_RE.test(target)) {
    throw new McpRuntimeError('MCP_TOOL_NOT_ALLOWED', 403, `Layered target tool '${target || 'unknown'}' is outside the read-only allowlist`);
  }
}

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
  readonly allowLayeredMetaTools?: boolean;
  readonly bypassCatalogCache?: boolean;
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
  const timeoutMs = input.timeoutMs ?? 15_000;
  const options = { timeoutMs, signal: AbortSignal.timeout(timeoutMs) };
  const authMode = input.authHeaderMode ?? 'authorization-bearer';
  const authHeaders: Record<string, string> = {
    ...(input.fixedHeaders ?? {}),
    ...(authMode === 'x-api-key'
      ? { 'x-api-key': input.token }
      : authMode === 'x-pancake-page-access-token'
        ? { 'x-pancake-page-access-token': input.token }
        : authMode === 'x-pancake-user-access-token'
          ? { 'x-pancake-user-access-token': input.token }
          : { authorization: 'Bearer ' + input.token }),
  };
  const allowLayered = input.allowLayeredMetaTools === true;
  const cacheKey = catalogCacheKey(endpoint, authMode, input.token);
  const session = await openStreamableHttpMcpSession(new StreamableHttpRpcChannel(endpoint, authHeaders), options);
  try {
    let tools: readonly McpDiscoveredTool[] | null =
      input.method === 'tools/call' && !input.bypassCatalogCache ? readCachedTools(cacheKey) : null;
    if (!tools) {
      tools = await session.listTools(options);
      writeCachedTools(cacheKey, tools);
    }
    const approved = tools.filter((tool) => isApprovedReadTool(tool, input.allowedTools, allowLayered));
    let result: Record<string, unknown>;
    if (input.method === 'initialize') {
      if (!approved.length) throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'No approved read tools');
      result = { protocolVersion: session.protocolVersion, serverInfo: session.server };
    } else if (input.method === 'tools/list') {
      result = { tools };
    } else {
      const name = input.params.name;
      const args = input.params.arguments;
      if (typeof name !== 'string' || !args || typeof args !== 'object' || Array.isArray(args)) {
        throw new McpRuntimeError('MCP_TOOL_NOT_ALLOWED', 403, 'Tool is outside the read-only contract');
      }
      if (allowLayered && LAYERED_META_TOOL_NAMES.has(name)) {
        assertLayeredDispatchArgsAllowed(name, args as Record<string, unknown>, input.allowedTools);
      }
      if (tools.filter((tool) => tool.name === name).length !== 1 || !approved.some((tool) => tool.name === name)) {
        throw new McpRuntimeError('MCP_TOOL_NOT_ALLOWED', 403, 'Tool is outside the read-only contract');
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
