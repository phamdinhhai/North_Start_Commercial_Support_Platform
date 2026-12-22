import { randomBytes, createHash } from 'node:crypto';
import {
  BrowserSessionError,
  sanitizeSessionLabel,
  type BrowserHeaders,
  type BrowserLoginStart,
  type BrowserLoginCompletion,
  type BrowserRedirectResult,
  type BrowserSessionContext,
  type BrowserSessionIdentityResolver,
  type BrowserSessionPort,
  type BrowserSessionPreparation,
  type BrowserSessionStore,
  type BrowserSessionView,
} from '../../ports/browser-session';
import type { AuthContext } from '../../ports/auth';
import type { VerifiedInvitationIdentity } from '../../ports/workspace-invitation';
import { developmentTokensAllowed, type BrowserSessionConfig } from './browser-session-config';
import { codeExchange, digestOpaque, equalOpaque, type BrowserCodeExchange } from './browser-session-protocol';
import {
  checkBrowserMutationCsrf,
  cookieValue,
  hasNamedCookie,
  mergeVerifiedIdentity,
  OPAQUE,
  PreMembershipSessionMap,
  sanitizeReturnTo,
  type PreMembershipSession,
} from './browser-session-return-to';
import type { OidcAuthenticator } from './oidc-authenticator';

export { sanitizeReturnTo } from './browser-session-return-to';

interface LoginTransaction {
  readonly binding: string;
  readonly verifier: string;
  readonly nonce: string;
  readonly expires: number;
  readonly workspace?: string;
  readonly returnTo?: string;
  readonly inviteTokenHash?: string;
}
interface Session {
  readonly token: string;
  readonly csrf: string;
  readonly expires: number;
  readonly workspace: string;
}

const opaque = () => randomBytes(32).toString('base64url');
const MAX_PENDING_TRANSACTIONS = 200;
const MAX_ACTIVE_SESSIONS = 1000;
export const SESSION_COOKIE = 'north_session';
export const LOGIN_COOKIE = 'north_login';
const INVITATION_RETURN_TO = '/v1/app/#/invite/accept';

/**
 * Browser OIDC session service. Uses process-local Maps when no durable `BrowserSessionStore`
 * is provided, or delegates workspace sessions to PostgreSQL (`PgBrowserSessionStore`).
 * Supports short-lived pre-membership OIDC sessions solely for verified invitation acceptance.
 */
export class BrowserSessionService implements BrowserSessionPort {
  private readonly transactions = new Map<string, LoginTransaction>();
  private readonly sessions = new Map<string, Session>();
  private readonly preMembership = new PreMembershipSessionMap();
  private readonly exchange: BrowserCodeExchange | null;
  readonly enabled: boolean;
  readonly ssoLogoutAvailable: boolean;

  constructor(
    private readonly config: BrowserSessionConfig | null,
    private readonly authenticator: OidcAuthenticator | null,
    exchange?: BrowserCodeExchange,
    private readonly now: () => number = Date.now,
    private readonly store?: BrowserSessionStore | null,
    private readonly identityResolver?: BrowserSessionIdentityResolver | null,
  ) {
    this.enabled = config !== null && authenticator !== null;
    this.ssoLogoutAvailable = Boolean(this.enabled && config?.endSessionEndpoint);
    this.exchange = config ? exchange ?? codeExchange(config) : null;
  }

  private get sessionCookieName(): string {
    return this.config?.labCookies ? 'north_lab_session' : SESSION_COOKIE;
  }

  private get loginCookieName(): string {
    return this.config?.labCookies ? 'north_lab_login' : LOGIN_COOKIE;
  }

  begin(workspace?: string, returnTo?: string): BrowserLoginStart {
    if (this.store) throw new BrowserSessionError('DURABLE_STORE_REQUIRES_ASYNC', 503);
    return this.beginInMemory(workspace, returnTo);
  }

  private beginInMemory(workspace?: string, returnTo?: string, inviteTokenHash?: string, switchAccount = false): BrowserLoginStart {
    const config = this.requireConfig();
    const tx = this.prepareLoginStart(workspace, returnTo);
    this.prune();
    if (this.transactions.size >= MAX_PENDING_TRANSACTIONS) throw new BrowserSessionError('LOGIN_BUSY', 429);
    this.transactions.set(tx.stateDigest, {
      binding: tx.bindingDigest, verifier: tx.verifier, nonce: tx.nonce, expires: tx.expires,
      ...(workspace ? { workspace } : {}), ...(tx.safeReturnTo ? { returnTo: tx.safeReturnTo } : {}),
      ...(inviteTokenHash ? { inviteTokenHash } : {}),
    });
    return this.buildLoginStart(config, tx.state, tx.binding, tx.verifier, tx.nonce, Boolean(inviteTokenHash), switchAccount);
  }

  async beginAsync(workspace?: string, returnTo?: string): Promise<BrowserLoginStart> {
    return this.startLogin(workspace, returnTo);
  }

  async beginInvitationLogin(headers: BrowserHeaders, body: unknown): Promise<BrowserLoginStart> {
    const config = this.requireConfig();
    if (headers.origin !== config.origin) throw new BrowserSessionError('LOGIN_ORIGIN_INVALID', 403);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BrowserSessionError('INPUT_INVALID');
    const input = body as Record<string, unknown>;
    const keys = Object.keys(input);
    if (keys.length !== 1) throw new BrowserSessionError('INPUT_INVALID');
    if (keys[0] === 'inviteToken' && typeof input.inviteToken === 'string' && OPAQUE.test(input.inviteToken)) {
      return this.startLogin(undefined, INVITATION_RETURN_TO, digestOpaque(input.inviteToken));
    }
    if (keys[0] !== 'switchAccount' || input.switchAccount !== true) throw new BrowserSessionError('INPUT_INVALID');
    const id = cookieValue(headers, this.sessionCookieName);
    const pending = id ? await this.getPreMembershipRecord(id, this.now()) : undefined;
    if (!pending?.inviteTokenHash) throw new BrowserSessionError('INVITATION_LOGIN_EXPIRED', 409);
    if (!checkBrowserMutationCsrf(headers, 'POST', config.origin, pending.csrf)) {
      throw new BrowserSessionError('CSRF_REQUIRED', 403);
    }
    return this.startLogin(undefined, INVITATION_RETURN_TO, pending.inviteTokenHash, true);
  }

  private async startLogin(workspace?: string, returnTo?: string, inviteTokenHash?: string, switchAccount = false): Promise<BrowserLoginStart> {
    if (!this.store) return this.beginInMemory(workspace, returnTo, inviteTokenHash, switchAccount);
    const config = this.requireConfig();
    const tx = this.prepareLoginStart(workspace, returnTo);
    await this.store.saveTransaction({
      stateDigest: tx.stateDigest, bindingDigest: tx.bindingDigest, verifier: tx.verifier, nonce: tx.nonce,
      expiresAt: tx.expires, ...(workspace ? { workspaceId: workspace } : {}), ...(tx.safeReturnTo ? { returnTo: tx.safeReturnTo } : {}),
      ...(inviteTokenHash ? { inviteTokenHash } : {}),
    }, tx.nowMs, MAX_PENDING_TRANSACTIONS);
    return this.buildLoginStart(config, tx.state, tx.binding, tx.verifier, tx.nonce, Boolean(inviteTokenHash), switchAccount);
  }

  async complete(query: { code?: string; state?: string; error?: string }, headers: BrowserHeaders): Promise<BrowserLoginCompletion> {
    const config = this.requireConfig();
    const nowMs = this.now();
    const state = typeof query.state === 'string' && OPAQUE.test(query.state) ? query.state : '';
    const key = digestOpaque(state);
    const transaction = await this.consumeLoginTransaction(state, key, nowMs);
    const binding = cookieValue(headers, this.loginCookieName);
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
    }, !transaction.workspace && !transaction.inviteTokenHash);
    const afterNow = this.now();
    const expires = Math.min(tokens.expiresAt, afterNow + 900_000);
    const previousId = cookieValue(headers, this.sessionCookieName);
    const id = opaque(), csrf = opaque();

    if (!transaction.inviteTokenHash && decision.kind === 'unauthenticated' &&
        decision.reason === 'workspace_selection_required' && decision.choices?.length) {
      if (expires <= afterNow) throw new BrowserSessionError('LOGIN_EXPIRED', 401);
      const location = transaction.returnTo ?? '/v1/operator';
      const workspaceChoices = await Promise.all(decision.choices.map(async context => {
        const labels = await this.identityResolver?.resolve(context).catch(() => null);
        const label = sanitizeSessionLabel(labels?.workspaceName) ?? context.workspaceId;
        const params = new URLSearchParams({ workspace: context.workspaceId, returnTo: location });
        return { label, loginPath: '/v1/auth/login?' + params.toString() };
      }));
      return { location, workspaceChoices, cookies: [this.cookie(this.loginCookieName, '', 0)] };
    }

    if (transaction.inviteTokenHash || decision.kind !== 'authenticated') {
      const eligible = transaction.inviteTokenHash || (!transaction.workspace && decision.kind === 'unauthenticated' &&
        (decision.reason === 'unknown_identity' || decision.reason === 'no_membership'));
      if (!eligible) throw new BrowserSessionError('LOGIN_MEMBERSHIP_REQUIRED', 403);
      const verified = await this.authenticator!.resolveVerifiedIdentity({ authorization: `Bearer ${tokens.accessToken}` });
      if (!verified) throw new BrowserSessionError('LOGIN_MEMBERSHIP_REQUIRED', 403);
      if (expires <= afterNow) throw new BrowserSessionError('LOGIN_EXPIRED', 401);
      this.prune();
      if (this.preMembership.size >= MAX_ACTIVE_SESSIONS) throw new BrowserSessionError('LOGIN_BUSY', 429);
      await this.retirePrevious(previousId, afterNow);
      const mergedIdentity = mergeVerifiedIdentity(verified, tokens);
      await this.savePreMembershipRecord(id, {
        token: tokens.accessToken, csrf, expires, identity: mergedIdentity,
        ...(transaction.inviteTokenHash ? { inviteTokenHash: transaction.inviteTokenHash } : {}),
      }, afterNow);
      return this.redirectWithSession(config, transaction.inviteTokenHash ? INVITATION_RETURN_TO : transaction.returnTo ?? INVITATION_RETURN_TO, id, expires, afterNow);
    }

    if (expires <= afterNow) throw new BrowserSessionError('LOGIN_EXPIRED', 401);
    if (this.store) {
      const ua = typeof headers['user-agent'] === 'string' ? headers['user-agent'] : undefined;
      await this.store.saveSession({
        idDigest: digestOpaque(id), workspaceId: decision.context.workspaceId,
        accessToken: tokens.accessToken, csrfToken: csrf, expiresAt: expires,
        userId: decision.context.userId, ...(ua ? { userAgent: ua } : {}),
      }, afterNow, MAX_ACTIVE_SESSIONS);
      await this.retirePrevious(previousId, afterNow);
    } else {
      if (this.sessions.size >= MAX_ACTIVE_SESSIONS) throw new BrowserSessionError('LOGIN_BUSY', 429);
      await this.retirePrevious(previousId, afterNow);
      this.sessions.set(digestOpaque(id), { token: tokens.accessToken, csrf, expires, workspace: decision.context.workspaceId });
    }
    return this.redirectWithSession(config, transaction.returnTo ?? '/v1/operator', id, expires, afterNow);
  }

  prepare(headers: BrowserHeaders, method: string): BrowserSessionPreparation {
    if (!this.enabled) return { kind: 'none' };
    if (this.store) throw new BrowserSessionError('DURABLE_STORE_REQUIRES_ASYNC', 503);
    const id = cookieValue(headers, this.sessionCookieName);
    if (!id && hasNamedCookie(headers, this.sessionCookieName)) return { kind: 'rejected', status: 400, code: 'SESSION_COOKIE_INVALID' };
    if (!id) return { kind: 'none' };
    const session = this.lookup(id);
    if (session) return this.applyPreparedSession(headers, method, session);
    const pre = this.preMembership.lookup(id, this.now());
    return pre ? this.applyPreparedPreMembership(headers, method, pre) : { kind: 'rejected', status: 401, code: 'SESSION_EXPIRED' };
  }

  async prepareAsync(headers: BrowserHeaders, method: string): Promise<BrowserSessionPreparation> {
    if (!this.store) return this.prepare(headers, method);
    if (!this.enabled) return { kind: 'none' };
    const id = cookieValue(headers, this.sessionCookieName);
    if (!id && hasNamedCookie(headers, this.sessionCookieName)) return { kind: 'rejected', status: 400, code: 'SESSION_COOKIE_INVALID' };
    if (!id) return { kind: 'none' };
    const record = await this.store.getSession(digestOpaque(id), this.now());
    if (record) return this.applyPreparedSession(headers, method, { token: record.accessToken, csrf: record.csrfToken, expires: record.expiresAt, workspace: record.workspaceId });
    const pre = await this.getPreMembershipRecord(id, this.now());
    return pre ? this.applyPreparedPreMembership(headers, method, pre) : { kind: 'rejected', status: 401, code: 'SESSION_EXPIRED' };
  }

  view(headers: BrowserHeaders, context: AuthContext | null): BrowserSessionView {
    if (this.store) throw new BrowserSessionError('DURABLE_STORE_REQUIRES_ASYNC', 503);
    const id = cookieValue(headers, this.sessionCookieName);
    const session = id ? this.lookup(id) : undefined;
    const pre = !session && id ? this.preMembership.lookup(id, this.now()) : undefined;
    return this.buildView(session, pre, context);
  }

  async viewAsync(headers: BrowserHeaders, context: AuthContext | null): Promise<BrowserSessionView> {
    let base: BrowserSessionView;
    if (!this.store) {
      base = this.view(headers, context);
    } else {
      const id = cookieValue(headers, this.sessionCookieName);
      if (!id) {
        base = this.buildView(undefined, undefined, context);
      } else {
        const record = await this.store.getSession(digestOpaque(id), this.now());
        const session = record
          ? { token: record.accessToken, csrf: record.csrfToken, expires: record.expiresAt, workspace: record.workspaceId }
          : undefined;
        const pre = !session ? await this.getPreMembershipRecord(id, this.now()) : undefined;
        base = this.buildView(session, pre, context);
      }
    }
    if (!base.authenticated || !base.hasMembership || !base.context || base.context.isDemo || !this.identityResolver) {
      return base;
    }
    const resolved = await this.identityResolver.resolve(base.context).catch(() => null);
    if (!resolved) return base;
    const displayName = sanitizeSessionLabel(resolved.displayName);
    const workspaceName = sanitizeSessionLabel(resolved.workspaceName);
    if (!displayName && !workspaceName) return base;
    const enrichedContext: BrowserSessionContext = {
      ...base.context,
      ...(displayName ? { displayName } : {}),
      ...(workspaceName ? { workspaceName } : {}),
    };
    return { ...base, context: enrichedContext };
  }

  async resolvePreMembershipIdentity(headers: BrowserHeaders): Promise<VerifiedInvitationIdentity | null> {
    if (!this.enabled || !this.authenticator) return null;
    const id = cookieValue(headers, this.sessionCookieName);
    if (!id) return null;
    const pre = await this.getPreMembershipRecord(id, this.now());
    if (!pre) return null;
    const verified = await this.authenticator.resolveVerifiedIdentity({ authorization: `Bearer ${pre.token}` });
    if (!verified || verified.issuer !== pre.identity.issuer || verified.subject !== pre.identity.subject) {
      await this.revokePreMembershipRecord(digestOpaque(id), this.now());
      return null;
    }
    return mergeVerifiedIdentity(verified, pre.identity);
  }

  resolvePendingInvitationHash(headers: BrowserHeaders): string | undefined {
    const id = cookieValue(headers, this.sessionCookieName);
    return id ? this.preMembership.lookup(id, this.now())?.inviteTokenHash : undefined;
  }

  async resolvePendingInvitationHashAsync(headers: BrowserHeaders): Promise<string | undefined> {
    const id = cookieValue(headers, this.sessionCookieName);
    if (!id) return undefined;
    return (await this.getPreMembershipRecord(id, this.now()))?.inviteTokenHash;
  }

  async upgradePreMembershipSession(headers: BrowserHeaders, workspaceId: string): Promise<{ readonly cookies: readonly string[] } | null> {
    if (!this.enabled || !this.authenticator) return null;
    const id = cookieValue(headers, this.sessionCookieName);
    if (!id) return null;
    const preKey = digestOpaque(id);
    const pre = await this.getPreMembershipRecord(id, this.now());
    if (!pre) return null;
    const decision = await this.authenticator.authenticate({ authorization: `Bearer ${pre.token}`, 'x-workspace-id': workspaceId });
    if (decision.kind !== 'authenticated' || decision.context.workspaceId !== workspaceId) return null;
    const afterNow = this.now();
    if (pre.expires <= afterNow) { await this.revokePreMembershipRecord(preKey, afterNow); return null; }

    const newId = opaque(), newCsrf = opaque();
    const ua = typeof headers['user-agent'] === 'string' ? headers['user-agent'] : undefined;
    if (this.store) {
      await this.store.saveSession({ idDigest: digestOpaque(newId), workspaceId, accessToken: pre.token, csrfToken: newCsrf, expiresAt: pre.expires, userId: decision.context.userId, ...(ua ? { userAgent: ua } : {}) }, afterNow, MAX_ACTIVE_SESSIONS);
    } else {
      if (this.sessions.size >= MAX_ACTIVE_SESSIONS) throw new BrowserSessionError('LOGIN_BUSY', 429);
      this.sessions.set(digestOpaque(newId), { token: pre.token, csrf: newCsrf, expires: pre.expires, workspace: workspaceId });
    }
    await this.revokePreMembershipRecord(preKey, afterNow);
    return { cookies: [this.cookie(this.sessionCookieName, newId, Math.max(1, Math.floor((pre.expires - afterNow) / 1000)))] };
  }

  async switchWorkspaceSession(
    headers: BrowserHeaders,
    workspaceId: string,
  ): Promise<{ readonly cookies: readonly string[]; readonly workspaceId: string; readonly role: string; readonly csrfToken: string; readonly expiresAt: string } | null> {
    if (!this.enabled || !this.authenticator) return null;
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(workspaceId)) throw new BrowserSessionError('WORKSPACE_INVALID', 400);
    const id = cookieValue(headers, this.sessionCookieName);
    if (!id) return null;
    const oldDigest = digestOpaque(id);
    const nowMs = this.now();
    const existing = this.store ? await this.store.getSession(oldDigest, nowMs) : undefined;
    const memExisting = !this.store ? this.lookup(id) : undefined;
    const token = existing?.accessToken ?? memExisting?.token;
    const expires = existing?.expiresAt ?? memExisting?.expires ?? 0;
    if (!token || expires <= nowMs) return null;

    const decision = await this.authenticator.authenticate({ authorization: `Bearer ${token}`, 'x-workspace-id': workspaceId });
    if (decision.kind !== 'authenticated' || decision.context.workspaceId !== workspaceId) {
      throw new BrowserSessionError('WORKSPACE_MEMBERSHIP_REQUIRED', 403);
    }
    const newId = opaque(), newCsrf = opaque();
    const ua = typeof headers['user-agent'] === 'string' ? headers['user-agent'] : undefined;
    if (this.store) {
      await this.store.saveSession({ idDigest: digestOpaque(newId), workspaceId, accessToken: token, csrfToken: newCsrf, expiresAt: expires, userId: decision.context.userId, ...(ua ? { userAgent: ua } : {}) }, nowMs, MAX_ACTIVE_SESSIONS);
      await this.store.revokeSession(oldDigest, nowMs);
    } else {
      this.sessions.set(digestOpaque(newId), { token, csrf: newCsrf, expires, workspace: workspaceId });
      this.sessions.delete(oldDigest);
    }
    return {
      cookies: [this.cookie(this.sessionCookieName, newId, Math.max(1, Math.floor((expires - nowMs) / 1000)))],
      workspaceId,
      role: decision.context.role,
      csrfToken: newCsrf,
      expiresAt: new Date(expires).toISOString(),
    };
  }

  async listUserSessions(headers: BrowserHeaders, workspaceId: string, userId: string) {
    if (!this.store?.listSessionsForUser) return [];
    const id = cookieValue(headers, this.sessionCookieName);
    return this.store.listSessionsForUser(workspaceId, userId, this.now(), id ? digestOpaque(id) : undefined);
  }

  async revokeUserSession(workspaceId: string, userId: string, sessionDigest: string): Promise<boolean> {
    if (!this.store?.revokeSessionForUser) return false;
    return this.store.revokeSessionForUser(workspaceId, userId, sessionDigest, this.now());
  }

  private async savePreMembershipRecord(id: string, pre: PreMembershipSession, nowMs: number): Promise<void> {
    if (this.store?.savePreMembershipSession) {
      await this.store.savePreMembershipSession({
        idDigest: digestOpaque(id), issuer: pre.identity.issuer, subject: pre.identity.subject,
        ...(pre.identity.email ? { email: pre.identity.email } : {}),
        emailVerified: Boolean(pre.identity.emailVerified), accessToken: pre.token, csrfToken: pre.csrf,
        ...(pre.inviteTokenHash ? { inviteTokenHash: pre.inviteTokenHash } : {}),
        expiresAt: pre.expires,
      }, nowMs, MAX_ACTIVE_SESSIONS);
    } else {
      this.preMembership.set(id, pre);
    }
  }

  private async getPreMembershipRecord(id: string, nowMs: number): Promise<PreMembershipSession | undefined> {
    if (this.store?.getPreMembershipSession) {
      const rec = await this.store.getPreMembershipSession(digestOpaque(id), nowMs);
      if (!rec) return undefined;
      return {
        token: rec.accessToken, csrf: rec.csrfToken, expires: rec.expiresAt,
        identity: { issuer: rec.issuer, subject: rec.subject, ...(rec.email ? { email: rec.email } : {}), ...(rec.emailVerified !== undefined ? { emailVerified: rec.emailVerified } : {}) },
        ...(rec.inviteTokenHash ? { inviteTokenHash: rec.inviteTokenHash } : {}),
      };
    }
    return this.preMembership.lookup(id, nowMs);
  }

  private async revokePreMembershipRecord(idDigest: string, nowMs: number): Promise<void> {
    this.preMembership.deleteByDigest(idDigest);
    if (this.store?.revokePreMembershipSession) {
      await this.store.revokePreMembershipSession(idDigest, nowMs);
    }
  }

  logout(headers: BrowserHeaders): string {
    if (this.store) throw new BrowserSessionError('DURABLE_STORE_REQUIRES_ASYNC', 503);
    const id = cookieValue(headers, this.sessionCookieName);
    if (id) { const d = digestOpaque(id); this.sessions.delete(d); this.preMembership.deleteByDigest(d); }
    return this.cookie(this.sessionCookieName, '', 0);
  }

  async logoutAsync(headers: BrowserHeaders): Promise<string> {
    if (!this.store) return this.logout(headers);
    const id = cookieValue(headers, this.sessionCookieName);
    if (id) { const d = digestOpaque(id); await this.store.revokeSession(d, this.now()); await this.revokePreMembershipRecord(d, this.now()); }
    return this.cookie(this.sessionCookieName, '', 0);
  }

  async logoutSso(headers: BrowserHeaders): Promise<BrowserRedirectResult> {
    const id = cookieValue(headers, this.sessionCookieName);
    if (!id && hasNamedCookie(headers, this.sessionCookieName)) throw new BrowserSessionError('SESSION_COOKIE_INVALID', 400);
    if (this.config) {
      if (headers.origin !== this.config.origin) throw new BrowserSessionError('CSRF_REQUIRED', 403);
      if (id) {
        const csrf = this.store
          ? (await this.store.getSession(digestOpaque(id), this.now()))?.csrfToken ?? (await this.getPreMembershipRecord(id, this.now()))?.csrf
          : this.lookup(id)?.csrf ?? this.preMembership.lookup(id, this.now())?.csrf;
        if (csrf && (typeof headers['x-csrf-token'] !== 'string' || !equalOpaque(csrf, headers['x-csrf-token']))) {
          throw new BrowserSessionError('CSRF_REQUIRED', 403);
        }
      }
    }
    const cookies = [await this.logoutAsync(headers), this.cookie(this.loginCookieName, '', 0)];
    const postLogoutRedirectUri = this.config ? `${this.config.origin}/v1/app/` : '/v1/app/';
    if (this.config?.endSessionEndpoint) {
      const target = new URL(this.config.endSessionEndpoint);
      target.search = new URLSearchParams({ client_id: this.config.clientId, post_logout_redirect_uri: postLogoutRedirectUri }).toString();
      return { location: target.href, cookies, ssoEndSessionSupported: true };
    }
    return { location: postLogoutRedirectUri, cookies, ssoEndSessionSupported: false };
  }

  private async consumeLoginTransaction(state: string, key: string, nowMs: number): Promise<LoginTransaction | undefined> {
    if (this.store) {
      const stored = state ? await this.store.consumeTransaction(key, nowMs) : undefined;
      return stored ? {
        binding: stored.bindingDigest, verifier: stored.verifier, nonce: stored.nonce, expires: stored.expiresAt,
        ...(stored.workspaceId ? { workspace: stored.workspaceId } : {}), ...(stored.returnTo ? { returnTo: stored.returnTo } : {}),
        ...(stored.inviteTokenHash ? { inviteTokenHash: stored.inviteTokenHash } : {}),
      } : undefined;
    }
    this.prune();
    const tx = this.transactions.get(key);
    this.transactions.delete(key);
    return tx;
  }

  private redirectWithSession(config: BrowserSessionConfig, destination: string, id: string, expires: number, nowMs: number): BrowserLoginStart {
    return {
      location: `${config.origin}${destination}`,
      cookies: [this.cookie(this.loginCookieName, '', 0), this.cookie(this.sessionCookieName, id, Math.max(1, Math.floor((expires - nowMs) / 1000)))],
    };
  }

  private async retirePrevious(previousId: string | undefined, nowMs: number): Promise<void> {
    if (!previousId) return;
    const digest = digestOpaque(previousId);
    await this.revokePreMembershipRecord(digest, nowMs);
    if (this.store) await this.store.revokeSession(digest, nowMs);
    else this.sessions.delete(digest);
  }

  private prepareLoginStart(workspace?: string, returnTo?: string) {
    if (workspace !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(workspace)) throw new BrowserSessionError('WORKSPACE_INVALID');
    const safeReturnTo = sanitizeReturnTo(returnTo);
    const state = opaque(), binding = opaque(), verifier = opaque(), nonce = opaque(), nowMs = this.now();
    return { state, binding, verifier, nonce, stateDigest: digestOpaque(state), bindingDigest: digestOpaque(binding), safeReturnTo, nowMs, expires: nowMs + 5 * 60_000 };
  }

  private applyPreparedSession(headers: BrowserHeaders, method: string, session: Session): BrowserSessionPreparation {
    if (headers.authorization !== undefined || headers['x-demo-workspace'] !== undefined ||
        (headers['x-workspace-id'] !== undefined && headers['x-workspace-id'] !== session.workspace)) {
      return { kind: 'rejected', status: 400, code: 'AMBIGUOUS_AUTHENTICATION' };
    }
    if (!checkBrowserMutationCsrf(headers, method, this.config!.origin, session.csrf)) {
      return { kind: 'rejected', status: 403, code: 'CSRF_REQUIRED' };
    }
    headers.authorization = `Bearer ${session.token}`;
    headers['x-workspace-id'] = session.workspace;
    return { kind: 'session' };
  }

  private applyPreparedPreMembership(headers: BrowserHeaders, method: string, pre: PreMembershipSession): BrowserSessionPreparation {
    if (headers.authorization !== undefined || headers['x-demo-workspace'] !== undefined || headers['x-workspace-id'] !== undefined) {
      return { kind: 'rejected', status: 400, code: 'AMBIGUOUS_AUTHENTICATION' };
    }
    if (!checkBrowserMutationCsrf(headers, method, this.config!.origin, pre.csrf)) {
      return { kind: 'rejected', status: 403, code: 'CSRF_REQUIRED' };
    }
    return { kind: 'pre_membership' };
  }

  private buildView(session: Session | undefined, pre: PreMembershipSession | undefined, context: AuthContext | null): BrowserSessionView {
    if (session && context && context.workspaceId === session.workspace) {
      return { authenticated: true, hasMembership: true, pendingInvitationEligible: false, loginAvailable: this.enabled, ssoLogoutAvailable: this.ssoLogoutAvailable, context: { ...context }, csrfToken: session.csrf, expiresAt: new Date(session.expires).toISOString() };
    }
    if (pre && !context) {
      return { authenticated: true, hasMembership: false, canCreateEnterprise: true, pendingInvitationEligible: true, invitationReady: Boolean(pre.inviteTokenHash), preMembershipIdentity: { ...pre.identity }, loginAvailable: this.enabled, ssoLogoutAvailable: this.ssoLogoutAvailable, csrfToken: pre.csrf, expiresAt: new Date(pre.expires).toISOString() };
    }
    return { authenticated: false, hasMembership: false, pendingInvitationEligible: false, loginAvailable: this.enabled, ssoLogoutAvailable: this.ssoLogoutAvailable, devTokensAllowed: developmentTokensAllowed() };
  }

  private buildLoginStart(config: BrowserSessionConfig, state: string, binding: string, verifier: string, nonce: string, invitation: boolean, switchAccount: boolean): BrowserLoginStart {
    const target = new URL(config.authorizationEndpoint);
    target.search = new URLSearchParams({
      response_type: 'code', client_id: config.clientId, redirect_uri: config.redirectUri, scope: invitation ? 'openid email' : 'openid',
      state, nonce, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      ...(switchAccount ? { prompt: 'login' } : {}),
    }).toString();
    return { location: target.href, cookies: [this.cookie(this.loginCookieName, binding, 300)] };
  }

  private lookup(id: string) {
    const key = digestOpaque(id), session = this.sessions.get(key);
    if (session && session.expires <= this.now()) { this.sessions.delete(key); return undefined; }
    return session;
  }
  private prune() {
    const nowMs = this.now();
    for (const [key, value] of this.transactions) if (value.expires <= nowMs) this.transactions.delete(key);
    for (const [key, value] of this.sessions) if (value.expires <= nowMs) this.sessions.delete(key);
    this.preMembership.prune(nowMs);
  }
  private requireConfig(): BrowserSessionConfig {
    if (!this.enabled || !this.config) throw new BrowserSessionError('LOGIN_NOT_CONFIGURED', 503);
    return this.config;
  }
  private cookie(name: string, value: string, maxAge: number) {
    return `${name}=${value}; Path=/v1; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${this.config?.secure ? '; Secure' : ''}`;
  }
}
