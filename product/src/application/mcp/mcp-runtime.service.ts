import type { AuthContext } from '../../ports/auth';
import {
  McpRuntimeError,
  newProvenanceId,
  type McpAuthorizationAuthority,
  type McpClientSession,
  type McpDiscoveredTool,
  type McpErrorCode,
  type McpHandshakeResult,
  type McpInvokeOptions,
  type McpProvenanceAction,
  type McpProvenanceEvent,
  type McpProvenanceOutcome,
  type McpProvenanceSink,
  type McpProviderBinding,
  type McpRuntimeBounds,
  type McpSchemaValidator,
  type McpToolInvocationResult,
  type McpToolNameChecker,
  type McpTransportFactory,
} from '../../ports/mcp-runtime';
import {
  assertPrincipalScope,
  assertReadOnlyTool,
  assertResponseSize,
  assertSyntheticRuntimeEnabled,
  isPlainObject,
  isValidToolName,
  normalizeTimeoutMs,
  validateBinding,
} from './mcp-policy';

export interface McpRuntimeServiceOptions {
  readonly transportFactory: McpTransportFactory;
  readonly schemaValidator: McpSchemaValidator;
  readonly authority: McpAuthorizationAuthority;
  readonly provenance: McpProvenanceSink;
  readonly allowedStdioRoots: readonly string[];
  readonly toolNameChecker?: McpToolNameChecker;
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: () => number;
}

interface ActiveConnection {
  readonly binding: McpProviderBinding;
  readonly bounds: McpRuntimeBounds;
  readonly session: McpClientSession;
  readonly handshake: McpHandshakeResult;
  readonly discoveredTools: Map<string, McpDiscoveredTool>;
  revoked: boolean;
}

const DENIED_CODES: ReadonlySet<McpErrorCode> = new Set([
  'MCP_DISABLED',
  'MCP_LIVE_TRANSPORT_FORBIDDEN',
  'MCP_UNAUTHENTICATED',
  'MCP_FORBIDDEN',
  'MCP_WORKSPACE_MISMATCH',
  'MCP_BINDING_REVOKED',
  'MCP_TOOL_NOT_ALLOWED',
  'MCP_TOOL_NOT_READ_ONLY',
  'MCP_TOOL_NOT_DISCOVERED',
  'MCP_SCHEMA_INVALID',
]);

/**
 * Reusable North Star MCP client runtime service.
 * Enforces synthetic-only transport, server-owned workspace/provider binding,
 * read-only tool allowlists, strict schema validation, timeout/cancellation,
 * live authority checks, immediate revocation teardown, and append-only provenance.
 */
export class McpRuntimeService {
  private readonly connections = new Map<string, ActiveConnection>();
  private readonly revokedBindings = new Set<string>();
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;

  constructor(private readonly opts: McpRuntimeServiceOptions) {
    this.env = opts.env ?? process.env;
    this.now = opts.now ?? (() => Date.now());
  }

  connect(ctx: AuthContext, binding: McpProviderBinding, options?: McpInvokeOptions): Promise<McpHandshakeResult> {
    return this.openSession(ctx, binding, 'connect', options);
  }

  async reconnect(ctx: AuthContext, binding: McpProviderBinding, options?: McpInvokeOptions): Promise<McpHandshakeResult> {
    await this.closeInternal(binding.bindingId);
    return this.openSession(ctx, binding, 'reconnect', options);
  }

  async discoverTools(ctx: AuthContext, bindingId: string, options?: McpInvokeOptions): Promise<readonly McpDiscoveredTool[]> {
    const started = this.now();
    const conn = this.requireConnection(ctx, bindingId, 'discover');
    await this.assertAuthorized(ctx, conn.binding, 'discover', undefined, started, true);
    const timeoutMs = normalizeTimeoutMs(options?.timeoutMs, conn.bounds.requestTimeoutMs);
    try {
      const rawTools = await this.runWithTimeout((signal) => conn.session.listTools({ timeoutMs, signal }), timeoutMs, options?.signal);
      conn.discoveredTools.clear();
      const allowed: McpDiscoveredTool[] = [];
      for (const tool of rawTools) {
        if (!conn.binding.allowedTools.includes(tool.name)) continue;
        assertReadOnlyTool(tool, conn.binding, this.opts.toolNameChecker);
        conn.discoveredTools.set(tool.name, tool);
        allowed.push(tool);
      }
      await this.recordProvenance(ctx, conn.binding, 'discover', 'allowed', started, {
        server: conn.handshake.server,
        protocolVersion: conn.handshake.protocolVersion,
        sessionId: conn.handshake.sessionId,
      });
      return allowed;
    } catch (error) {
      const mapped = this.mapError(error);
      await this.recordProvenance(ctx, conn.binding, 'discover', this.outcomeFor(mapped), started, {
        server: conn.handshake.server,
        protocolVersion: conn.handshake.protocolVersion,
        sessionId: conn.handshake.sessionId,
        reasonCode: mapped.code,
      });
      throw mapped;
    }
  }

  async invokeReadOnlyTool(
    ctx: AuthContext,
    bindingId: string,
    toolName: string,
    args: Readonly<Record<string, unknown>>,
    options?: McpInvokeOptions,
  ): Promise<McpToolInvocationResult> {
    const started = this.now();
    const conn = this.requireConnection(ctx, bindingId, 'invoke');
    try {
      if (!isValidToolName(toolName, this.opts.toolNameChecker) || !conn.binding.allowedTools.includes(toolName)) {
        throw new McpRuntimeError('MCP_TOOL_NOT_ALLOWED', 403, 'Requested tool is not allowed for this binding');
      }
      await this.assertAuthorized(ctx, conn.binding, 'invoke', toolName, started, false);

      const tool = conn.discoveredTools.get(toolName);
      if (!tool) {
        throw new McpRuntimeError('MCP_TOOL_NOT_DISCOVERED', 409, 'Tool must be discovered via discoverTools before invocation');
      }
      assertReadOnlyTool(tool, conn.binding, this.opts.toolNameChecker);

      if (!isPlainObject(args)) {
        throw new McpRuntimeError('MCP_SCHEMA_INVALID', 400, 'Tool arguments must be a plain object');
      }
      const inputCheck = this.opts.schemaValidator.validate(tool.inputSchema, args);
      if (!inputCheck.valid) {
        throw new McpRuntimeError('MCP_SCHEMA_INVALID', 400, inputCheck.reason);
      }

      const timeoutMs = normalizeTimeoutMs(options?.timeoutMs, conn.bounds.requestTimeoutMs);
      let rawResult: Awaited<ReturnType<McpClientSession['callTool']>>;
      try {
        rawResult = await this.runWithTimeout(
          (signal) => conn.session.callTool(toolName, args, { timeoutMs, signal }),
          timeoutMs,
          options?.signal,
        );
      } catch (callError) {
        const mappedCall = this.mapError(callError);
        if (mappedCall.code === 'MCP_TIMEOUT' || mappedCall.code === 'MCP_TRANSPORT_ERROR') {
          await this.closeInternal(bindingId);
        }
        throw mappedCall;
      }

      await this.assertAuthorized(ctx, conn.binding, 'invoke', toolName, started, false);
      assertResponseSize(rawResult, conn.bounds.maxResponseBytes);

      if (!rawResult.isError && tool.outputSchema !== undefined) {
        if (!isPlainObject(rawResult.structuredContent)) {
          throw new McpRuntimeError('MCP_OUTPUT_SCHEMA_INVALID', 502, 'Tool declared outputSchema without object structuredContent');
        }
        const outputCheck = this.opts.schemaValidator.validate(tool.outputSchema, rawResult.structuredContent);
        if (!outputCheck.valid) {
          throw new McpRuntimeError('MCP_OUTPUT_SCHEMA_INVALID', 502, outputCheck.reason);
        }
      }

      const provenanceId = await this.recordProvenance(ctx, conn.binding, 'invoke', 'allowed', started, {
        toolName,
        server: conn.handshake.server,
        protocolVersion: conn.handshake.protocolVersion,
        sessionId: conn.handshake.sessionId,
      });

      return {
        bindingId: conn.binding.bindingId,
        workspaceId: conn.binding.workspaceId,
        providerId: conn.binding.providerId,
        connectionId: conn.binding.connectionId,
        toolName,
        isError: rawResult.isError,
        content: rawResult.content,
        ...(rawResult.structuredContent !== undefined ? { structuredContent: rawResult.structuredContent } : {}),
        provenanceId,
        completeness: 'UNKNOWN',
        authority: 'SYNTHETIC_MCP_READ',
      };
    } catch (error) {
      const mapped = this.mapError(error);
      await this.recordProvenance(ctx, conn.binding, 'invoke', this.outcomeFor(mapped), started, {
        toolName: isValidToolName(toolName, this.opts.toolNameChecker) ? toolName : undefined,
        server: conn.handshake.server,
        protocolVersion: conn.handshake.protocolVersion,
        sessionId: conn.handshake.sessionId,
        reasonCode: mapped.code,
      });
      throw mapped;
    }
  }

  /** Immediately revokes a binding in this runtime and tears down any live session (admin-only, ADR-006). */
  async revokeBinding(ctx: AuthContext, binding: McpProviderBinding): Promise<{ readonly revoked: true }> {
    const started = this.now();
    try {
      assertPrincipalScope(ctx, { ...binding, allowedRoles: ['admin'] });
      this.revokedBindings.add(binding.bindingId);
      const existing = this.connections.get(binding.bindingId);
      if (existing) existing.revoked = true;
      await this.closeInternal(binding.bindingId);
      await this.recordProvenance(ctx, binding, 'revoke', 'allowed', started, {
        server: existing?.handshake.server,
        protocolVersion: existing?.handshake.protocolVersion,
        sessionId: existing?.handshake.sessionId,
      });
      return { revoked: true };
    } catch (error) {
      const mapped = this.mapError(error);
      await this.recordProvenance(ctx, binding, 'revoke', this.outcomeFor(mapped), started, { reasonCode: mapped.code });
      throw mapped;
    }
  }

  async disconnect(ctx: AuthContext, bindingId: string): Promise<void> {
    const started = this.now();
    const conn = this.connections.get(bindingId);
    if (!conn) return;
    assertPrincipalScope(ctx, conn.binding);
    await this.closeInternal(bindingId);
    await this.recordProvenance(ctx, conn.binding, 'disconnect', 'allowed', started, {
      server: conn.handshake.server,
      protocolVersion: conn.handshake.protocolVersion,
      sessionId: conn.handshake.sessionId,
    });
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.connections.keys()].map((id) => this.closeInternal(id)));
  }

  isConnected(bindingId: string): boolean {
    const conn = this.connections.get(bindingId);
    return Boolean(conn && !conn.revoked && !this.revokedBindings.has(bindingId));
  }

  private async openSession(
    ctx: AuthContext,
    binding: McpProviderBinding,
    action: 'connect' | 'reconnect',
    options?: McpInvokeOptions,
  ): Promise<McpHandshakeResult> {
    const started = this.now();
    try {
      assertSyntheticRuntimeEnabled(this.env);
      const bounds = validateBinding(binding, this.opts.allowedStdioRoots, this.opts.toolNameChecker);
      assertPrincipalScope(ctx, binding);
      await this.assertAuthorized(ctx, binding, action, undefined, started, false);
      const timeoutMs = normalizeTimeoutMs(options?.timeoutMs, bounds.requestTimeoutMs);
      await this.closeInternal(binding.bindingId);

      const session = await this.runWithTimeout(
        (signal) => this.opts.transportFactory.connect(binding, { timeoutMs, signal }),
        timeoutMs,
        options?.signal,
      );
      if (this.revokedBindings.has(binding.bindingId) || !(await this.checkAuthority(ctx, binding))) {
        await session.close().catch(() => undefined);
        throw new McpRuntimeError('MCP_BINDING_REVOKED', 403, 'MCP binding was revoked during handshake');
      }

      const handshake: McpHandshakeResult = {
        bindingId: binding.bindingId,
        workspaceId: binding.workspaceId,
        providerId: binding.providerId,
        connectionId: binding.connectionId,
        transport: binding.transport.kind,
        protocolVersion: session.protocolVersion,
        server: session.server,
        capabilities: session.capabilities,
        ...(session.sessionId !== undefined ? { sessionId: session.sessionId } : {}),
        connectedAt: new Date(this.now()).toISOString(),
      };
      this.connections.set(binding.bindingId, {
        binding,
        bounds,
        session,
        handshake,
        discoveredTools: new Map(),
        revoked: false,
      });
      await this.recordProvenance(ctx, binding, action, 'allowed', started, {
        server: handshake.server,
        protocolVersion: handshake.protocolVersion,
        sessionId: handshake.sessionId,
      });
      return handshake;
    } catch (error) {
      const mapped = this.mapError(error);
      await this.recordProvenance(ctx, binding, action, this.outcomeFor(mapped), started, { reasonCode: mapped.code });
      throw mapped;
    }
  }

  private requireConnection(ctx: AuthContext, bindingId: string, action: 'discover' | 'invoke'): ActiveConnection {
    const conn = this.connections.get(bindingId);
    if (!conn) throw new McpRuntimeError('MCP_NOT_CONNECTED', 409, 'MCP binding is not connected');
    try {
      assertSyntheticRuntimeEnabled(this.env);
      assertPrincipalScope(ctx, conn.binding);
    } catch (error) {
      const mapped = this.mapError(error);
      void this.recordProvenance(ctx, conn.binding, action, this.outcomeFor(mapped), this.now(), {
        server: conn.handshake.server,
        protocolVersion: conn.handshake.protocolVersion,
        sessionId: conn.handshake.sessionId,
        reasonCode: mapped.code,
      });
      throw mapped;
    }
    return conn;
  }

  private async assertAuthorized(
    ctx: AuthContext,
    binding: McpProviderBinding,
    action: McpProvenanceAction,
    toolName: string | undefined,
    started: number,
    recordOnDeny: boolean,
  ): Promise<void> {
    if (this.revokedBindings.has(binding.bindingId) || !(await this.checkAuthority(ctx, binding, toolName))) {
      await this.closeInternal(binding.bindingId);
      const err = new McpRuntimeError('MCP_BINDING_REVOKED', 403, 'MCP binding authority is revoked or inactive');
      if (recordOnDeny) {
        await this.recordProvenance(ctx, binding, action, 'denied', started, { toolName, reasonCode: err.code });
      }
      throw err;
    }
  }

  private async checkAuthority(ctx: AuthContext, binding: McpProviderBinding, toolName?: string): Promise<boolean> {
    try {
      if (!(await this.opts.authority.isBindingActive(binding))) return false;
      if (this.opts.authority.isPrincipalAuthorized) {
        return await this.opts.authority.isPrincipalAuthorized(ctx, binding, toolName);
      }
      return true;
    } catch {
      return false;
    }
  }

  private async closeInternal(bindingId: string): Promise<void> {
    const existing = this.connections.get(bindingId);
    if (!existing) return;
    this.connections.delete(bindingId);
    try {
      await existing.session.close();
    } catch {
      // Best-effort transport teardown on disconnect/revocation/timeout.
    }
  }

  private async runWithTimeout<T>(
    work: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number,
    callerSignal?: AbortSignal,
  ): Promise<T> {
    if (callerSignal?.aborted) throw new McpRuntimeError('MCP_CANCELLED', 499, 'MCP request cancelled before execution');
    const controller = new AbortController();
    let timedOut = false;
    let cancelled = false;
    const onCallerAbort = () => {
      cancelled = true;
      controller.abort(callerSignal?.reason);
    };
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(() => work(controller.signal)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            controller.abort(new McpRuntimeError('MCP_TIMEOUT', 504, 'MCP operation timed out'));
            reject(new McpRuntimeError('MCP_TIMEOUT', 504, 'MCP operation timed out'));
          }, timeoutMs);
          callerSignal?.addEventListener('abort', () => reject(new McpRuntimeError('MCP_CANCELLED', 499, 'MCP operation cancelled')), {
            once: true,
          });
        }),
      ]);
    } catch (error) {
      if (cancelled || callerSignal?.aborted) throw new McpRuntimeError('MCP_CANCELLED', 499, 'MCP operation cancelled');
      if (timedOut) throw new McpRuntimeError('MCP_TIMEOUT', 504, 'MCP operation timed out');
      throw error;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  }

  private mapError(error: unknown): McpRuntimeError {
    if (error instanceof McpRuntimeError) return error;
    const err = error as { code?: unknown; name?: unknown; message?: unknown } | undefined;
    if (err?.name === 'AbortError') return new McpRuntimeError('MCP_CANCELLED', 499, 'MCP operation aborted');
    if (err?.code === -32001 || (typeof err?.message === 'string' && /timed out/iu.test(err.message))) {
      return new McpRuntimeError('MCP_TIMEOUT', 504, 'MCP operation timed out');
    }
    return new McpRuntimeError('MCP_TRANSPORT_ERROR', 502, 'MCP transport or protocol error');
  }

  private outcomeFor(error: McpRuntimeError): McpProvenanceOutcome {
    return DENIED_CODES.has(error.code) ? 'denied' : 'failed';
  }

  private async recordProvenance(
    ctx: AuthContext | null | undefined,
    binding: McpProviderBinding,
    action: McpProvenanceAction,
    outcome: McpProvenanceOutcome,
    started: number,
    details: {
      readonly toolName?: string;
      readonly server?: McpHandshakeResult['server'];
      readonly protocolVersion?: string;
      readonly sessionId?: string;
      readonly reasonCode?: McpErrorCode;
    },
  ): Promise<string> {
    const event: McpProvenanceEvent = {
      id: newProvenanceId(),
      timestamp: new Date(this.now()).toISOString(),
      workspaceId: binding.workspaceId,
      bindingId: binding.bindingId,
      providerId: binding.providerId,
      connectionId: binding.connectionId,
      accountId: binding.accountId,
      actorId: ctx?.userId ?? 'unknown',
      actorRole: ctx?.role ?? 'viewer',
      action,
      outcome,
      transport: binding.transport.kind,
      executionEnvironment: 'synthetic_fixture',
      ...(details.toolName ? { toolName: details.toolName } : {}),
      ...(details.server ? { server: details.server } : {}),
      ...(details.protocolVersion ? { protocolVersion: details.protocolVersion } : {}),
      ...(details.sessionId ? { sessionId: details.sessionId } : {}),
      ...(details.reasonCode ? { reasonCode: details.reasonCode } : {}),
      durationMs: Math.max(0, this.now() - started),
      completeness: 'UNKNOWN',
    };
    await this.opts.provenance.record(event);
    return event.id;
  }
}
