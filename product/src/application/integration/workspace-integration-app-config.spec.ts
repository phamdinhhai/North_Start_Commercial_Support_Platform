import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceIntegrationAppConfigController } from '../../api/workspace-integration-app-config.controller';
import type { AuthContext } from '../../ports/auth';
import {
  OAuthFlowError,
  type OAuthAppFamily,
  type WorkspaceOAuthApp,
  type WorkspaceOAuthConfigStore,
} from '../../ports/workspace-oauth-config';
import { resolveTrustedCallbackOrigin } from './oauth-provider-descriptors';
import {
  parseWorkspaceOAuthApp,
  resolveWorkspaceCallbackBase,
  resolveWorkspaceCallbackOrigin,
  summarizeWorkspaceOAuthApp,
} from './workspace-integration-app-config';

const ADMIN: AuthContext = { workspaceId: 'ws-epx', userId: 'u-admin-1', role: 'admin', isDemo: false };
const SALES: AuthContext = { workspaceId: 'ws-epx', userId: 'u-sales-1', role: 'sales', isDemo: false };
const DEMO: AuthContext = { workspaceId: 'ws-demo', userId: 'u-demo-1', role: 'admin', isDemo: true };

function createInMemoryAppStore(): WorkspaceOAuthConfigStore {
  const apps = new Map<string, WorkspaceOAuthApp>();
  return {
    async get(actor, family) {
      return apps.get(`${actor.workspaceId}:${family}`) ?? null;
    },
    async put(actor, family, input) {
      const key = `${actor.workspaceId}:${family}`;
      const existing = apps.get(key) ?? null;
      const clientSecret = input.clientSecret ?? (existing?.clientId === input.clientId ? existing.clientSecret : undefined);
      if (!clientSecret) throw new OAuthFlowError('INPUT_INVALID', 400, 'Client secret is required for this client ID');
      const next: WorkspaceOAuthApp = {
        clientId: input.clientId,
        clientSecret,
        developerToken: input.developerToken ?? existing?.developerToken,
        redirectBaseUrl: input.redirectBaseUrl ?? existing?.redirectBaseUrl,
      };
      apps.set(key, next);
      return next;
    },
    async delete(actor, family) {
      apps.delete(`${actor.workspaceId}:${family}`);
    },
    async storeState() {
      // Not exercised in app-config tests.
    },
    async consumeState() {
      throw new OAuthFlowError('OAUTH_STATE_INVALID', 400, 'Not implemented');
    },
  };
}

describe('Workspace OAuth Callback Origin Governance (§19)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('derives trusted local loopback origin in development/local mode when PUBLIC_BASE_URL is unset and validates PORT', () => {
    for (const mode of ['local', 'development', 'dev']) {
      const resolved = resolveWorkspaceCallbackOrigin(undefined, { DEPLOYMENT_MODE: mode });
      expect(resolved).toEqual({
        redirectBaseUrl: 'http://127.0.0.1:3000',
        callbackOriginSource: 'local_development_loopback',
      });
    }

    expect(resolveWorkspaceCallbackOrigin(undefined, { DEPLOYMENT_MODE: 'development', PORT: '4123' })).toEqual({
      redirectBaseUrl: 'http://127.0.0.1:4123',
      callbackOriginSource: 'local_development_loopback',
    });

    // Invalid PORT values fall back safely to 3000 without allowing injection.
    for (const badPort of ['0', '65536', '99999', '-1', 'abc', '3000@evil.com', '3000/path']) {
      expect(resolveTrustedCallbackOrigin({ DEPLOYMENT_MODE: 'local', PORT: badPort })).toEqual({
        origin: 'http://127.0.0.1:3000',
        source: 'local_development_loopback',
      });
    }

    const summary = summarizeWorkspaceOAuthApp('meta', null, { DEPLOYMENT_MODE: 'development', PORT: '3000' });
    expect(summary).toMatchObject({
      providerFamily: 'meta',
      configured: false,
      redirectBaseUrl: 'http://127.0.0.1:3000',
      callbackOriginSource: 'local_development_loopback',
      callbackLocalhostPolicy: 'dev_mode_or_https',
      callbackUrls: {
        'meta-ads-oauth': 'http://127.0.0.1:3000/v1/integrations/oauth/meta-ads-oauth/callback',
        'meta-lead-ads-oauth': 'http://127.0.0.1:3000/v1/integrations/oauth/meta-lead-ads-oauth/callback',
        'meta-ads-mcp': 'http://127.0.0.1:3000/v1/integrations/mcp/meta-ads-mcp/oauth/callback',
      },
    });
    expect(summarizeWorkspaceOAuthApp('google-ads', null, { DEPLOYMENT_MODE: 'development', PORT: '3000' }).callbackLocalhostPolicy).toBe('supported_loopback');
    expect(summarizeWorkspaceOAuthApp('tiktok', null, { DEPLOYMENT_MODE: 'development', PORT: '3000' }).callbackLocalhostPolicy).toBe('https_required');
    expect(summarizeWorkspaceOAuthApp('zalo-oa', null, { DEPLOYMENT_MODE: 'development', PORT: '3000' }).callbackLocalhostPolicy).toBe('https_required');
  });

  it('stays strictly fail-closed in staging, production, pilot, sandbox, and test when PUBLIC_BASE_URL is unset', () => {
    for (const mode of ['staging', 'stage', 'production', 'prod', 'pilot', 'sandbox']) {
      expect(resolveWorkspaceCallbackOrigin(undefined, { DEPLOYMENT_MODE: mode })).toEqual({
        redirectBaseUrl: null,
        callbackOriginSource: 'unconfigured',
      });
      // Even a loopback origin is forbidden in staging/production/pilot/sandbox.
      expect(resolveWorkspaceCallbackOrigin('http://127.0.0.1:3000', { DEPLOYMENT_MODE: mode })).toEqual({
        redirectBaseUrl: null,
        callbackOriginSource: 'unconfigured',
      });
      const summary = summarizeWorkspaceOAuthApp('google-ads', null, { DEPLOYMENT_MODE: mode });
      expect(summary).toMatchObject({
        configured: false,
        redirectBaseUrl: null,
        callbackOriginSource: 'unconfigured',
        callbackUrls: {},
      });
    }

    // In test mode, omitted storedBase stays unconfigured (keeps existing test behavior),
    // while an explicit loopback storedBase remains accepted for local PG integration specs.
    expect(resolveWorkspaceCallbackOrigin(undefined, { DEPLOYMENT_MODE: 'test' })).toEqual({
      redirectBaseUrl: null,
      callbackOriginSource: 'unconfigured',
    });
    expect(resolveWorkspaceCallbackOrigin('http://127.0.0.1:3000', { DEPLOYMENT_MODE: 'test' })).toEqual({
      redirectBaseUrl: 'http://127.0.0.1:3000',
      callbackOriginSource: 'local_development_loopback',
    });
  });

  it('enforces exact PUBLIC_BASE_URL when configured and fails closed on invalid PUBLIC_BASE_URL or untrusted origins', () => {
    const prodEnv: NodeJS.ProcessEnv = {
      DEPLOYMENT_MODE: 'production',
      PUBLIC_BASE_URL: 'https://crm.northstart.example/',
    };
    expect(resolveWorkspaceCallbackOrigin(undefined, prodEnv)).toEqual({
      redirectBaseUrl: 'https://crm.northstart.example',
      callbackOriginSource: 'deployment_public_base',
    });
    expect(resolveWorkspaceCallbackOrigin('https://crm.northstart.example', prodEnv)).toEqual({
      redirectBaseUrl: 'https://crm.northstart.example',
      callbackOriginSource: 'deployment_public_base',
    });
    expect(resolveWorkspaceCallbackBase('https://attacker.invalid', prodEnv)).toBeNull();
    expect(resolveWorkspaceCallbackBase('http://127.0.0.1:3000', prodEnv)).toBeNull();

    // Explicit PUBLIC_BASE_URL in local mode also overrides loopback derivation and rejects mismatches.
    const localWithPublic: NodeJS.ProcessEnv = {
      DEPLOYMENT_MODE: 'local',
      PUBLIC_BASE_URL: 'https://dev-tunnel.northstart.example',
    };
    expect(resolveWorkspaceCallbackOrigin(undefined, localWithPublic)).toEqual({
      redirectBaseUrl: 'https://dev-tunnel.northstart.example',
      callbackOriginSource: 'deployment_public_base',
    });
    expect(resolveWorkspaceCallbackBase('http://127.0.0.1:3000', localWithPublic)).toBeNull();

    // Explicitly set but invalid PUBLIC_BASE_URL fails closed even in local mode (no silent loopback fallback).
    expect(resolveWorkspaceCallbackOrigin(undefined, {
      DEPLOYMENT_MODE: 'local',
      PUBLIC_BASE_URL: 'http://insecure.example',
    })).toEqual({
      redirectBaseUrl: null,
      callbackOriginSource: 'unconfigured',
    });
  });

  it('auto-binds omitted redirectBaseUrl in parseWorkspaceOAuthApp and rejects untrusted origins with 400', () => {
    const devParsed = parseWorkspaceOAuthApp(
      { clientId: 'meta-client-9876', clientSecret: 'meta-secret-very-private' },
      'meta',
      { DEPLOYMENT_MODE: 'development', PORT: '3005' },
    );
    expect(devParsed.redirectBaseUrl).toBe('http://127.0.0.1:3005');

    const prodParsed = parseWorkspaceOAuthApp(
      { clientId: 'meta-client-9876', clientSecret: 'meta-secret-very-private' },
      'meta',
      { DEPLOYMENT_MODE: 'production', PUBLIC_BASE_URL: 'https://crm.northstart.example' },
    );
    expect(prodParsed.redirectBaseUrl).toBe('https://crm.northstart.example');

    const prodUnconfigured = parseWorkspaceOAuthApp(
      { clientId: 'meta-client-9876', clientSecret: 'meta-secret-very-private' },
      'meta',
      { DEPLOYMENT_MODE: 'staging' },
    );
    expect(prodUnconfigured.redirectBaseUrl).toBeUndefined();

    for (const untrusted of [
      'https://attacker.invalid',
      'http://evil.example:3000',
      'http://192.168.1.50:3000',
      'https://user:pass@crm.northstart.example',
      'javascript:alert(1)',
    ]) {
      expect(() =>
        parseWorkspaceOAuthApp(
          { clientId: 'meta-client-9876', clientSecret: 'meta-secret-very-private', redirectBaseUrl: untrusted },
          'meta',
          { DEPLOYMENT_MODE: 'development' },
        ),
      ).toThrowError(expect.objectContaining({ code: 'INPUT_INVALID', status: 400 }));
    }

    expect(() =>
      parseWorkspaceOAuthApp(
        { clientId: 'meta-client-9876', clientSecret: 'meta-secret-very-private', redirectBaseUrl: 'http://127.0.0.1:3000' },
        'meta',
        { DEPLOYMENT_MODE: 'production', PUBLIC_BASE_URL: 'https://crm.northstart.example' },
      ),
    ).toThrowError(expect.objectContaining({ code: 'INPUT_INVALID', status: 400 }));
  });

  it('keeps secrets write-only, preserves secrets on update, and works when PROVIDER_EXECUTION_MODE=disabled', async () => {
    vi.stubEnv('DEPLOYMENT_MODE', 'development');
    vi.stubEnv('PROVIDER_EXECUTION_MODE', 'disabled');
    vi.stubEnv('PUBLIC_BASE_URL', '');
    vi.stubEnv('PORT', '3000');

    const store = createInMemoryAppStore();
    const controller = new WorkspaceIntegrationAppConfigController({ resolve: () => ADMIN }, store);

    const initialList = await controller.list({});
    expect(initialList.items.map((i) => i.providerFamily)).toEqual(['meta', 'google-ads', 'tiktok', 'zalo-oa']);
    expect(initialList.items.every((i) => i.configured === false)).toBe(true);
    expect(initialList.items.every((i) => i.redirectBaseUrl === 'http://127.0.0.1:3000')).toBe(true);
    expect(initialList.items.every((i) => i.callbackOriginSource === 'local_development_loopback')).toBe(true);

    const rawClientId = 'gads-client-secret-id-9942';
    const rawSecret = 'gads-super-secret-value-xyz';
    const rawDevToken = 'DEV_TOKEN_987654321';

    const created = await controller.put({}, 'google-ads', {
      clientId: rawClientId,
      clientSecret: rawSecret,
      developerToken: rawDevToken,
    });
    expect(created).toMatchObject({
      providerFamily: 'google-ads',
      configured: true,
      clientIdPreview: '••••9942',
      hasClientSecret: true,
      hasDeveloperToken: true,
      redirectBaseUrl: 'http://127.0.0.1:3000',
      callbackOriginSource: 'local_development_loopback',
      callbackUrls: {
        'google-ads-oauth': 'http://127.0.0.1:3000/v1/integrations/oauth/google-ads-oauth/callback',
      },
    });
    for (const secret of [rawClientId, rawSecret, rawDevToken]) {
      expect(JSON.stringify(created)).not.toContain(secret);
    }

    // Re-saving same clientId without re-entering secret preserves both clientSecret and developerToken.
    const preserved = await controller.put({}, 'google-ads', { clientId: rawClientId });
    expect(preserved).toMatchObject({
      configured: true,
      hasClientSecret: true,
      hasDeveloperToken: true,
      callbackOriginSource: 'local_development_loopback',
    });
    expect(await store.get(ADMIN, 'google-ads')).toMatchObject({
      clientId: rawClientId,
      clientSecret: rawSecret,
      developerToken: rawDevToken,
      redirectBaseUrl: 'http://127.0.0.1:3000',
    });

    // Changing clientId without providing a new clientSecret fails closed with 400.
    await expect(controller.put({}, 'google-ads', { clientId: 'different-client-id' })).rejects.toMatchObject({ status: 400 });

    // RBAC & custody checks
    await expect(new WorkspaceIntegrationAppConfigController({ resolve: () => null }, store).list({})).rejects.toMatchObject({ status: 401 });
    await expect(new WorkspaceIntegrationAppConfigController({ resolve: () => SALES }, store).get({}, 'meta')).rejects.toMatchObject({ status: 403 });
    await expect(new WorkspaceIntegrationAppConfigController({ resolve: () => DEMO }, store).get({}, 'meta')).rejects.toMatchObject({ status: 403 });
    await expect(new WorkspaceIntegrationAppConfigController({ resolve: () => ADMIN }, null).get({}, 'hubspot' as OAuthAppFamily)).rejects.toMatchObject({ status: 404 });
    await expect(new WorkspaceIntegrationAppConfigController({ resolve: () => ADMIN }, null).get({}, 'meta')).rejects.toMatchObject({ status: 503 });
  });
});
