import type { AuthContext, MembershipReader } from '../../ports/auth';
import { IntegrationError, type IntegrationScope } from '../../ports/integration';
import type { ResolvedProviderCredential } from '../../ports/provider-credentials';
import { McpRuntimeError, type McpAuthorizationAuthority, type McpProviderBinding, type McpToolInvocationResult, type McpTransportTarget } from '../../ports/mcp-runtime';
import type { McpRuntimeService } from './mcp-runtime.service';
import { assertResponseSize, assertSyntheticRuntimeEnabled } from './mcp-policy';

export const MCP_ADS_ADAPTERS = Symbol('MCP_ADS_ADAPTERS');
export type AdsMcpProvider = 'google-ads' | 'meta-ads' | 'tiktok-ads';

/** Trusted, reviewed code only. No URL, command, args, or account comes from the HTTP client. */
export interface AdsMcpProviderAdapter {
  readonly provider: AdsMcpProvider;
  readonly tool: string;
  transport(credential: ResolvedProviderCredential): McpTransportTarget;
  argumentsFor(accountId: string): Readonly<Record<string, unknown>>;
  /** Reject mismatched account or invalid output. Return explicitly selected, public fields. */
  project(result: McpToolInvocationResult, accountId: string): Readonly<Record<string, unknown>>;
}

export interface AdsMcpBinding {
  readonly provider: AdsMcpProvider;
  readonly accountId: string;
  readonly credentialVersion: number;
}

export interface AdsMcpDependencies {
  readonly adapters: readonly AdsMcpProviderAdapter[];
  readonly membership: Pick<MembershipReader, 'listActive'>;
  binding(workspaceId: string, connectionId: string): Promise<AdsMcpBinding | null>;
  credential(scope: IntegrationScope, actor: AuthContext): Promise<ResolvedProviderCredential>;
  runtime(authority: McpAuthorizationAuthority): McpRuntimeService;
  readonly env?: NodeJS.ProcessEnv;
}

export class AdsMcpApplicationService {
  private readonly pending = new Set<string>();
  private readonly adapters = new Map<AdsMcpProvider, AdsMcpProviderAdapter>();
  private stopping = false;

  constructor(private readonly deps: AdsMcpDependencies) {
    for (const adapter of deps.adapters) {
      if (this.adapters.has(adapter.provider)) throw new Error('Duplicate Ads MCP provider');
      this.adapters.set(adapter.provider, adapter);
    }
  }

  onModuleDestroy(): void { this.stopping = true; }

  async discover(actor: AuthContext, connectionId: string) {
    const result = await this.execute(actor, connectionId);
    return { provider: result.provider, connectionId, tools: result.tools };
  }

  async invoke(actor: AuthContext, connectionId: string, tool: string) {
    const result = await this.execute(actor, connectionId, tool);
    return { provider: result.provider, connectionId, tool, ...result.invocation };
  }

  private async isMember(actor: AuthContext): Promise<boolean> {
    if (actor.role !== 'admin' || actor.isDemo) return false;
    return (await this.deps.membership.listActive(actor.userId)).some(row =>
      row.status === 'active' && row.baseRole === 'admin' && row.workspaceId === actor.workspaceId);
  }

  private async execute(actor: AuthContext, connectionId: string, tool?: string) {
    assertSyntheticRuntimeEnabled(this.deps.env);
    if (this.stopping || !this.adapters.size) throw new McpRuntimeError('MCP_DISABLED', 503);
    if (!await this.isMember(actor)) throw new McpRuntimeError('MCP_FORBIDDEN', 403);
    const key = JSON.stringify([actor.workspaceId, connectionId]);
    if (this.pending.has(key) || this.pending.size >= 8) throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 409);
    this.pending.add(key);
    let runtime: McpRuntimeService | undefined;
    try {
      const bound = await this.deps.binding(actor.workspaceId, connectionId);
      if (!bound) throw new McpRuntimeError('MCP_FORBIDDEN', 403);
      const adapter = this.adapters.get(bound.provider);
      if (!adapter || (tool !== undefined && tool !== adapter.tool)) throw new McpRuntimeError('MCP_TOOL_NOT_ALLOWED', 403);
      const scope: IntegrationScope = {
        workspaceId: actor.workspaceId, connectionId, accountId: bound.accountId, pageId: bound.accountId,
        providerSurface: bound.provider === 'tiktok-ads' ? 'tiktok-marketing' : bound.provider,
        // The existing custody policy validates the provider read scope using a synthetic fixture target.
        target: { campaignId: 'fixture-1' },
      };
      const credential = await this.deps.credential(scope, actor);
      if (credential.provider !== bound.provider || credential.workspaceId !== actor.workspaceId ||
          credential.connectionId !== connectionId || credential.accountId !== bound.accountId ||
          credential.version !== bound.credentialVersion) throw new McpRuntimeError('MCP_BINDING_REVOKED', 403);
      const active = async () => {
        if (this.stopping) return false;
        const current = await this.deps.binding(actor.workspaceId, connectionId);
        return current?.provider === bound.provider && current.accountId === bound.accountId &&
          current.credentialVersion === credential.version;
      };
      const binding: McpProviderBinding = {
        bindingId: connectionId, workspaceId: actor.workspaceId, connectionId, providerId: bound.provider,
        accountId: bound.accountId, executionEnvironment: 'synthetic_fixture', transport: adapter.transport(credential),
        allowedTools: [adapter.tool], allowedRoles: ['admin'], requireReadOnlyHint: true,
      };
      runtime = this.deps.runtime({
        isBindingActive: active,
        isPrincipalAuthorized: ctx => this.isMember(ctx),
      });
      await runtime.connect(actor, binding);
      const tools = (await runtime.discoverTools(actor, connectionId)).map(row => row.name);
      const requireCurrent = async () => {
        if (!await this.isMember(actor) || !await active()) throw new McpRuntimeError('MCP_BINDING_REVOKED', 403);
      };
      if (tool === undefined) {
        await requireCurrent();
        return { provider: bound.provider, tools };
      }
      const output = await runtime.invokeReadOnlyTool(actor, connectionId, tool, adapter.argumentsFor(bound.accountId));
      if (output.isError) throw new McpRuntimeError('MCP_TRANSPORT_ERROR', 502);
      const data = adapter.project(output, bound.accountId);
      assertResponseSize(data, 32_768);
      await requireCurrent();
      return { provider: bound.provider, tools, invocation: {
        data, provenanceId: output.provenanceId, completeness: output.completeness, authority: output.authority,
      } };
    } catch (error) {
      if (error instanceof IntegrationError) throw new McpRuntimeError('MCP_FORBIDDEN', error.status === 503 ? 503 : 403);
      throw error;
    } finally {
      try {
        await runtime?.closeAll();
      } finally {
        this.pending.delete(key);
      }
    }
  }
}
