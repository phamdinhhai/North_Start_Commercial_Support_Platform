import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { OAuth2CredentialBundle } from '../../ports/connector-credential-bundle';
import { resolveGoogleAdsApiVersion, resolveMetaGraphApiVersion } from './ads-protocol-helpers';
import { enrichGoogleAdsDiscoveredCustomers, enrichTikTokDiscoveredAdvertisers } from './oauth-discovery-enrichment';
import type {
  DeploymentOAuthClientConfig,
  StrategicOAuthConnectorId,
  StrategicOAuthProviderDefinition,
} from './oauth-provider-descriptors';

export interface OAuthHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export type OAuthFetcher = (url: string, init?: RequestInit) => Promise<OAuthHttpResponse>;

export interface DiscoveredOAuthResource {
  readonly resourceId: string;
  readonly displayName: string;
  readonly resourceType:
    | 'google_ads_customer'
    | 'meta_ad_account'
    | 'meta_page'
    | 'tiktok_advertiser'
    | 'zalo_oa';
  readonly metadata: Readonly<Record<string, string | number | boolean | null>>;
}

export interface PendingGrantSecretPayload {
  readonly oauthClientId?: string;
  readonly oauthConfigSource?: 'workspace' | 'deployment';
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly tokenType: string;
  readonly pageAccessTokens?: Readonly<Record<string, string>>;
}

export interface PendingOAuthGrantRecord {
  readonly grantId: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly connectorId: StrategicOAuthConnectorId;
  readonly grantedScopes: readonly string[];
  readonly tokenExpiresAt: string | null;
  readonly hasRefreshToken: boolean;
  readonly expiresAtMs: number;
  readonly sealedPayload: Buffer;
  discoveredResources: readonly DiscoveredOAuthResource[] | null;
}

export interface PendingGrantStoreOptions {
  readonly now: () => number;
  readonly ttlMs?: number;
  readonly maxGrants?: number;
}

export type PendingGrantLookupResult =
  | { readonly ok: true; readonly grant: PendingOAuthGrantRecord }
  | { readonly ok: false; readonly reason: 'not_found' | 'expired' | 'mismatch' };

const DEFAULT_GRANT_TTL_MS = 15 * 60 * 1000;
const DEFAULT_MAX_GRANTS = 250;
const SECRET_FIELD_RE = /^[^\s\x00-\x1f\x7f]{8,512}$/;
const CUSTOMER_ID_10_RE = /^\d{10}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeLabel(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128);
  return cleaned || fallback;
}

/**
 * Process-local bounded encrypted store for pending OAuth grants awaiting resource selection
 * and connection activation.
 *
 * Security invariants:
 * - Token payloads are sealed in memory with a per-process AES-256-GCM key bound to `(grantId, workspaceId, userId, connectorId)` AAD.
 * - Strict TTL (default 15m), bounded capacity, single-use activation lock, and explicit cancellation.
 * - Durability is honestly disclosed as `process_local_single_instance`.
 */
export class PendingOAuthGrantStore {
  readonly durability = 'process_local_single_instance' as const;
  private readonly encryptionKey = randomBytes(32);
  private readonly grants = new Map<string, PendingOAuthGrantRecord>();
  private readonly activating = new Set<string>();
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxGrants: number;

  constructor(options: PendingGrantStoreOptions) {
    this.now = options.now;
    this.ttlMs = options.ttlMs ?? DEFAULT_GRANT_TTL_MS;
    this.maxGrants = options.maxGrants ?? DEFAULT_MAX_GRANTS;
  }

  create(input: {
    readonly workspaceId: string;
    readonly userId: string;
    readonly connectorId: StrategicOAuthConnectorId;
    readonly grantedScopes: readonly string[];
    readonly tokenExpiresAt: string | null;
    readonly payload: PendingGrantSecretPayload;
  }): PendingOAuthGrantRecord {
    this.pruneExpired();
    if (this.grants.size >= this.maxGrants) {
      const oldest = this.grants.keys().next().value;
      if (oldest !== undefined) this.grants.delete(oldest);
    }
    const grantId = randomBytes(24).toString('base64url');
    const expiresAtMs = this.now() + this.ttlMs;
    const aad = this.aadFor(grantId, input.workspaceId, input.userId, input.connectorId);
    const record: PendingOAuthGrantRecord = {
      grantId,
      workspaceId: input.workspaceId,
      userId: input.userId,
      connectorId: input.connectorId,
      grantedScopes: Object.freeze([...input.grantedScopes]),
      tokenExpiresAt: input.tokenExpiresAt,
      hasRefreshToken: Boolean(input.payload.refreshToken),
      expiresAtMs,
      sealedPayload: this.seal(input.payload, aad),
      discoveredResources: null,
    };
    this.grants.set(grantId, record);
    return record;
  }

  lookup(grantId: string, actor: AuthContext): PendingGrantLookupResult {
    const record = this.grants.get(grantId);
    if (!record) return { ok: false, reason: 'not_found' };
    if (this.now() >= record.expiresAtMs) {
      this.grants.delete(grantId);
      return { ok: false, reason: 'expired' };
    }
    if (record.workspaceId !== actor.workspaceId || record.userId !== actor.userId) {
      return { ok: false, reason: 'mismatch' };
    }
    return { ok: true, grant: record };
  }

  openPayload(record: PendingOAuthGrantRecord): PendingGrantSecretPayload {
    const aad = this.aadFor(record.grantId, record.workspaceId, record.userId, record.connectorId);
    return this.open(record.sealedPayload, aad);
  }

  updateDiscovery(
    record: PendingOAuthGrantRecord,
    resources: readonly DiscoveredOAuthResource[],
    pageAccessTokens?: Readonly<Record<string, string>>,
  ): void {
    record.discoveredResources = Object.freeze([...resources]);
    if (pageAccessTokens && Object.keys(pageAccessTokens).length > 0) {
      const current = this.openPayload(record);
      const aad = this.aadFor(record.grantId, record.workspaceId, record.userId, record.connectorId);
      const updated = this.seal({ ...current, pageAccessTokens: { ...pageAccessTokens } }, aad);
      this.grants.set(record.grantId, { ...record, sealedPayload: updated });
    }
  }

  tryAcquireActivationLock(grantId: string): boolean {
    if (this.activating.has(grantId)) return false;
    this.activating.add(grantId);
    return true;
  }

  releaseActivationLock(grantId: string): void {
    this.activating.delete(grantId);
  }

  consume(grantId: string): void {
    this.activating.delete(grantId);
    this.grants.delete(grantId);
  }

  cancel(grantId: string, actor: AuthContext): PendingGrantLookupResult {
    const lookedUp = this.lookup(grantId, actor);
    if (!lookedUp.ok) return lookedUp;
    this.consume(grantId);
    return lookedUp;
  }

  private pruneExpired(): void {
    const current = this.now();
    for (const [id, record] of this.grants.entries()) {
      if (current >= record.expiresAtMs) {
        this.grants.delete(id);
        this.activating.delete(id);
      }
    }
  }

  private aadFor(grantId: string, workspaceId: string, userId: string, connectorId: string): Buffer {
    return Buffer.from(JSON.stringify(['oauth-pending-grant/v1', grantId, workspaceId, userId, connectorId]), 'utf8');
  }

  private seal(payload: PendingGrantSecretPayload, aad: Buffer): Buffer {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, nonce);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
  }

  private open(sealed: Buffer, aad: Buffer): PendingGrantSecretPayload {
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, sealed.subarray(0, 12));
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8'),
    ) as PendingGrantSecretPayload;
  }
}

export interface ProviderDiscoveryResult {
  readonly resources: readonly DiscoveredOAuthResource[];
  readonly pageAccessTokens?: Readonly<Record<string, string>>;
}

export async function discoverProviderResources(input: {
  readonly provider: StrategicOAuthProviderDefinition;
  readonly config: DeploymentOAuthClientConfig;
  readonly accessToken: string;
  readonly developerToken?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetcher: OAuthFetcher;
  readonly timeoutMs: number;
}): Promise<{ readonly ok: true; readonly data: ProviderDiscoveryResult } | { readonly ok: false; readonly status: number; readonly reason: string }> {
  const { provider, config, accessToken, developerToken, env, fetcher, timeoutMs } = input;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const googleAdsVersion = provider.resourceDiscoveryKind === 'google_ads_accessible_customers' ? resolveGoogleAdsApiVersion(env) : undefined;
    const { url, headers } = buildDiscoveryRequest(provider, config, accessToken, developerToken, env);
    const response = await fetcher(url, { method: 'GET', headers, redirect: 'error', signal: controller.signal });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, status: 401, reason: `Provider rejected OAuth token during ${provider.resourceDiscoveryKind} discovery` };
    }
    if (!response.ok) {
      return { ok: false, status: 502, reason: `Provider discovery endpoint returned HTTP ${response.status}` };
    }
    const raw = await response.json();
    if (provider.connectorId !== 'meta-lead-ads-oauth' && JSON.stringify(raw).includes(accessToken)) {
      return { ok: false, status: 502, reason: 'Provider discovery response failed secret-echo safety check' };
    }
    const parsed = parseDiscoveryResponse(provider, raw);
    if (!parsed.ok) return parsed;
    if (provider.resourceDiscoveryKind === 'google_ads_accessible_customers' && developerToken?.trim()) {
      const resources = await enrichGoogleAdsDiscoveredCustomers({
        baseResources: parsed.data.resources, accessToken, developerToken,
        apiVersion: googleAdsVersion ?? resolveGoogleAdsApiVersion(env), fetcher, signal: controller.signal,
      });
      return { ok: true, data: { ...parsed.data, resources } };
    }
    if (provider.resourceDiscoveryKind === 'tiktok_advertisers') {
      const resources = await enrichTikTokDiscoveredAdvertisers({
        baseResources: parsed.data.resources, accessToken, fetcher, signal: controller.signal,
      });
      return { ok: true, data: { ...parsed.data, resources } };
    }
    return parsed;
  } catch {
    return { ok: false, status: 502, reason: 'Provider resource discovery request failed' };
  } finally {
    clearTimeout(timer);
  }
}

function buildDiscoveryRequest(
  provider: StrategicOAuthProviderDefinition,
  config: DeploymentOAuthClientConfig,
  accessToken: string,
  developerToken?: string,
  env?: NodeJS.ProcessEnv,
): { readonly url: string; readonly headers: Record<string, string> } {
  switch (provider.resourceDiscoveryKind) {
    case 'meta_ad_accounts':
      return {
        url: `https://graph.facebook.com/${resolveMetaGraphApiVersion(env)}/me/adaccounts?fields=id,name,account_status,currency,timezone_name`,
        headers: { accept: 'application/json', authorization: `Bearer ${accessToken}` },
      };
    case 'meta_pages_and_lead_forms':
      return {
        url: `https://graph.facebook.com/${resolveMetaGraphApiVersion(env)}/me/accounts?fields=id,name,access_token`,
        headers: { accept: 'application/json', authorization: `Bearer ${accessToken}` },
      };
    case 'google_ads_accessible_customers': {
      const headers: Record<string, string> = {
        accept: 'application/json',
        authorization: `Bearer ${accessToken}`,
      };
      if (developerToken?.trim()) headers['developer-token'] = developerToken.trim();
      return {
        url: `https://googleads.googleapis.com/${resolveGoogleAdsApiVersion(env)}/customers:listAccessibleCustomers`,
        headers,
      };
    }
    case 'tiktok_advertisers': {
      const url = new URL('https://business-api.tiktok.com/open_api/v1.3/oauth2/advertiser/get/');
      url.searchParams.set('app_id', config.clientId);
      url.searchParams.set('secret', config.clientSecret);
      return {
        url: url.toString(),
        headers: { accept: 'application/json', 'Access-Token': accessToken },
      };
    }
    case 'zalo_oa_profile':
      return {
        url: 'https://openapi.zalo.me/v2.0/oa/getoa',
        headers: { accept: 'application/json', access_token: accessToken },
      };
  }
}

function parseDiscoveryResponse(
  provider: StrategicOAuthProviderDefinition,
  raw: unknown,
): { readonly ok: true; readonly data: ProviderDiscoveryResult } | { readonly ok: false; readonly status: number; readonly reason: string } {
  if (!isRecord(raw)) return { ok: false, status: 502, reason: 'Provider discovery payload was not a JSON object' };

  if (provider.resourceDiscoveryKind === 'meta_ad_accounts') {
    if (!Array.isArray(raw.data)) return { ok: false, status: 502, reason: 'Meta adaccounts response missing data array' };
    const resources: DiscoveredOAuthResource[] = [];
    for (const item of raw.data) {
      if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
      const resourceId = item.id.trim();
      resources.push({
        resourceId,
        displayName: sanitizeLabel(item.name, resourceId),
        resourceType: 'meta_ad_account',
        metadata: {
          accountStatus: typeof item.account_status === 'number' ? item.account_status : null,
          currency: typeof item.currency === 'string' ? item.currency : null,
          timezoneName: typeof item.timezone_name === 'string' ? item.timezone_name : null,
        },
      });
    }
    return { ok: true, data: { resources } };
  }

  if (provider.resourceDiscoveryKind === 'meta_pages_and_lead_forms') {
    if (!Array.isArray(raw.data)) return { ok: false, status: 502, reason: 'Meta accounts response missing data array' };
    const resources: DiscoveredOAuthResource[] = [];
    const pageAccessTokens: Record<string, string> = {};
    for (const item of raw.data) {
      if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
      const resourceId = item.id.trim();
      const pageToken = typeof item.access_token === 'string' && item.access_token.trim() ? item.access_token.trim() : null;
      if (pageToken) pageAccessTokens[resourceId] = pageToken;
      // Never expose raw page access_token in public DiscoveredOAuthResource!
      resources.push({
        resourceId,
        displayName: sanitizeLabel(item.name, resourceId),
        resourceType: 'meta_page',
        metadata: { hasPageToken: pageToken !== null },
      });
    }
    return { ok: true, data: { resources, pageAccessTokens } };
  }

  if (provider.resourceDiscoveryKind === 'google_ads_accessible_customers') {
    const names = Array.isArray(raw.resourceNames) ? raw.resourceNames : [];
    const resources: DiscoveredOAuthResource[] = [];
    for (const entry of names) {
      if (typeof entry !== 'string') continue;
      const match = /^customers\/(\d{10})$/.exec(entry.trim());
      if (!match) continue;
      const customerId = match[1];
      resources.push({
        resourceId: customerId,
        displayName: `Google Ads ${customerId.slice(0, 3)}-${customerId.slice(3, 6)}-${customerId.slice(6)}`,
        resourceType: 'google_ads_customer',
        metadata: { resourceName: `customers/${customerId}` },
      });
    }
    return { ok: true, data: { resources } };
  }

  if (provider.resourceDiscoveryKind === 'tiktok_advertisers') {
    if (typeof raw.code === 'number' && raw.code !== 0) {
      return { ok: false, status: 502, reason: 'TikTok advertiser discovery returned a non-zero error code' };
    }
    const list = isRecord(raw.data) && Array.isArray(raw.data.list) ? raw.data.list : null;
    if (!list) return { ok: false, status: 502, reason: 'TikTok advertiser discovery missing data.list array' };
    const resources: DiscoveredOAuthResource[] = [];
    for (const item of list) {
      if (!isRecord(item) || (typeof item.advertiser_id !== 'string' && typeof item.advertiser_id !== 'number')) continue;
      const resourceId = String(item.advertiser_id).trim();
      if (!resourceId) continue;
      resources.push({
        resourceId,
        displayName: sanitizeLabel(item.advertiser_name, resourceId),
        resourceType: 'tiktok_advertiser',
        metadata: {},
      });
    }
    return { ok: true, data: { resources } };
  }

  // zalo_oa_profile
  if (typeof raw.error === 'number' && raw.error !== 0) {
    return { ok: false, status: 502, reason: 'Zalo OA discovery returned a non-zero error code' };
  }
  if (!isRecord(raw.data) || (typeof raw.data.oa_id !== 'string' && typeof raw.data.oa_id !== 'number')) {
    return { ok: false, status: 502, reason: 'Zalo OA getoa response missing data.oa_id' };
  }
  const oaId = String(raw.data.oa_id).trim();
  return {
    ok: true,
    data: {
      resources: [
        {
          resourceId: oaId,
          displayName: sanitizeLabel(raw.data.name, `Zalo OA ${oaId}`),
          resourceType: 'zalo_oa',
          metadata: { isVerified: typeof raw.data.is_verified === 'boolean' ? raw.data.is_verified : null },
        },
      ],
    },
  };
}

export function buildActivatedOAuthBundle(input: {
  readonly provider: StrategicOAuthProviderDefinition;
  readonly resourceId: string;
  readonly payload: PendingGrantSecretPayload;
  readonly grantedScopes: readonly string[];
  readonly tokenExpiresAt: string | null;
  readonly additionalCredentials?: Readonly<Record<string, string>>;
  readonly discoveredLoginCustomerId?: string | null;
  readonly apiBaseUrl?: string;
}): { readonly ok: true; readonly bundle: OAuth2CredentialBundle & Record<string, unknown> } | { readonly ok: false; readonly reason: string } {
  const { provider, resourceId, payload, grantedScopes, tokenExpiresAt, additionalCredentials, discoveredLoginCustomerId } = input;
  const baseUrl = input.apiBaseUrl ?? provider.defaultApiBaseUrl;
  const base: OAuth2CredentialBundle = {
    strategy: 'oauth2-bundle',
    accessToken: payload.accessToken,
    ...(payload.refreshToken ? { refreshToken: payload.refreshToken } : {}),
    tokenType: 'Bearer',
    scopes: grantedScopes,
    expiresAt: tokenExpiresAt,
  };

  if (provider.connectorId === 'google-ads-oauth') {
    const devToken = (additionalCredentials?.developerToken ?? '').trim();
    if (!SECRET_FIELD_RE.test(devToken)) {
      return { ok: false, reason: 'Google Ads activation requires a valid developerToken (8-512 non-whitespace chars)' };
    }
    const rawLogin = (additionalCredentials?.loginCustomerId ?? discoveredLoginCustomerId ?? '').trim().replace(/-/g, '');
    if (rawLogin && !CUSTOMER_ID_10_RE.test(rawLogin)) {
      return { ok: false, reason: 'loginCustomerId must be a 10-digit Google Ads customer ID' };
    }
    return {
      ok: true,
      bundle: {
        ...base,
        customerId: resourceId,
        loginCustomerId: rawLogin || null,
        developerToken: devToken,
        baseUrl,
      },
    };
  }
  if (provider.connectorId === 'meta-ads-oauth') {
    return {
      ok: true,
      bundle: { ...base, adAccountId: resourceId, businessId: 'unspecified', baseUrl },
    };
  }
  if (provider.connectorId === 'meta-lead-ads-oauth') {
    const pageToken = payload.pageAccessTokens?.[resourceId];
    return {
      ok: true,
      bundle: {
        ...base,
        accessToken: pageToken ?? payload.accessToken,
        refreshToken: payload.refreshToken ?? payload.accessToken,
        pageId: resourceId,
        baseUrl,
      },
    };
  }
  if (provider.connectorId === 'tiktok-ads-oauth') {
    return { ok: true, bundle: { ...base, advertiserId: resourceId, baseUrl } };
  }
  return { ok: true, bundle: { ...base, oaId: resourceId, baseUrl } };
}
