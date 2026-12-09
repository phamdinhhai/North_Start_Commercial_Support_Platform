import { createHash, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { inspectDeploymentOAuthConfig, OAuthFlowError, requireDeploymentOAuthConfig, type OAuthAuthorizationFlowOptions } from './oauth-flow-types';
import {
  buildProviderAuthorizeUrl, type DeploymentOAuthClientConfig, type StrategicOAuthProviderDefinition,
} from './oauth-provider-descriptors';
import {
  oauthCallbackUri, resolveWorkspaceCallbackBase, type OAuthAuthorizationStateScope, type OAuthAuthorizationStateSecret,
} from './workspace-integration-app-config';

interface LocalState extends OAuthAuthorizationStateSecret {
  readonly scope: OAuthAuthorizationStateScope;
  readonly expiresAtMs: number;
}

const digest = (input: string) => createHash('sha256').update(input, 'utf8').digest('base64url');

export class OAuthAuthorizationState {
  private readonly pending = new Map<string, LocalState>();
  private readonly consumed = new Set<string>();
  private readonly ttlMs: number;
  private readonly capacity: number;

  constructor(
    private readonly options: OAuthAuthorizationFlowOptions,
    private readonly env: NodeJS.ProcessEnv,
    private readonly now: () => number,
  ) {
    this.ttlMs = options.stateTtlMs ?? 600_000;
    this.capacity = options.maxPendingStates ?? 500;
  }

  get durability() {
    return this.options.workspaceConfig ? 'postgres_single_use' as const : 'process_local_single_instance' as const;
  }

  inspectDeployment(provider: StrategicOAuthProviderDefinition) {
    return inspectDeploymentOAuthConfig(this.env, provider);
  }

  async inspect(provider: StrategicOAuthProviderDefinition, actor: AuthContext) {
    const app = !actor.isDemo && actor.role === 'admin'
      ? await this.options.workspaceConfig?.get(actor, provider.providerFamily) : null;
    if (!app) return this.inspectDeployment(provider);
    const base = resolveWorkspaceCallbackBase(app.redirectBaseUrl, this.env);
    return {
      config: base ? {
        clientId: app.clientId, clientSecret: app.clientSecret, developerToken: app.developerToken,
        redirectUri: oauthCallbackUri(base, provider.connectorId), source: 'workspace' as const,
      } : null,
      missingEnvVars: base ? [] : ['PUBLIC_BASE_URL'],
    };
  }

  async requireConfig(provider: StrategicOAuthProviderDefinition, actor: AuthContext): Promise<DeploymentOAuthClientConfig> {
    const inspection = await this.inspect(provider, actor);
    if (inspection.config) return inspection.config;
    throw new OAuthFlowError('OAUTH_APP_NOT_CONFIGURED', 503, 'Interactive OAuth app and callback base must be configured');
  }

  startLocal(provider: StrategicOAuthProviderDefinition, actor: AuthContext) {
    const config = requireDeploymentOAuthConfig(this.env, provider);
    const created = this.create(provider, actor, config);
    for (const [key, pending] of this.pending) {
      if (pending.expiresAtMs <= this.now()) this.pending.delete(key);
    }
    if (this.pending.size >= this.capacity) {
      const oldest = this.pending.keys().next().value;
      if (oldest) this.pending.delete(oldest);
    }
    this.pending.set(created.scope.stateHash, created);
    return created;
  }

  async start(provider: StrategicOAuthProviderDefinition, actor: AuthContext) {
    if (!this.options.workspaceConfig) return this.startLocal(provider, actor);
    const config = await this.requireConfig(provider, actor);
    const { scope, codeVerifier, authorizeUrl, expiresAtMs } = this.create(provider, actor, config);
    await this.options.workspaceConfig.storeState(actor, scope, { config, codeVerifier }, this.ttlMs);
    return { authorizeUrl, expiresAtMs };
  }

  async consume(provider: StrategicOAuthProviderDefinition, actor: AuthContext, rawState: string): Promise<OAuthAuthorizationStateSecret> {
    const scope = this.scope(provider, actor, rawState);
    const store = this.options.workspaceConfig;
    if (store) return store.consumeState(actor, scope);
    const key = scope.stateHash;
    const item = this.pending.get(key);
    if (!item) {
      if (this.consumed.has(key)) throw new OAuthFlowError('OAUTH_STATE_REPLAYED', 400, 'OAuth authorization state has already been consumed');
      throw new OAuthFlowError('OAUTH_STATE_INVALID', 400, 'OAuth authorization state is unknown or invalid');
    }
    if (item.scope.workspaceId !== scope.workspaceId || item.scope.userId !== scope.userId || item.scope.connectorId !== scope.connectorId) {
      throw new OAuthFlowError('OAUTH_STATE_MISMATCH', 403, 'OAuth state does not match authenticated workspace, actor, or connector');
    }
    this.pending.delete(key);
    if (this.consumed.size >= 2000) {
      const oldest = this.consumed.values().next().value;
      if (oldest) this.consumed.delete(oldest);
    }
    this.consumed.add(key);
    if (this.now() >= item.expiresAtMs) throw new OAuthFlowError('OAUTH_STATE_EXPIRED', 400, 'OAuth authorization state has expired');
    return item;
  }

  private create(provider: StrategicOAuthProviderDefinition, actor: AuthContext, config: DeploymentOAuthClientConfig) {
    const state = randomBytes(32).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    return {
      scope: this.scope(provider, actor, state), codeVerifier, config,
      expiresAtMs: this.now() + this.ttlMs,
      authorizeUrl: buildProviderAuthorizeUrl(provider, config, state, digest(codeVerifier), this.env),
    };
  }

  private scope(provider: StrategicOAuthProviderDefinition, actor: AuthContext, rawState: string): OAuthAuthorizationStateScope {
    return { stateHash: digest(rawState), workspaceId: actor.workspaceId, userId: actor.userId, connectorId: provider.connectorId };
  }
}
