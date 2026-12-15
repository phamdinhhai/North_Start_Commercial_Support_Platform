/**
 * Google Ads Service Account protocol helpers (§13 / W8-E).
 *
 * Enforces:
 * - Strict PEM + cryptographic private key validation (rejects raw JSON keys fail-closed).
 * - Optional legacy developerToken validation (Google sunset Developer Tokens on Sept 9, 2026;
 *   if supplied, validates format fail-closed; if omitted, omits the legacy `developer-token` header).
 * - Real RS256 JWT assertion signing -> OAuth2 `jwt-bearer` access-token exchange
 *   (NEVER sends raw JSON key or raw unexchanged JWT as Google Ads API Bearer token).
 */

import { createPrivateKey, createSign } from 'node:crypto';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { GoogleAdsHttpFetcher, GoogleAdsHttpResponse } from './google-ads-oauth-connector.service';

export const LIVE_GOOGLE_OAUTH2_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const JWT_BEARER_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

const PEM_RE = /^-----BEGIN (?:RSA )?PRIVATE KEY-----\n([A-Za-z0-9+/=\n]{16,})\n-----END (?:RSA )?PRIVATE KEY-----$/;
const DEFAULT_TIMEOUT_MS = 10_000;

export class GoogleAdsSaProtocolError extends Error {
  constructor(
    readonly code: 'INPUT_INVALID' | 'TOKEN_VALIDATION_FAILED' | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID',
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GoogleAdsSaProtocolError';
  }
}

export function looksLikeRawJsonCredential(raw: string): boolean {
  const t = raw.trim();
  return t.startsWith('{') || t.includes('"private_key"') || t.includes('"client_email"');
}

/** Validates PEM structure AND cryptographic private key parsing without ever echoing secret material. */
export function validateGoogleAdsSaPrivateKey(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new GoogleAdsSaProtocolError('INPUT_INVALID', 400, 'privateKeyPem must be a PEM-formatted private key string');
  }
  if (looksLikeRawJsonCredential(raw)) {
    throw new GoogleAdsSaProtocolError('INPUT_INVALID', 400, 'Raw JSON service account key must not be passed directly; provide parsed PEM private key');
  }
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\\n/g, '\n').trim();
  if (normalized.length < 64 || normalized.length > 16384 || /[\x00-\x09\x0b-\x1f\x7f]/.test(normalized)) {
    throw new GoogleAdsSaProtocolError('INPUT_INVALID', 400, 'privateKeyPem format is invalid');
  }
  const match = PEM_RE.exec(normalized);
  if (!match) {
    throw new GoogleAdsSaProtocolError('INPUT_INVALID', 400, 'privateKeyPem must contain valid BEGIN/END PRIVATE KEY markers');
  }
  const body = match[1]!.replace(/\n/g, '');
  if (body.length < 16 || !/^[A-Za-z0-9+/]+=*$/.test(body)) {
    throw new GoogleAdsSaProtocolError('INPUT_INVALID', 400, 'privateKeyPem body must be valid base64');
  }
  try {
    createPrivateKey(normalized);
  } catch {
    throw new GoogleAdsSaProtocolError('TOKEN_VALIDATION_FAILED', 401, 'Service account private key failed cryptographic validation');
  }
  return normalized;
}

/** Validates optional legacy Google Ads developer-token header material (Sept 9, 2026 sunset: optional; fail-closed if malformed). */
export function validateOptionalGoogleAdsSaDeveloperToken(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  return validateGoogleAdsSaDeveloperToken(raw);
}

/** Validates Google Ads developer-token header material when supplied (fail-closed). */
export function validateGoogleAdsSaDeveloperToken(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new GoogleAdsSaProtocolError('INPUT_INVALID', 400, 'developerToken is required for Google Ads API requests');
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < 8 ||
    trimmed.length > 512 ||
    /[\s\x00-\x1f\x7f]/.test(trimmed) ||
    looksLikeRawJsonCredential(trimmed) ||
    trimmed.includes('BEGIN PRIVATE KEY')
  ) {
    throw new GoogleAdsSaProtocolError('INPUT_INVALID', 400, 'developerToken format is invalid');
  }
  return trimmed;
}

export function resolveGoogleAdsSaTokenEndpoint(
  executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  baseUrl: string,
): string {
  return executionMode === 'live'
    ? LIVE_GOOGLE_OAUTH2_TOKEN_URL
    : new URL('/oauth2/token', baseUrl).toString();
}

export function signGoogleAdsSaJwtAssertion(params: {
  readonly clientEmail: string;
  readonly privateKeyPem: string;
  readonly scopes: readonly string[];
  readonly audience: string;
  readonly now: () => Date;
}): string {
  try {
    const key = createPrivateKey(params.privateKeyPem);
    const iat = Math.floor(params.now().getTime() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claims = Buffer.from(
      JSON.stringify({
        iss: params.clientEmail,
        scope: params.scopes.join(' '),
        aud: params.audience,
        iat,
        exp: iat + 300,
      }),
    ).toString('base64url');
    const signingInput = `${header}.${claims}`;
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    return `${signingInput}.${signer.sign(key).toString('base64url')}`;
  } catch {
    throw new GoogleAdsSaProtocolError('TOKEN_VALIDATION_FAILED', 401, 'Unable to sign service account JWT assertion');
  }
}

export async function exchangeGoogleAdsSaAccessToken(params: {
  readonly fetcher: GoogleAdsHttpFetcher;
  readonly clientEmail: string;
  readonly privateKeyPem: string;
  readonly scopes: readonly string[];
  readonly tokenEndpoint: string;
  readonly now: () => Date;
  readonly timeoutMs?: number;
}): Promise<string> {
  const jwt = signGoogleAdsSaJwtAssertion({
    clientEmail: params.clientEmail,
    privateKeyPem: params.privateKeyPem,
    scopes: params.scopes,
    audience: params.tokenEndpoint,
    now: params.now,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let response: GoogleAdsHttpResponse;
  try {
    response = await params.fetcher(params.tokenEndpoint, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: `grant_type=${encodeURIComponent(JWT_BEARER_GRANT_TYPE)}&assertion=${encodeURIComponent(jwt)}`,
      redirect: 'error',
      signal: controller.signal,
    });
  } catch {
    throw new GoogleAdsSaProtocolError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Google OAuth2 token endpoint');
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new GoogleAdsSaProtocolError('TOKEN_VALIDATION_FAILED', 401, 'Google OAuth2 rejected the service account JWT assertion');
  }
  if (!response.ok) {
    throw new GoogleAdsSaProtocolError('PROVIDER_UNAVAILABLE', 502, `Google OAuth2 token endpoint returned HTTP ${response.status}`);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new GoogleAdsSaProtocolError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Google OAuth2 token endpoint');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new GoogleAdsSaProtocolError('PROVIDER_RESPONSE_INVALID', 502, 'OAuth2 token response must be a JSON object');
  }
  const record = payload as Record<string, unknown>;
  const accessToken = typeof record.access_token === 'string' ? record.access_token.trim() : '';
  if (
    accessToken.length < 8 ||
    accessToken.length > 4096 ||
    /[\s\x00-\x1f\x7f]/.test(accessToken) ||
    looksLikeRawJsonCredential(accessToken) ||
    accessToken.includes('BEGIN PRIVATE KEY') ||
    accessToken === jwt
  ) {
    throw new GoogleAdsSaProtocolError('TOKEN_VALIDATION_FAILED', 401, 'OAuth2 token exchange did not return a valid access_token');
  }
  return accessToken;
}
