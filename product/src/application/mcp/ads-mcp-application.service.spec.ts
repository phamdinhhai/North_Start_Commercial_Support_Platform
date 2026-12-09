import { describe, expect, it, vi } from 'vitest';
import { AdsMcpApplicationService } from './ads-mcp-application.service';
import type { AdsMcpBinding, AdsMcpProviderAdapter } from '../../ports/ads-mcp';
import { McpRuntimeService } from './mcp-runtime.service';
import { BoundedJsonSchemaValidator, BoundedMcpTransportFactory } from '../../adapters/mcp-sdk/mcp-client-transport';
import { startSyntheticStreamableHttpMcpServer } from '../../adapters/mcp-sdk/synthetic-mcp-server.helper';
import type { AuthContext } from '../../ports/auth';
import { McpRuntimeError, type McpProvenanceEvent } from '../../ports/mcp-runtime';

const actor: AuthContext = { workspaceId: 'ws-ads', userId: 'operator', role: 'admin', isDemo: false };
const accountId = '4242424242';
const connectionId = '5a734427-6a0c-4146-adec-7eacdb880496';
const tool = 'lookup_order_summary'; // Existing protocol test fixture; this is not an Ads donor.

async function fixture() {
  const server = await startSyntheticStreamableHttpMcpServer({
    workspaceId: actor.workspaceId, connectionId, providerId: 'google-ads',
  });
  let current: AdsMcpBinding | null = { provider: 'google-ads', accountId, credentialVersion: 2 };
  const binding = vi.fn(async (workspace: string, connection: string) =>
    workspace === actor.workspaceId && connection === connectionId ? current : null);
  const adapters: AdsMcpProviderAdapter[] = [{
    provider: 'google-ads', tool,
    argumentsFor: account => ({ orderId: account }),
    transport: () => ({
      kind: 'synthetic-streamable-http', endpointUrl: server.endpointUrl,
      headers: { 'x-workspace-id': actor.workspaceId, 'x-connection-id': connectionId, 'x-provider-id': 'google-ads' },
    }),
    project(result, account) {
      if (result.structuredContent?.orderId !== account) throw new McpRuntimeError('MCP_OUTPUT_SCHEMA_INVALID', 502);
      return { id: account };
    },
  }];
  const events: McpProvenanceEvent[] = [];
  let revokeOnInvokeAudit = false;
  const app = new AdsMcpApplicationService({
    adapters, binding,
    membership: { listActive: async () => [{
      id: 'membership', userId: actor.userId, workspaceId: actor.workspaceId,
      status: 'active', baseRole: 'admin', createdAt: new Date(0), revokedAt: null,
    }] },
    credential: async scope => ({
      provider: 'google-ads', accountId: scope.accountId, workspaceId: scope.workspaceId, connectionId: scope.connectionId,
      credentialId: 'fixture-credential', version: 2, expiresAt: null, scopes: ['ads.reporting.read'], secret: 'fixture-secret',
    }),
    runtime: authority => new McpRuntimeService({
      authority, allowedStdioRoots: [], env: { DEPLOYMENT_MODE: 'test' },
      schemaValidator: new BoundedJsonSchemaValidator(),
      transportFactory: new BoundedMcpTransportFactory({ allowedStdioRoots: [] }),
      provenance: { record(event) {
        events.push(event);
        if (event.action === 'invoke' && revokeOnInvokeAudit) current = null;
      } },
    }),
    env: { DEPLOYMENT_MODE: 'test' },
  });
  return { app, server, binding, events, supersede: () => { current = { provider: 'google-ads', accountId, credentialVersion: 3 }; },
    revokeOnInvokeAudit: () => { revokeOnInvokeAudit = true; } };
}

describe('Ads MCP application boundary', () => {
  it('lists only the pinned tool and invokes it for the bound account with minimized readback', async () => {
    const f = await fixture();
    try {
      await expect(f.app.discover(actor, connectionId)).resolves.toEqual({ connectionId, provider: 'google-ads', tools: [tool] });
      const result = await f.app.invoke(actor, connectionId, tool);
      expect(result).toEqual({ connectionId, provider: 'google-ads', tool, data: { id: accountId },
        provenanceId: f.events.find(event => event.action === 'invoke')?.id,
        completeness: 'UNKNOWN', authority: 'SYNTHETIC_MCP_READ' });
      expect(f.server.calls.map(call => call.args)).toEqual([{ orderId: accountId }]);
      expect(f.server.deletedSessions).toHaveLength(2);
    } finally { await f.server.close(); }
  });

  it('denies cross-workspace requests, unlisted tools and credential supersession before dispatch', async () => {
    const f = await fixture();
    try {
      await expect(f.app.invoke({ ...actor, workspaceId: 'foreign' }, connectionId, tool)).rejects.toMatchObject({ code: 'MCP_FORBIDDEN' });
      await expect(f.app.invoke(actor, connectionId, 'delete_order_record')).rejects.toMatchObject({ code: 'MCP_TOOL_NOT_ALLOWED' });
      f.supersede();
      await expect(f.app.invoke(actor, connectionId, tool)).rejects.toMatchObject({ code: 'MCP_BINDING_REVOKED' });
      expect(f.server.calls).toHaveLength(0);
    } finally { await f.server.close(); }
  });

  it('withholds readback if the binding is revoked after provider response', async () => {
    const f = await fixture();
    try {
      f.revokeOnInvokeAudit();
      await expect(f.app.invoke(actor, connectionId, tool)).rejects.toMatchObject({ code: 'MCP_BINDING_REVOKED' });
      expect(f.server.calls).toHaveLength(1);
      expect(f.server.deletedSessions).toHaveLength(1);
    } finally { await f.server.close(); }
  });
});
