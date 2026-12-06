import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BOUNDED_STDIO_MAX_BUFFER_SIZE,
  BoundedStdioReadBuffer,
  JSONRPC_VERSION,
  LATEST_PROTOCOL_VERSION,
  MCP_SDK_DONOR_PROVENANCE,
  McpFramingError,
  McpJsonRpcErrorCode,
  SUPPORTED_PROTOCOL_VERSIONS,
  deserializeMessage,
  negotiateProtocolVersion,
  serializeMessage,
  validateMcpToolName,
} from './mcp-protocol-framing';

describe('MCP TypeScript SDK donor adoption (mcp-protocol-framing)', () => {
  it('verifies pinned donor provenance and MIT license match local mcp-interop metadata', () => {
    const interopRoot = resolve(__dirname, '../../../scripts/mcp-interop');
    const interopPkg = JSON.parse(readFileSync(resolve(interopRoot, 'package.json'), 'utf8'));
    const interopLock = JSON.parse(readFileSync(resolve(interopRoot, 'package-lock.json'), 'utf8'));
    const lockedSdk = interopLock.packages['node_modules/@modelcontextprotocol/sdk'];
    const normalizeEol = (text: string) => text.replace(/\r\n/gu, '\n').trim();
    const localLicense = normalizeEol(
      readFileSync(resolve(__dirname, 'LICENSE.mcp-typescript-sdk.txt'), 'utf8'),
    );
    const interopLicense = normalizeEol(
      readFileSync(resolve(interopRoot, 'LICENSE.mcp-sdk.txt'), 'utf8'),
    );

    expect(interopPkg.dependencies[MCP_SDK_DONOR_PROVENANCE.donorPackage]).toBe(
      MCP_SDK_DONOR_PROVENANCE.donorVersion,
    );
    expect(lockedSdk.version).toBe(MCP_SDK_DONOR_PROVENANCE.donorVersion);
    expect(lockedSdk.license).toBe(MCP_SDK_DONOR_PROVENANCE.license);
    expect(lockedSdk.integrity).toBe(MCP_SDK_DONOR_PROVENANCE.npmIntegrity);
    expect(localLicense).toBe(interopLicense);
    expect(localLicense).toContain('MIT License');
    expect(localLicense).toContain('Copyright (c) 2024 Anthropic, PBC');
  });

  it('frames chunked and CRLF-delimited JSON-RPC 2.0 MCP traffic identically to the SDK', () => {
    const readBuffer = new BoundedStdioReadBuffer();
    const initRequest = {
      jsonrpc: JSONRPC_VERSION,
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'north-star-test', version: '0.1.0' },
      },
    } as const;
    const initializedNotification = {
      jsonrpc: JSONRPC_VERSION,
      method: 'notifications/initialized',
    } as const;
    const callResult = {
      jsonrpc: JSONRPC_VERSION,
      id: 'req-2',
      result: {
        isError: false,
        structuredContent: { orderId: '42', completeness: 'UNKNOWN' },
      },
    } as const;

    const wire =
      serializeMessage(initRequest).replace('\n', '\r\n') +
      serializeMessage(initializedNotification) +
      serializeMessage(callResult);

    // Deliver in small fragmented chunks to exercise incremental buffering.
    const bytes = Buffer.from(wire, 'utf8');
    const received = [];
    for (let offset = 0; offset < bytes.length; offset += 17) {
      readBuffer.append(bytes.subarray(offset, offset + 17));
      received.push(...readBuffer.drainMessages());
    }

    expect(received).toEqual([initRequest, initializedNotification, callResult]);
    expect(readBuffer.bufferedBytes()).toBe(0);
  });

  it('enforces bounded buffer ceiling and clears state on overflow', () => {
    const readBuffer = new BoundedStdioReadBuffer({ maxBufferSize: 128 });
    readBuffer.append(Buffer.from('{"jsonrpc":"2.0",', 'utf8'));
    expect(readBuffer.bufferedBytes()).toBe(17);

    expect(() => readBuffer.append(Buffer.alloc(120, 0x20))).toThrowError(McpFramingError);
    expect(readBuffer.bufferedBytes()).toBe(0);

    // Buffer recovers cleanly after overflow reset.
    const ping = { jsonrpc: JSONRPC_VERSION, id: 7, method: 'ping' } as const;
    readBuffer.append(Buffer.from(serializeMessage(ping), 'utf8'));
    expect(readBuffer.readMessage()).toEqual(ping);

    expect(BOUNDED_STDIO_MAX_BUFFER_SIZE).toBe(32_768);
    expect(() => new BoundedStdioReadBuffer({ maxBufferSize: 32 })).toThrowError(McpFramingError);
  });

  it('rejects malformed JSON, non-2.0 frames, unknown extra keys, and prototype-pollution payloads', () => {
    expect(() => deserializeMessage('{not-json')).toThrowError(
      expect.objectContaining({ code: 'PARSE_ERROR', jsonRpcCode: McpJsonRpcErrorCode.ParseError }),
    );
    expect(() => deserializeMessage('{"jsonrpc":"1.0","id":1,"method":"ping"}')).toThrowError(
      expect.objectContaining({
        code: 'INVALID_JSONRPC_MESSAGE',
        jsonRpcCode: McpJsonRpcErrorCode.InvalidRequest,
      }),
    );
    expect(() =>
      deserializeMessage('{"jsonrpc":"2.0","id":1,"method":"ping","extra":true}'),
    ).toThrowError(McpFramingError);
    expect(() =>
      deserializeMessage('{"jsonrpc":"2.0","id":1,"method":"ping","params":{"__proto__":{"admin":true}}}'),
    ).toThrowError(McpFramingError);
    expect(() =>
      deserializeMessage('{"jsonrpc":"2.0","id":1,"result":{},"error":{"code":-32600,"message":"both"}}'),
    ).toThrowError(McpFramingError);
  });

  it('parses and round-trips JSON-RPC error responses', () => {
    const errorFrame = {
      jsonrpc: JSONRPC_VERSION,
      id: 9,
      error: {
        code: McpJsonRpcErrorCode.InvalidParams,
        message: 'tool unavailable',
      },
    } as const;
    const wire = serializeMessage(errorFrame);
    expect(wire.endsWith('\n')).toBe(true);
    expect(deserializeMessage(wire.trimEnd())).toEqual(errorFrame);
  });

  it('validates MCP tool names according to SEP-986 rules from the SDK', () => {
    expect(validateMcpToolName('lookup_pancake_pos_order')).toEqual({
      isValid: true,
      warnings: [],
    });
    expect(validateMcpToolName('crm.lead-read_v1')).toEqual({
      isValid: true,
      warnings: [],
    });

    const leadingDash = validateMcpToolName('-lookup_order');
    expect(leadingDash.isValid).toBe(true);
    expect(leadingDash.warnings.length).toBeGreaterThan(0);

    expect(validateMcpToolName('')).toEqual({
      isValid: false,
      warnings: ['Tool name cannot be empty'],
    });
    expect(validateMcpToolName('a'.repeat(129)).isValid).toBe(false);

    const invalid = validateMcpToolName('lookup order/1');
    expect(invalid.isValid).toBe(false);
    expect(invalid.warnings.some((w) => w.includes('invalid characters'))).toBe(true);
  });

  it('negotiates supported protocol versions and falls back deterministically', () => {
    expect(SUPPORTED_PROTOCOL_VERSIONS).toContain(LATEST_PROTOCOL_VERSION);
    expect(negotiateProtocolVersion('2025-11-25')).toBe('2025-11-25');
    expect(negotiateProtocolVersion('2025-06-18')).toBe('2025-06-18');
    expect(negotiateProtocolVersion('2099-01-01')).toBe('2025-06-18');
    expect(negotiateProtocolVersion('2099-01-01', '2025-11-25')).toBe('2025-11-25');
  });

  it('matches upstream @modelcontextprotocol/sdk@1.32.2 ReadBuffer, serializeMessage, and validateToolName behavior when mcp-interop is installed', async () => {
    const sdkRoot = resolve(
      __dirname,
      '../../../scripts/mcp-interop/node_modules/@modelcontextprotocol/sdk/dist/esm',
    );
    let sdkStdio: {
      ReadBuffer: new (opts?: { maxBufferSize?: number }) => {
        append(chunk: Buffer): void;
        readMessage(): unknown;
      };
      serializeMessage: (message: unknown) => string;
    };
    let sdkToolName: {
      validateToolName: (name: string) => { isValid: boolean; warnings: string[] };
    };
    try {
      sdkStdio = await import(pathToFileURL(resolve(sdkRoot, 'shared/stdio.js')).href);
      sdkToolName = await import(
        pathToFileURL(resolve(sdkRoot, 'shared/toolNameValidation.js')).href
      );
    } catch {
      return;
    }

    const request = {
      jsonrpc: JSONRPC_VERSION,
      id: 42,
      method: 'tools/call',
      params: { name: 'lookup_pancake_pos_order', arguments: { captureId: 'c1', sequence: 1 } },
    } as const;
    const adaptedWire = serializeMessage(request);
    const upstreamWire = sdkStdio.serializeMessage(request);
    expect(adaptedWire).toBe(upstreamWire);

    const upstreamBuf = new sdkStdio.ReadBuffer({ maxBufferSize: 1024 });
    const adaptedBuf = new BoundedStdioReadBuffer({ maxBufferSize: 1024 });
    upstreamBuf.append(Buffer.from(adaptedWire, 'utf8'));
    adaptedBuf.append(Buffer.from(upstreamWire, 'utf8'));
    expect(adaptedBuf.readMessage()).toEqual(upstreamBuf.readMessage());

    for (const candidate of [
      'lookup_pancake_pos_order',
      'crm.lead-read_v1',
      '-leading-dash',
      '.leading-dot',
      '',
      'a'.repeat(129),
      'bad name/with,chars',
    ]) {
      expect(validateMcpToolName(candidate)).toEqual(sdkToolName.validateToolName(candidate));
    }
  });
});
