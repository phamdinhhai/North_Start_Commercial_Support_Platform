import type {
  DeploymentOAuthClientConfig,
  OAuthAppFamily,
  WorkspaceCallbackOriginSource,
} from '../../ports/workspace-oauth-config';
export type { DeploymentOAuthClientConfig } from '../../ports/workspace-oauth-config';
import type { SourceConnection } from '../../ports/source-observation';
import {
  DEFAULT_META_GRAPH_API_VERSION, isMetaAuthErrorCode, isMetaRateLimitErrorCode,
  isTikTokAuthErrorCode, isTikTokRateLimitErrorCode, isZaloAuthErrorCode,
  isZaloRateLimitErrorCode, resolveMetaGraphApiVersion,
} from './ads-protocol-helpers';

export const STRATEGIC_OAUTH_CONNECTOR_IDS = [
  'meta-ads-oauth',
  'meta-lead-ads-oauth',
  'google-ads-oauth',
  'tiktok-ads-oauth',
  'zalo-oa-oauth',
] as const;

export type StrategicOAuthConnectorId = (typeof STRATEGIC_OAUTH_CONNECTOR_IDS)[number];

export type OAuthPermissionsModel = 'oauth_scopes' | 'portal_configured_app_permissions';
export type OAuthReadOnlyEnforcement =
  | 'north_start_capability_boundary'
  | 'provider_scope_and_capability_boundary'
  | 'portal_permissions_and_capability_boundary';
export type OAuthRefreshStrategy =
  | 'standard_refresh_token'
  | 'meta_long_lived_exchange_or_reauth'
  | 'tiktok_long_lived_or_reauth'
  | 'rotating_refresh_token';
export type OAuthResourceDiscoveryKind =
  | 'google_ads_accessible_customers'
  | 'meta_ad_accounts'
  | 'meta_pages_and_lead_forms'
  | 'tiktok_advertisers'
  | 'zalo_oa_profile';
export type OAuthGrantedScopesValidation =
  | 'require_all_requested'
  | 'provider_omits_scopes_in_token_response'
  | 'portal_configured_unverified_by_token';

export interface StrategicOAuthProviderDefinition {
  readonly connectorId: StrategicOAuthConnectorId;
  readonly providerFamily: OAuthAppFamily;
  readonly displayName: string;
  readonly envPrefix: 'META' | 'GOOGLE_ADS' | 'TIKTOK_ADS' | 'ZALO_OA';
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  readonly appPermissionsModel: OAuthPermissionsModel;
  readonly requestedScopes: readonly string[];
  /** Alias for `requestedScopes` preserved for callers reading `.scopes`. */
  readonly scopes: readonly string[];
  readonly clientIdParam: 'client_id' | 'app_id';
  readonly callbackCodeParam: 'code' | 'auth_code';
  readonly secretHeader: 'secret_key' | null;
  readonly pkceRequired: boolean;
  readonly pkceSupported: boolean;
  readonly providerScopeIsReadOnly: boolean;
  readonly readOnlyEnforcement: OAuthReadOnlyEnforcement;
  readonly additionalCredentialsRequired: readonly string[];
  readonly refreshStrategy: OAuthRefreshStrategy;
  readonly resourceDiscoveryKind: OAuthResourceDiscoveryKind;
  readonly grantedScopesValidation: OAuthGrantedScopesValidation;
  readonly sourceProvider: SourceConnection['provider'];
  readonly liveRoute: SourceConnection['route'];
  readonly syntheticRoute: SourceConnection['route'];
  readonly defaultApiBaseUrl: string;
  readonly fallbackConnectEndpoint: string;
  readonly docsUrl: string;
}

export interface NormalizedProviderTokenPayload {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly tokenType: string;
  readonly expiresAt: string | null;
  readonly scopes: string[];
}

export type ParsedProviderTokenResult =
  | { readonly ok: true; readonly data: NormalizedProviderTokenPayload }
  | { readonly ok: false; readonly reason: string; readonly reauthRequired?: boolean; readonly rateLimited?: boolean };

const META_ADS_SCOPES = Object.freeze(['ads_read', 'business_management']);
// Read-only Leadgen permissions — explicitly excludes pages_messaging.
const META_LEAD_ADS_SCOPES = Object.freeze(['pages_show_list', 'leads_retrieval', 'pages_read_engagement']);
const GOOGLE_ADS_SCOPES = Object.freeze(['https://www.googleapis.com/auth/adwords']);
const EMPTY_SCOPES = Object.freeze([] as string[]);

export const STRATEGIC_OAUTH_PROVIDERS: Readonly<Record<StrategicOAuthConnectorId, StrategicOAuthProviderDefinition>> =
  Object.freeze({
    'meta-ads-oauth': Object.freeze({
      connectorId: 'meta-ads-oauth',
      providerFamily: 'meta',
      displayName: 'Meta Ads · OAuth 2.0 (Marketing API v22+)',
      envPrefix: 'META',
      authorizeUrl: `https://www.facebook.com/${DEFAULT_META_GRAPH_API_VERSION}/dialog/oauth`,
      tokenUrl: `https://graph.facebook.com/${DEFAULT_META_GRAPH_API_VERSION}/oauth/access_token`,
      appPermissionsModel: 'oauth_scopes',
      requestedScopes: META_ADS_SCOPES,
      scopes: META_ADS_SCOPES,
      clientIdParam: 'client_id',
      callbackCodeParam: 'code',
      secretHeader: null,
      pkceRequired: false,
      pkceSupported: true,
      providerScopeIsReadOnly: false,
      readOnlyEnforcement: 'north_start_capability_boundary',
      additionalCredentialsRequired: Object.freeze([]),
      refreshStrategy: 'meta_long_lived_exchange_or_reauth',
      resourceDiscoveryKind: 'meta_ad_accounts',
      grantedScopesValidation: 'provider_omits_scopes_in_token_response',
      sourceProvider: 'meta-ads',
      liveRoute: 'meta-ads-live',
      syntheticRoute: 'meta-ads-synthetic',
      defaultApiBaseUrl: 'https://graph.facebook.com',
      fallbackConnectEndpoint: '/v1/integrations/connectors/meta-ads/connect',
      docsUrl: 'https://developers.facebook.com/docs/marketing-apis/overview/authentication',
    }),
    'meta-lead-ads-oauth': Object.freeze({
      connectorId: 'meta-lead-ads-oauth',
      providerFamily: 'meta',
      displayName: 'Meta Lead Ads · Leadgen Forms (OAuth 2.0 / Graph API v22+)',
      envPrefix: 'META',
      authorizeUrl: `https://www.facebook.com/${DEFAULT_META_GRAPH_API_VERSION}/dialog/oauth`,
      tokenUrl: `https://graph.facebook.com/${DEFAULT_META_GRAPH_API_VERSION}/oauth/access_token`,
      appPermissionsModel: 'oauth_scopes',
      requestedScopes: META_LEAD_ADS_SCOPES,
      scopes: META_LEAD_ADS_SCOPES,
      clientIdParam: 'client_id',
      callbackCodeParam: 'code',
      secretHeader: null,
      pkceRequired: false,
      pkceSupported: true,
      providerScopeIsReadOnly: true,
      readOnlyEnforcement: 'provider_scope_and_capability_boundary',
      additionalCredentialsRequired: Object.freeze([]),
      refreshStrategy: 'meta_long_lived_exchange_or_reauth',
      resourceDiscoveryKind: 'meta_pages_and_lead_forms',
      grantedScopesValidation: 'provider_omits_scopes_in_token_response',
      sourceProvider: 'meta-page',
      liveRoute: 'meta-page-api',
      syntheticRoute: 'meta-page-synthetic',
      defaultApiBaseUrl: 'https://graph.facebook.com',
      fallbackConnectEndpoint: '/v1/integrations/connectors/meta-lead-ads/connect',
      docsUrl: 'https://developers.facebook.com/docs/marketing-api/guides/lead-ads/',
    }),
    'google-ads-oauth': Object.freeze({
      connectorId: 'google-ads-oauth',
      providerFamily: 'google-ads',
      displayName: 'Google Ads · OAuth 2.0 + Developer Token',
      envPrefix: 'GOOGLE_ADS',
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      appPermissionsModel: 'oauth_scopes',
      requestedScopes: GOOGLE_ADS_SCOPES,
      scopes: GOOGLE_ADS_SCOPES,
      clientIdParam: 'client_id',
      callbackCodeParam: 'code',
      secretHeader: null,
      pkceRequired: true,
      pkceSupported: true,
      // Google Ads OAuth scope `adwords` is NOT inherently read-only on Google's side;
      // read-only execution is strictly enforced by North Start's capability boundary.
      providerScopeIsReadOnly: false,
      readOnlyEnforcement: 'north_start_capability_boundary',
      additionalCredentialsRequired: Object.freeze(['developerToken']),
      refreshStrategy: 'standard_refresh_token',
      resourceDiscoveryKind: 'google_ads_accessible_customers',
      grantedScopesValidation: 'require_all_requested',
      sourceProvider: 'google-ads',
      liveRoute: 'google-ads-live',
      syntheticRoute: 'google-ads-synthetic',
      defaultApiBaseUrl: 'https://googleads.googleapis.com',
      fallbackConnectEndpoint: '/v1/integrations/connectors/google-ads-oauth/connect',
      docsUrl: 'https://developers.google.com/google-ads/api/docs/oauth/overview',
    }),
    'tiktok-ads-oauth': Object.freeze({
      connectorId: 'tiktok-ads-oauth',
      providerFamily: 'tiktok',
      displayName: 'TikTok Marketing API · OAuth 2.0',
      envPrefix: 'TIKTOK_ADS',
      authorizeUrl: 'https://business-api.tiktok.com/portal/auth',
      tokenUrl: 'https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/',
      appPermissionsModel: 'portal_configured_app_permissions',
      requestedScopes: EMPTY_SCOPES,
      scopes: EMPTY_SCOPES,
      clientIdParam: 'app_id',
      callbackCodeParam: 'auth_code',
      secretHeader: null,
      pkceRequired: false,
      pkceSupported: false,
      providerScopeIsReadOnly: false,
      readOnlyEnforcement: 'portal_permissions_and_capability_boundary',
      additionalCredentialsRequired: Object.freeze([]),
      refreshStrategy: 'tiktok_long_lived_or_reauth',
      resourceDiscoveryKind: 'tiktok_advertisers',
      grantedScopesValidation: 'portal_configured_unverified_by_token',
      sourceProvider: 'tiktok-ads',
      liveRoute: 'tiktok-ads-live',
      syntheticRoute: 'tiktok-ads-synthetic',
      defaultApiBaseUrl: 'https://business-api.tiktok.com',
      fallbackConnectEndpoint: '/v1/integrations/connectors/tiktok-ads/connect',
      docsUrl: 'https://business-api.tiktok.com/portal/docs?id=1738373164380162',
    }),
    'zalo-oa-oauth': Object.freeze({
      connectorId: 'zalo-oa-oauth',
      providerFamily: 'zalo-oa',
      displayName: 'Zalo Official Account · OAuth 2.0 v4 (PKCE)',
      envPrefix: 'ZALO_OA',
      authorizeUrl: 'https://oauth.zaloapp.com/v4/oa/permission',
      tokenUrl: 'https://oauth.zaloapp.com/v4/oa/access_token',
      appPermissionsModel: 'portal_configured_app_permissions',
      requestedScopes: EMPTY_SCOPES,
      scopes: EMPTY_SCOPES,
      clientIdParam: 'app_id',
      callbackCodeParam: 'code',
      secretHeader: 'secret_key',
      pkceRequired: true,
      pkceSupported: true,
      providerScopeIsReadOnly: false,
      readOnlyEnforcement: 'portal_permissions_and_capability_boundary',
      additionalCredentialsRequired: Object.freeze([]),
      refreshStrategy: 'rotating_refresh_token',
      resourceDiscoveryKind: 'zalo_oa_profile',
      grantedScopesValidation: 'portal_configured_unverified_by_token',
      sourceProvider: 'zalo-oa',
      liveRoute: 'zalo-oa-api',
      syntheticRoute: 'zalo-oa-synthetic',
      defaultApiBaseUrl: 'https://openapi.zalo.me',
      fallbackConnectEndpoint: '/v1/integrations/connectors/zalo-oa/connect',
      docsUrl: 'https://developers.zalo.me/docs/official-account/bat-dau/xac-thuc-va-uy-quyen-cho-ung-dung-new',
    }),
  });

function resolveDeploymentModeToken(env: NodeJS.ProcessEnv): string {
  return (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
}

function isLocalDeployment(env: NodeJS.ProcessEnv): boolean {
  const mode = resolveDeploymentModeToken(env);
  return mode === 'local' || mode === 'development' || mode === 'dev' || mode === 'test';
}

export function isLocalDevelopmentDeployment(env: NodeJS.ProcessEnv): boolean {
  const mode = resolveDeploymentModeToken(env);
  return mode === 'local' || mode === 'development' || mode === 'dev';
}

function parseLocalLoopbackPort(rawPort: string | undefined): number {
  const trimmed = (rawPort ?? '').trim();
  if (!/^\d{1,5}$/u.test(trimmed)) return 3000;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : 3000;
}

export function resolveLocalDevelopmentLoopbackBase(env: NodeJS.ProcessEnv): string | null {
  if (!isLocalDevelopmentDeployment(env)) return null;
  return `http://127.0.0.1:${parseLocalLoopbackPort(env.PORT)}`;
}

export function parsePublicBaseUrl(env: NodeJS.ProcessEnv): string | null {
  const raw = (env.PUBLIC_BASE_URL ?? '').trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  const loopbackHttp =
    isLocalDeployment(env) &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]');
  if (parsed.protocol !== 'https:' && !loopbackHttp) return null;
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

/**
 * Environment-aware trusted callback origin resolver (CONTROLLED-PILOT-03 §19):
 * - When `PUBLIC_BASE_URL` is explicitly set, only that exact validated origin is permitted (invalid value fails closed).
 * - When `PUBLIC_BASE_URL` is unset in `local`/`development`/`dev`, derives trusted loopback `http://127.0.0.1:${PORT}` (1..65535, default 3000).
 * - In `staging`, `production`, `pilot`, `sandbox`, and `test`, stays strictly fail-closed (`null`, `unconfigured`).
 */
export function resolveTrustedCallbackOrigin(env: NodeJS.ProcessEnv): {
  readonly origin: string | null;
  readonly source: WorkspaceCallbackOriginSource;
} {
  const rawPublic = (env.PUBLIC_BASE_URL ?? '').trim();
  if (rawPublic) {
    const parsed = parsePublicBaseUrl(env);
    return parsed
      ? { origin: parsed, source: 'deployment_public_base' }
      : { origin: null, source: 'unconfigured' };
  }
  const loopback = resolveLocalDevelopmentLoopbackBase(env);
  return loopback
    ? { origin: loopback, source: 'local_development_loopback' }
    : { origin: null, source: 'unconfigured' };
}

export function resolveProviderAuthorizeUrl(provider: StrategicOAuthProviderDefinition, env: NodeJS.ProcessEnv = process.env): string {
  return provider.providerFamily === 'meta' ? `https://www.facebook.com/${resolveMetaGraphApiVersion(env)}/dialog/oauth` : provider.authorizeUrl;
}

export function resolveProviderTokenUrl(provider: StrategicOAuthProviderDefinition, env: NodeJS.ProcessEnv = process.env): string {
  return provider.providerFamily === 'meta' ? `https://graph.facebook.com/${resolveMetaGraphApiVersion(env)}/oauth/access_token` : provider.tokenUrl;
}

export function buildProviderAuthorizeUrl(
  provider: StrategicOAuthProviderDefinition, config: DeploymentOAuthClientConfig,
  state: string, codeChallenge: string, env: NodeJS.ProcessEnv = process.env,
): string {
  const url = new URL(resolveProviderAuthorizeUrl(provider, env));
  if (provider.providerFamily === 'tiktok') {
    // TikTok Marketing API uses `app_id`, `state`, `redirect_uri`; permissions are configured in Developer Portal.
    url.searchParams.set(provider.clientIdParam, config.clientId);
    url.searchParams.set('redirect_uri', config.redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  }
  if (provider.providerFamily === 'zalo-oa') {
    // Zalo OA v4 uses `app_id`, `redirect_uri`, `state`, and required PKCE S256 `code_challenge`.
    url.searchParams.set(provider.clientIdParam, config.clientId);
    url.searchParams.set('redirect_uri', config.redirectUri);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    return url.toString();
  }
  url.searchParams.set('response_type', 'code');
  url.searchParams.set(provider.clientIdParam, config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('state', state);
  if (provider.pkceSupported) {
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  if (provider.requestedScopes.length > 0) {
    url.searchParams.set(
      'scope',
      provider.providerFamily === 'meta' ? provider.requestedScopes.join(',') : provider.requestedScopes.join(' '),
    );
  }
  if (provider.providerFamily === 'google-ads') {
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'false');
  }
  return url.toString();
}

export function buildProviderTokenExchangeRequest(
  provider: StrategicOAuthProviderDefinition, config: DeploymentOAuthClientConfig, code: string, codeVerifier: string,
): RequestInit {
  if (provider.providerFamily === 'tiktok') {
    return {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ app_id: config.clientId, secret: config.clientSecret, auth_code: code }),
    };
  }
  if (provider.providerFamily === 'zalo-oa') {
    return {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', secret_key: config.clientSecret },
      body: new URLSearchParams({ app_id: config.clientId, code, grant_type: 'authorization_code', code_verifier: codeVerifier }).toString(),
    };
  }
  return {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: config.clientId, client_secret: config.clientSecret,
      redirect_uri: config.redirectUri, code, ...(provider.pkceSupported ? { code_verifier: codeVerifier } : {}),
    }).toString(),
  };
}

export function buildProviderTokenRefreshRequest(
  provider: StrategicOAuthProviderDefinition, config: DeploymentOAuthClientConfig, refreshToken: string,
): RequestInit {
  if (provider.providerFamily === 'tiktok') {
    return {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ app_id: config.clientId, secret: config.clientSecret, grant_type: 'refresh_token', refresh_token: refreshToken }),
    };
  }
  if (provider.providerFamily === 'zalo-oa') {
    return {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', secret_key: config.clientSecret },
      body: new URLSearchParams({ app_id: config.clientId, refresh_token: refreshToken, grant_type: 'refresh_token' }).toString(),
    };
  }
  if (provider.providerFamily === 'meta') {
    return {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: config.clientId, client_secret: config.clientSecret, fb_exchange_token: refreshToken }).toString(),
    };
  }
  return {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: config.clientId, client_secret: config.clientSecret, refresh_token: refreshToken }).toString(),
  };
}

export function validateGrantedScopes(
  provider: StrategicOAuthProviderDefinition,
  returnedScopes: readonly string[],
): { readonly ok: true } | { readonly ok: false; readonly missingScopes: readonly string[] } {
  if (provider.requestedScopes.length === 0) return { ok: true };
  if (returnedScopes.length === 0) {
    // Only fail if provider is strictly expected to return scopes? Google may omit if unchanged in refresh,
    // so validate whenever returnedScopes is non-empty.
    return { ok: true };
  }
  const granted = new Set(returnedScopes);
  const missing = provider.requestedScopes.filter((scope) => !granted.has(scope));
  return missing.length === 0 ? { ok: true } : { ok: false, missingScopes: Object.freeze(missing) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function parseProviderTokenPayload(
  provider: StrategicOAuthProviderDefinition,
  raw: unknown,
  nowMs: number,
): ParsedProviderTokenResult {
  if (!isRecord(raw)) return { ok: false, reason: 'Provider OAuth response was not a JSON object' };
  const record = provider.providerFamily === 'tiktok' && isRecord(raw.data) ? raw.data : raw;
  if (provider.providerFamily === 'tiktok' && typeof raw.code === 'number' && raw.code !== 0) {
    if (isTikTokRateLimitErrorCode(raw.code)) return { ok: false, reason: 'TikTok OAuth endpoint rate limited request', reauthRequired: false, rateLimited: true };
    return { ok: false, reason: 'TikTok OAuth endpoint returned a non-zero error code', reauthRequired: isTikTokAuthErrorCode(raw.code) };
  }
  if (provider.providerFamily === 'zalo-oa' && typeof raw.error === 'number' && raw.error !== 0) {
    if (isZaloRateLimitErrorCode(raw.error)) return { ok: false, reason: 'Zalo OA OAuth endpoint rate limited request', reauthRequired: false, rateLimited: true };
    return { ok: false, reason: 'Zalo OA OAuth endpoint returned an error code', reauthRequired: isZaloAuthErrorCode(raw.error) };
  }
  if (typeof raw.error === 'string' && raw.error.length > 0) {
    const normalized = raw.error.toLowerCase();
    const reauthRequired = normalized === 'invalid_grant' || normalized === 'invalid_token' || normalized === 'access_denied';
    return { ok: false, reason: 'Provider OAuth endpoint returned an error response', reauthRequired };
  }
  if (isRecord(raw.error)) {
    if (isMetaRateLimitErrorCode(raw.error.code)) return { ok: false, reason: 'Provider OAuth endpoint rate limited request', reauthRequired: false, rateLimited: true };
    return { ok: false, reason: 'Provider OAuth endpoint returned an error object', reauthRequired: isMetaAuthErrorCode(raw.error.code) };
  }
  const accessToken = typeof record.access_token === 'string' ? record.access_token.trim() : '';
  if (!accessToken) return { ok: false, reason: 'Provider OAuth response omitted access_token' };

  const refreshToken =
    typeof record.refresh_token === 'string' && record.refresh_token.trim().length > 0
      ? record.refresh_token.trim()
      : null;
  const tokenType =
    typeof record.token_type === 'string' && record.token_type.trim() ? record.token_type.trim() : 'Bearer';
  const rawExpires = typeof record.expires_in === 'string' ? Number(record.expires_in) : record.expires_in;
  const expiresAt =
    typeof rawExpires === 'number' && Number.isFinite(rawExpires) && rawExpires > 0
      ? new Date(nowMs + rawExpires * 1000).toISOString()
      : null;
  const scopes =
    typeof record.scope === 'string'
      ? record.scope
          .split(/[\s,]+/)
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
  return { ok: true, data: { accessToken, refreshToken, tokenType, expiresAt, scopes } };
}
