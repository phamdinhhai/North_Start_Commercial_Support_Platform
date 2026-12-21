import { Global, Inject, Logger, Module, type NestModule } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyAdapter } from '@nestjs/platform-fastify';
import { MEMBERSHIP_ADMIN_CONFIG, MEMBERSHIP_STORE, VERIFIED_CONTEXT_LOOKUP, type MembershipAdminConfig, type MembershipStore } from '../../ports/auth';
import {
  VERIFIED_IDENTITY_RESOLVER,
  WORKSPACE_INVITATION_STORE,
  type VerifiedIdentityResolver,
  type WorkspaceInvitationStorePort,
} from '../../ports/workspace-invitation';
import { InMemoryMembershipStore } from '../membership/in-memory-membership.store';
import { InMemoryWorkspaceInvitationStore } from '../membership/in-memory-workspace-invitation.store';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { PgWorkspaceInvitationStore } from '../membership/pg-workspace-invitation.store';
import { PostgresService, resolvePilotStoreMode } from '../postgres/postgres.service';
import { httpJwksFetcher, JwksKeyStore } from './jwks-key-store';
import { OidcAuthenticator, type OidcDecision } from './oidc-authenticator';
import { loadOidcConfig, resolveAuthMode } from './oidc-config';
import { OidcTokenVerifier } from './oidc-token-verifier';
import { VerifiedContextRegistry } from './verified-context-registry';
import {
  BROWSER_SESSION,
  BROWSER_SESSION_IDENTITY_RESOLVER,
  type BrowserSessionIdentityResolver,
  type BrowserSessionPort,
  type BrowserSessionStore,
} from '../../ports/browser-session';
import { BrowserSessionService } from './browser-session.service';
import { loadBrowserSessionConfig } from './browser-session-config';
import {
  InMemoryBrowserSessionIdentityResolver,
  PgBrowserSessionIdentityResolver,
} from './pg-browser-session-identity.resolver';
import { PgBrowserSessionStore, resolveBrowserSessionEncryptionKey } from './pg-browser-session.store';

/**
 * OIDC wiring (AUTH_MODE=oidc; default legacy = no behaviour change).
 * Bootstrap fails closed on any OIDC misconfiguration. In OIDC mode an `onRequest` hook
 * verifies the bearer token, resolves (iss, sub) → internal platform user and reads server-side
 * membership, then attaches the resulting context to the request; `AuthService.resolve` reads it
 * synchronously. // ADR-006 — identity/membership only; capabilities live in the policies.
 */
export const OIDC_AUTHENTICATOR = Symbol('OIDC_AUTHENTICATOR');

/**
 * ADR-006 admin membership API config: enabled only in OIDC mode (an internal principal exists to
 * attribute changes to); admins may pre-grant identities of the configured issuer only.
 */
export function membershipAdminConfig(env: NodeJS.ProcessEnv = process.env): MembershipAdminConfig | null {
  if (resolveAuthMode(env) !== 'oidc') return null;
  return Object.freeze({ issuers: Object.freeze([loadOidcConfig(env).issuer]) });
}

export function createOidcAuthenticator(store: MembershipStore, env: NodeJS.ProcessEnv = process.env): OidcAuthenticator | null {
  if (resolveAuthMode(env) !== 'oidc') return null;
  const config = loadOidcConfig(env);
  const keys = new JwksKeyStore(httpJwksFetcher(config.jwksUri), {
    cacheMaxAgeMs: config.jwksCacheMaxAgeMs,
    maxStaleAgeMs: config.jwksMaxStaleAgeMs,
    refetchCooldownMs: config.jwksRefetchCooldownMs,
  });
  return new OidcAuthenticator(new OidcTokenVerifier(config, keys), store);
}

/** Maps a decision to an early HTTP reply; `null` = continue (controllers still enforce 401). */
export function earlyReply(decision: OidcDecision): { status: number; body: Record<string, unknown> } | null {
  if (decision.kind === 'forbidden') {
    return { status: 403, body: { statusCode: 403, code: 'WORKSPACE_MEMBERSHIP_REQUIRED', message: 'forbidden' } };
  }
  if (decision.kind === 'invalid_request') {
    return { status: 400, body: { statusCode: 400, code: 'INPUT_INVALID', message: 'x-workspace-id is invalid' } };
  }
  return null;
}

@Global()
@Module({
  providers: [
    VerifiedContextRegistry,
    { provide: VERIFIED_CONTEXT_LOOKUP, useExisting: VerifiedContextRegistry },
    {
      provide: MEMBERSHIP_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): MembershipStore => {
        // Legacy mode never consults memberships; avoid touching store selection at all.
        if (resolveAuthMode() !== 'oidc') return new InMemoryMembershipStore();
        return resolvePilotStoreMode() === 'postgres' ? new PgMembershipStore(db) : new InMemoryMembershipStore();
      },
    },
    { provide: MEMBERSHIP_ADMIN_CONFIG, useFactory: () => membershipAdminConfig() },
    {
      provide: WORKSPACE_INVITATION_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): WorkspaceInvitationStorePort => {
        if (resolveAuthMode() !== 'oidc') return new InMemoryWorkspaceInvitationStore();
        return resolvePilotStoreMode() === 'postgres'
          ? new PgWorkspaceInvitationStore(db)
          : new InMemoryWorkspaceInvitationStore();
      },
    },
    {
      provide: OIDC_AUTHENTICATOR,
      inject: [MEMBERSHIP_STORE],
      useFactory: (store: MembershipStore) => createOidcAuthenticator(store),
    },
    {
      provide: VERIFIED_IDENTITY_RESOLVER,
      inject: [OIDC_AUTHENTICATOR],
      useFactory: (auth: OidcAuthenticator | null): VerifiedIdentityResolver | null => auth,
    },
    {
      provide: BROWSER_SESSION_IDENTITY_RESOLVER,
      inject: [PostgresService, MEMBERSHIP_STORE],
      useFactory: (db: PostgresService, memberships: MembershipStore): BrowserSessionIdentityResolver | null => {
        if (resolveAuthMode() !== 'oidc') return null;
        return resolvePilotStoreMode() === 'postgres'
          ? new PgBrowserSessionIdentityResolver(db)
          : new InMemoryBrowserSessionIdentityResolver(memberships);
      },
    },
    {
      provide: BROWSER_SESSION,
      inject: [OIDC_AUTHENTICATOR, PostgresService, BROWSER_SESSION_IDENTITY_RESOLVER],
      useFactory: (
        auth: OidcAuthenticator | null,
        db: PostgresService,
        identityResolver: BrowserSessionIdentityResolver | null,
      ) => {
        const config = loadBrowserSessionConfig();
        let store: BrowserSessionStore | null = null;
        if (config && auth && resolvePilotStoreMode() === 'postgres') {
          const key = resolveBrowserSessionEncryptionKey();
          if (key) store = new PgBrowserSessionStore(db, key);
        }
        return new BrowserSessionService(config, auth, undefined, Date.now, store, identityResolver);
      },
    },
  ],
  exports: [
    VERIFIED_CONTEXT_LOOKUP,
    MEMBERSHIP_STORE,
    MEMBERSHIP_ADMIN_CONFIG,
    WORKSPACE_INVITATION_STORE,
    VERIFIED_IDENTITY_RESOLVER,
    BROWSER_SESSION_IDENTITY_RESOLVER,
    BROWSER_SESSION,
  ],
})
export class OidcAuthModule implements NestModule {
  private readonly logger = new Logger(OidcAuthModule.name);

  constructor(
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost<FastifyAdapter>,
    @Inject(OIDC_AUTHENTICATOR) private readonly authenticator: OidcAuthenticator | null,
    @Inject(VerifiedContextRegistry) private readonly registry: VerifiedContextRegistry,
    @Inject(BROWSER_SESSION) private readonly sessions: BrowserSessionPort,
  ) {}

  configure(): void {
    const authenticator = this.authenticator;
    if (!authenticator) return; // legacy mode: no hook, no behaviour change
    this.adapterHost.httpAdapter.getInstance().addHook('onRequest', async (request, reply) => {
      // Only the React app shell and its static asset directory are exempt from expired-session rejection.
      const pathOnly = request.url.split('?')[0];
      const appShellRoute = request.method === 'GET' &&
        (pathOnly === '/v1/app' || pathOnly === '/v1/app/' || pathOnly === '/v1/app/index.html' ||
          /^\/v1\/app\/assets\/[A-Za-z0-9._-]+$/.test(pathOnly));
      const invitationLoginRoute = request.method === 'POST' && ['/v1/auth/invitation-login', '/auth/invitation-login'].includes(pathOnly);
      const loginRoute = appShellRoute || invitationLoginRoute || ['/v1/auth/login', '/v1/auth/callback', '/auth/login', '/auth/callback', '/v1/operator', '/operator']
        .includes(pathOnly);
      const prepared = loginRoute
        ? { kind: 'none' as const }
        : this.sessions.prepareAsync
          ? await this.sessions.prepareAsync(request.raw.headers, request.method)
          : this.sessions.prepare(request.raw.headers, request.method);
      const sessionRead = request.method === 'GET' && ['/v1/auth/session', '/auth/session'].includes(pathOnly);
      if (prepared.kind === 'rejected') {
        if (sessionRead) return reply.header('Cache-Control', 'no-store').send({ authenticated: false, hasMembership: false, pendingInvitationEligible: false, loginAvailable: this.sessions.enabled });
        return reply.code(prepared.status).send({ code: prepared.code, message: 'Session request refused.' });
      }
      const logoutRoute = request.method === 'POST' &&
        ['/v1/auth/logout', '/auth/logout', '/v1/auth/logout-sso', '/auth/logout-sso'].includes(pathOnly);
      const inviteAcceptRoute = request.method === 'POST' &&
        ['/v1/workspace/invitations/accept', '/workspace/invitations/accept'].includes(pathOnly);
      const enterpriseBootstrapRoute = (request.method === 'POST' || request.method === 'GET') &&
        ['/v1/auth/workspaces', '/auth/workspaces'].includes(pathOnly);
      // Pre-membership browser sessions may ONLY inspect /auth/session, /auth/workspaces, log out,
      // accept an invitation, or create their one-time first enterprise.
      // Every workspace/business route MUST fail closed with 403 WORKSPACE_MEMBERSHIP_REQUIRED.
      if (prepared.kind === 'pre_membership') {
        if (sessionRead || logoutRoute || inviteAcceptRoute || enterpriseBootstrapRoute) return;
        return reply.code(403).send({
          statusCode: 403,
          code: 'WORKSPACE_MEMBERSHIP_REQUIRED',
          message: 'Workspace membership is required.',
        });
      }
      // A revoked membership must not prevent destruction of a valid CSRF-protected browser session.
      if (prepared.kind === 'session' && logoutRoute) return;
      let decision: OidcDecision;
      try {
        decision = await authenticator.authenticate(request.raw.headers);
      } catch (error) {
        // Store/IdP failure: no context → protected routes answer 401. Never log the token.
        this.logger.warn(`OIDC authentication error: ${error instanceof Error ? error.name : 'unknown'}`);
        return;
      }
      if (decision.kind === 'authenticated') {
        this.registry.attach(request.raw.headers, decision.context);
        return;
      }
      if (decision.kind === 'unauthenticated') this.logger.debug(`OIDC rejected: ${decision.reason}`);
      // Invitation acceptance authenticates directly via verified OIDC identity without requiring
      // prior membership in the target workspace (GR02-F05).
      if (inviteAcceptRoute) return;
      const early = earlyReply(decision);
      if (early) return reply.code(early.status).send(early.body);
    });
  }
}
