import { resolve, sep } from 'node:path';
import type { AuthContext, AuthRole } from '../../ports/auth';
import {
  McpRuntimeError,
  type McpDiscoveredTool,
  type McpErrorCode,
  type McpProviderBinding,
  type McpRuntimeBounds,
  type McpToolNameChecker,
  type McpToolSchema,
} from '../../ports/mcp-runtime';

export const DEFAULT_MCP_BOUNDS: McpRuntimeBounds = Object.freeze({
  requestTimeoutMs: 5_000,
  maxResponseBytes: 32_768,
  maxReconnectAttempts: 1,
});

const MAX_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 262_144;
const MAX_RECONNECT_ATTEMPTS = 3;
const MAX_BUFFER_BYTES = 262_144;
const ID_RE = /^[A-Za-z0-9_.:-]{1,256}$/u;
const SEP986_TOOL_NAME_RE = /^[A-Za-z0-9._-]{1,128}$/u;
const ACTOR_RE = /^[^\x00-\x1f\x7f]{1,256}$/u;
const ALLOWED_ROLES: readonly AuthRole[] = ['admin', 'manager', 'sales', 'viewer'];
const DEFAULT_READ_ROLES: readonly AuthRole[] = ['admin', 'manager', 'sales'];

/**
 * Conservative mutating-verb blocklist for defence-in-depth on top of explicit tool allowlists
 * and MCP readOnlyHint annotations (I-03 / ADR-006 / ADR-007).
 */
const MUTATING_TOOL_RE =
  /(^|[_.:-])(create|update|delete|remove|write|mutate|set|post|put|patch|send|exec|shell|bash|run_command|eval|fs|file|upload|drop|grant|revoke)(?:$|[_.:-])/iu;

const FORBIDDEN_ENV_KEYS = new Set(['NODE_OPTIONS', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'PATH']);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && ID_RE.test(value);
}

export function isValidToolName(value: unknown, checker?: McpToolNameChecker): value is string {
  if (typeof value !== 'string') return false;
  if (checker) {
    const res = checker.validate(value);
    return res.isValid && res.warnings.length === 0;
  }
  return SEP986_TOOL_NAME_RE.test(value) && !/^[-.]|[-.]$/u.test(value);
}

export function isSyntheticRuntimeAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  const appMode = (env.APP_MODE ?? '').trim().toLowerCase();
  if (appMode === 'prod' || appMode === 'production' || appMode === 'pilot') return false;
  const deployment = (env.DEPLOYMENT_MODE ?? '').trim().toLowerCase();
  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  return (deployment === 'test' || deployment === 'local') && nodeEnv !== 'production';
}

export function assertSyntheticRuntimeEnabled(env: NodeJS.ProcessEnv = process.env): void {
  if (!isSyntheticRuntimeAllowed(env)) {
    throw new McpRuntimeError('MCP_DISABLED', 503, 'Synthetic MCP runtime is disabled outside test/local modes');
  }
}

export function resolveBounds(overrides?: Partial<McpRuntimeBounds>): McpRuntimeBounds {
  const requestTimeoutMs = overrides?.requestTimeoutMs ?? DEFAULT_MCP_BOUNDS.requestTimeoutMs;
  const maxResponseBytes = overrides?.maxResponseBytes ?? DEFAULT_MCP_BOUNDS.maxResponseBytes;
  const maxReconnectAttempts = overrides?.maxReconnectAttempts ?? DEFAULT_MCP_BOUNDS.maxReconnectAttempts;

  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs < 50 || requestTimeoutMs > MAX_TIMEOUT_MS) {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid MCP requestTimeoutMs bound');
  }
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 256 || maxResponseBytes > MAX_RESPONSE_BYTES) {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid MCP maxResponseBytes bound');
  }
  if (!Number.isSafeInteger(maxReconnectAttempts) || maxReconnectAttempts < 0 || maxReconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid MCP maxReconnectAttempts bound');
  }
  return { requestTimeoutMs, maxResponseBytes, maxReconnectAttempts };
}

export function validateStdioScriptPath(scriptPath: string, allowedRoots: readonly string[]): string {
  if (typeof scriptPath !== 'string' || !scriptPath.trim() || /[\x00-\x1f\x7f]/u.test(scriptPath)) {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid stdio script path');
  }
  if (!/\.(?:mjs|cjs|js)$/u.test(scriptPath)) {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Stdio transport only permits reviewed JavaScript entrypoints');
  }
  const normalized = resolve(scriptPath);
  const insideRoot = allowedRoots.some((root) => {
    const absRoot = resolve(root);
    return normalized.startsWith(absRoot.endsWith(sep) ? absRoot : absRoot + sep);
  });
  if (!insideRoot) {
    throw new McpRuntimeError('MCP_LIVE_TRANSPORT_FORBIDDEN', 403, 'Stdio script path is outside allowed synthetic roots');
  }
  return normalized;
}

export function validateLoopbackEndpoint(endpointUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(endpointUrl);
  } catch {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid MCP Streamable HTTP endpoint URL');
  }
  if (
    parsed.protocol !== 'http:' ||
    parsed.hostname !== '127.0.0.1' ||
    !parsed.port ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new McpRuntimeError(
      'MCP_LIVE_TRANSPORT_FORBIDDEN',
      403,
      'Streamable HTTP transport requires an explicit loopback http://127.0.0.1:<port> URL',
    );
  }
  return parsed;
}

export function validateBinding(
  binding: McpProviderBinding,
  allowedStdioRoots: readonly string[],
  toolNameChecker?: McpToolNameChecker,
): McpRuntimeBounds {
  if (
    !binding ||
    binding.executionEnvironment !== 'synthetic_fixture' ||
    !isValidId(binding.bindingId) ||
    !isValidId(binding.workspaceId) ||
    !isValidId(binding.providerId) ||
    !isValidId(binding.connectionId) ||
    !isValidId(binding.accountId)
  ) {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid MCP workspace/provider binding');
  }
  if (!Array.isArray(binding.allowedTools) || binding.allowedTools.length === 0 || binding.allowedTools.length > 32) {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'MCP binding requires a bounded non-empty allowedTools list');
  }
  for (const toolName of binding.allowedTools) {
    if (!isValidToolName(toolName, toolNameChecker)) {
      throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid tool name in allowedTools');
    }
    if (MUTATING_TOOL_RE.test(toolName)) {
      throw new McpRuntimeError('MCP_TOOL_NOT_READ_ONLY', 403, 'Allowlisted MCP tool name violates read-only policy');
    }
  }
  const roles = binding.allowedRoles ?? DEFAULT_READ_ROLES;
  if (!Array.isArray(roles) || roles.length === 0 || roles.some((role) => !ALLOWED_ROLES.includes(role))) {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid allowedRoles on MCP binding');
  }
  if (binding.transport.kind === 'synthetic-stdio') {
    validateStdioScriptPath(binding.transport.scriptPath, allowedStdioRoots);
    if (binding.transport.args !== undefined) {
      if (
        !Array.isArray(binding.transport.args) ||
        binding.transport.args.length > 16 ||
        binding.transport.args.some((arg) => typeof arg !== 'string' || arg.length > 256 || /[\x00-\x1f\x7f]/u.test(arg))
      ) {
        throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid stdio script arguments');
      }
    }
    if (binding.transport.env !== undefined) {
      for (const [key, value] of Object.entries(binding.transport.env)) {
        if (
          !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/u.test(key) ||
          FORBIDDEN_ENV_KEYS.has(key.toUpperCase()) ||
          typeof value !== 'string' ||
          value.length > 4096
        ) {
          throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid or forbidden stdio environment variable');
        }
      }
    }
    const maxBuf = binding.transport.maxBufferSizeBytes;
    if (maxBuf !== undefined && (!Number.isSafeInteger(maxBuf) || maxBuf < 1024 || maxBuf > MAX_BUFFER_BYTES)) {
      throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid stdio maxBufferSizeBytes');
    }
  } else if (binding.transport.kind === 'synthetic-streamable-http') {
    validateLoopbackEndpoint(binding.transport.endpointUrl);
    if (binding.transport.headers !== undefined) {
      for (const [key, value] of Object.entries(binding.transport.headers)) {
        if (!/^[A-Za-z0-9-]{1,64}$/u.test(key) || typeof value !== 'string' || value.length > 4096 || /[\r\n]/u.test(value)) {
          throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Invalid Streamable HTTP header');
        }
      }
    }
  } else {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Unsupported MCP transport kind');
  }

  return resolveBounds(binding.bounds);
}

export function assertPrincipalScope(ctx: AuthContext | null | undefined, binding: McpProviderBinding): AuthContext {
  if (!ctx || !ACTOR_RE.test(ctx.userId) || !isValidId(ctx.workspaceId)) {
    throw new McpRuntimeError('MCP_UNAUTHENTICATED', 401, 'Authenticated principal required');
  }
  if (ctx.isDemo) {
    throw new McpRuntimeError('MCP_FORBIDDEN', 403, 'Demo principals cannot access MCP runtime');
  }
  if (ctx.workspaceId !== binding.workspaceId) {
    throw new McpRuntimeError('MCP_WORKSPACE_MISMATCH', 403, 'Principal workspace does not match MCP binding');
  }
  const allowedRoles = binding.allowedRoles ?? DEFAULT_READ_ROLES;
  if (!allowedRoles.includes(ctx.role)) {
    throw new McpRuntimeError('MCP_FORBIDDEN', 403, 'Principal role is not authorized for this MCP binding');
  }
  return ctx;
}

export function assertReadOnlyTool(
  tool: McpDiscoveredTool,
  binding: McpProviderBinding,
  toolNameChecker?: McpToolNameChecker,
): void {
  if (!isValidToolName(tool.name, toolNameChecker) || !binding.allowedTools.includes(tool.name)) {
    throw new McpRuntimeError('MCP_TOOL_NOT_ALLOWED', 403, 'Requested MCP tool is not in binding allowlist');
  }
  if (MUTATING_TOOL_RE.test(tool.name)) {
    throw new McpRuntimeError('MCP_TOOL_NOT_READ_ONLY', 403, 'Requested MCP tool name is blocked by read-only guard');
  }
  if (tool.annotations?.destructiveHint === true || tool.annotations?.readOnlyHint === false) {
    throw new McpRuntimeError('MCP_TOOL_NOT_READ_ONLY', 403, 'Tool annotations mark tool as non-read-only or destructive');
  }
  if (binding.requireReadOnlyHint === true && tool.annotations?.readOnlyHint !== true) {
    throw new McpRuntimeError('MCP_TOOL_NOT_READ_ONLY', 403, 'Binding requires explicit readOnlyHint: true');
  }
  assertStrictObjectSchema(tool.inputSchema, 'MCP_SCHEMA_INVALID');
  if (tool.outputSchema !== undefined) {
    assertStrictObjectSchema(tool.outputSchema, 'MCP_OUTPUT_SCHEMA_INVALID');
  }
}

export function assertStrictObjectSchema(schema: McpToolSchema | undefined, code: McpErrorCode): void {
  if (!isPlainObject(schema) || schema.type !== 'object' || schema.additionalProperties !== false) {
    throw new McpRuntimeError(code, 422, 'MCP tool schema must be a strict object schema with additionalProperties: false');
  }
}

export function assertResponseSize(payload: unknown, maxBytes: number): void {
  const bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  if (bytes > maxBytes) {
    throw new McpRuntimeError('MCP_RESPONSE_TOO_LARGE', 502, 'MCP tool response exceeded maxResponseBytes bound');
  }
}

export function normalizeTimeoutMs(requested: number | undefined, boundMaxMs: number): number {
  if (requested === undefined) return boundMaxMs;
  if (!Number.isSafeInteger(requested) || requested < 50 || requested > boundMaxMs) {
    throw new McpRuntimeError('MCP_CONFIG_INVALID', 400, 'Requested timeout exceeds binding bound');
  }
  return requested;
}
