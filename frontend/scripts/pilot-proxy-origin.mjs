const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Validates that the local Vite pilot proxy backend target is a loopback origin
 * without credentials, path, query, or fragment.
 */
export function parsePilotBackendOrigin(rawBackendUrl) {
  const value = (rawBackendUrl ?? 'http://127.0.0.1:3000').trim();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('NORTH_START_BACKEND_URL must be a valid loopback origin');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !LOOPBACK_HOSTS.has(parsed.hostname) ||
      parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('NORTH_START_BACKEND_URL must be a loopback origin without path, query, or credentials');
  }
  return parsed.origin;
}

/**
 * Maps an exact loopback Vite dev-server Origin (matching the incoming HTTP Host header)
 * to the configured loopback backend Origin so backend BrowserSessionService CSRF checks
 * succeed during local dev-proxy sessions without weakening production same-origin checks.
 *
 * Returns undefined for missing, malformed, non-loopback, or cross-origin requests so the
 * backend receives the original untrusted/absent Origin and rejects with 403 CSRF_REQUIRED.
 */
export function resolveDevProxyOrigin(requestOrigin, requestHost, backendOrigin) {
  if (typeof requestOrigin !== 'string' || typeof requestHost !== 'string') return undefined;
  let parsedOrigin;
  let expectedDevOrigin;
  let parsedBackend;
  try {
    parsedOrigin = new URL(requestOrigin);
    expectedDevOrigin = new URL(`http://${requestHost}`);
    parsedBackend = new URL(backendOrigin);
  } catch {
    return undefined;
  }
  if (parsedOrigin.origin !== requestOrigin) return undefined;
  if (parsedOrigin.protocol !== 'http:' || !LOOPBACK_HOSTS.has(parsedOrigin.hostname)) return undefined;
  if (!LOOPBACK_HOSTS.has(expectedDevOrigin.hostname) || expectedDevOrigin.username || expectedDevOrigin.password ||
      expectedDevOrigin.pathname !== '/' || expectedDevOrigin.search || expectedDevOrigin.hash) {
    return undefined;
  }
  if ((parsedBackend.protocol !== 'http:' && parsedBackend.protocol !== 'https:') ||
      !LOOPBACK_HOSTS.has(parsedBackend.hostname) || parsedBackend.username || parsedBackend.password ||
      parsedBackend.pathname !== '/' || parsedBackend.search || parsedBackend.hash) {
    return undefined;
  }
  if (parsedOrigin.origin !== expectedDevOrigin.origin) return undefined;
  return parsedBackend.origin;
}

/**
 * Aligns an incoming local dev-proxy request's Origin header to the validated loopback
 * backend origin ONLY when the incoming request's Origin exactly matches the dev server's
 * own loopback Host. All other origins (missing, cross-origin, remote, malformed) pass
 * through untouched so backend CSRF checks reject them.
 */
export function alignDevProxyRequestOrigin(proxyReq, req, backendOrigin) {
  const aligned = resolveDevProxyOrigin(req.headers?.origin, req.headers?.host, backendOrigin);
  if (aligned) proxyReq.setHeader('origin', aligned);
}
