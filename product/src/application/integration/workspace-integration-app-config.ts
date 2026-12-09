import type { OAuthAppFamily, WorkspaceOAuthApp, WorkspaceOAuthAppSummary } from '../../ports/workspace-oauth-config';
export {
  WORKSPACE_OAUTH_CONFIG_STORE,
  type OAuthAppFamily, type OAuthAuthorizationStateScope, type OAuthAuthorizationStateSecret,
  type WorkspaceOAuthApp, type WorkspaceOAuthAppSummary, type WorkspaceOAuthConfigStore,
} from '../../ports/workspace-oauth-config';
import { OAuthFlowError } from './oauth-flow-types';
import {
  parsePublicBaseUrl, STRATEGIC_OAUTH_CONNECTOR_IDS, STRATEGIC_OAUTH_PROVIDERS,
} from './oauth-provider-descriptors';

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
 * Callback origin governance (CONTROLLED-PILOT-02 §28, §29):
 * - When deployment PUBLIC_BASE_URL is configured, only that exact trusted origin is permitted.
 * - Arbitrary untrusted origins are always rejected (fail closed).
 * - Only in local/dev/test deployments without PUBLIC_BASE_URL may an explicit loopback origin be accepted.
 */
export function resolveWorkspaceCallbackBase(storedBase: string | undefined, env: NodeJS.ProcessEnv): string | null {
  const trusted = parsePublicBaseUrl(env);
  if (!storedBase) return trusted;
  const base = parsePublicBaseUrl({ ...env, PUBLIC_BASE_URL: storedBase });
  if (!base) return null;
  if (trusted) return base === trusted ? base : null;
  return /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u.test(base) ? base : null;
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
    // Ordinary hardened UI omits redirectBaseUrl; bind automatically to deployment PUBLIC_BASE_URL when configured.
    resolvedRedirectBase = parsePublicBaseUrl(env) ?? undefined;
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
  const redirectBaseUrl = resolveWorkspaceCallbackBase(config?.redirectBaseUrl, env);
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
    callbackUrls: Object.fromEntries(callbackEntries),
  };
}
