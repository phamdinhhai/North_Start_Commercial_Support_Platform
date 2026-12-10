import type {
  OAuthAppFamily,
  WorkspaceCallbackOriginSource,
  WorkspaceOAuthApp,
  WorkspaceOAuthAppSummary,
} from '../../ports/workspace-oauth-config';
export {
  WORKSPACE_OAUTH_CONFIG_STORE,
  type OAuthAppFamily, type OAuthAuthorizationStateScope, type OAuthAuthorizationStateSecret,
  type WorkspaceCallbackOriginSource, type WorkspaceOAuthApp, type WorkspaceOAuthAppSummary,
  type WorkspaceOAuthConfigStore,
} from '../../ports/workspace-oauth-config';
import { OAuthFlowError } from './oauth-flow-types';
import {
  parsePublicBaseUrl, resolveTrustedCallbackOrigin, STRATEGIC_OAUTH_CONNECTOR_IDS, STRATEGIC_OAUTH_PROVIDERS,
} from './oauth-provider-descriptors';

export const OAUTH_APP_FAMILIES: readonly OAuthAppFamily[] = Object.freeze(['meta', 'google-ads', 'tiktok', 'zalo-oa']);
const LOOPBACK_ORIGIN_RE = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u;
const PROVIDER_FAMILIES = new Set<string>(Object.values(STRATEGIC_OAUTH_PROVIDERS).map((provider) => provider.providerFamily));
const CONFIG_FIELDS = new Set(['clientId', 'clientSecret', 'developerToken', 'redirectBaseUrl']);
const MCP_OAUTH_CONNECTORS_BY_FAMILY: Readonly<Record<OAuthAppFamily, readonly string[]>> = Object.freeze({
  meta: Object.freeze(['meta-ads-mcp']),
  'google-ads': Object.freeze([]),
  tiktok: Object.freeze(['tiktok-ads-mcp']),
  'zalo-oa': Object.freeze([]),
});

export function requireOAuthAppFamily(value: string): OAuthAppFamily {
  if (!PROVIDER_FAMILIES.has(value)) throw new OAuthFlowError('UNSUPPORTED_OAUTH_CONNECTOR', 404, 'Unknown OAuth app provider');
  return value as OAuthAppFamily;
}

export function oauthCallbackUri(baseUrl: string, connectorId: string): string {
  return `${baseUrl}/v1/integrations/oauth/${connectorId}/callback`;
}

export function mcpOAuthCallbackUri(baseUrl: string, connectorId: string): string {
  return `${baseUrl}/v1/integrations/mcp/${connectorId}/oauth/callback`;
}

/**
 * Callback origin governance (CONTROLLED-PILOT-02 §28–§29, CONTROLLED-PILOT-03 §19):
 * - When deployment `PUBLIC_BASE_URL` is configured, only that exact validated origin is permitted (`deployment_public_base`).
 * - When `PUBLIC_BASE_URL` is explicitly set to an invalid value, fail closed (`unconfigured`).
 * - When `PUBLIC_BASE_URL` is unset in `local`/`development`/`dev`, derive trusted `http://127.0.0.1:${PORT}` (`local_development_loopback`).
 * - In `staging`/`production`/`pilot`/`sandbox` when `PUBLIC_BASE_URL` is unset, stay strictly fail-closed (`unconfigured`).
 * - Arbitrary untrusted user-supplied origins are always rejected fail-closed.
 */
export function resolveWorkspaceCallbackOrigin(
  storedBase: string | undefined,
  env: NodeJS.ProcessEnv,
): { readonly redirectBaseUrl: string | null; readonly callbackOriginSource: WorkspaceCallbackOriginSource } {
  const rawPublic = (env.PUBLIC_BASE_URL ?? '').trim();
  if (rawPublic) {
    const trusted = parsePublicBaseUrl(env);
    if (!trusted) return { redirectBaseUrl: null, callbackOriginSource: 'unconfigured' };
    if (!storedBase) return { redirectBaseUrl: trusted, callbackOriginSource: 'deployment_public_base' };
    const candidate = parsePublicBaseUrl({ ...env, PUBLIC_BASE_URL: storedBase });
    return candidate === trusted
      ? { redirectBaseUrl: candidate, callbackOriginSource: 'deployment_public_base' }
      : { redirectBaseUrl: null, callbackOriginSource: 'unconfigured' };
  }
  if (!storedBase) {
    const resolved = resolveTrustedCallbackOrigin(env);
    return { redirectBaseUrl: resolved.origin, callbackOriginSource: resolved.source };
  }
  const candidate = parsePublicBaseUrl({ ...env, PUBLIC_BASE_URL: storedBase });
  if (candidate && LOOPBACK_ORIGIN_RE.test(candidate)) {
    return { redirectBaseUrl: candidate, callbackOriginSource: 'local_development_loopback' };
  }
  return { redirectBaseUrl: null, callbackOriginSource: 'unconfigured' };
}

export function resolveWorkspaceCallbackBase(storedBase: string | undefined, env: NodeJS.ProcessEnv): string | null {
  return resolveWorkspaceCallbackOrigin(storedBase, env).redirectBaseUrl;
}

export function parseWorkspaceOAuthApp(
  body: unknown, family: OAuthAppFamily, env: NodeJS.ProcessEnv,
): Partial<WorkspaceOAuthApp> & Pick<WorkspaceOAuthApp, 'clientId'> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new OAuthFlowError('INPUT_INVALID', 400, 'Expected an OAuth app configuration object');
  }
  const proto = Object.getPrototypeOf(body);
  if (proto !== null && proto !== Object.prototype) {
    throw new OAuthFlowError('INPUT_INVALID', 400, 'Expected a plain OAuth app configuration object');
  }
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!CONFIG_FIELDS.has(key) || typeof value !== 'string' || !value.trim() || value.length > 2048 || /[\s\x00-\x1f\x7f]/u.test(value.trim())) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'Invalid OAuth app configuration field');
    }
    values[key] = value.trim();
  }
  if (!values.clientId) throw new OAuthFlowError('INPUT_INVALID', 400, 'Client ID is required');
  if (values.developerToken && (family !== 'google-ads' || values.developerToken.length < 8 || values.developerToken.length > 512)) {
    throw new OAuthFlowError('INPUT_INVALID', 400, 'Developer token must be a valid Google Ads token');
  }
  let resolvedRedirectBase: string | undefined;
  if (values.redirectBaseUrl) {
    const base = resolveWorkspaceCallbackBase(values.redirectBaseUrl, env);
    if (!base) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'Callback base must match the deployment public URL or a local loopback origin');
    }
    resolvedRedirectBase = base;
  } else {
    // Hardened UI omits redirectBaseUrl; bind automatically to deployment PUBLIC_BASE_URL or local dev loopback.
    resolvedRedirectBase = resolveWorkspaceCallbackBase(undefined, env) ?? undefined;
  }
  return {
    clientId: values.clientId,
    clientSecret: values.clientSecret,
    developerToken: values.developerToken,
    redirectBaseUrl: resolvedRedirectBase,
  };
}

export function summarizeWorkspaceOAuthApp(
  family: OAuthAppFamily, config: WorkspaceOAuthApp | null, env: NodeJS.ProcessEnv,
): WorkspaceOAuthAppSummary {
  const { redirectBaseUrl, callbackOriginSource } = resolveWorkspaceCallbackOrigin(config?.redirectBaseUrl, env);
  const callbackEntries: [string, string][] = [];
  if (redirectBaseUrl) {
    for (const id of STRATEGIC_OAUTH_CONNECTOR_IDS) {
      if (STRATEGIC_OAUTH_PROVIDERS[id].providerFamily === family) {
        callbackEntries.push([id, oauthCallbackUri(redirectBaseUrl, id)]);
      }
    }
    for (const mcpId of MCP_OAUTH_CONNECTORS_BY_FAMILY[family]) {
      callbackEntries.push([mcpId, mcpOAuthCallbackUri(redirectBaseUrl, mcpId)]);
    }
  }
  return {
    providerFamily: family,
    configured: config !== null && redirectBaseUrl !== null,
    clientIdPreview: config ? `••••${config.clientId.length > 4 ? config.clientId.slice(-4) : ''}` : null,
    hasClientSecret: Boolean(config?.clientSecret),
    hasDeveloperToken: Boolean(config?.developerToken),
    redirectBaseUrl,
    callbackOriginSource,
    callbackUrls: Object.fromEntries(callbackEntries),
  };
}
