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

export function requireOAuthAppFamily(value: string): OAuthAppFamily {
  if (!PROVIDER_FAMILIES.has(value)) throw new OAuthFlowError('UNSUPPORTED_OAUTH_CONNECTOR', 404, 'Unknown OAuth app provider');
  return value as OAuthAppFamily;
}

export function oauthCallbackUri(baseUrl: string, connectorId: string): string {
  return `${baseUrl}/v1/integrations/oauth/${connectorId}/callback`;
}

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
  if (values.redirectBaseUrl) {
    const base = resolveWorkspaceCallbackBase(values.redirectBaseUrl, env);
    if (!base) {
      throw new OAuthFlowError('INPUT_INVALID', 400, 'Callback base must match the deployment public URL or a local loopback origin');
    }
    values.redirectBaseUrl = base;
  }
  return { clientId: values.clientId, clientSecret: values.clientSecret, developerToken: values.developerToken, redirectBaseUrl: values.redirectBaseUrl };
}

export function summarizeWorkspaceOAuthApp(
  family: OAuthAppFamily, config: WorkspaceOAuthApp | null, env: NodeJS.ProcessEnv,
): WorkspaceOAuthAppSummary {
  const redirectBaseUrl = resolveWorkspaceCallbackBase(config?.redirectBaseUrl, env);
  return {
    providerFamily: family,
    configured: config !== null && redirectBaseUrl !== null,
    clientIdPreview: config ? `••••${config.clientId.length > 4 ? config.clientId.slice(-4) : ''}` : null,
    hasClientSecret: Boolean(config?.clientSecret),
    hasDeveloperToken: Boolean(config?.developerToken),
    redirectBaseUrl,
    callbackUrls: redirectBaseUrl ? Object.fromEntries(
      STRATEGIC_OAUTH_CONNECTOR_IDS.filter((id) => STRATEGIC_OAUTH_PROVIDERS[id].providerFamily === family)
        .map((id) => [id, oauthCallbackUri(redirectBaseUrl, id)]),
    ) : {},
  };
}
