import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import {
  McpRuntimeError,
  type McpAuthorizationAuthority,
  type McpProviderBinding,
  type McpTransportFactory,
} from '../../ports/mcp-runtime';
import { McpRuntimeService } from './mcp-runtime.service';
import { assertPrincipalScope, assertReadOnlyTool, validateBinding } from './mcp-policy';
import { BoundedJsonSchemaValidator, DonorMcpToolNameChecker } from '../../adapters/mcp-sdk/mcp-client-transport';
import { AppendOnlyMcpProvenanceSink } from '../../infra/mcp/mcp-authority.adapter';

const ALLOWED_ROOT = resolve(__dirname, '../../../scripts');

const adminCtx: AuthContext = {
  workspaceId: 'ws-alpha',
  userId: 'user-admin-1',
  role: 'admin',
  isDemo: false,
};

const salesCtx: AuthContext = {
  workspaceId: 'ws-alpha',
  userId: 'user-sales-1',
  role: 'sales',
  isDemo: false,
};

const foreignCtx: AuthContext = {
  workspaceId: 'ws-beta',
  userId: 'user-foreign-1',
  role: 'admin',
  isDemo: false,
};

function sampleBinding(overrides: Partial<McpProviderBinding> = {}): McpProviderBinding {
  return {
    bindingId: 'bind-pos-1',
    workspaceId: 'ws-alpha',
    providerId: 'pancake-pos',
    connectionId: 'conn-pos-1',
    accountId: '99',
    executionEnvironment: 'synthetic_fixture',
    transport: {
      kind: 'synthetic-streamable-http',
      endpointUrl: 'http://127.0.0.1:41234/mcp',
    },
    allowedTools: ['lookup_order_summary'],
    requireReadOnlyHint: true,
    ...overrides,
  };
}

describe('MCP policy & fail-closed validation', () => {
  const toolNameChecker = new DonorMcpToolNameChecker();

  it('rejects live/non-loopback Streamable HTTP URLs and out-of-root stdio scripts', () => {
    expect(() =>
      validateBinding(
        sampleBinding({
          transport: { kind: 'synthetic-streamable-http', endpointUrl: 'https://mcp.external.example/mcp' },
        }),
        [ALLOWED_ROOT],
        toolNameChecker,
      ),
    ).toThrow(expect.objectContaining({ code: 'MCP_LIVE_TRANSPORT_FORBIDDEN' }));

    expect(() =>
      validateBinding(
        sampleBinding({
          transport: { kind: 'synthetic-streamable-http', endpointUrl: 'http://localhost:41234/mcp' },
        }),
        [ALLOWED_ROOT],
        toolNameChecker,
      ),
    ).toThrow(expect.objectContaining({ code: 'MCP_LIVE_TRANSPORT_FORBIDDEN' }));

    expect(() =>
      validateBinding(
        sampleBinding({
          transport: { kind: 'synthetic-stdio', scriptPath: '/etc/passwd' },
        }),
        [ALLOWED_ROOT],
        toolNameChecker,
      ),
    ).toThrow(expect.objectContaining({ code: 'MCP_CONFIG_INVALID' }));

    expect(() =>
      validateBinding(
        sampleBinding({
          transport: { kind: 'synthetic-stdio', scriptPath: '/tmp/unreviewed.mjs' },
        }),
        [ALLOWED_ROOT],
        toolNameChecker,
      ),
    ).toThrow(expect.objectContaining({ code: 'MCP_LIVE_TRANSPORT_FORBIDDEN' }));

    expect(() =>
      validateBinding(
        sampleBinding({
          transport: {
            kind: 'synthetic-stdio',
            scriptPath: resolve(ALLOWED_ROOT, 'pancake-pos-mcp-stdio.mjs'),
            env: { NODE_OPTIONS: '--require=/tmp/evil.js' },
          },
        }),
        [ALLOWED_ROOT],
        toolNameChecker,
      ),
    ).toThrow(expect.objectContaining({ code: 'MCP_CONFIG_INVALID' }));
  });

  it('enforces DONOR-01 SEP-986 tool-name rules, blocks mutating tools, and requires strict schemas', () => {
    expect(() =>
      validateBinding(sampleBinding({ allowedTools: ['-leading-dash'] }), [ALLOWED_ROOT], toolNameChecker),
    ).toThrow(expect.objectContaining({ code: 'MCP_CONFIG_INVALID' }));

    expect(() =>
      validateBinding(sampleBinding({ allowedTools: ['tool with space'] }), [ALLOWED_ROOT], toolNameChecker),
    ).toThrow(expect.objectContaining({ code: 'MCP_CONFIG_INVALID' }));

    expect(() =>
      validateBinding(sampleBinding({ allowedTools: ['delete_order_record'] }), [ALLOWED_ROOT], toolNameChecker),
    ).toThrow(expect.objectContaining({ code: 'MCP_TOOL_NOT_READ_ONLY' }));

    const binding = sampleBinding({ allowedTools: ['lookup_order_summary'] });
    expect(() =>
      assertReadOnlyTool(
        {
          name: 'lookup_order_summary',
          annotations: { readOnlyHint: false },
          inputSchema: { type: 'object', additionalProperties: false },
        },
        binding,
        toolNameChecker,
      ),
    ).toThrow(expect.objectContaining({ code: 'MCP_TOOL_NOT_READ_ONLY' }));

    expect(() =>
      assertReadOnlyTool(
        {
          name: 'lookup_order_summary',
          annotations: { readOnlyHint: true },
          inputSchema: { type: 'object' },
        },
        binding,
        toolNameChecker,
      ),
    ).toThrow(expect.objectContaining({ code: 'MCP_SCHEMA_INVALID' }));
  });

  it('enforces workspace isolation, role checks, and demo denial', () => {
    const binding = sampleBinding();
    expect(() => assertPrincipalScope(foreignCtx, binding)).toThrow(
      expect.objectContaining({ code: 'MCP_WORKSPACE_MISMATCH' }),
    );
    expect(() => assertPrincipalScope({ ...adminCtx, isDemo: true }, binding)).toThrow(
      expect.objectContaining({ code: 'MCP_FORBIDDEN' }),
    );
    expect(() => assertPrincipalScope({ ...adminCtx, role: 'viewer' }, binding)).toThrow(
      expect.objectContaining({ code: 'MCP_FORBIDDEN' }),
    );
    expect(assertPrincipalScope(salesCtx, binding)).toEqual(salesCtx);
  });

  it('refuses runtime activation in pilot/production modes and enforces admin-only revocation', async () => {
    const provenance = new AppendOnlyMcpProvenanceSink();
    const factory: McpTransportFactory = {
      async connect() {
        throw new Error('should never connect');
      },
    };
    const authority: McpAuthorizationAuthority = {
      async isBindingActive() {
        return true;
      },
    };

    const prodRuntime = new McpRuntimeService({
      transportFactory: factory,
      schemaValidator: new BoundedJsonSchemaValidator(),
      toolNameChecker,
      authority,
      provenance,
      allowedStdioRoots: [ALLOWED_ROOT],
      env: { DEPLOYMENT_MODE: 'pilot', NODE_ENV: 'production' },
    });

    await expect(prodRuntime.connect(adminCtx, sampleBinding())).rejects.toMatchObject({
      code: 'MCP_DISABLED',
    });

    const testRuntime = new McpRuntimeService({
      transportFactory: factory,
      schemaValidator: new BoundedJsonSchemaValidator(),
      toolNameChecker,
      authority,
      provenance,
      allowedStdioRoots: [ALLOWED_ROOT],
      env: { DEPLOYMENT_MODE: 'test', NODE_ENV: 'test' },
    });

    await expect(testRuntime.revokeBinding(salesCtx, sampleBinding())).rejects.toMatchObject({
      code: 'MCP_FORBIDDEN',
    });
    expect(provenance.listByWorkspace('ws-alpha').some((e) => e.action === 'revoke' && e.outcome === 'denied')).toBe(
      true,
    );
  });

  it('fails closed when an external authorization authority throws', async () => {
    const provenance = new AppendOnlyMcpProvenanceSink();
    const runtime = new McpRuntimeService({
      transportFactory: {
        async connect() {
          throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502);
        },
      },
      schemaValidator: new BoundedJsonSchemaValidator(),
      toolNameChecker,
      authority: {
        async isBindingActive() {
          throw new Error('authority unavailable');
        },
      },
      provenance,
      allowedStdioRoots: [ALLOWED_ROOT],
      env: { DEPLOYMENT_MODE: 'test', NODE_ENV: 'test' },
    });

    await expect(runtime.connect(adminCtx, sampleBinding())).rejects.toMatchObject({
      code: 'MCP_BINDING_REVOKED',
    });
  });
});
