import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AuthContext, MembershipReader } from '../../ports/auth';
import type { Enrollment, IntegrationStore } from '../../ports/integration';
import type { McpProviderBinding } from '../../ports/mcp-runtime';
import type { ProductEvent, TelemetryServicePort } from '../../ports/telemetry';
import { McpRuntimeService } from '../../application/mcp/mcp-runtime.service';
import {
  BoundedJsonSchemaValidator,
  BoundedMcpTransportFactory,
  DonorMcpToolNameChecker,
} from '../../adapters/mcp-sdk/mcp-client-transport';
import { startSyntheticStreamableHttpMcpServer } from '../../adapters/mcp-sdk/synthetic-mcp-server.helper';
import { AppendOnlyMcpProvenanceSink, NorthStarMcpAuthorityAdapter } from './mcp-authority.adapter';

const SCRIPTS_ROOT = resolve(__dirname, '../../../scripts');
const POS_STDIO_SCRIPT = resolve(SCRIPTS_ROOT, 'pancake-pos-mcp-stdio.mjs');
const TEST_ENV: NodeJS.ProcessEnv = { NODE_ENV: 'test', DEPLOYMENT_MODE: 'test' };

const adminWsA: AuthContext = { workspaceId: 'ws-alpha', userId: 'user-admin-a', role: 'admin', isDemo: false };
const salesWsA: AuthContext = { workspaceId: 'ws-alpha', userId: 'user-sales-a', role: 'sales', isDemo: false };
const adminWsB: AuthContext = { workspaceId: 'ws-beta', userId: 'user-admin-b', role: 'admin', isDemo: false };

function createTelemetryRecorder(): { port: TelemetryServicePort; events: ProductEvent[] } {
  const events: ProductEvent[] = [];
  const port: TelemetryServicePort = {
    async record(input) {
      const event: ProductEvent = {
        id: `evt-${events.length + 1}`,
        workspaceId: input.workspaceId,
        eventType: input.eventType,
        payload: input.payload ?? {},
        releaseVersion: input.releaseVersion ?? 'test',
        flagExposure: input.flagExposure ?? {},
        createdAt: new Date().toISOString(),
      };
      events.push(event);
      return event;
    },
    async listByWorkspace(workspaceId) {
      return events.filter((e) => e.workspaceId === workspaceId);
    },
  };
  return { port, events };
}

function makeRuntime(
  authority: ConstructorParameters<typeof McpRuntimeService>[0]['authority'],
  provenance: AppendOnlyMcpProvenanceSink,
): McpRuntimeService {
  return new McpRuntimeService({
    transportFactory: new BoundedMcpTransportFactory({ allowedStdioRoots: [SCRIPTS_ROOT] }),
    schemaValidator: new BoundedJsonSchemaValidator(),
    toolNameChecker: new DonorMcpToolNameChecker(),
    authority,
    provenance,
    allowedStdioRoots: [SCRIPTS_ROOT],
    env: TEST_ENV,
  });
}

describe('North Star MCP runtime (DONOR-01 framing + authority + synthetic servers)', () => {
  it('completes Streamable HTTP handshake, discovery, schema validation, read-only call, SSE framing, and provenance', async () => {
    const server = await startSyntheticStreamableHttpMcpServer({
      workspaceId: 'ws-alpha',
      connectionId: 'conn-pos-1',
      providerId: 'pancake-pos',
      responseMode: 'sse',
    });
    const telemetry = createTelemetryRecorder();
    const provenance = new AppendOnlyMcpProvenanceSink(telemetry.port);
    const memberships: Pick<MembershipReader, 'listActive'> = {
      async listActive(userId) {
        return userId === salesWsA.userId
          ? [{ id: 'mem-1', workspaceId: 'ws-alpha', userId, baseRole: 'sales', status: 'active', createdAt: new Date(), revokedAt: null }]
          : [];
      },
    };
    const enrollment: Enrollment = {
      id: 'enr-1',
      scope: { workspaceId: 'ws-alpha', connectionId: 'conn-pos-1', accountId: '99', pageId: '99', providerSurface: 'pancake-pos' },
      expiresAt: '2099-01-01T00:00:00.000Z',
    };
    const integrationStore: Pick<IntegrationStore, 'assertHybridActive'> = { async assertHybridActive() { return adminWsA; } };
    const runtime = makeRuntime(
      new NorthStarMcpAuthorityAdapter({ resolveEnrollment: () => enrollment, integrationStore, membershipReader: memberships }),
      provenance,
    );

    const binding: McpProviderBinding = {
      bindingId: 'bind-http-1',
      workspaceId: 'ws-alpha',
      providerId: 'pancake-pos',
      connectionId: 'conn-pos-1',
      accountId: '99',
      executionEnvironment: 'synthetic_fixture',
      transport: { kind: 'synthetic-streamable-http', endpointUrl: server.endpointUrl },
      allowedTools: ['lookup_order_summary'],
      requireReadOnlyHint: true,
    };

    try {
      const handshake = await runtime.connect(salesWsA, binding);
      expect(handshake).toMatchObject({
        protocolVersion: '2025-06-18',
        server: { name: 'north-star-synthetic-mcp', version: '0.1.0' },
        capabilities: { tools: {} },
      });
      expect(handshake.sessionId).toBeTruthy();

      const tools = await runtime.discoverTools(salesWsA, binding.bindingId);
      expect(tools.map((t) => t.name)).toEqual(['lookup_order_summary']);

      await expect(
        runtime.invokeReadOnlyTool(salesWsA, binding.bindingId, 'lookup_order_summary', { orderId: 'order-42', extra: true }),
      ).rejects.toMatchObject({ code: 'MCP_SCHEMA_INVALID' });
      expect(server.calls).toHaveLength(0);

      const result = await runtime.invokeReadOnlyTool(salesWsA, binding.bindingId, 'lookup_order_summary', { orderId: 'order-42' });
      expect(result).toMatchObject({
        bindingId: 'bind-http-1',
        workspaceId: 'ws-alpha',
        providerId: 'pancake-pos',
        connectionId: 'conn-pos-1',
        toolName: 'lookup_order_summary',
        isError: false,
        structuredContent: { orderId: 'order-42', nativeStatus: 1, completeness: 'UNKNOWN' },
        completeness: 'UNKNOWN',
        authority: 'SYNTHETIC_MCP_READ',
      });
      expect(server.calls).toHaveLength(1);
      expect(provenance.listByWorkspace('ws-alpha').map((r) => `${r.action}:${r.outcome}`)).toEqual([
        'connect:allowed',
        'discover:allowed',
        'invoke:denied',
        'invoke:allowed',
      ]);
      expect(telemetry.events.map((e) => e.eventType)).toEqual([
        'mcp.connect.allowed',
        'mcp.discover.allowed',
        'mcp.invoke.denied',
        'mcp.invoke.allowed',
      ]);

      server.setReturnInvalidOutput('lookup_order_summary');
      await expect(
        runtime.invokeReadOnlyTool(salesWsA, binding.bindingId, 'lookup_order_summary', { orderId: 'order-42' }),
      ).rejects.toMatchObject({ code: 'MCP_OUTPUT_SCHEMA_INVALID' });

      await runtime.disconnect(salesWsA, binding.bindingId);
      expect(server.deletedSessions).toContain(handshake.sessionId);
    } finally {
      await runtime.closeAll();
      await server.close();
    }
  });

  it('denies wrong workspace principals, disallowed/mutating tools, and missing readOnlyHint', async () => {
    const server = await startSyntheticStreamableHttpMcpServer({
      workspaceId: 'ws-alpha',
      connectionId: 'conn-pos-1',
      providerId: 'pancake-pos',
    });
    const runtime = makeRuntime({ async isBindingActive() { return true; } }, new AppendOnlyMcpProvenanceSink());
    const binding: McpProviderBinding = {
      bindingId: 'bind-http-deny',
      workspaceId: 'ws-alpha',
      providerId: 'pancake-pos',
      connectionId: 'conn-pos-1',
      accountId: '99',
      executionEnvironment: 'synthetic_fixture',
      transport: { kind: 'synthetic-streamable-http', endpointUrl: server.endpointUrl },
      allowedTools: ['lookup_order_summary'],
      requireReadOnlyHint: true,
    };

    try {
      await expect(runtime.connect(adminWsB, binding)).rejects.toMatchObject({ code: 'MCP_WORKSPACE_MISMATCH' });
      await runtime.connect(adminWsA, binding);
      await runtime.discoverTools(adminWsA, binding.bindingId);

      await expect(
        runtime.invokeReadOnlyTool(adminWsB, binding.bindingId, 'lookup_order_summary', { orderId: 'order-1' }),
      ).rejects.toMatchObject({ code: 'MCP_WORKSPACE_MISMATCH' });
      await expect(
        runtime.invokeReadOnlyTool(adminWsA, binding.bindingId, 'delete_order_record', { orderId: 'order-1' }),
      ).rejects.toMatchObject({ code: 'MCP_TOOL_NOT_ALLOWED' });
      await expect(
        runtime.invokeReadOnlyTool(adminWsA, binding.bindingId, 'inspect_catalog_unannotated', { sku: 'sku-1' }),
      ).rejects.toMatchObject({ code: 'MCP_TOOL_NOT_ALLOWED' });
      expect(server.calls).toHaveLength(0);

      const unannotatedBinding: McpProviderBinding = {
        ...binding,
        bindingId: 'bind-unannotated',
        allowedTools: ['inspect_catalog_unannotated'],
        requireReadOnlyHint: true,
      };
      await runtime.connect(adminWsA, unannotatedBinding);
      await expect(runtime.discoverTools(adminWsA, unannotatedBinding.bindingId)).rejects.toMatchObject({
        code: 'MCP_TOOL_NOT_READ_ONLY',
      });
    } finally {
      await runtime.closeAll();
      await server.close();
    }
  });

  it('enforces immediate revocation both via runtime revokeBinding and upstream authority revocation', async () => {
    const server = await startSyntheticStreamableHttpMcpServer({
      workspaceId: 'ws-alpha',
      connectionId: 'conn-pos-1',
      providerId: 'pancake-pos',
    });
    let authorityActive = true;
    const runtime = makeRuntime({ async isBindingActive() { return authorityActive; } }, new AppendOnlyMcpProvenanceSink());
    const bindingA: McpProviderBinding = {
      bindingId: 'bind-revoke-local',
      workspaceId: 'ws-alpha',
      providerId: 'pancake-pos',
      connectionId: 'conn-pos-1',
      accountId: '99',
      executionEnvironment: 'synthetic_fixture',
      transport: { kind: 'synthetic-streamable-http', endpointUrl: server.endpointUrl },
      allowedTools: ['lookup_order_summary'],
      requireReadOnlyHint: true,
    };
    const bindingB: McpProviderBinding = { ...bindingA, bindingId: 'bind-revoke-authority' };

    try {
      await runtime.connect(adminWsA, bindingA);
      await runtime.discoverTools(adminWsA, bindingA.bindingId);
      const first = await runtime.invokeReadOnlyTool(adminWsA, bindingA.bindingId, 'lookup_order_summary', { orderId: 'order-10' });
      expect(first.structuredContent?.orderId).toBe('order-10');

      expect(await runtime.revokeBinding(adminWsA, bindingA)).toEqual({ revoked: true });
      expect(runtime.isConnected(bindingA.bindingId)).toBe(false);
      await expect(
        runtime.invokeReadOnlyTool(adminWsA, bindingA.bindingId, 'lookup_order_summary', { orderId: 'order-10' }),
      ).rejects.toMatchObject({ code: 'MCP_NOT_CONNECTED' });
      await expect(runtime.reconnect(adminWsA, bindingA)).rejects.toMatchObject({ code: 'MCP_BINDING_REVOKED' });

      await runtime.connect(adminWsA, bindingB);
      await runtime.discoverTools(adminWsA, bindingB.bindingId);
      authorityActive = false;
      await expect(
        runtime.invokeReadOnlyTool(adminWsA, bindingB.bindingId, 'lookup_order_summary', { orderId: 'order-11' }),
      ).rejects.toMatchObject({ code: 'MCP_BINDING_REVOKED' });
      expect(runtime.isConnected(bindingB.bindingId)).toBe(false);
      expect(server.calls).toHaveLength(1);
    } finally {
      await runtime.closeAll();
      await server.close();
    }
  });

  it('handles AbortSignal cancellation, request timeout, and clean session reconnect', async () => {
    const server = await startSyntheticStreamableHttpMcpServer({
      workspaceId: 'ws-alpha',
      connectionId: 'conn-pos-1',
      providerId: 'pancake-pos',
      delayMsByTool: { lookup_order_summary: 400 },
    });
    const provenance = new AppendOnlyMcpProvenanceSink();
    const runtime = makeRuntime({ async isBindingActive() { return true; } }, provenance);
    const binding: McpProviderBinding = {
      bindingId: 'bind-timeout-reconnect',
      workspaceId: 'ws-alpha',
      providerId: 'pancake-pos',
      connectionId: 'conn-pos-1',
      accountId: '99',
      executionEnvironment: 'synthetic_fixture',
      transport: { kind: 'synthetic-streamable-http', endpointUrl: server.endpointUrl },
      allowedTools: ['lookup_order_summary'],
      requireReadOnlyHint: true,
      bounds: { requestTimeoutMs: 2_000, maxResponseBytes: 32_768, maxReconnectAttempts: 1 },
    };

    try {
      const initial = await runtime.connect(adminWsA, binding);
      await runtime.discoverTools(adminWsA, binding.bindingId);

      const controller = new AbortController();
      setTimeout(() => controller.abort(), 50);
      await expect(
        runtime.invokeReadOnlyTool(adminWsA, binding.bindingId, 'lookup_order_summary', { orderId: 'cancel' }, { signal: controller.signal }),
      ).rejects.toMatchObject({ code: 'MCP_CANCELLED' });

      await expect(
        runtime.invokeReadOnlyTool(adminWsA, binding.bindingId, 'lookup_order_summary', { orderId: 'timeout' }, { timeoutMs: 80 }),
      ).rejects.toMatchObject({ code: 'MCP_TIMEOUT' });
      expect(runtime.isConnected(binding.bindingId)).toBe(false);

      server.setDelayMs('lookup_order_summary', 0);
      const reconnected = await runtime.reconnect(adminWsA, binding);
      expect(reconnected.sessionId).toBeTruthy();
      expect(reconnected.sessionId).not.toBe(initial.sessionId);

      await runtime.discoverTools(adminWsA, binding.bindingId);
      const recovered = await runtime.invokeReadOnlyTool(adminWsA, binding.bindingId, 'lookup_order_summary', { orderId: 'recovered' });
      expect(recovered.structuredContent).toEqual({ orderId: 'recovered', nativeStatus: 1, completeness: 'UNKNOWN' });

      const actions = provenance.listByWorkspace('ws-alpha').map((e) => `${e.action}:${e.outcome}:${e.reasonCode ?? 'OK'}`);
      expect(actions).toContain('invoke:failed:MCP_CANCELLED');
      expect(actions).toContain('invoke:failed:MCP_TIMEOUT');
      expect(actions).toContain('reconnect:allowed:OK');
    } finally {
      await runtime.closeAll();
      await server.close();
    }
  });

  it('rejects oversized tool responses and mismatched enrollment scope authorities', async () => {
    const server = await startSyntheticStreamableHttpMcpServer({
      workspaceId: 'ws-alpha',
      connectionId: 'conn-pos-1',
      providerId: 'pancake-pos',
      returnOversizedOutputForTool: 'lookup_order_summary',
    });
    const binding: McpProviderBinding = {
      bindingId: 'bind-oversized',
      workspaceId: 'ws-alpha',
      providerId: 'pancake-pos',
      connectionId: 'conn-pos-1',
      accountId: '99',
      executionEnvironment: 'synthetic_fixture',
      transport: { kind: 'synthetic-streamable-http', endpointUrl: server.endpointUrl },
      allowedTools: ['lookup_order_summary'],
      requireReadOnlyHint: true,
      bounds: { requestTimeoutMs: 2_000, maxResponseBytes: 4_096, maxReconnectAttempts: 1 },
    };
    const oversizedRuntime = makeRuntime({ async isBindingActive() { return true; } }, new AppendOnlyMcpProvenanceSink());
    const foreignEnrollmentRuntime = makeRuntime(
      new NorthStarMcpAuthorityAdapter({
        resolveEnrollment: () => ({
          id: 'enr-foreign',
          scope: { workspaceId: 'ws-beta', connectionId: 'conn-pos-1', accountId: '99', pageId: '99', providerSurface: 'pancake-pos' },
          expiresAt: '2099-01-01T00:00:00.000Z',
        }),
        integrationStore: { async assertHybridActive() { return adminWsB; } },
      }),
      new AppendOnlyMcpProvenanceSink(),
    );

    try {
      await expect(foreignEnrollmentRuntime.connect(adminWsA, binding)).rejects.toMatchObject({ code: 'MCP_BINDING_REVOKED' });
      await oversizedRuntime.connect(adminWsA, binding);
      await oversizedRuntime.discoverTools(adminWsA, binding.bindingId);
      await expect(
        oversizedRuntime.invokeReadOnlyTool(adminWsA, binding.bindingId, 'lookup_order_summary', { orderId: 'big' }),
      ).rejects.toMatchObject({ code: 'MCP_RESPONSE_TOO_LARGE' });
    } finally {
      await oversizedRuntime.closeAll();
      await foreignEnrollmentRuntime.closeAll();
      await server.close();
    }
  });

  it('interoperates over controlled synthetic stdio with existing pancake-pos-mcp-stdio.mjs using DONOR-01 ReadBuffer', async () => {
    const scope = {
      providerSurface: 'pancake-pos',
      workspaceId: 'ws-alpha',
      connectionId: 'conn-pos-stdio',
      accountId: '99',
      target: { orderId: 'fixture-42' },
    };
    const enrollmentId = 'fixture-enrollment-stdio';
    const token = 'fixture.' + Buffer.from(JSON.stringify({ id: enrollmentId, scope })).toString('base64url') + '.fixture';
    let revoked = false;
    const backend = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      if (
        req.method !== 'POST' ||
        req.url !== '/v1/hybrid/pancake-pos/order-context' ||
        req.headers.authorization !== 'Bearer ' + token ||
        revoked
      ) {
        res.writeHead(401, { 'content-type': 'application/json' }).end('{}');
        return;
      }
      const input = JSON.parse(raw);
      res.writeHead(201, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          ...input,
          workspaceId: scope.workspaceId,
          connectionId: scope.connectionId,
          nativeStatus: 1,
          disposition: 'stored',
          receiptId: 'fixture-stdio-receipt-1',
          completeness: 'UNKNOWN',
        }),
      );
    });
    backend.listen(0, '127.0.0.1');
    await once(backend, 'listening');
    const backendOrigin = `http://127.0.0.1:${(backend.address() as AddressInfo).port}`;

    const runtime = makeRuntime({ async isBindingActive() { return !revoked; } }, new AppendOnlyMcpProvenanceSink());
    const binding: McpProviderBinding = {
      bindingId: 'bind-pos-stdio',
      workspaceId: 'ws-alpha',
      providerId: 'pancake-pos',
      connectionId: 'conn-pos-stdio',
      accountId: '99',
      executionEnvironment: 'synthetic_fixture',
      transport: {
        kind: 'synthetic-stdio',
        scriptPath: POS_STDIO_SCRIPT,
        env: {
          PANCAKE_POS_MCP_FIXTURE_ENABLED: 'true',
          MCP_BACKEND_ORIGIN: backendOrigin,
          MCP_ENROLLMENT_TOKEN: token,
          MCP_ENROLLMENT_ID: enrollmentId,
          MCP_WORKSPACE_ID: scope.workspaceId,
          MCP_CONNECTION_ID: scope.connectionId,
          MCP_SHOP_ID: '99',
          MCP_ORDER_ID: '42',
        },
      },
      allowedTools: ['lookup_pancake_pos_order'],
      requireReadOnlyHint: false,
    };

    try {
      const handshake = await runtime.connect(adminWsA, binding);
      expect(handshake.server).toEqual({ name: 'north-start-pancake-pos', version: '0.1.0' });
      expect(handshake.protocolVersion).toBe('2025-06-18');
      const tools = await runtime.discoverTools(adminWsA, binding.bindingId);
      expect(tools.map((t) => t.name)).toEqual(['lookup_pancake_pos_order']);

      const result = await runtime.invokeReadOnlyTool(adminWsA, binding.bindingId, 'lookup_pancake_pos_order', {
        captureId: 'cap-stdio-1',
        sequence: 1,
      });
      expect(result.structuredContent).toEqual({
        receiptId: 'fixture-stdio-receipt-1',
        shopId: '99',
        orderId: '42',
        nativeStatus: 1,
        disposition: 'stored',
        completeness: 'UNKNOWN',
      });

      revoked = true;
      await expect(
        runtime.invokeReadOnlyTool(adminWsA, binding.bindingId, 'lookup_pancake_pos_order', {
          captureId: 'cap-stdio-2',
          sequence: 2,
        }),
      ).rejects.toMatchObject({ code: 'MCP_BINDING_REVOKED' });
    } finally {
      await runtime.closeAll();
      backend.closeAllConnections();
      await new Promise<void>((resolveClose, rejectClose) =>
        backend.close((err) => (err ? rejectClose(err) : resolveClose())),
      );
    }
  });
});
