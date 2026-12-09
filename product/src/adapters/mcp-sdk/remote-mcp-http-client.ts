import { McpRuntimeError, type McpTransportRequestOptions } from '../../ports/mcp-runtime';
import { JSONRPC_VERSION, McpJsonRpcErrorCode, parseJsonRpcMessage } from './mcp-protocol-framing';

export const PREFERRED_PROTOCOL_VERSION = '2025-06-18';
const MAX_HTTP_RESPONSE_BYTES = 262_144;

type RpcRequester = (
  method: string,
  params: Readonly<Record<string, unknown>> | undefined,
  options: McpTransportRequestOptions,
) => Promise<Readonly<Record<string, unknown>>>;

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new McpRuntimeError('MCP_RESPONSE_TOO_LARGE', 502, 'MCP HTTP response exceeded bound');
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    reader.releaseLock();
  }
}

async function readSseResponse(response: Response, id: number): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Missing MCP event stream');
  const decoder = new TextDecoder();
  let pending = '';
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_HTTP_RESPONSE_BYTES) {
        throw new McpRuntimeError('MCP_RESPONSE_TOO_LARGE', 502, 'MCP HTTP response exceeded bound');
      }
      pending += decoder.decode(chunk.value, { stream: true });
      // SSE responses can include notifications or keep-alives before the matching response.
      for (;;) {
        const boundary = /\r?\n\r?\n/u.exec(pending);
        if (!boundary) break;
        const frame = pending.slice(0, boundary.index);
        pending = pending.slice(boundary.index + boundary[0].length);
        const data = frame.split(/\r?\n/u)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /u, ''))
          .join('\n');
        if (!data) continue;
        const message = parseJsonRpcMessage(JSON.parse(data));
        if ('id' in message && message.id === id) return message;
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'MCP event stream ended before the response');
}

export class StreamableHttpRpcChannel {
  private nextId = 0;
  private sessionIdValue: string | undefined;
  private protocolVersionValue: string = PREFERRED_PROTOCOL_VERSION;
  private closed = false;

  constructor(
    private readonly endpoint: URL,
    private readonly baseHeaders: Readonly<Record<string, string>>,
  ) {}

  get sessionId(): string | undefined {
    return this.sessionIdValue;
  }

  setProtocolVersion(version: string): void {
    this.protocolVersionValue = version;
  }

  async sendNotification(
    method: string,
    params: Readonly<Record<string, unknown>> | undefined,
    options: McpTransportRequestOptions,
  ): Promise<void> {
    if (this.closed) return;
    const payload = parseJsonRpcMessage({ jsonrpc: JSONRPC_VERSION, method, ...(params ? { params } : {}) });
    const response = await fetch(this.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: options.signal ?? AbortSignal.timeout(options.timeoutMs),
      headers: this.headers(),
      body: JSON.stringify(payload),
    });
    void response.body?.cancel().catch(() => undefined);
    if (!response.ok && response.status !== 202) {
      throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, `MCP HTTP notification rejected (${response.status})`);
    }
  }

  request: RpcRequester = async (method, params, options) => {
    if (this.closed) throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'MCP HTTP channel closed');
    const id = ++this.nextId;
    const payload = parseJsonRpcMessage({ jsonrpc: JSONRPC_VERSION, id, method, ...(params ? { params } : {}) });
    const response = await fetch(this.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: options.signal ?? AbortSignal.timeout(options.timeoutMs),
      headers: this.headers(),
      body: JSON.stringify(payload),
    });
    const returnedSession = response.headers.get('mcp-session-id');
    if (returnedSession) this.sessionIdValue = returnedSession;
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new McpRuntimeError(
        response.status === 401 || response.status === 403 ? 'MCP_BINDING_REVOKED' : 'MCP_TRANSPORT_ERROR',
        response.status,
        `MCP HTTP transport status ${response.status}`,
      );
    }
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    let parsed: unknown;
    try {
      parsed = contentType.includes('text/event-stream')
        ? await readSseResponse(response, id)
        : JSON.parse(await readBoundedText(response, MAX_HTTP_RESPONSE_BYTES));
    } catch (error) {
      if (error instanceof McpRuntimeError) throw error;
      throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Invalid JSON in MCP HTTP response');
    }
    const message = parseJsonRpcMessage(parsed);
    if ('error' in message) {
      const code =
        message.error.code === McpJsonRpcErrorCode.RequestTimeout ? 'MCP_TIMEOUT' : 'MCP_TRANSPORT_ERROR';
      throw new McpRuntimeError(code, code === 'MCP_TIMEOUT' ? 504 : 502, message.error.message);
    }
    if (!('result' in message) || message.id !== id) {
      throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'Unexpected JSON-RPC response id or shape');
    }
    return message.result;
  };

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (!this.sessionIdValue) return;
    try {
      const response = await fetch(this.endpoint, {
        method: 'DELETE',
        redirect: 'error',
        signal: AbortSignal.timeout(1_000),
        headers: this.headers(),
      });
      void response.body?.cancel().catch(() => undefined);
    } catch {
      // Best-effort DELETE termination per MCP Streamable HTTP spec.
    }
  }

  private headers(): Record<string, string> {
    return {
      ...this.baseHeaders,
      'cache-control': 'no-store',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': this.protocolVersionValue,
      ...(this.sessionIdValue ? { 'mcp-session-id': this.sessionIdValue } : {}),
    };
  }
}
