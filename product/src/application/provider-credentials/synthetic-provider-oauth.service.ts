import { createHash, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ProviderConnectionIdentity, ProviderCredentialMetadata } from '../../ports/provider-credentials';
import { fixtureOAuthUrl, SyntheticOAuthError, type SyntheticOAuthConfig, type SyntheticOAuthTokenExchange } from '../../ports/synthetic-provider-oauth';
import { TestOnlyProviderCredentialStore } from './test-only-credential-store';

const LIFETIME_MS = 5 * 60 * 1000;
const MAX_CONNECTIONS = 100;
const OPAQUE = /^[A-Za-z0-9_-]{43}$/u;
const ID = /^[A-Za-z0-9:_./-]{1,256}$/u;
const SCOPE = /^[A-Za-z0-9._:/-]{1,128}$/u;
const ACCESS = /^oauth-fixture-[A-Za-z0-9_-]{32,256}$/u;
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const scopeKey = (workspaceId: string, connectionId: string): string => JSON.stringify([workspaceId, connectionId]);
const opaque = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value);

interface Pending {
  readonly stateDigest: string;
  readonly userId: string;
  readonly verifier: string;
  readonly expires: number;
  exchanging: boolean;
}

/** Fixture-only authorization code flow. The custody store is the credential authority. */
export class SyntheticProviderOAuthService {
  private readonly configured = new Map<string, ProviderConnectionIdentity>();
  private readonly pending = new Map<string, Pending>();
  private readonly authorizeUrl: URL;
  private readonly redirectUri: string;
  private readonly clientId: string;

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
        || !['meta-page', 'pancake'].includes(connection.provider) || !Array.isArray(connection.scopes)
        || connection.scopes.length < 1 || connection.scopes.length > 32
        || connection.scopes.some((scope: unknown) => typeof scope !== 'string' || !SCOPE.test(scope))
        || new Set(connection.scopes).size !== connection.scopes.length) {
        throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
      }
      const key = scopeKey(connection.workspaceId, connection.connectionId);
      if (this.configured.has(key)) throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
      this.configured.set(key, { ...connection, scopes: [...connection.scopes] });
    }
  }

  start(ctx: AuthContext, connectionId: unknown): { authorizationUrl: string; expiresAt: string } {
    this.admin(ctx);
    if (!isId(connectionId)) throw new SyntheticOAuthError('INPUT_INVALID', 400);
    const key = scopeKey(ctx.workspaceId, connectionId);
    const connection = this.configured.get(key);
    if (!connection) throw new SyntheticOAuthError('OAUTH_CONNECTION_UNAVAILABLE', 404);
    const previous = this.pending.get(key);
    const now = this.now();
    if (previous?.exchanging || (previous && previous.expires > now)) throw new SyntheticOAuthError('OAUTH_FLOW_BUSY', 409);

    const state = opaque();
    const verifier = opaque();
    const expires = now + LIFETIME_MS;
    this.pending.set(key, { userId: ctx.userId, verifier, stateDigest: digest(state).digest('hex'), expires, exchanging: false });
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
        if (token.accountId !== connection.accountId || token.scopes.length !== connection.scopes.length
          || connection.scopes.some(scope => !token.scopes.includes(scope))) throw new SyntheticOAuthError('OAUTH_SCOPE_MISMATCH', 403);
        if (!ACCESS.test(token.accessToken) || !Number.isSafeInteger(token.expiresIn) || token.expiresIn < 1 || token.expiresIn > 3600) {
          throw new SyntheticOAuthError('OAUTH_TOKEN_INVALID', 502);
        }
        return await this.custody.configure(ctx, { ...connection, expiresAt: new Date(this.now() + token.expiresIn * 1000).toISOString() }, token.accessToken);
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
