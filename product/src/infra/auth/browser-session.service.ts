import { randomBytes, createHash } from 'node:crypto';
import {
  BrowserSessionError,
  type BrowserHeaders,
  type BrowserLoginStart,
  type BrowserRedirectResult,
  type BrowserSessionPort,
  type BrowserSessionPreparation,
  type BrowserSessionStore,
  type BrowserSessionView,
} from '../../ports/browser-session';
import type { AuthContext } from '../../ports/auth';
import { developmentTokensAllowed, type BrowserSessionConfig } from './browser-session-config';
import { codeExchange, digestOpaque, equalOpaque, type BrowserCodeExchange } from './browser-session-protocol';
import type { OidcAuthenticator } from './oidc-authenticator';

interface LoginTransaction {
  readonly binding: string;
  readonly verifier: string;
  readonly nonce: string;
  readonly expires: number;
  readonly workspace?: string;
  readonly returnTo?: string;
}
interface Session {
  readonly token: string;
  readonly csrf: string;
  readonly expires: number;
  readonly workspace: string;
}

const opaque = () => randomBytes(32).toString('base64url');
const OPAQUE = /^[A-Za-z0-9_-]{43}$/;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MAX_PENDING_TRANSACTIONS = 200;
const MAX_ACTIVE_SESSIONS = 1000;
export const SESSION_COOKIE = 'north_session';
export const LOGIN_COOKIE = 'north_login';

/**
 * Only allow safe same-origin North Start app or operator return paths to prevent open redirects.
 * Accepts `/v1/operator`, `/v1/app`, `/v1/app/`, `/v1/app/#/...` (no scheme, protocol-relative `//`,
 * backslash, control characters, or path traversal).
 */
export function sanitizeReturnTo(value?: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 512 || /[\u0000- \u007f\\]/.test(value)) {
    throw new BrowserSessionError('RETURN_TO_INVALID');
  }
  if (!value.startsWith('/') || value.startsWith('//')) {
    throw new BrowserSessionError('RETURN_TO_INVALID');
  }
  const [pathPart, hashPart] = value.split('#', 2);
  if (value.indexOf('#') !== value.lastIndexOf('#')) {
    throw new BrowserSessionError('RETURN_TO_INVALID');
  }
  if (pathPart.includes('?') || pathPart.includes('..')) {
    throw new BrowserSessionError('RETURN_TO_INVALID');
  }
  if (pathPart === '/v1/operator') {
    if (hashPart !== undefined) throw new BrowserSessionError('RETURN_TO_INVALID');
    return '/v1/operator';
  }
  if (pathPart === '/v1/app' || pathPart === '/v1/app/') {
    if (hashPart === undefined) return '/v1/app/';
    const [hashPath, hashQuery] = hashPart.split('?', 2);
    if (hashPart.indexOf('?') !== hashPart.lastIndexOf('?')) {
      throw new BrowserSessionError('RETURN_TO_INVALID');
    }
    if (!/^\/[A-Za-z0-9/_.%:-]{0,256}$/.test(hashPath) || hashPath.includes('..') || /%2e/i.test(hashPath) || /%2f/i.test(hashPath)) {
      throw new BrowserSessionError('RETURN_TO_INVALID');
    }
    if (hashQuery !== undefined && (!/^[A-Za-z0-9_=&.%+-]{0,256}$/.test(hashQuery) || hashQuery.includes('..'))) {
      throw new BrowserSessionError('RETURN_TO_INVALID');
    }
    return `/v1/app/#${hashPart}`;
  }
  throw new BrowserSessionError('RETURN_TO_INVALID');
}

/**
 * Browser OIDC session service. Uses process-local Maps when no durable `BrowserSessionStore`
 * is provided (backward-compatible synchronous return values for unit/memory tests), or delegates
 * to the durable async store (e.g. `PgBrowserSessionStore`) when wired with PostgreSQL.
 * Membership is still verified on every request.
 */
export class BrowserSessionService implements BrowserSessionPort {
  private readonly transactions = new Map<string, LoginTransaction>();
  private readonly sessions = new Map<string, Session>();
  private readonly exchange: BrowserCodeExchange | null;
  readonly enabled: boolean;
  readonly ssoLogoutAvailable: boolean;

  constructor(
    private readonly config: BrowserSessionConfig | null,
    private readonly authenticator: OidcAuthenticator | null,
    exchange?: BrowserCodeExchange,
    private readonly now: () => number = Date.now,
    private readonly store?: BrowserSessionStore | null,
  ) {
    this.enabled = config !== null && authenticator !== null;
    this.ssoLogoutAvailable = Boolean(this.enabled && config?.endSessionEndpoint);
    this.exchange = config ? exchange ?? codeExchange(config) : null;
  }

  begin(workspace?: string, returnTo?: string): BrowserLoginStart {
    const config = this.requireConfig();
    if (this.store) {
      throw new BrowserSessionError('DURABLE_STORE_REQUIRES_ASYNC', 503);
    }
    const { state, binding, verifier, nonce, stateDigest, bindingDigest, safeReturnTo, nowMs, expires } =
      this.prepareLoginStart(workspace, returnTo);
    this.prune();
    if (this.transactions.size >= MAX_PENDING_TRANSACTIONS) throw new BrowserSessionError('LOGIN_BUSY', 429);
    this.transactions.set(stateDigest, {
      binding: bindingDigest,
      verifier,
      nonce,
      expires,
      ...(workspace ? { workspace } : {}),
      ...(safeReturnTo ? { returnTo: safeReturnTo } : {}),
    });
    return this.buildLoginStart(config, state, binding, verifier, nonce);
  }

  async beginAsync(workspace?: string, returnTo?: string): Promise<BrowserLoginStart> {
    if (!this.store) return this.begin(workspace, returnTo);
    const config = this.requireConfig();
    const { state, binding, verifier, nonce, stateDigest, bindingDigest, safeReturnTo, nowMs, expires } =
      this.prepareLoginStart(workspace, returnTo);
    await this.store.saveTransaction(
      {
        stateDigest,
        bindingDigest,
        verifier,
        nonce,
        expiresAt: expires,
        ...(workspace ? { workspaceId: workspace } : {}),
        ...(safeReturnTo ? { returnTo: safeReturnTo } : {}),
      },
      nowMs,
      MAX_PENDING_TRANSACTIONS,
    );
    return this.buildLoginStart(config, state, binding, verifier, nonce);
  }

  async complete(query: { code?: string; state?: string; error?: string }, headers: BrowserHeaders): Promise<BrowserLoginStart> {
    const config = this.requireConfig();
    const nowMs = this.now();
    const state = typeof query.state === 'string' && OPAQUE.test(query.state) ? query.state : '';
    const key = digestOpaque(state);

    let transaction: LoginTransaction | undefined;
    if (this.store) {
      const stored = state ? await this.store.consumeTransaction(key, nowMs) : undefined;
      if (stored) {
        transaction = {
          binding: stored.bindingDigest,
          verifier: stored.verifier,
          nonce: stored.nonce,
          expires: stored.expiresAt,
          ...(stored.workspaceId ? { workspace: stored.workspaceId } : {}),
          ...(stored.returnTo ? { returnTo: stored.returnTo } : {}),
        };
      }
    } else {
      this.prune();
      transaction = this.transactions.get(key);
      this.transactions.delete(key); // One attempt only, including failed token exchanges.
    }

    const binding = cookieValue(headers, LOGIN_COOKIE);
    if (!transaction || !binding || !equalOpaque(transaction.binding, digestOpaque(binding)) || transaction.expires <= nowMs ||
        query.error !== undefined || typeof query.code !== 'string' || query.code.length < 1 || query.code.length > 2048 ||
        /[\u0000- \u007f]/.test(query.code)) {
      throw new BrowserSessionError('LOGIN_STATE_INVALID', 401);
    }

    let tokens;
    try { tokens = await this.exchange!(query.code, transaction.verifier, transaction.nonce); }
    catch { throw new BrowserSessionError('LOGIN_EXCHANGE_FAILED', 401); }

    const decision = await this.authenticator!.authenticate({
      authorization: `Bearer ${tokens.accessToken}`,
      ...(transaction.workspace ? { 'x-workspace-id': transaction.workspace } : {}),
    });
    if (decision.kind !== 'authenticated') throw new BrowserSessionError('LOGIN_MEMBERSHIP_REQUIRED', 403);

    const afterNow = this.now();
    const expires = Math.min(tokens.expiresAt, afterNow + 900_000);
    if (expires <= afterNow) throw new BrowserSessionError('LOGIN_EXPIRED', 401);

    const previousId = cookieValue(headers, SESSION_COOKIE);
    const id = opaque();
    const csrf = opaque();

    if (this.store) {
      // Save the verified replacement first, then revoke the previous session so failed writes never lose the old session.
      await this.store.saveSession(
        {
          idDigest: digestOpaque(id),
          workspaceId: decision.context.workspaceId,
          accessToken: tokens.accessToken,
          csrfToken: csrf,
          expiresAt: expires,
        },
        afterNow,
        MAX_ACTIVE_SESSIONS,
      );
      if (previousId) await this.store.revokeSession(digestOpaque(previousId), afterNow);
    } else {
      if (this.sessions.size >= MAX_ACTIVE_SESSIONS) throw new BrowserSessionError('LOGIN_BUSY', 429);
      // Retire this browser's previous session only after a fully verified replacement exists.
      if (previousId) this.sessions.delete(digestOpaque(previousId));
      this.sessions.set(digestOpaque(id), {
        token: tokens.accessToken,
        csrf,
        expires,
        workspace: decision.context.workspaceId,
      });
    }

    const destination = transaction.returnTo ?? '/v1/operator';
    return {
      location: `${config.origin}${destination}`,
      cookies: [
        this.cookie(LOGIN_COOKIE, '', 0),
        this.cookie(SESSION_COOKIE, id, Math.max(1, Math.floor((expires - afterNow) / 1000))),
      ],
    };
  }

  prepare(headers: BrowserHeaders, method: string): BrowserSessionPreparation {
    if (!this.enabled) return { kind: 'none' };
    if (this.store) {
      throw new BrowserSessionError('DURABLE_STORE_REQUIRES_ASYNC', 503);
    }
    const id = cookieValue(headers, SESSION_COOKIE);
    if (!id && typeof headers.cookie === 'string' && headers.cookie.split(';').some(part => part.trim().startsWith(`${SESSION_COOKIE}=`))) {
      return { kind: 'rejected', status: 400, code: 'SESSION_COOKIE_INVALID' };
    }
    if (!id) return { kind: 'none' };
    return this.applyPreparedSession(headers, method, this.lookup(id));
  }

  async prepareAsync(headers: BrowserHeaders, method: string): Promise<BrowserSessionPreparation> {
    if (!this.store) return this.prepare(headers, method);
    if (!this.enabled) return { kind: 'none' };
    const id = cookieValue(headers, SESSION_COOKIE);
    if (!id && typeof headers.cookie === 'string' && headers.cookie.split(';').some(part => part.trim().startsWith(`${SESSION_COOKIE}=`))) {
      return { kind: 'rejected', status: 400, code: 'SESSION_COOKIE_INVALID' };
    }
    if (!id) return { kind: 'none' };
    const record = await this.store.getSession(digestOpaque(id), this.now());
    const session: Session | undefined = record
      ? { token: record.accessToken, csrf: record.csrfToken, expires: record.expiresAt, workspace: record.workspaceId }
      : undefined;
    return this.applyPreparedSession(headers, method, session);
  }

  view(headers: BrowserHeaders, context: AuthContext | null): BrowserSessionView {
    if (this.store) {
      throw new BrowserSessionError('DURABLE_STORE_REQUIRES_ASYNC', 503);
    }
    const id = cookieValue(headers, SESSION_COOKIE);
    const session = id ? this.lookup(id) : undefined;
    return this.buildView(session, context);
  }

  async viewAsync(headers: BrowserHeaders, context: AuthContext | null): Promise<BrowserSessionView> {
    if (!this.store) return this.view(headers, context);
    const id = cookieValue(headers, SESSION_COOKIE);
    if (!id) return this.buildView(undefined, context);
    const record = await this.store.getSession(digestOpaque(id), this.now());
    const session: Session | undefined = record
      ? { token: record.accessToken, csrf: record.csrfToken, expires: record.expiresAt, workspace: record.workspaceId }
      : undefined;
    return this.buildView(session, context);
  }

  logout(headers: BrowserHeaders): string {
    if (this.store) {
      throw new BrowserSessionError('DURABLE_STORE_REQUIRES_ASYNC', 503);
    }
    const id = cookieValue(headers, SESSION_COOKIE);
    if (id) this.sessions.delete(digestOpaque(id));
    return this.cookie(SESSION_COOKIE, '', 0);
  }

  async logoutAsync(headers: BrowserHeaders): Promise<string> {
    if (!this.store) return this.logout(headers);
    const id = cookieValue(headers, SESSION_COOKIE);
    if (id) await this.store.revokeSession(digestOpaque(id), this.now());
    return this.cookie(SESSION_COOKIE, '', 0);
  }

  /**
   * RP-Initiated SSO logout (§11): validates same-origin + session CSRF token, revokes ONLY
   * the local North Start BFF session (never revoking external provider connections), clears
   * session cookies, and builds an IdP end_session redirect URL without ever exposing access tokens.
   */
  async logoutSso(headers: BrowserHeaders): Promise<BrowserRedirectResult> {
    const id = cookieValue(headers, SESSION_COOKIE);
    if (!id && typeof headers.cookie === 'string' && headers.cookie.split(';').some(part => part.trim().startsWith(`${SESSION_COOKIE}=`))) {
      throw new BrowserSessionError('SESSION_COOKIE_INVALID', 400);
    }
    if (this.config) {
      if (headers.origin !== this.config.origin) {
        throw new BrowserSessionError('CSRF_REQUIRED', 403);
      }
      if (id) {
        const session = this.store
          ? await this.store.getSession(digestOpaque(id), this.now()).then((r) => (
            r ? { token: r.accessToken, csrf: r.csrfToken, expires: r.expiresAt, workspace: r.workspaceId } : undefined
          ))
          : this.lookup(id);
        if (session && (typeof headers['x-csrf-token'] !== 'string' || !equalOpaque(session.csrf, headers['x-csrf-token']))) {
          throw new BrowserSessionError('CSRF_REQUIRED', 403);
        }
      }
    }
    const clearSessionCookie = await this.logoutAsync(headers);
    const cookies = [clearSessionCookie, this.cookie(LOGIN_COOKIE, '', 0)];
    const postLogoutRedirectUri = this.config ? `${this.config.origin}/v1/app/` : '/v1/app/';
    if (this.config?.endSessionEndpoint) {
      const target = new URL(this.config.endSessionEndpoint);
      target.search = new URLSearchParams({
        client_id: this.config.clientId,
        post_logout_redirect_uri: postLogoutRedirectUri,
      }).toString();
      return {
        location: target.href,
        cookies,
        ssoEndSessionSupported: true,
      };
    }
    return {
      location: postLogoutRedirectUri,
      cookies,
      ssoEndSessionSupported: false,
    };
  }

  private prepareLoginStart(workspace?: string, returnTo?: string) {
    if (workspace !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(workspace)) {
      throw new BrowserSessionError('WORKSPACE_INVALID');
    }
    const safeReturnTo = sanitizeReturnTo(returnTo);
    const state = opaque(), binding = opaque(), verifier = opaque(), nonce = opaque();
    const nowMs = this.now();
    return {
      state,
      binding,
      verifier,
      nonce,
      stateDigest: digestOpaque(state),
      bindingDigest: digestOpaque(binding),
      safeReturnTo,
      nowMs,
      expires: nowMs + 5 * 60_000,
    };
  }

  private applyPreparedSession(headers: BrowserHeaders, method: string, session: Session | undefined): BrowserSessionPreparation {
    if (!session) return { kind: 'rejected', status: 401, code: 'SESSION_EXPIRED' };
    if (headers.authorization !== undefined || headers['x-demo-workspace'] !== undefined ||
        (headers['x-workspace-id'] !== undefined && headers['x-workspace-id'] !== session.workspace)) {
      return { kind: 'rejected', status: 400, code: 'AMBIGUOUS_AUTHENTICATION' };
    }
    if (!SAFE_METHODS.has(method.toUpperCase()) && (headers.origin !== this.config!.origin ||
        typeof headers['x-csrf-token'] !== 'string' || !equalOpaque(session.csrf, headers['x-csrf-token']))) {
      return { kind: 'rejected', status: 403, code: 'CSRF_REQUIRED' };
    }
    headers.authorization = `Bearer ${session.token}`;
    headers['x-workspace-id'] = session.workspace;
    return { kind: 'session' };
  }

  private buildView(session: Session | undefined, context: AuthContext | null): BrowserSessionView {
    if (!session || !context || context.workspaceId !== session.workspace) {
      return {
        authenticated: false,
        loginAvailable: this.enabled,
        ssoLogoutAvailable: this.ssoLogoutAvailable,
        devTokensAllowed: developmentTokensAllowed(),
      };
    }
    return {
      authenticated: true,
      loginAvailable: this.enabled,
      ssoLogoutAvailable: this.ssoLogoutAvailable,
      context: { ...context },
      csrfToken: session.csrf,
      expiresAt: new Date(session.expires).toISOString(),
    };
  }

  private buildLoginStart(
    config: BrowserSessionConfig,
    state: string,
    binding: string,
    verifier: string,
    nonce: string,
  ): BrowserLoginStart {
    const target = new URL(config.authorizationEndpoint);
    target.search = new URLSearchParams({
      response_type: 'code',
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      scope: 'openid',
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }).toString();
    return { location: target.href, cookies: [this.cookie(LOGIN_COOKIE, binding, 300)] };
  }

  private lookup(id: string) {
    const key = digestOpaque(id), session = this.sessions.get(key);
    if (session && session.expires <= this.now()) { this.sessions.delete(key); return undefined; }
    return session;
  }
  private prune() {
    for (const [key, value] of this.transactions) if (value.expires <= this.now()) this.transactions.delete(key);
    for (const [key, value] of this.sessions) if (value.expires <= this.now()) this.sessions.delete(key);
  }
  private requireConfig(): BrowserSessionConfig {
    if (!this.enabled || !this.config) throw new BrowserSessionError('LOGIN_NOT_CONFIGURED', 503);
    return this.config;
  }
  private cookie(name: string, value: string, maxAge: number) {
    return `${name}=${value}; Path=/v1; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${this.config?.secure ? '; Secure' : ''}`;
  }
}

function cookieValue(headers: BrowserHeaders, name: string): string | undefined {
  if (typeof headers.cookie !== 'string' || headers.cookie.length > 8192) return undefined;
  const found = headers.cookie.split(';').map(p => p.trim()).filter(p => p.startsWith(`${name}=`));
  if (found.length !== 1) return undefined;
  const value = found[0].slice(name.length + 1);
  return OPAQUE.test(value) ? value : undefined;
}
