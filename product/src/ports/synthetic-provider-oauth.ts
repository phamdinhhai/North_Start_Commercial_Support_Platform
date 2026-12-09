import type { ProviderConnectionIdentity } from './provider-credentials';

export const SYNTHETIC_PROVIDER_OAUTH = Symbol('SYNTHETIC_PROVIDER_OAUTH');

export interface SyntheticOAuthTokenSet {
  readonly accountId: string;
  readonly scopes: readonly string[];
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly expiresIn: number;
}

export interface SyntheticOAuthTokenExchange {
  exchange(code: string, verifier: string): Promise<SyntheticOAuthTokenSet>;
  refresh(refreshToken: string): Promise<SyntheticOAuthTokenSet>;
}

export interface SyntheticOAuthConfig {
  readonly authorizeUrl: string;
  readonly redirectUri: string;
  readonly tokenUrl: string;
  readonly clientId: string;
  readonly connections: readonly ProviderConnectionIdentity[];
  readonly pancakeReadBaseUrl?: string;
  readonly metaPageReadBaseUrl?: string;
  /** Loopback-only Google Ads Search emulator used by the synthetic authority. */
  readonly googleAdsReadBaseUrl?: string;
  /** Loopback-only Meta Ads Insights emulator used by the synthetic authority. */
  readonly metaAdsReadBaseUrl?: string;
  /** Loopback-only TikTok Marketing Reporting emulator used by the synthetic authority. */
  readonly tiktokAdsReadBaseUrl?: string;
}

export class SyntheticOAuthError extends Error {
  constructor(readonly code: 'OAUTH_DISABLED' | 'OAUTH_CONFIGURATION_INVALID' | 'FORBIDDEN' | 'INPUT_INVALID'
    | 'OAUTH_CONNECTION_UNAVAILABLE' | 'OAUTH_FLOW_BUSY' | 'OAUTH_STATE_INVALID' | 'OAUTH_EXCHANGE_FAILED'
    | 'OAUTH_TOKEN_INVALID' | 'OAUTH_SCOPE_MISMATCH', readonly status: number) {
    super(code);
  }
}

export function fixtureOAuthUrl(value: string): URL {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port && url.pathname !== '/'
        && !url.username && !url.password && !url.search && !url.hash) return url;
  } catch { /* A malformed server configuration has the same external error. */ }
  throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
}
