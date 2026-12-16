import { spawn, type ChildProcess } from 'node:child_process';
import { resolve, sep } from 'node:path';
import {
  McpRuntimeError,
  type McpClientSession,
  type McpDiscoveredTool,
  type McpProviderBinding,
  type McpToolSchema,
  type McpTransportFactory,
  type McpTransportRequestOptions,
} from '../../ports/mcp-runtime';
import {
  BOUNDED_STDIO_MAX_BUFFER_SIZE,
  BoundedStdioReadBuffer,
  JSONRPC_VERSION,
  McpJsonRpcErrorCode,
  SUPPORTED_PROTOCOL_VERSIONS,
  negotiateProtocolVersion,
  parseJsonRpcMessage,
  serializeMessage,
  type JsonRpcMessage,
} from './mcp-protocol-framing';
import { isSafeRecord } from './mcp-schema-validator';
import { PREFERRED_PROTOCOL_VERSION, StreamableHttpRpcChannel } from './remote-mcp-http-client';
export { BoundedJsonSchemaValidator, DonorMcpToolNameChecker } from './mcp-schema-validator';

const CLIENT_INFO = Object.freeze({ name: 'north-star-mcp-runtime', version: '0.1.0' });


const MAX_TOOLS_LIST_PAGES = 10;

function parseDiscoveredTools(result: Readonly<Record<string, unknown>>): readonly McpDiscoveredTool[] {
  if (!Array.isArray(result.tools)) {
    throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Invalid tools/list response');
  }
  return result.tools.map((entry) => {
    if (!isSafeRecord(entry) || typeof entry.name !== 'string' || !entry.name.trim()) {
      throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Malformed tool descriptor from MCP server');
    }
    const inputSchema = isSafeRecord(entry.inputSchema)
      ? (entry.inputSchema as McpToolSchema)
      : ({ type: 'object', properties: {} } as McpToolSchema);
    return {
      name: entry.name,
      ...(typeof entry.description === 'string' ? { description: entry.description } : {}),
      inputSchema,
      ...(isSafeRecord(entry.outputSchema) ? { outputSchema: entry.outputSchema as McpToolSchema } : {}),
      ...(isSafeRecord(entry.annotations) ? { annotations: entry.annotations } : {}),
    };
  });
}

function parseCallToolResult(result: Readonly<Record<string, unknown>>) {
  const content = Array.isArray(result.content)
    ? (result.content.filter(isSafeRecord) as readonly Readonly<Record<string, unknown>>[])
    : [];
  const structuredContent = isSafeRecord(result.structuredContent) ? result.structuredContent : undefined;
  return {
    isError: result.isError === true,
    content,
    ...(structuredContent !== undefined ? { structuredContent } : {}),
  };
}

function parseHandshake(result: Readonly<Record<string, unknown>>) {
  const version = typeof result.protocolVersion === 'string' ? result.protocolVersion : '';
  if (!SUPPORTED_PROTOCOL_VERSIONS.includes(version as (typeof SUPPORTED_PROTOCOL_VERSIONS)[number])) {
    throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Unsupported MCP protocolVersion from server');
  }
  const serverInfo = result.serverInfo;
  if (!isSafeRecord(serverInfo) || typeof serverInfo.name !== 'string') {
    throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'MCP server omitted valid serverInfo');
  }
  const serverVersion = typeof serverInfo.version === 'string' && serverInfo.version.trim()
    ? serverInfo.version
    : 'unknown';
  const capabilities = isSafeRecord(result.capabilities) ? result.capabilities : {};
  return {
    protocolVersion: negotiateProtocolVersion(version, PREFERRED_PROTOCOL_VERSION),
    server: { name: serverInfo.name, version: serverVersion },
    capabilities,
  };
}

type RpcRequester = (
  method: string,
  params: Readonly<Record<string, unknown>> | undefined,
  options: McpTransportRequestOptions,
) => Promise<Readonly<Record<string, unknown>>>;

class StdioRpcChannel {
  private readonly readBuffer: BoundedStdioReadBuffer;
  private readonly pending = new Map<
    number,
    { resolve: (r: Readonly<Record<string, unknown>>) => void; reject: (e: Error) => void }
  >();
  private nextId = 0;
  private closed = false;

  constructor(private readonly child: ChildProcess, maxBufferSize: number) {
    this.readBuffer = new BoundedStdioReadBuffer({ maxBufferSize });
    child.stderr?.resume();
    child.stdout?.on('data', (chunk: Buffer) => {
      try {
        this.readBuffer.append(chunk);
        for (const message of this.readBuffer.drainMessages()) this.handleMessage(message);
      } catch (error) {
        this.failAll(
          new McpRuntimeError(
            'MCP_TRANSPORT_ERROR',
            502,
            error instanceof Error ? error.message : 'Invalid stdio MCP frame',
          ),
        );
      }
    });
    child.on('exit', () => {
      this.closed = true;
      this.failAll(new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Synthetic MCP stdio process exited'));
    });
    child.on('error', () => {
      this.closed = true;
      this.failAll(new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Synthetic MCP stdio process error'));
    });
  }

  get pid(): number | null {
    return this.child.pid ?? null;
  }

  sendNotification(method: string, params?: Readonly<Record<string, unknown>>): void {
    if (this.closed || !this.child.stdin?.writable) return;
    this.child.stdin.write(serializeMessage({ jsonrpc: JSONRPC_VERSION, method, ...(params ? { params } : {}) }));
  }

  request: RpcRequester = (method, params, options) => {
    if (this.closed || !this.child.stdin?.writable) {
      return Promise.reject(new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'MCP stdio channel closed'));
    }
    if (options.signal?.aborted) {
      return Promise.reject(new McpRuntimeError('MCP_CANCELLED', 499, 'MCP stdio request cancelled'));
    }
    const id = ++this.nextId;
    const frame = serializeMessage({ jsonrpc: JSONRPC_VERSION, id, method, ...(params ? { params } : {}) });
    return new Promise((resolvePromise, rejectPromise) => {
      const cleanup = () => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        this.pending.delete(id);
      };
      const onAbort = () => {
        cleanup();
        rejectPromise(new McpRuntimeError('MCP_CANCELLED', 499, 'MCP stdio request cancelled'));
      };
      const timer = setTimeout(() => {
        cleanup();
        rejectPromise(new McpRuntimeError('MCP_TIMEOUT', 504, 'MCP stdio request timed out'));
      }, options.timeoutMs);

      options.signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (value) => {
          cleanup();
          resolvePromise(value);
        },
        reject: (err) => {
          cleanup();
          rejectPromise(err);
        },
      });
      this.child.stdin!.write(frame, (err) => {
        if (err) {
          cleanup();
          rejectPromise(new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Failed writing stdio MCP frame'));
        }
      });
    });
  };

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.failAll(new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'MCP stdio session closed'));
    this.child.stdin?.end();
    if (this.child.exitCode === null && this.child.signalCode === null) {
      await new Promise<void>((done) => {
        const killTimer = setTimeout(() => {
          if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill();
        }, 150);
        this.child.once('exit', () => {
          clearTimeout(killTimer);
          done();
        });
      });
    }
  }

  private handleMessage(message: JsonRpcMessage): void {
    if (!('id' in message) || typeof message.id !== 'number') return;
    const entry = this.pending.get(message.id);
    if (!entry) return;
    if ('error' in message) {
      const code =
        message.error.code === McpJsonRpcErrorCode.RequestTimeout ? 'MCP_TIMEOUT' : 'MCP_TRANSPORT_ERROR';
      entry.reject(new McpRuntimeError(code, code === 'MCP_TIMEOUT' ? 504 : 502, message.error.message));
      return;
    }
    if ('result' in message) entry.resolve(message.result);
  }

  private failAll(error: Error): void {
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }
}

export async function openStreamableHttpMcpSession(
  channel: StreamableHttpRpcChannel,
  options: McpTransportRequestOptions,
  clientInfo: { readonly name: string; readonly version: string } = CLIENT_INFO,
): Promise<McpClientSession> {
  try {
    const initResult = await channel.request(
      'initialize',
      { protocolVersion: PREFERRED_PROTOCOL_VERSION, capabilities: {}, clientInfo: clientInfo },
      options,
    );
    const negotiated = parseHandshake(initResult);
    channel.setProtocolVersion(negotiated.protocolVersion);
    await channel.sendNotification('notifications/initialized', undefined, options);
    return {
      protocolVersion: negotiated.protocolVersion,
      server: negotiated.server,
      capabilities: negotiated.capabilities,
      get sessionId() {
        return channel.sessionId;
      },
      listTools: async (reqOpts) => {
        const collected: McpDiscoveredTool[] = [];
        const seenCursors = new Set<string>();
        let cursor: string | undefined;
        for (let page = 0; page < MAX_TOOLS_LIST_PAGES; page += 1) {
          const params = cursor ? { cursor } : {};
          const reply = await channel.request('tools/list', params, reqOpts);
          collected.push(...parseDiscoveredTools(reply));
          const nextCursor = typeof reply.nextCursor === 'string' && reply.nextCursor.trim()
            ? reply.nextCursor.trim()
            : undefined;
          if (!nextCursor || seenCursors.has(nextCursor)) break;
          seenCursors.add(nextCursor);
          cursor = nextCursor;
        }
        return collected;
      },
      callTool: async (name, args, reqOpts) =>
        parseCallToolResult(await channel.request('tools/call', { name, arguments: { ...args } }, reqOpts)),
      close: () => channel.close(),
    };
  } catch (error) {
    await channel.close().catch(() => undefined);
    throw error;
  }
}

export interface BoundedMcpTransportFactoryOptions {
  readonly allowedStdioRoots: readonly string[];
  readonly clientInfo?: { readonly name: string; readonly version: string };
}

/**
 * North Star MCP transport factory built on DONOR-01's adapted MCP SDK framing/constants.
 * Supports controlled synthetic stdio (Node.js + reviewed script in allowed roots) and
 * controlled synthetic Streamable HTTP (strict loopback http://127.0.0.1:<port>, redirect: 'error').
 */
export class BoundedMcpTransportFactory implements McpTransportFactory {
  private readonly clientInfo: { readonly name: string; readonly version: string };

  constructor(private readonly opts: BoundedMcpTransportFactoryOptions) {
    this.clientInfo = opts.clientInfo ?? CLIENT_INFO;
  }

  async connect(binding: McpProviderBinding, options: McpTransportRequestOptions): Promise<McpClientSession> {
    if (binding.transport.kind === 'synthetic-stdio') {
      const scriptPath = this.resolveAllowedScript(binding.transport.scriptPath);
      const env: Record<string, string> = {
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        ...(binding.transport.env ?? {}),
        NODE_ENV: 'test',
        DEPLOYMENT_MODE: 'test',
      };
      const child = spawn(process.execPath, [scriptPath, ...(binding.transport.args ?? [])], {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const channel = new StdioRpcChannel(child, binding.transport.maxBufferSizeBytes ?? BOUNDED_STDIO_MAX_BUFFER_SIZE);
      try {
        const initResult = await channel.request(
          'initialize',
          { protocolVersion: PREFERRED_PROTOCOL_VERSION, capabilities: {}, clientInfo: this.clientInfo },
          options,
        );
        const negotiated = parseHandshake(initResult);
        channel.sendNotification('notifications/initialized');
        return {
          protocolVersion: negotiated.protocolVersion,
          server: negotiated.server,
          capabilities: negotiated.capabilities,
          get pid() {
            return channel.pid;
          },
          listTools: async (reqOpts) => {
        const collected: McpDiscoveredTool[] = [];
        const seenCursors = new Set<string>();
        let cursor: string | undefined;
        for (let page = 0; page < MAX_TOOLS_LIST_PAGES; page += 1) {
          const params = cursor ? { cursor } : {};
          const reply = await channel.request('tools/list', params, reqOpts);
          collected.push(...parseDiscoveredTools(reply));
          const nextCursor = typeof reply.nextCursor === 'string' && reply.nextCursor.trim()
            ? reply.nextCursor.trim()
            : undefined;
          if (!nextCursor || seenCursors.has(nextCursor)) break;
          seenCursors.add(nextCursor);
          cursor = nextCursor;
        }
        return collected;
      },
          callTool: async (name, args, reqOpts) =>
            parseCallToolResult(await channel.request('tools/call', { name, arguments: { ...args } }, reqOpts)),
          close: () => channel.close(),
        };
      } catch (error) {
        await channel.close().catch(() => undefined);
        throw error;
      }
    }

    if (binding.transport.kind === 'synthetic-streamable-http') {
      const url = this.resolveLoopbackUrl(binding.transport.endpointUrl);
      const channel = new StreamableHttpRpcChannel(url, {
        ...(binding.transport.headers ?? {}),
        'x-north-star-workspace': binding.workspaceId,
        'x-north-star-connection': binding.connectionId,
        'x-north-star-provider': binding.providerId,
      });
      return openStreamableHttpMcpSession(channel, options, this.clientInfo);
    }

    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Unsupported MCP transport kind');
  }

  private resolveAllowedScript(scriptPath: string): string {
    const normalized = resolve(scriptPath);
    const allowed = this.opts.allowedStdioRoots.some((root) => {
      const absRoot = resolve(root);
      return normalized.startsWith(absRoot.endsWith(sep) ? absRoot : absRoot + sep);
    });
    if (!allowed || !/\.(?:mjs|cjs|js)$/u.test(normalized)) {
      throw new McpRuntimeError('MCP_LIVE_TRANSPORT_FORBIDDEN', 403, 'Stdio script path is not allowed');
    }
    return normalized;
  }

  private resolveLoopbackUrl(endpointUrl: string): URL {
    const url = new URL(endpointUrl);
    if (
      url.protocol !== 'http:' ||
      url.hostname !== '127.0.0.1' ||
      !url.port ||
      url.username !== '' ||
      url.password !== '' ||
      url.search !== '' ||
      url.hash !== ''
    ) {
      throw new McpRuntimeError('MCP_LIVE_TRANSPORT_FORBIDDEN', 403, 'Non-loopback Streamable HTTP URL is forbidden');
    }
    return url;
  }
}
