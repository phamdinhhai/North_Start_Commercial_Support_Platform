/**
 * Production HTTP security headers & transport fail-closed validation.
 *
 * Applies defense-in-depth browser/transport headers on every response without
 * clobbering route-specific headers, and fails closed if production deployment
 * mode is configured with insecure HTTP public URLs or non-secure cookies.
 */

export class TransportSecurityConfigError extends Error {
  constructor(message: string) {
    super(`Production transport security invalid: ${message}`);
    this.name = 'TransportSecurityConfigError';
  }
}

export interface HeaderReplyLike {
  getHeader(name: string): unknown;
  header(name: string, value: string): unknown;
}

export interface SecurityHookHost {
  addHook(
    name: 'onSend',
    hook: (request: unknown, reply: HeaderReplyLike, payload: unknown) => Promise<unknown>,
  ): void;
}

export function isHttpsEnforced(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.NODE_ENV === 'production' ||
    env.DEPLOYMENT_MODE === 'production' ||
    env.HTTPS_ENFORCED === 'true'
  );
}

export function buildSecurityHeaders(env: NodeJS.ProcessEnv = process.env): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  };
  if (isHttpsEnforced(env)) {
    headers['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

export function validateProductionTransportConfig(env: NodeJS.ProcessEnv = process.env): void {
  const mode = (env.DEPLOYMENT_MODE ?? '').trim().toLowerCase();
  if (mode !== 'production') return;

  const publicUrl = (
    env.PUBLIC_BASE_URL ??
    env.OIDC_BROWSER_ORIGIN ??
    env.OIDC_REDIRECT_URI ??
    ''
  ).trim();
  if (!publicUrl) {
    throw new TransportSecurityConfigError(
      'PUBLIC_BASE_URL, OIDC_BROWSER_ORIGIN, or OIDC_REDIRECT_URI must be configured in production',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(publicUrl);
  } catch {
    throw new TransportSecurityConfigError(
      'PUBLIC_BASE_URL / OIDC_BROWSER_ORIGIN / OIDC_REDIRECT_URI is not a valid URL',
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new TransportSecurityConfigError(`production public URL must use https:// (got ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new TransportSecurityConfigError('production public URL must not contain credentials or fragment');
  }
  if ((env.COOKIE_SECURE ?? '').trim().toLowerCase() === 'false') {
    throw new TransportSecurityConfigError('COOKIE_SECURE=false is forbidden in production');
  }
}

export function registerProductionSecurityHeaders(
  host: SecurityHookHost,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const headers = buildSecurityHeaders(env);
  host.addHook('onSend', async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(headers)) {
      if (reply.getHeader(name) === undefined) {
        reply.header(name, value);
      }
    }
    return payload;
  });
}
