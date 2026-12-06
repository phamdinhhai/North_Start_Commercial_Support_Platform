import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import {
  JSONRPC_VERSION,
  McpJsonRpcErrorCode,
  negotiateProtocolVersion,
  parseJsonRpcMessage,
  type JsonRpcId,
} from './mcp-protocol-framing';

export interface SyntheticMcpServerOptions {
  readonly serverName?: string;
  readonly serverVersion?: string;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly providerId: string;
  readonly delayMsByTool?: Readonly<Record<string, number>>;
  readonly returnInvalidOutputForTool?: string;
  readonly returnOversizedOutputForTool?: string;
  readonly responseMode?: 'json' | 'sse';
}

export interface RunningSyntheticMcpServer {
  readonly endpointUrl: string;
  readonly calls: Array<{
    readonly toolName: string;
    readonly args: Record<string, unknown>;
    readonly workspaceHeader: string | undefined;
    readonly sessionId: string | undefined;
  }>;
  readonly deletedSessions: string[];
  setDelayMs(toolName: string, delayMs: number): void;
  setRevokedOnServer(revoked: boolean): void;
  setReturnInvalidOutput(toolName: string | null): void;
  close(): Promise<void>;
}

const TOOLS = [
  {
    name: 'lookup_order_summary',
    description: 'Read-only synthetic commercial order summary lookup',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object' as const,
      additionalProperties: false,
      required: ['orderId'],
      properties: {
        orderId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' },
      },
    },
    outputSchema: {
      type: 'object' as const,
      additionalProperties: false,
      required: ['orderId', 'nativeStatus', 'completeness'],
      properties: {
        orderId: { type: 'string' },
        nativeStatus: { type: 'integer' },
        completeness: { const: 'UNKNOWN' },
      },
    },
  },
  {
    name: 'delete_order_record',
    description: 'Mutating synthetic tool that must always be refused by North Star',
    annotations: { readOnlyHint: false, destructiveHint: true },
    inputSchema: {
      type: 'object' as const,
      additionalProperties: false,
      required: ['orderId'],
      properties: {
        orderId: { type: 'string' },
      },
    },
  },
  {
    name: 'inspect_catalog_unannotated',
    description: 'Read-only tool without annotations to test requireReadOnlyHint enforcement',
    inputSchema: {
      type: 'object' as const,
      additionalProperties: false,
      required: ['sku'],
      properties: {
        sku: { type: 'string', minLength: 1 },
      },
    },
  },
] as const;

interface SessionState {
  phase: 'initializing' | 'ready';
  protocolVersion: string;
}

/**
 * Deterministic loopback-only synthetic MCP Streamable HTTP server built on
 * DONOR-01's adapted MCP JSON-RPC 2.0 framing and version negotiation.
 */
export async function startSyntheticStreamableHttpMcpServer(
  options: SyntheticMcpServerOptions,
): Promise<RunningSyntheticMcpServer> {
  const delays = new Map<string, number>(Object.entries(options.delayMsByTool ?? {}));
  let revokedOnServer = false;
  let invalidOutputTool: string | null = options.returnInvalidOutputForTool ?? null;

  const calls: RunningSyntheticMcpServer['calls'] = [];
  const deletedSessions: string[] = [];
  const sessions = new Map<string, SessionState>();
  const mode = options.responseMode ?? 'json';

  function sendJsonRpc(
    res: ServerResponse,
    payload: Record<string, unknown>,
    sessionId?: string,
  ): void {
    const headers: Record<string, string> = {
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    };
    if (mode === 'sse') {
      headers['content-type'] = 'text/event-stream; charset=utf-8';
      res.writeHead(200, headers).end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
      return;
    }
    headers['content-type'] = 'application/json';
    res.writeHead(200, headers).end(JSON.stringify(payload));
  }

  function sendError(res: ServerResponse, id: JsonRpcId | undefined, code: number, message: string, sessionId?: string): void {
    sendJsonRpc(
      res,
      { jsonrpc: JSONRPC_VERSION, ...(id !== undefined ? { id } : {}), error: { code, message } },
      sessionId,
    );
  }

  async function readBody(req: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  const httpServer: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      if (req.url !== '/mcp') {
        res.writeHead(404).end();
        return;
      }
      if (
        req.headers['x-north-star-workspace'] !== options.workspaceId ||
        req.headers['x-north-star-connection'] !== options.connectionId ||
        req.headers['x-north-star-provider'] !== options.providerId
      ) {
        res.writeHead(403, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'WORKSPACE_HEADER_MISMATCH' }));
        return;
      }

      const rawSession = req.headers['mcp-session-id'];
      const sessionId = typeof rawSession === 'string' ? rawSession : undefined;

      if (req.method === 'DELETE') {
        if (!sessionId || !sessions.has(sessionId)) {
          res.writeHead(404).end();
          return;
        }
        sessions.delete(sessionId);
        deletedSessions.push(sessionId);
        res.writeHead(204).end();
        return;
      }

      if (req.method !== 'POST') {
        res.writeHead(405).end();
        return;
      }

      let rawMessage: unknown;
      try {
        rawMessage = JSON.parse(await readBody(req));
      } catch {
        sendError(res, undefined, McpJsonRpcErrorCode.ParseError, 'Parse error');
        return;
      }

      const message = parseJsonRpcMessage(rawMessage);
      if (!('method' in message)) {
        sendError(res, undefined, McpJsonRpcErrorCode.InvalidRequest, 'Expected JSON-RPC request or notification');
        return;
      }

      if (!('id' in message)) {
        if (message.method === 'notifications/initialized' && sessionId) {
          const state = sessions.get(sessionId);
          if (state && state.phase === 'initializing') {
            state.phase = 'ready';
            res.writeHead(202).end();
            return;
          }
        }
        res.writeHead(400).end();
        return;
      }

      if (message.method === 'initialize') {
        const requested = typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : '2025-06-18';
        const negotiated = negotiateProtocolVersion(requested, '2025-06-18');
        const newSessionId = randomUUID();
        sessions.set(newSessionId, { phase: 'initializing', protocolVersion: negotiated });
        sendJsonRpc(
          res,
          {
            jsonrpc: JSONRPC_VERSION,
            id: message.id,
            result: {
              protocolVersion: negotiated,
              capabilities: { tools: {} },
              serverInfo: {
                name: options.serverName ?? 'north-star-synthetic-mcp',
                version: options.serverVersion ?? '0.1.0',
              },
            },
          },
          newSessionId,
        );
        return;
      }

      const session = sessionId ? sessions.get(sessionId) : undefined;
      if (!session || session.phase !== 'ready') {
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'SESSION_NOT_INITIALIZED' }));
        return;
      }

      if (message.method === 'tools/list') {
        sendJsonRpc(
          res,
          { jsonrpc: JSONRPC_VERSION, id: message.id, result: { tools: TOOLS.map((tool) => ({ ...tool })) } },
          sessionId,
        );
        return;
      }

      if (message.method === 'tools/call') {
        const toolName = typeof message.params?.name === 'string' ? message.params.name : '';
        const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
        const delayMs = delays.get(toolName) ?? 0;
        if (delayMs > 0) {
          let aborted = false;
          await new Promise<void>((resolveDelay) => {
            const timer = setTimeout(resolveDelay, delayMs);
            req.once('close', () => {
              if (!res.writableEnded) {
                aborted = true;
                clearTimeout(timer);
                resolveDelay();
              }
            });
          });
          if (aborted || res.writableEnded) return;
        }

        calls.push({ toolName, args, workspaceHeader: options.workspaceId, sessionId });

        if (revokedOnServer) {
          sendJsonRpc(
            res,
            {
              jsonrpc: JSONRPC_VERSION,
              id: message.id,
              result: { isError: true, content: [{ type: 'text', text: 'AUTHORIZATION_UNAVAILABLE' }] },
            },
            sessionId,
          );
          return;
        }

        if (toolName === 'lookup_order_summary') {
          const orderId = String(args.orderId ?? '');
          if (options.returnOversizedOutputForTool === toolName) {
            sendJsonRpc(
              res,
              {
                jsonrpc: JSONRPC_VERSION,
                id: message.id,
                result: {
                  isError: false,
                  content: [{ type: 'text', text: 'x'.repeat(40_000) }],
                  structuredContent: { orderId, nativeStatus: 1, completeness: 'UNKNOWN' },
                },
              },
              sessionId,
            );
            return;
          }
          if (invalidOutputTool === toolName) {
            sendJsonRpc(
              res,
              {
                jsonrpc: JSONRPC_VERSION,
                id: message.id,
                result: {
                  isError: false,
                  content: [{ type: 'text', text: '{"invalid":true}' }],
                  structuredContent: { orderId, nativeStatus: 'not-an-int', completeness: 'KNOWN' },
                },
              },
              sessionId,
            );
            return;
          }
          const bounded = { orderId, nativeStatus: 1, completeness: 'UNKNOWN' as const };
          sendJsonRpc(
            res,
            {
              jsonrpc: JSONRPC_VERSION,
              id: message.id,
              result: {
                isError: false,
                content: [{ type: 'text', text: JSON.stringify(bounded) }],
                structuredContent: bounded,
              },
            },
            sessionId,
          );
          return;
        }

        if (toolName === 'inspect_catalog_unannotated') {
          sendJsonRpc(
            res,
            {
              jsonrpc: JSONRPC_VERSION,
              id: message.id,
              result: { isError: false, content: [{ type: 'text', text: JSON.stringify({ sku: args.sku }) }] },
            },
            sessionId,
          );
          return;
        }

        sendError(res, message.id, McpJsonRpcErrorCode.InvalidParams, `Unknown tool: ${toolName}`, sessionId);
        return;
      }

      sendError(res, message.id, McpJsonRpcErrorCode.MethodNotFound, `Method not found: ${message.method}`, sessionId);
    } catch {
      if (!res.headersSent) res.writeHead(500).end();
    }
  });

  httpServer.listen(0, '127.0.0.1');
  await once(httpServer, 'listening');
  const address = httpServer.address() as AddressInfo;

  return {
    endpointUrl: `http://127.0.0.1:${address.port}/mcp`,
    calls,
    deletedSessions,
    setDelayMs(toolName: string, delayMs: number): void {
      delays.set(toolName, delayMs);
    },
    setRevokedOnServer(revoked: boolean): void {
      revokedOnServer = revoked;
    },
    setReturnInvalidOutput(toolName: string | null): void {
      invalidOutputTool = toolName;
    },
    async close(): Promise<void> {
      sessions.clear();
      httpServer.closeAllConnections();
      await new Promise<void>((resolveClose, rejectClose) =>
        httpServer.close((err) => (err ? rejectClose(err) : resolveClose())),
      );
    },
  };
}
