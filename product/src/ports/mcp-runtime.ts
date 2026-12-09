import { randomUUID } from 'node:crypto';
import type { AuthContext, AuthRole } from './auth';

/**
 * Bounded, read-only, synthetic-only Model Context Protocol (MCP) runtime ports.
 *
 * ADR-006: authorization uses the existing four base roles and server-side workspace bindings.
 * ADR-007: synthetic/local loopback transport only; external live MCP activation is refused.
 * I-03/I-10/I-11: MCP tools are read-only technical integrations and never own commercial truth.
 */

export const MCP_RUNTIME_CLIENT = Symbol('MCP_RUNTIME_CLIENT');
export const MCP_PROVENANCE_SINK = Symbol('MCP_PROVENANCE_SINK');

export type McpTransportKind = 'synthetic-stdio' | 'synthetic-streamable-http';

export type McpErrorCode =
  | 'MCP_DISABLED'
  | 'MCP_CONFIG_INVALID'
  | 'MCP_LIVE_TRANSPORT_FORBIDDEN'
  | 'MCP_UNAUTHENTICATED'
  | 'MCP_FORBIDDEN'
  | 'MCP_WORKSPACE_MISMATCH'
  | 'MCP_BINDING_REVOKED'
  | 'MCP_TOOL_NOT_ALLOWED'
  | 'MCP_TOOL_NOT_READ_ONLY'
  | 'MCP_TOOL_NOT_DISCOVERED'
  | 'MCP_SCHEMA_INVALID'
  | 'MCP_OUTPUT_SCHEMA_INVALID'
  | 'MCP_RESPONSE_TOO_LARGE'
  | 'MCP_TIMEOUT'
  | 'MCP_CANCELLED'
  | 'MCP_NOT_CONNECTED'
  | 'MCP_TRANSPORT_ERROR';

export class McpRuntimeError extends Error {
  constructor(
    readonly code: McpErrorCode,
    readonly status: number,
    message: string = code,
  ) {
    super(message);
    this.name = 'McpRuntimeError';
  }
}

export interface McpToolSchema {
  readonly type: 'object';
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

export interface McpToolAnnotations {
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

export interface McpDiscoveredTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: McpToolSchema;
  readonly outputSchema?: McpToolSchema;
  readonly annotations?: McpToolAnnotations;
}

export interface McpServerIdentity {
  readonly name: string;
  readonly version: string;
}

export interface McpHandshakeResult {
  readonly bindingId: string;
  readonly workspaceId: string;
  readonly providerId: string;
  readonly connectionId: string;
  readonly transport: McpTransportKind;
  readonly protocolVersion: string;
  readonly server: McpServerIdentity;
  readonly capabilities: Readonly<Record<string, unknown>>;
  readonly sessionId?: string;
  readonly connectedAt: string;
}

export interface McpStdioTarget {
  readonly kind: 'synthetic-stdio';
  /** Must be a reviewed script path inside the repository (never arbitrary shell/filesystem). */
  readonly scriptPath: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly maxBufferSizeBytes?: number;
}

export interface McpStreamableHttpTarget {
  readonly kind: 'synthetic-streamable-http';
  /** Must be an explicit loopback http://127.0.0.1:<port>/... URL. */
  readonly endpointUrl: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export type McpTransportTarget = McpStdioTarget | McpStreamableHttpTarget;

export interface McpRuntimeBounds {
  readonly requestTimeoutMs: number;
  readonly maxResponseBytes: number;
  readonly maxReconnectAttempts: number;
}

/**
 * Server-owned binding for one workspace/provider/connection MCP endpoint.
 * Never constructed from untrusted client payloads.
 */
export interface McpProviderBinding {
  readonly bindingId: string;
  readonly workspaceId: string;
  readonly providerId: string;
  readonly connectionId: string;
  readonly accountId: string;
  readonly executionEnvironment: 'synthetic_fixture';
  readonly transport: McpTransportTarget;
  /** Explicit allowlist of read-only tool names permitted for this binding. */
  readonly allowedTools: readonly string[];
  /** Optional roles permitted to invoke read-only discovery/tools (default: admin, manager, sales). */
  readonly allowedRoles?: readonly AuthRole[];
  readonly requireReadOnlyHint?: boolean;
  readonly bounds?: Partial<McpRuntimeBounds>;
}

/**
 * Reuse existing server-side authorization and revocation authorities (e.g. membership,
 * enrollment, or provider credential fence) without creating a new credential store.
 */
export interface McpAuthorizationAuthority {
  /** Returns true iff the workspace binding / enrollment / credential is currently active. */
  isBindingActive(binding: McpProviderBinding): Promise<boolean>;
  /** Optional principal-level workspace check (e.g. MembershipReader / RBAC). */
  isPrincipalAuthorized?(ctx: AuthContext, binding: McpProviderBinding, toolName?: string): Promise<boolean>;
}

export type McpProvenanceAction =
  | 'connect'
  | 'reconnect'
  | 'discover'
  | 'invoke'
  | 'revoke'
  | 'disconnect';

export type McpProvenanceOutcome = 'allowed' | 'denied' | 'failed';

export interface McpProvenanceEvent {
  readonly id: string;
  readonly timestamp: string;
  readonly workspaceId: string;
  readonly bindingId: string;
  readonly providerId: string;
  readonly connectionId: string;
  readonly accountId: string;
  readonly actorId: string;
  readonly actorRole: AuthRole;
  readonly action: McpProvenanceAction;
  readonly outcome: McpProvenanceOutcome;
  readonly transport: McpTransportKind;
  readonly executionEnvironment: 'synthetic_fixture';
  readonly toolName?: string;
  readonly server?: McpServerIdentity;
  readonly protocolVersion?: string;
  readonly sessionId?: string;
  readonly reasonCode?: McpErrorCode;
  readonly durationMs: number;
  readonly completeness: 'UNKNOWN';
}

export interface McpProvenanceSink {
  record(event: McpProvenanceEvent): Promise<void> | void;
  listByWorkspace?(workspaceId: string): readonly McpProvenanceEvent[];
}

export interface McpInvokeOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface McpToolInvocationResult {
  readonly bindingId: string;
  readonly workspaceId: string;
  readonly providerId: string;
  readonly connectionId: string;
  readonly toolName: string;
  readonly isError: boolean;
  readonly content: readonly Readonly<Record<string, unknown>>[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly provenanceId: string;
  readonly completeness: 'UNKNOWN';
  readonly authority: 'SYNTHETIC_MCP_READ';
}

export interface McpTransportRequestOptions {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

/** Low-level protocol session created by the MCP transport adapter in adapters/mcp-sdk or infra/mcp. */
export interface McpClientSession {
  readonly protocolVersion: string;
  readonly server: McpServerIdentity;
  readonly capabilities: Readonly<Record<string, unknown>>;
  readonly sessionId?: string;
  readonly pid?: number | null;
  listTools(options: McpTransportRequestOptions): Promise<readonly McpDiscoveredTool[]>;
  callTool(
    name: string,
    args: Readonly<Record<string, unknown>>,
    options: McpTransportRequestOptions,
  ): Promise<{
    readonly isError: boolean;
    readonly content: readonly Readonly<Record<string, unknown>>[];
    readonly structuredContent?: Readonly<Record<string, unknown>>;
  }>;
  close(): Promise<void>;
}

export interface McpTransportFactory {
  connect(
    binding: McpProviderBinding,
    options: McpTransportRequestOptions,
  ): Promise<McpClientSession>;
}

export interface McpSchemaValidator {
  validate(
    schema: McpToolSchema,
    value: unknown,
  ): { readonly valid: true } | { readonly valid: false; readonly reason: string };
}

export interface McpToolNameChecker {
  validate(name: string): { readonly isValid: boolean; readonly warnings: readonly string[] };
}

export function newProvenanceId(): string {
  return randomUUID();
}
