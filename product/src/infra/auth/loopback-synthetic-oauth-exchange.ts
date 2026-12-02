import { boundedResponseText } from './bounded-response';
import { fixtureOAuthUrl, SyntheticOAuthError, type SyntheticOAuthTokenExchange, type SyntheticOAuthTokenSet } from '../../ports/synthetic-provider-oauth';

/** Exchanges a synthetic PKCE authorization code with a fixed loopback token endpoint. */
export class LoopbackSyntheticOAuthExchange implements SyntheticOAuthTokenExchange {
  private readonly tokenUrl: URL;
  private readonly redirectUri: string;
  constructor(config: { readonly tokenUrl: string; readonly redirectUri: string; readonly clientId: string }) {
    this.tokenUrl = fixtureOAuthUrl(config.tokenUrl);
    this.redirectUri = fixtureOAuthUrl(config.redirectUri).toString();
    if (typeof config.clientId !== 'string' || !/^oauth-fixture-[A-Za-z0-9_-]{1,100}$/u.test(config.clientId)) {
      throw new SyntheticOAuthError('OAUTH_CONFIGURATION_INVALID', 503);
    }
    this.clientId = config.clientId;
  }
  private readonly clientId: string;

  exchange(code: string, verifier: string): Promise<SyntheticOAuthTokenSet> {
    return this.request(new URLSearchParams({
      grant_type: 'authorization_code', client_id: this.clientId, redirect_uri: this.redirectUri,
      code, code_verifier: verifier,
    }));
  }

  refresh(refreshToken: string): Promise<SyntheticOAuthTokenSet> {
    return this.request(new URLSearchParams({
      grant_type: 'refresh_token', client_id: this.clientId, refresh_token: refreshToken,
    }));
  }

  private async request(body: URLSearchParams): Promise<SyntheticOAuthTokenSet> {
    let value: unknown;
    try {
      const response = await fetch(this.tokenUrl, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(2500),
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body,
      });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        throw new SyntheticOAuthError('OAUTH_EXCHANGE_FAILED', 502);
      }
      value = JSON.parse(await boundedResponseText(response, 16 * 1024));
    } catch {
      throw new SyntheticOAuthError('OAUTH_EXCHANGE_FAILED', 502);
    }

    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntheticOAuthError('OAUTH_TOKEN_INVALID', 502);
    const payload = value as Record<string, unknown>;
    if (payload.token_type !== 'Bearer' || typeof payload.scope !== 'string' || payload.scope.length > 4096
      || typeof payload.account_id !== 'string' || typeof payload.access_token !== 'string'
      || typeof payload.expires_in !== 'number'
      || (payload.refresh_token !== undefined && typeof payload.refresh_token !== 'string')) {
      throw new SyntheticOAuthError('OAUTH_TOKEN_INVALID', 502);
    }
    const tokens: SyntheticOAuthTokenSet = {
      accountId: payload.account_id, scopes: payload.scope.split(' '), expiresIn: payload.expires_in,
      accessToken: payload.access_token, refreshToken: payload.refresh_token,
    };
    return Object.defineProperties(tokens, {
      accessToken: { value: payload.access_token, enumerable: false },
      refreshToken: { value: payload.refresh_token, enumerable: false },
    });
  }
}
