/*
 * Portions adapted from @modelcontextprotocol/sdk@1.32.2
 * (https://github.com/modelcontextprotocol/typescript-sdk)
 * Copyright (c) 2024 Anthropic, PBC — MIT License.
 * See LICENSE.mcp-typescript-sdk.txt and PROVENANCE.md in this directory.
 */

export const MCP_SDK_DONOR_PROVENANCE = Object.freeze({
  donorPackage: '@modelcontextprotocol/sdk',
  donorVersion: '1.32.2',
  repository: 'https://github.com/modelcontextprotocol/typescript-sdk',
  upstreamCommit: '3b73021a0a2272c0c04c3917bcdb03398b3ec63f',
  npmIntegrity: 'sha512-SWsVtH/0vULSQStoZ6xxH2K09Li8fXYTMC64ZeogCdpZ3XSi1eCPOByV1OpuJxuI3OcmHhosDWYyii07tpPsLw==',
  license: 'MIT',
  licenseFile: 'product/src/adapters/mcp-sdk/LICENSE.mcp-typescript-sdk.txt',
  adaptedFiles: Object.freeze([
    'src/shared/stdio.ts',
    'src/shared/toolNameValidation.ts',
    'src/types.ts',
  ]),
});

// Constants adapted from @modelcontextprotocol/sdk@1.32.2 src/types.ts
export const JSONRPC_VERSION = '2.0' as const;
export const LATEST_PROTOCOL_VERSION = '2025-11-25' as const;
export const DEFAULT_NEGOTIATED_PROTOCOL_VERSION = '2025-03-26' as const;
export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze([
  LATEST_PROTOCOL_VERSION,
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
  '2024-10-07',
] as const);

export type SupportedProtocolVersion = (typeof SUPPORTED_PROTOCOL_VERSIONS)[number];

export const McpJsonRpcErrorCode = Object.freeze({
  ConnectionClosed: -32000,
  RequestTimeout: -32001,
  UrlElicitationRequired: -32042,
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
} as const);

export type McpJsonRpcErrorCodeValue =
  (typeof McpJsonRpcErrorCode)[keyof typeof McpJsonRpcErrorCode];

export type JsonRpcId = string | number;

export interface JsonRpcRequest {
  readonly jsonrpc: typeof JSONRPC_VERSION;
  readonly id: JsonRpcId;
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface JsonRpcNotification {
  readonly jsonrpc: typeof JSONRPC_VERSION;
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface JsonRpcResultResponse {
  readonly jsonrpc: typeof JSONRPC_VERSION;
  readonly id: JsonRpcId;
  readonly result: Readonly<Record<string, unknown>>;
}

export interface JsonRpcErrorObject {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcErrorResponse {
  readonly jsonrpc: typeof JSONRPC_VERSION;
  readonly id?: JsonRpcId;
  readonly error: JsonRpcErrorObject;
}

export type JsonRpcMessage =
  | JsonRpcRequest
  | JsonRpcNotification
  | JsonRpcResultResponse
  | JsonRpcErrorResponse;

export type McpFramingErrorCode =
  | 'BUFFER_OVERFLOW'
  | 'PARSE_ERROR'
  | 'INVALID_JSONRPC_MESSAGE'
  | 'INVALID_CONFIG';

export class McpFramingError extends Error {
  constructor(
    readonly code: McpFramingErrorCode,
    readonly jsonRpcCode: McpJsonRpcErrorCodeValue,
    message: string,
  ) {
    super(message);
    this.name = 'McpFramingError';
  }
}

/**
 * Bounded default buffer ceiling (32 KiB) matching North Star's stdio fixture
 * transport, tightened from the upstream 10 MiB default.
 */
export const BOUNDED_STDIO_MAX_BUFFER_SIZE = 32_768;
export const MAX_STDIO_BUFFER_CEILING = 10 * 1024 * 1024;
const MAX_REQUEST_ID_LENGTH = 128;
const MAX_METHOD_LENGTH = 128;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return false;
  }
  return true;
}

function isValidRequestId(value: unknown): value is JsonRpcId {
  if (typeof value === 'number') return Number.isSafeInteger(value);
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_REQUEST_ID_LENGTH;
}

function hasOnlyKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

const REQUEST_KEYS = new Set(['jsonrpc', 'id', 'method', 'params']);
const NOTIFICATION_KEYS = new Set(['jsonrpc', 'method', 'params']);
const RESULT_KEYS = new Set(['jsonrpc', 'id', 'result']);
const ERROR_KEYS = new Set(['jsonrpc', 'id', 'error']);
const ERROR_OBJ_KEYS = new Set(['code', 'message', 'data']);

/**
 * Strict JSON-RPC 2.0 discriminator adapted from @modelcontextprotocol/sdk@1.32.2
 * JSONRPCMessageSchema (types.ts) without runtime Zod dependency.
 */
export function parseJsonRpcMessage(value: unknown): JsonRpcMessage {
  if (!isPlainRecord(value) || value.jsonrpc !== JSONRPC_VERSION) {
    throw new McpFramingError(
      'INVALID_JSONRPC_MESSAGE',
      McpJsonRpcErrorCode.InvalidRequest,
      'Message must be a JSON-RPC 2.0 object',
    );
  }

  const hasMethod = 'method' in value;
  const hasId = 'id' in value;
  const hasResult = 'result' in value;
  const hasError = 'error' in value;

  if (hasMethod) {
    if (
      typeof value.method !== 'string' ||
      value.method.length === 0 ||
      value.method.length > MAX_METHOD_LENGTH
    ) {
      throw new McpFramingError(
        'INVALID_JSONRPC_MESSAGE',
        McpJsonRpcErrorCode.InvalidRequest,
        'JSON-RPC method must be a non-empty bounded string',
      );
    }
    if (value.params !== undefined && !isPlainRecord(value.params)) {
      throw new McpFramingError(
        'INVALID_JSONRPC_MESSAGE',
        McpJsonRpcErrorCode.InvalidRequest,
        'JSON-RPC params must be an object when present',
      );
    }
    if (hasId) {
      if (!hasOnlyKeys(value, REQUEST_KEYS) || !isValidRequestId(value.id)) {
        throw new McpFramingError(
          'INVALID_JSONRPC_MESSAGE',
          McpJsonRpcErrorCode.InvalidRequest,
          'Invalid JSON-RPC request fields or id',
        );
      }
      return {
        jsonrpc: JSONRPC_VERSION,
        id: value.id,
        method: value.method,
        ...(value.params === undefined ? {} : { params: value.params }),
      };
    }
    if (!hasOnlyKeys(value, NOTIFICATION_KEYS)) {
      throw new McpFramingError(
        'INVALID_JSONRPC_MESSAGE',
        McpJsonRpcErrorCode.InvalidRequest,
        'Invalid JSON-RPC notification fields',
      );
    }
    return {
      jsonrpc: JSONRPC_VERSION,
      method: value.method,
      ...(value.params === undefined ? {} : { params: value.params }),
    };
  }

  if (hasResult && !hasError) {
    if (!hasOnlyKeys(value, RESULT_KEYS) || !isValidRequestId(value.id) || !isPlainRecord(value.result)) {
      throw new McpFramingError(
        'INVALID_JSONRPC_MESSAGE',
        McpJsonRpcErrorCode.InvalidRequest,
        'Invalid JSON-RPC result response',
      );
    }
    return { jsonrpc: JSONRPC_VERSION, id: value.id, result: value.result };
  }

  if (hasError && !hasResult) {
    const err = value.error;
    if (
      !hasOnlyKeys(value, ERROR_KEYS) ||
      (hasId && !isValidRequestId(value.id)) ||
      !isPlainRecord(err) ||
      !hasOnlyKeys(err, ERROR_OBJ_KEYS) ||
      typeof err.code !== 'number' ||
      !Number.isSafeInteger(err.code) ||
      typeof err.message !== 'string'
    ) {
      throw new McpFramingError(
        'INVALID_JSONRPC_MESSAGE',
        McpJsonRpcErrorCode.InvalidRequest,
        'Invalid JSON-RPC error response',
      );
    }
    return {
      jsonrpc: JSONRPC_VERSION,
      ...(hasId ? { id: value.id as JsonRpcId } : {}),
      error: {
        code: err.code,
        message: err.message,
        ...(err.data === undefined ? {} : { data: err.data }),
      },
    };
  }

  throw new McpFramingError(
    'INVALID_JSONRPC_MESSAGE',
    McpJsonRpcErrorCode.InvalidRequest,
    'Unrecognized JSON-RPC 2.0 message shape',
  );
}

/**
 * Deserializes a single newline-delimited JSON-RPC 2.0 frame.
 * Adapted from @modelcontextprotocol/sdk@1.32.2 shared/stdio.ts deserializeMessage.
 */
export function deserializeMessage(line: string): JsonRpcMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new McpFramingError(
      'PARSE_ERROR',
      McpJsonRpcErrorCode.ParseError,
      'Invalid JSON frame',
    );
  }
  return parseJsonRpcMessage(parsed);
}

/**
 * Serializes a validated JSON-RPC 2.0 message into a newline-delimited frame.
 * Adapted from @modelcontextprotocol/sdk@1.32.2 shared/stdio.ts serializeMessage.
 */
export function serializeMessage(message: JsonRpcMessage): string {
  const validated = parseJsonRpcMessage(message);
  return JSON.stringify(validated) + '\n';
}

/**
 * Buffers a continuous stdio byte stream into discrete JSON-RPC 2.0 messages
 * with a hard ceiling and clear-on-overflow semantics.
 * Adapted from @modelcontextprotocol/sdk@1.32.2 shared/stdio.ts ReadBuffer.
 */
export class BoundedStdioReadBuffer {
  private buffer: Buffer | undefined;
  private readonly maxBufferSize: number;

  constructor(options?: { readonly maxBufferSize?: number }) {
    const limit = options?.maxBufferSize ?? BOUNDED_STDIO_MAX_BUFFER_SIZE;
    if (!Number.isSafeInteger(limit) || limit < 64 || limit > MAX_STDIO_BUFFER_CEILING) {
      throw new McpFramingError(
        'INVALID_CONFIG',
        McpJsonRpcErrorCode.InvalidParams,
        'maxBufferSize must be an integer between 64 and 10485760 bytes',
      );
    }
    this.maxBufferSize = limit;
  }

  append(chunk: Buffer): void {
    const newSize = (this.buffer?.length ?? 0) + chunk.length;
    if (newSize > this.maxBufferSize) {
      this.clear();
      throw new McpFramingError(
        'BUFFER_OVERFLOW',
        McpJsonRpcErrorCode.InvalidRequest,
        `ReadBuffer exceeded maximum size of ${this.maxBufferSize} bytes`,
      );
    }
    this.buffer = this.buffer ? Buffer.concat([this.buffer, chunk]) : Buffer.from(chunk);
  }

  readMessage(): JsonRpcMessage | null {
    if (!this.buffer) return null;
    const index = this.buffer.indexOf('\n');
    if (index === -1) return null;
    const line = this.buffer.toString('utf8', 0, index).replace(/\r$/u, '');
    this.buffer = this.buffer.subarray(index + 1);
    if (this.buffer.length === 0) this.buffer = undefined;
    return deserializeMessage(line);
  }

  drainMessages(): JsonRpcMessage[] {
    const messages: JsonRpcMessage[] = [];
    for (;;) {
      const next = this.readMessage();
      if (next === null) break;
      messages.push(next);
    }
    return messages;
  }

  bufferedBytes(): number {
    return this.buffer?.length ?? 0;
  }

  clear(): void {
    this.buffer = undefined;
  }
}

// SEP-986 tool name validation adapted from @modelcontextprotocol/sdk@1.32.2 shared/toolNameValidation.ts
const TOOL_NAME_REGEX = /^[A-Za-z0-9._-]{1,128}$/;

export interface ToolNameValidationResult {
  readonly isValid: boolean;
  readonly warnings: readonly string[];
}

export function validateMcpToolName(name: string): ToolNameValidationResult {
  const warnings: string[] = [];
  if (name.length === 0) {
    return { isValid: false, warnings: ['Tool name cannot be empty'] };
  }
  if (name.length > 128) {
    return {
      isValid: false,
      warnings: [`Tool name exceeds maximum length of 128 characters (current: ${name.length})`],
    };
  }
  if (name.includes(' ')) {
    warnings.push('Tool name contains spaces, which may cause parsing issues');
  }
  if (name.includes(',')) {
    warnings.push('Tool name contains commas, which may cause parsing issues');
  }
  if (name.startsWith('-') || name.endsWith('-')) {
    warnings.push('Tool name starts or ends with a dash, which may cause parsing issues in some contexts');
  }
  if (name.startsWith('.') || name.endsWith('.')) {
    warnings.push('Tool name starts or ends with a dot, which may cause parsing issues in some contexts');
  }
  if (!TOOL_NAME_REGEX.test(name)) {
    const invalidChars = name
      .split('')
      .filter((char) => !/[A-Za-z0-9._-]/.test(char))
      .filter((char, index, arr) => arr.indexOf(char) === index);
    warnings.push(
      `Tool name contains invalid characters: ${invalidChars.map((c) => `"${c}"`).join(', ')}`,
      'Allowed characters are: A-Z, a-z, 0-9, underscore (_), dash (-), and dot (.)',
    );
    return { isValid: false, warnings };
  }
  return { isValid: true, warnings };
}

/**
 * Negotiates an MCP protocol version against the pinned SDK's supported list
 * (defaulting to the server's preferred version if requested is unsupported,
 * matching @modelcontextprotocol/sdk@1.32.2 Server._oninitialize behavior).
 */
export function negotiateProtocolVersion(
  requestedVersion: string,
  preferredVersion: SupportedProtocolVersion = '2025-06-18',
): SupportedProtocolVersion {
  const match = SUPPORTED_PROTOCOL_VERSIONS.find((candidate) => candidate === requestedVersion);
  return match ?? preferredVersion;
}
