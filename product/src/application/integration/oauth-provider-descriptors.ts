export const STRATEGIC_OAUTH_CONNECTOR_IDS = [
  'meta-ads-oauth',
  'meta-lead-ads-oauth',
  'google-ads-oauth',
  'tiktok-ads-oauth',
  'zalo-oa-oauth',
] as const;

export type StrategicOAuthConnectorId = (typeof STRATEGIC_OAUTH_CONNECTOR_IDS)[number];

export interface StrategicOAuthProviderDefinition {
  readonly connectorId: StrategicOAuthConnectorId;
  readonly providerFamily: 'meta' | 'google-ads' | 'tiktok' | 'zalo-oa';
  readonly displayName: string;
  readonly envPrefix: 'META' | 'GOOGLE_ADS' | 'TIKTOK_ADS' | 'ZALO_OA';
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  readonly scopes: readonly string[];
  readonly fallbackConnectEndpoint: string;
  readonly docsUrl: string;
}

export interface DeploymentOAuthClientConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
}

export interface NormalizedProviderTokenPayload {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly tokenType: string;
  readonly expiresAt: string | null;
  readonly scopes: string[];
}

export const STRATEGIC_OAUTH_PROVIDERS: Readonly<Record<StrategicOAuthConnectorId, StrategicOAuthProviderDefinition>> =
  Object.freeze({
    'meta-ads-oauth': Object.freeze({
      connectorId: 'meta-ads-oauth',
      providerFamily: 'meta',
      displayName: 'Meta Ads · OAuth 2.0 (Marketing API)',
      envPrefix: 'META',
      authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
      tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
      scopes: Object.freeze(['ads_read']),
      fallbackConnectEndpoint: '/v1/integrations/connectors/meta-ads/connect',
      docsUrl: 'https://developers.facebook.com/docs/marketing-apis/overview/authentication',
    }),
    'meta-lead-ads-oauth': Object.freeze({
      connectorId: 'meta-lead-ads-oauth',
      providerFamily: 'meta',
      displayName: 'Meta Lead Ads · Leadgen Forms (OAuth 2.0 / Graph API)',
      envPrefix: 'META',
      authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
      tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
      // Read-only Leadgen permissions — explicitly excludes pages_messaging.
      scopes: Object.freeze(['leads_retrieval', 'pages_read_engagement', 'pages_show_list']),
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
      scopes: Object.freeze(['https://www.googleapis.com/auth/adwords']),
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
      scopes: Object.freeze(['ad.read', 'report.read']),
      fallbackConnectEndpoint: '/v1/integrations/connectors/tiktok-ads/connect',
      docsUrl: 'https://business-api.tiktok.com/portal/docs?id=1738373164380162',
    }),
    'zalo-oa-oauth': Object.freeze({
      connectorId: 'zalo-oa-oauth',
      providerFamily: 'zalo-oa',
      displayName: 'Zalo Official Account · OAuth 2.0 (PKCE)',
      envPrefix: 'ZALO_OA',
      authorizeUrl: 'https://oauth.zaloapp.com/v4/oa/permission',
      tokenUrl: 'https://oauth.zaloapp.com/v4/oa/access_token',
      scopes: Object.freeze(['oa.read']),
      fallbackConnectEndpoint: '/v1/integrations/connectors/zalo-oa/connect',
      docsUrl: 'https://developers.zalo.me/docs/official-account/bat-dau/xac-thuc-va-uy-quyen-cho-ung-dung-new',
    }),
  });

function isLocalDeployment(env: NodeJS.ProcessEnv): boolean {
  const mode = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  return mode === 'local' || mode === 'development' || mode === 'dev' || mode === 'test';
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

export function buildProviderAuthorizeUrl(
  provider: StrategicOAuthProviderDefinition,
  config: DeploymentOAuthClientConfig,
  state: string,
  codeChallenge: string,
): string {
  const url = new URL(provider.authorizeUrl);
  if (provider.providerFamily === 'tiktok') {
    url.searchParams.set('app_id', config.clientId);
    url.searchParams.set('redirect_uri', config.redirectUri);
    url.searchParams.set('state', state);
    url.searchParams.set('scope', provider.scopes.join(','));
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }
  if (provider.providerFamily === 'zalo-oa') {
    url.searchParams.set('app_id', config.clientId);
    url.searchParams.set('redirect_uri', config.redirectUri);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    return url.toString();
  }
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set(
    'scope',
    provider.providerFamily === 'meta' ? provider.scopes.join(',') : provider.scopes.join(' '),
  );
  if (provider.providerFamily === 'google-ads') {
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
  }
  return url.toString();
}

export function buildProviderTokenExchangeRequest(
  provider: StrategicOAuthProviderDefinition,
  config: DeploymentOAuthClientConfig,
  code: string,
  codeVerifier: string,
): RequestInit {
  if (provider.providerFamily === 'tiktok') {
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        app_id: config.clientId,
        secret: config.clientSecret,
        auth_code: code,
        code_verifier: codeVerifier,
      }),
    };
  }
  if (provider.providerFamily === 'zalo-oa') {
    return {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        secret_key: config.clientSecret,
      },
      body: new URLSearchParams({
        app_id: config.clientId,
        code,
        grant_type: 'authorization_code',
        code_verifier: codeVerifier,
      }).toString(),
    };
  }
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      code,
      code_verifier: codeVerifier,
    }).toString(),
  };
}

export function buildProviderTokenRefreshRequest(
  provider: StrategicOAuthProviderDefinition,
  config: DeploymentOAuthClientConfig,
  refreshToken: string,
): RequestInit {
  if (provider.providerFamily === 'tiktok') {
    return {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        app_id: config.clientId,
        secret: config.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    };
  }
  if (provider.providerFamily === 'zalo-oa') {
    return {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        secret_key: config.clientSecret,
      },
      body: new URLSearchParams({
        app_id: config.clientId,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    };
  }
  if (provider.providerFamily === 'meta') {
    return {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'fb_exchange_token',
        client_id: config.clientId,
        client_secret: config.clientSecret,
        fb_exchange_token: refreshToken,
      }).toString(),
    };
  }
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
    }).toString(),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function parseProviderTokenPayload(
  provider: StrategicOAuthProviderDefinition,
  raw: unknown,
  nowMs: number,
): { readonly ok: true; readonly data: NormalizedProviderTokenPayload } | { readonly ok: false; readonly reason: string } {
  if (!isRecord(raw)) return { ok: false, reason: 'Provider OAuth response was not a JSON object' };
  const record = provider.providerFamily === 'tiktok' && isRecord(raw.data) ? raw.data : raw;
  if (provider.providerFamily === 'tiktok' && typeof raw.code === 'number' && raw.code !== 0) {
    return { ok: false, reason: 'TikTok OAuth endpoint returned a non-zero error code' };
  }
  if (typeof raw.error === 'string' && raw.error.length > 0) {
    return { ok: false, reason: 'Provider OAuth endpoint returned an error response' };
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
