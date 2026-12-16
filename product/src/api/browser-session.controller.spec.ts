import { HttpException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserSessionController } from './browser-session.controller';
import { BrowserSessionError, type BrowserSessionPort } from '../ports/browser-session';
import type { AuthContextResolver } from '../ports/auth';

function createReplySpy() {
  const headers: Record<string, string | readonly string[]> = {};
  let statusCode = 200;
  let body: unknown;
  const reply = {
    header(name: string, value: string | readonly string[]) {
      headers[name.toLowerCase()] = value;
      return reply;
    },
    code(status: number) {
      statusCode = status;
      return reply;
    },
    send(payload?: unknown) {
      body = payload;
      return { statusCode, headers, body };
    },
  };
  return { reply, getResult: () => ({ statusCode, headers, body }) };
}

function createAuthResolver(): AuthContextResolver {
  return {
    resolve: () => null,
  };
}

describe('BrowserSessionController — §3.1 runtime identity & §11 RP-initiated SSO logout', () => {
  it('renders only escaped authorized choices after a verified callback, with private response headers', async () => {
    const sessions: BrowserSessionPort = {
      enabled: true, begin: vi.fn(), prepare: vi.fn(), logout: vi.fn(), view: vi.fn(),
      complete: vi.fn().mockResolvedValue({
        location: '/v1/app/', cookies: ['north_login='],
        workspaceChoices: [{ label: '<Test & Sales>', loginPath: '/v1/auth/login?workspace=ws-a&returnTo=%2Fv1%2Fapp%2F' }],
      }),
    };
    const controller = new BrowserSessionController(sessions, createAuthResolver());
    const spy = createReplySpy();
    await controller.callback({ code: 'fixture-code', state: 'fixture-state' }, {}, spy.reply);
    const { statusCode, headers, body } = spy.getResult();
    expect(statusCode).toBe(200);
    expect(headers).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
    expect(body).toContain('&lt;Test &amp; Sales&gt;');
    expect(body).toContain('workspace=ws-a&amp;returnTo=');
    expect(body).not.toContain('fixture-code');
  });

  const envKeys = [
    'DEPLOYMENT_MODE',
    'AUTH_MODE',
    'OIDC_ISSUER',
    'OIDC_FIXTURE_IDP',
    'PROVIDER_EXECUTION_MODE',
    'PILOT_STORE_MODE',
  ] as const;
  const savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));

  afterEach(() => {
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  it('projects scoped Pancake Inbox availability without enabling the operational source flag', async () => {
    process.env.DEPLOYMENT_MODE = 'local';
    process.env.AUTH_MODE = 'oidc';
    process.env.PROVIDER_EXECUTION_MODE = 'disabled';
    delete process.env.OIDC_FIXTURE_IDP;
    const context = { workspaceId: 'ws-pilot', userId: 'user-pilot', role: 'sales' as const, isDemo: false };
    const sessionContext = vi.fn(() => context);
    const sessions: BrowserSessionPort = {
      enabled: true, begin: vi.fn(), complete: vi.fn(), prepare: vi.fn(), logout: vi.fn(),
      view: vi.fn(() => ({ authenticated: true, loginAvailable: true, context: sessionContext() })),
    };
    const source = { hasScopedPancakeInbox: vi.fn().mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('storage unavailable')) };
    const controller = new BrowserSessionController(sessions, { resolve: () => context }, false, false, undefined, undefined, false, undefined, source);
    const spy = createReplySpy();
    await controller.session({}, spy.reply);
    expect(spy.getResult().body).toMatchObject({ sourceIntegration: false, scopedPancakeInbox: true });
    expect(source.hasScopedPancakeInbox).toHaveBeenCalledWith(context);

    await controller.session({}, spy.reply);
    expect(spy.getResult().body).toMatchObject({ sourceIntegration: false, scopedPancakeInbox: false });
    sessionContext.mockReturnValueOnce({ ...context, workspaceId: 'foreign' });
    await controller.session({}, spy.reply);
    expect(spy.getResult().body).toMatchObject({ sourceIntegration: false, scopedPancakeInbox: false });
    expect(source.hasScopedPancakeInbox).toHaveBeenCalledTimes(2);
  });

  it('keeps POST /v1/auth/logout backward compatible (204 + X-OIDC-End-Session-Supported header)', async () => {
    const sessions: BrowserSessionPort = {
      enabled: true,
      ssoLogoutAvailable: true,
      begin: vi.fn(),
      complete: vi.fn(),
      prepare: vi.fn(),
      view: vi.fn(),
      logout: vi.fn(() => 'north_session=; Path=/v1; HttpOnly; SameSite=Lax; Max-Age=0'),
      logoutAsync: vi.fn(async () => 'north_session=; Path=/v1; HttpOnly; SameSite=Lax; Max-Age=0'),
    };
    const controller = new BrowserSessionController(sessions, createAuthResolver());
    const { reply, getResult } = createReplySpy();

    await controller.logout({ cookie: 'north_session=abc' }, reply);
    const res = getResult();
    expect(res.statusCode).toBe(204);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-oidc-end-session-supported']).toBe('true');
    expect(res.headers['set-cookie']).toBe('north_session=; Path=/v1; HttpOnly; SameSite=Lax; Max-Age=0');
  });

  it('returns 200 { loggedOut: true, ssoRedirectUrl } on POST /v1/auth/logout-sso when endSessionEndpoint is configured', async () => {
    const ssoUrl = 'http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/logout?client_id=north-start-web&post_logout_redirect_uri=http%3A%2F%2F127.0.0.1%3A3000%2Fv1%2Fapp%2F';
    const cookies = [
      'north_session=; Path=/v1; HttpOnly; SameSite=Lax; Max-Age=0',
      'north_login=; Path=/v1; HttpOnly; SameSite=Lax; Max-Age=0',
    ];
    const sessions: BrowserSessionPort = {
      enabled: true,
      ssoLogoutAvailable: true,
      begin: vi.fn(),
      complete: vi.fn(),
      prepare: vi.fn(),
      view: vi.fn(),
      logout: vi.fn(),
      logoutSso: vi.fn(async () => ({
        location: ssoUrl,
        cookies,
        ssoEndSessionSupported: true,
      })),
    };
    const controller = new BrowserSessionController(sessions, createAuthResolver());
    const { reply, getResult } = createReplySpy();

    await controller.logoutSso(
      { cookie: 'north_session=abc', origin: 'http://127.0.0.1:3000', 'x-csrf-token': 'valid-csrf' },
      reply,
    );
    const res = getResult();
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-oidc-end-session-supported']).toBe('true');
    expect(res.headers['set-cookie']).toEqual(cookies);
    expect(res.body).toEqual({
      loggedOut: true,
      ssoRedirectUrl: ssoUrl,
      redirectUrl: ssoUrl,
    });
  });

  it('returns ssoRedirectUrl: null on POST /v1/auth/logout-sso when IdP end_session is unsupported and enforces CSRF errors', async () => {
    const sessions: BrowserSessionPort = {
      enabled: true,
      ssoLogoutAvailable: false,
      begin: vi.fn(),
      complete: vi.fn(),
      prepare: vi.fn(),
      view: vi.fn(),
      logout: vi.fn(),
      logoutSso: vi.fn()
        .mockResolvedValueOnce({
          location: 'http://127.0.0.1:3000/v1/app/',
          cookies: ['north_session=; Path=/v1; HttpOnly; SameSite=Lax; Max-Age=0'],
          ssoEndSessionSupported: false,
        })
        .mockRejectedValueOnce(new BrowserSessionError('CSRF_REQUIRED', 403)),
    };
    const controller = new BrowserSessionController(sessions, createAuthResolver());
    const { reply, getResult } = createReplySpy();

    await controller.logoutSso({ origin: 'http://127.0.0.1:3000' }, reply);
    expect(getResult().statusCode).toBe(200);
    expect(getResult().headers['x-oidc-end-session-supported']).toBe('false');
    expect(getResult().body).toEqual({
      loggedOut: true,
      ssoRedirectUrl: null,
      redirectUrl: 'http://127.0.0.1:3000/v1/app/',
    });

    await expect(controller.logoutSso({}, reply)).rejects.toSatisfy((error: unknown) => (
      error instanceof HttpException
      && error.getStatus() === 403
      && (error.getResponse() as { code: string }).code === 'CSRF_REQUIRED'
    ));
  });

  it('reports reconciled oidc-local-idp metadata on GET /v1/auth/session and fails closed on fixture+live', async () => {
    process.env.DEPLOYMENT_MODE = 'local';
    process.env.AUTH_MODE = 'oidc';
    process.env.OIDC_ISSUER = 'http://127.0.0.1:8081/realms/north-start';
    process.env.PROVIDER_EXECUTION_MODE = 'live';
    delete process.env.OIDC_FIXTURE_IDP;

    const sessions: BrowserSessionPort = {
      enabled: true,
      ssoLogoutAvailable: true,
      begin: vi.fn(),
      complete: vi.fn(),
      prepare: vi.fn(),
      view: vi.fn(() => ({ authenticated: false, loginAvailable: true, ssoLogoutAvailable: true })),
      logout: vi.fn(),
    };
    const controller = new BrowserSessionController(sessions, createAuthResolver());
    const { reply, getResult } = createReplySpy();

    await controller.session({}, reply);
    const res = getResult();
    expect(res.statusCode).toBe(200);
    expect((res.body as { runtime: Record<string, unknown> }).runtime).toMatchObject({
      deploymentMode: 'development',
      authMode: 'oidc-local-idp',
      transportSecurity: 'loopback-http-local-only',
      fixtureIdentityAllowed: false,
      providerExecutionMode: 'live',
      dataClassification: 'real',
    });

    process.env.OIDC_FIXTURE_IDP = 'true';
    await expect(controller.session({}, reply)).rejects.toSatisfy((error: unknown) => (
      error instanceof HttpException
      && error.getStatus() === 503
      && (error.getResponse() as { code: string }).code === 'FIXTURE_IDENTITY_LIVE_FORBIDDEN'
    ));
  });

  it('aligns sourceIntegration session flag with authoritative liveSourceMode / SOURCE_OPERATIONAL_MODE', async () => {
    const sessions: BrowserSessionPort = {
      enabled: true,
      ssoLogoutAvailable: true,
      begin: vi.fn(),
      complete: vi.fn(),
      prepare: vi.fn(),
      view: vi.fn(() => ({ authenticated: false, loginAvailable: true, ssoLogoutAvailable: true })),
      logout: vi.fn(),
    };

    // Live provider mode WITHOUT postgres store -> sourceIntegration must be false
    process.env.DEPLOYMENT_MODE = 'local';
    process.env.AUTH_MODE = 'oidc';
    process.env.OIDC_ISSUER = 'http://127.0.0.1:8081/realms/north-start';
    process.env.PROVIDER_EXECUTION_MODE = 'live';
    process.env.PILOT_STORE_MODE = 'memory';
    delete process.env.OIDC_FIXTURE_IDP;

    const noPgController = new BrowserSessionController(sessions, createAuthResolver(), false, false);
    const spy1 = createReplySpy();
    await noPgController.session({}, spy1.reply);
    expect((spy1.getResult().body as { sourceIntegration: boolean }).sourceIntegration).toBe(false);

    // Live provider mode WITH OIDC + postgres -> sourceIntegration is true
    process.env.PILOT_STORE_MODE = 'postgres';
    const livePgController = new BrowserSessionController(sessions, createAuthResolver(), false, false);
    const spy2 = createReplySpy();
    await livePgController.session({}, spy2.reply);
    expect((spy2.getResult().body as { sourceIntegration: boolean }).sourceIntegration).toBe(true);

    // Explicitly injected SOURCE_OPERATIONAL_MODE takes precedence
    const explicitFalseController = new BrowserSessionController(sessions, createAuthResolver(), false, false, undefined, undefined, false);
    const spy3 = createReplySpy();
    await explicitFalseController.session({}, spy3.reply);
    expect((spy3.getResult().body as { sourceIntegration: boolean }).sourceIntegration).toBe(false);
  });

  it('§44: populates optional displayName and workspaceName on /v1/auth/session context without exposing emails or tokens', async () => {
    process.env.DEPLOYMENT_MODE = 'local';
    process.env.AUTH_MODE = 'oidc';
    process.env.OIDC_ISSUER = 'http://127.0.0.1:8081/realms/north-start';
    process.env.PROVIDER_EXECUTION_MODE = 'disabled';
    delete process.env.OIDC_FIXTURE_IDP;

    const ctx = { workspaceId: 'ws-pilot', userId: '11111111-1111-4111-8111-111111111111', role: 'sales' as const, isDemo: false };
    const auth: AuthContextResolver = { resolve: () => ctx };
    const sessions: BrowserSessionPort = {
      enabled: true,
      ssoLogoutAvailable: true,
      begin: vi.fn(),
      complete: vi.fn(),
      prepare: vi.fn(),
      view: vi.fn(() => ({ authenticated: true, hasMembership: true, loginAvailable: true, context: ctx, csrfToken: 'csrf-1' })),
      logout: vi.fn(),
    };
    const resolver = {
      resolve: vi.fn(async () => ({ displayName: 'Minh Nguyen', workspaceName: 'North Start Academy' })),
    };
    const controller = new BrowserSessionController(sessions, auth, false, false, undefined, undefined, false, resolver);
    const spy = createReplySpy();
    await controller.session({}, spy.reply);
    expect((spy.getResult().body as { context: Record<string, unknown> }).context).toEqual({
      workspaceId: 'ws-pilot',
      userId: '11111111-1111-4111-8111-111111111111',
      role: 'sales',
      isDemo: false,
      displayName: 'Minh Nguyen',
      workspaceName: 'North Start Academy',
    });

    // Emails and JWT/Bearer-shaped strings are stripped at the boundary
    const leakySessions: BrowserSessionPort = {
      ...sessions,
      viewAsync: vi.fn(async () => ({
        authenticated: true,
        hasMembership: true,
        loginAvailable: true,
        context: { ...ctx, displayName: 'minh@northstart.vn', workspaceName: 'eyJhbGciOiJSUzI1NiJ9.payload.sig' },
      })),
    };
    const safeController = new BrowserSessionController(leakySessions, auth, false, false, undefined, undefined, false);
    const safeSpy = createReplySpy();
    await safeController.session({}, safeSpy.reply);
    expect((safeSpy.getResult().body as { context: Record<string, unknown> }).context).toEqual(ctx);
  });
});
