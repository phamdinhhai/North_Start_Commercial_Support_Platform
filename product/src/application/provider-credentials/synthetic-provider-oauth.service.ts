import { createHash, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { ProviderCredentialError, type ProviderConnectionIdentity, type ProviderCredentialMetadata, type ProviderReadCredentialFence } from '../../ports/provider-credentials';
import { IntegrationError, managedFixtureReadRule, metaLeadFormPermission, type IntegrationScope } from '../../ports/integration';
import type { CheckHybridEnrollment, ManagedFixtureCredentialView, ManagedFixtureCredential } from '../../ports/hybrid-fixture-reader';
import { fixtureOAuthUrl, SyntheticOAuthError, type SyntheticOAuthConfig, type SyntheticOAuthTokenExchange, type SyntheticOAuthTokenSet } from '../../ports/synthetic-provider-oauth';
import { TestOnlyProviderCredentialStore } from './test-only-credential-store';

const LIFETIME_MS = 5 * 60 * 1000;
const MAX_CONNECTIONS = 100;
const OPAQUE = /^[A-Za-z0-9_-]{43}$/u;
const ID = /^[A-Za-z0-9:_./-]{1,256}$/u;
const SCOPE = /^[A-Za-z0-9._:/-]{1,128}$/u;
const ACCESS = /^oauth-fixture-[A-Za-z0-9_-]{32,256}$/u;
const REFRESH = /^oauth-fixture-refresh-[A-Za-z0-9_-]{32,256}$/u;
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const scopeKey = (workspaceId: string, connectionId: string): string => JSON.stringify([workspaceId, connectionId]);
const opaque = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value);

interface Pending {
  readonly stateDigest: string;
  readonly userId: string;
  readonly verifier: string;
  readonly expires: number;
  readonly baseline?: Pick<ProviderCredentialMetadata, 'version' | 'state'> | null;
  exchanging: boolean;
}

/** Fixture-only authorization code flow. The custody store is the credential authority. */
export class SyntheticProviderOAuthService {
  private readonly configured = new Map<string, ProviderConnectionIdentity>();
  private readonly pending = new Map<string, Pending>();
  private readonly authorizeUrl: URL;
  private readonly redirectUri: string;
  private readonly clientId: string;
  readonly managedReader?: ManagedFixtureCredential;

  constructor(
    config: SyntheticOAuthConfig,
    private readonly custody: TestOnlyProviderCredentialStore,
    private readonly exchange: SyntheticOAuthTokenExchange,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly now: () => number = Date.now,
  ) {
    this.guard();
    this.authorizeUrl = fixtureOAuthUrl(config.authorizeUrl);
    this.redirectUri = fixtureOAuthUrl(config.redirectUri).toString();
    this.clientId = config.clientId;
    if (typeof config.clientId !== 'string' || !/^oauth-fixture-[A-Za-z0-9_-]{1,100}$/u.test(config.clientId)
      || !Array.isArray(config.connections) || config.connections.length > MAX_CONNECTIONS) {
      throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
    }
    for (const connection of config.connections) {
      if (!connection || !isId(connection.workspaceId) || !isId(connection.connectionId) || !isId(connection.accountId)
        || !['meta-page', 'pancake', 'google-ads', 'tiktok-ads', 'meta-ads'].includes(connection.provider) || !Array.isArray(connection.scopes)
        || connection.scopes.length < 1 || connection.scopes.length > 32
        || connection.scopes.some((scope: unknown) => typeof scope !== 'string' || !SCOPE.test(scope))
        || new Set(connection.scopes).size !== connection.scopes.length) {
        throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
      }
      const key = scopeKey(connection.workspaceId, connection.connectionId);
      if (this.configured.has(key)) throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
      this.configured.set(key, { ...connection, scopes: [...connection.scopes] });
    }
    const endpoints = new Map<ProviderConnectionIdentity['provider'], string>();
    for (const [provider, baseUrl] of [
      ['pancake', config.pancakeReadBaseUrl],
      ['meta-page', config.metaPageReadBaseUrl],
      ['google-ads', config.googleAdsReadBaseUrl],
      ['meta-ads', config.metaAdsReadBaseUrl],
      ['tiktok-ads', config.tiktokAdsReadBaseUrl],
    ] as const) {
      if (baseUrl === undefined) continue;
      const endpoint = fixtureOAuthUrl(`${baseUrl}fixture-validation`);
      if (endpoint.pathname !== '/fixture-validation') throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
      endpoints.set(provider, endpoint.origin);
    }
    if (endpoints.size) {
      const endpoint = (scope: IntegrationScope) => {
        const binding = this.readBinding(scope);
        return binding ? endpoints.get(binding.provider) : undefined;
      };
      const owns: ManagedFixtureCredential['owns'] = scope => this.configured.has(scopeKey(scope.workspaceId, scope.connectionId));
      this.managedReader = {
        endpoint,
        owns,
        supports: scope => Boolean(endpoint(scope)),
        status: (ctx, scope) => this.readCredentialStatus(ctx, scope),
        resolve: (scope, check) => this.resolveManagedRead(scope, check),
        verify: (scope, credential, check) => this.verifyManagedRead(scope, credential, check),
      };
    }
  }

  async start(ctx: AuthContext, connectionId: unknown): Promise<{ authorizationUrl: string; expiresAt: string }> {
    this.admin(ctx);
    if (!isId(connectionId)) throw new SyntheticOAuthError('INPUT_INVALID', 400);
    const key = scopeKey(ctx.workspaceId, connectionId);
    const connection = this.configured.get(key);
    if (!connection) throw new SyntheticOAuthError('OAUTH_CONNECTION_UNAVAILABLE', 404);
    let baseline: Pending['baseline'] = null;
    try {
      const current = await this.custody.inspectConnection(ctx, connectionId);
      baseline = { version: current.version, state: current.state };
    } catch (error) {
      if (!(error instanceof ProviderCredentialError) || error.code !== 'CREDENTIAL_NOT_FOUND') throw error;
    }
    const previous = this.pending.get(key);
    const now = this.now();
    if (previous?.exchanging || (previous && previous.expires > now)) throw new SyntheticOAuthError('OAUTH_FLOW_BUSY', 409);

    const state = opaque();
    const verifier = opaque();
    const expires = now + LIFETIME_MS;
    this.pending.set(key, { userId: ctx.userId, verifier, stateDigest: digest(state).digest('hex'), expires, exchanging: false, baseline });
    const url = new URL(this.authorizeUrl);
    url.search = new URLSearchParams({
      response_type: 'code', client_id: this.clientId, redirect_uri: this.redirectUri,
      scope: connection.scopes.join(' '), state, code_challenge_method: 'S256',
      code_challenge: digest(verifier).digest('base64url'),
    }).toString();
    return { authorizationUrl: url.toString(), expiresAt: new Date(expires).toISOString() };
  }

  async complete(
    ctx: AuthContext,
    input: { readonly state: unknown; readonly code: unknown },
    assertCurrent?: (connection: ProviderConnectionIdentity) => Promise<void>,
  ): Promise<ProviderCredentialMetadata> {
    this.admin(ctx);
    if (typeof input?.state !== 'string' || !OPAQUE.test(input.state)
      || typeof input.code !== 'string' || !/^oauth-fixture-[A-Za-z0-9_-]{1,256}$/u.test(input.code)) {
      throw new SyntheticOAuthError('INPUT_INVALID', 400);
    }
    const stateDigest = digest(input.state).digest('hex');
    for (const [key, pending] of this.pending) {
      if (pending.stateDigest !== stateDigest) continue;
      const connection = this.configured.get(key)!;
      if (ctx.workspaceId !== connection.workspaceId || ctx.userId !== pending.userId || pending.expires <= this.now() || pending.exchanging) break;
      pending.exchanging = true;
      try {
        await assertCurrent?.(connection);
        const token = await this.exchange.exchange(input.code, pending.verifier);
        await assertCurrent?.(connection);
        this.admin(ctx);
        if (this.pending.get(key) !== pending || pending.expires <= this.now()) break;
        this.validateToken(connection, token);
        const expiresAt = new Date(this.now() + token.expiresIn * 1000).toISOString();
        return await this.custody.configure(ctx, { ...connection, expiresAt }, token.accessToken, token.refreshToken, pending.baseline);
      } finally {
        if (this.pending.get(key) === pending) this.pending.delete(key);
      }
    }
    throw new SyntheticOAuthError('OAUTH_STATE_INVALID', 401);
  }

  inspect(ctx: AuthContext, credentialId: unknown): Promise<ProviderCredentialMetadata> {
    this.admin(ctx);
    if (!isId(credentialId)) throw new SyntheticOAuthError('INPUT_INVALID', 400);
    return this.custody.inspect(ctx, credentialId);
  }

  async refresh(
    ctx: AuthContext,
    credentialId: unknown,
    expectedVersion: unknown,
    assertCurrent?: (connection: ProviderConnectionIdentity) => Promise<void> | void,
  ): Promise<ProviderCredentialMetadata> {
    this.admin(ctx);
    if (!isId(credentialId) || typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      throw new SyntheticOAuthError('INPUT_INVALID', 400);
    }
    const credential = await this.custody.inspect(ctx, credentialId);
    const connection = this.configured.get(scopeKey(credential.workspaceId, credential.connectionId));
    if (!connection || connection.accountId !== credential.accountId || connection.provider !== credential.provider
      || credential.scopes.length !== connection.scopes.length || !connection.scopes.every(scope => credential.scopes.includes(scope))) {
      throw new SyntheticOAuthError('OAUTH_CONNECTION_UNAVAILABLE', 404);
    }
    await assertCurrent?.(connection);
    const refreshed = await this.custody.refreshOAuth(ctx, credentialId, expectedVersion, async refreshToken => {
      this.admin(ctx);
      if (!REFRESH.test(refreshToken)) throw new SyntheticOAuthError('OAUTH_TOKEN_INVALID', 502);
      await assertCurrent?.(connection);
      const token = await this.exchange.refresh(refreshToken);
      this.admin(ctx);
      await assertCurrent?.(connection);
      this.validateToken(connection, token);
      return {
        secret: token.accessToken, refreshSecret: token.refreshToken,
        expiresAt: new Date(this.now() + token.expiresIn * 1000).toISOString(),
      };
    });
    await assertCurrent?.(connection);
    return refreshed;
  }

  async revoke(ctx: AuthContext, credentialId: unknown): Promise<ProviderCredentialMetadata> {
    this.admin(ctx);
    if (!isId(credentialId)) throw new SyntheticOAuthError('INPUT_INVALID', 400);
    const credential = await this.custody.inspect(ctx, credentialId);
    const key = scopeKey(credential.workspaceId, credential.connectionId);
    const connection = this.configured.get(key);
    if (!connection || connection.accountId !== credential.accountId || connection.provider !== credential.provider) {
      throw new SyntheticOAuthError('OAUTH_CONNECTION_UNAVAILABLE', 404);
    }
    // Invalidate an in-flight callback before revoking the version in custody.
    this.pending.delete(key);
    return this.custody.revoke(ctx, credentialId);
  }

  private readBinding(scope: IntegrationScope): ProviderConnectionIdentity | undefined {
    const binding = this.configured.get(scopeKey(scope.workspaceId, scope.connectionId));
    const rule = managedFixtureReadRule(scope);
    if (!rule || binding?.provider !== rule.provider || binding.accountId !== scope.accountId ||
        !binding.scopes.includes(rule.permission)) return undefined;
    if ((metaLeadFormPermission(scope) || rule.provider === 'meta-ads') && binding.scopes.length !== 1) return undefined;
    return binding;
  }

  private async readContext(scope: IntegrationScope, check?: CheckHybridEnrollment) {
    const binding = this.readBinding(scope);
    if (!binding) throw new IntegrationError('CREDENTIAL_SCOPE_MISMATCH', 403);
    const ctx = await check?.();
    if (!ctx || ctx.workspaceId !== binding.workspaceId) throw new IntegrationError('CREDENTIAL_UNAVAILABLE', 403);
    await this.custody.assertActiveConnection(binding);
    return ctx;
  }

  private async readCredentialStatus(ctx: AuthContext, scope: IntegrationScope): Promise<ManagedFixtureCredentialView> {
    try {
      await this.readContext(scope, async () => ctx);
      const meta = await this.custody.inspectConnection(ctx, scope.connectionId);
      if (!this.matchesReadCredential(scope, meta)) return { state: 'UNAVAILABLE' };
      const { credentialId, version, expiresAt, scopes } = meta;
      const state = meta.state === 'REVOKED' ? 'REVOKED' : expiresAt && Date.parse(expiresAt) <= this.now() ? 'EXPIRED' : 'READY';
      return { state, credentialId, version, expiresAt, scopes };
    } catch (error) {
      return { state: error instanceof ProviderCredentialError && error.code === 'CREDENTIAL_NOT_FOUND'
        ? 'AUTHORIZATION_REQUIRED' : 'UNAVAILABLE' };
    }
  }

  private matchesReadCredential(scope: IntegrationScope, credential: ProviderConnectionIdentity) {
    const binding = this.readBinding(scope);
    return binding?.provider === credential.provider && binding.accountId === credential.accountId &&
      binding.scopes.length === credential.scopes.length && binding.scopes.every(value => credential.scopes.includes(value));
  }

  private async resolveManagedRead(scope: IntegrationScope, check?: CheckHybridEnrollment) {
    try {
      const ctx = await this.readContext(scope, check);
      let metadata = await this.custody.inspectConnection(ctx, scope.connectionId);
      const resolve = async () => {
        const principal = await this.custody.issuePrincipal(ctx, metadata.credentialId);
        const credential = await this.custody.resolve(principal);
        if (!this.matchesReadCredential(scope, credential)) {
          throw new IntegrationError('CREDENTIAL_SCOPE_MISMATCH', 403);
        }
        return credential;
      };
      try {
        return await resolve();
      } catch (error) {
        if (!(error instanceof ProviderCredentialError) || error.code !== 'CREDENTIAL_EXPIRED') throw error;
      }
      try {
        metadata = await this.refresh(ctx, metadata.credentialId, metadata.version, async () => { await this.readContext(scope, check); });
      } catch (error) {
        if (!(error instanceof ProviderCredentialError) || error.code !== 'CREDENTIAL_VERSION_CONFLICT') throw error;
        // Another worker may have committed a newer token. Resolve it without a second exchange.
        const latest = await this.custody.inspectConnection(ctx, scope.connectionId);
        if (latest.state === 'REVOKED') throw new IntegrationError('CREDENTIAL_UNAVAILABLE', 403);
        if (latest.version === metadata.version) throw new IntegrationError('CREDENTIAL_VERSION_CONFLICT', 409);
        metadata = latest;
      }
      return await resolve();
    } catch (error) {
      if (error instanceof ProviderCredentialError || error instanceof SyntheticOAuthError) {
        if (error instanceof ProviderCredentialError && error.code === 'CREDENTIAL_VERSION_CONFLICT') {
          throw new IntegrationError('CREDENTIAL_VERSION_CONFLICT', 409);
        }
        throw new IntegrationError('CREDENTIAL_UNAVAILABLE', error.status === 502 || error.status === 503 ? 503 : 403);
      }
      throw error;
    }
  }

  private async verifyManagedRead(scope: IntegrationScope, fence: ProviderReadCredentialFence, check?: CheckHybridEnrollment) {
    try {
      const ctx = await this.readContext(scope, check);
      const principal = await this.custody.issuePrincipal(ctx, fence.credentialId);
      if (principal.credentialVersion !== fence.version || principal.connectionId !== scope.connectionId) {
        throw new IntegrationError('CREDENTIAL_UNAVAILABLE', 403);
      }
      const credential = await this.custody.resolve(principal);
      if (!this.matchesReadCredential(scope, credential)) throw new IntegrationError('CREDENTIAL_SCOPE_MISMATCH', 403);
    } catch (error) {
      if (error instanceof ProviderCredentialError) throw new IntegrationError('CREDENTIAL_UNAVAILABLE', error.status === 503 ? 503 : 403);
      throw error;
    }
  }

  private validateToken(connection: ProviderConnectionIdentity, token: SyntheticOAuthTokenSet): void {
    if (token.accountId !== connection.accountId || token.scopes.length !== connection.scopes.length
      || connection.scopes.some(scope => !token.scopes.includes(scope))) throw new SyntheticOAuthError('OAUTH_SCOPE_MISMATCH', 403);
    if (typeof token.accessToken !== 'string' || !ACCESS.test(token.accessToken) || REFRESH.test(token.accessToken)
      || (token.refreshToken !== undefined && (typeof token.refreshToken !== 'string' || !REFRESH.test(token.refreshToken)))
      || !Number.isSafeInteger(token.expiresIn) || token.expiresIn < 1 || token.expiresIn > 3600) {
      throw new SyntheticOAuthError('OAUTH_TOKEN_INVALID', 502);
    }
  }

  private guard(): void {
    if (this.env.EXTERNAL_OAUTH_FIXTURE_ENABLED !== 'true' || !['local', 'test'].includes(this.env.DEPLOYMENT_MODE ?? '')
      || ['NODE_ENV', 'APP_MODE', 'DEPLOYMENT_MODE'].some(key => ['prod', 'production', 'pilot'].includes((process.env[key] ?? '').trim().toLowerCase()))) {
      throw new SyntheticOAuthError('OAUTH_DISABLED', 404);
    }
  }

  private admin(ctx: AuthContext): void {
    this.guard();
    if (ctx?.role !== 'admin' || ctx.isDemo || !isId(ctx.workspaceId) || !isId(ctx.userId)) throw new SyntheticOAuthError('FORBIDDEN', 403);
  }
}
