import type { DiscoveredOAuthResource, OAuthFetcher } from './oauth-grant-lifecycle';

const CUSTOMER_ID_10_RE = /^\d{10}$/;
const MAX_GOOGLE_CUSTOMERS_TO_ENRICH = 20;
const MAX_TIKTOK_ADVERTISERS_PER_INFO_CALL = 100;

const GOOGLE_CUSTOMER_DETAIL_GAQL =
  'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.status, customer.manager FROM customer LIMIT 1';
const GOOGLE_MCC_CHILDREN_GAQL =
  'SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.time_zone, customer_client.status, customer_client.manager, customer_client.level FROM customer_client WHERE customer_client.level = 1 LIMIT 50';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeLabel(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128);
  return cleaned || fallback;
}

function safeMetaString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128);
  return cleaned || null;
}

function formatGoogleCustomerLabel(customerId: string): string {
  return `Google Ads ${customerId.slice(0, 3)}-${customerId.slice(3, 6)}-${customerId.slice(6)}`;
}

async function safeGaqlSearch(input: {
  readonly url: string;
  readonly query: string;
  readonly accessToken: string;
  readonly loginCustomerId?: string;
  readonly fetcher: OAuthFetcher;
  readonly signal: AbortSignal;
}): Promise<unknown[] | null> {
  try {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${input.accessToken}`,
    };
    if (input.loginCustomerId) headers['login-customer-id'] = input.loginCustomerId;
    const response = await input.fetcher(input.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: input.query }),
      redirect: 'error',
      signal: input.signal,
    });
    if (!response.ok) return null;
    const raw = await response.json();
    const serialized = JSON.stringify(raw);
    if (serialized.includes(input.accessToken)) return null;
    if (!isRecord(raw) || !Array.isArray(raw.results)) return null;
    return raw.results;
  } catch {
    return null;
  }
}

/**
 * Optionally enriches Google Ads `customers:listAccessibleCustomers` resources with
 * customer metadata (name, currency, timezone, status, manager) and, for MCC accounts
 * (`manager === true`), discovers level-1 `customer_client` child accounts with
 * `loginCustomerId` metadata. Gracefully falls back to base resources on any error/non-200.
 */
export async function enrichGoogleAdsDiscoveredCustomers(input: {
  readonly baseResources: readonly DiscoveredOAuthResource[];
  readonly accessToken: string;
  readonly apiVersion: string;
  readonly fetcher: OAuthFetcher;
  readonly signal: AbortSignal;
}): Promise<readonly DiscoveredOAuthResource[]> {
  if (input.baseResources.length === 0) return input.baseResources;

  const enriched: DiscoveredOAuthResource[] = [];
  const seenIds = new Set<string>(input.baseResources.map((r) => r.resourceId));
  const pendingMccs: { readonly id: string; readonly name: string }[] = [];
  const googleCapabilities = 'customer_hierarchy,campaigns,daily_insights';

  for (const base of input.baseResources.slice(0, MAX_GOOGLE_CUSTOMERS_TO_ENRICH)) {
    const searchUrl = `https://googleads.googleapis.com/${input.apiVersion}/customers/${encodeURIComponent(base.resourceId)}/googleAds:search`;
    const rows = await safeGaqlSearch({
      url: searchUrl,
      query: GOOGLE_CUSTOMER_DETAIL_GAQL,
      accessToken: input.accessToken,
      fetcher: input.fetcher,
      signal: input.signal,
    });
    const first = rows && rows.length > 0 && isRecord(rows[0]) ? rows[0] : null;
    const customer = first && isRecord(first.customer) ? first.customer : null;
    if (!customer) {
      enriched.push({
        ...base,
        metadata: { ...base.metadata, isQueryable: true, capabilities: googleCapabilities },
      });
      continue;
    }
    const descriptiveName = customer.descriptiveName ?? customer.descriptive_name;
    const currencyCode = safeMetaString(customer.currencyCode ?? customer.currency_code);
    const timeZone = safeMetaString(customer.timeZone ?? customer.time_zone);
    const status = safeMetaString(customer.status);
    const manager = typeof customer.manager === 'boolean' ? customer.manager : null;
    const displayName = sanitizeLabel(descriptiveName, base.displayName);
    const isManager = manager === true;
    const unavailableReason = isManager
      ? 'Google Ads MCC manager account cannot be queried for campaign insights directly; select a child client account.'
      : null;

    enriched.push({
      ...base,
      displayName,
      metadata: {
        ...base.metadata,
        ...(currencyCode !== null ? { currencyCode } : {}),
        ...(timeZone !== null ? { timeZone } : {}),
        ...(status !== null ? { status } : {}),
        ...(manager !== null ? { manager } : {}),
        isQueryable: !isManager,
        ...(unavailableReason ? { unavailableReason } : {}),
        capabilities: googleCapabilities,
      },
    });
    if (isManager) pendingMccs.push({ id: base.resourceId, name: displayName });
  }
  for (const remaining of input.baseResources.slice(MAX_GOOGLE_CUSTOMERS_TO_ENRICH)) {
    enriched.push(remaining);
  }

  for (const mcc of pendingMccs) {
    const mccId = mcc.id;
    const childUrl = `https://googleads.googleapis.com/${input.apiVersion}/customers/${encodeURIComponent(mccId)}/googleAds:search`;
    const rows = await safeGaqlSearch({
      url: childUrl,
      query: GOOGLE_MCC_CHILDREN_GAQL,
      accessToken: input.accessToken,
      loginCustomerId: mccId,
      fetcher: input.fetcher,
      signal: input.signal,
    });
    if (!rows) continue;
    for (const row of rows) {
      if (!isRecord(row)) continue;
      const client = isRecord(row.customerClient) ? row.customerClient : isRecord(row.customer_client) ? row.customer_client : null;
      if (!client) continue;
      const rawId = client.id !== undefined ? String(client.id).replace(/-/g, '').trim() : '';
      if (!CUSTOMER_ID_10_RE.test(rawId) || rawId === mccId || seenIds.has(rawId)) continue;
      seenIds.add(rawId);
      const currencyCode = safeMetaString(client.currencyCode ?? client.currency_code);
      const timeZone = safeMetaString(client.timeZone ?? client.time_zone);
      const status = safeMetaString(client.status);
      const manager = typeof client.manager === 'boolean' ? client.manager : false;
      const unavailableReason = manager
        ? 'Google Ads sub-MCC manager account cannot be queried directly; select a child client account.'
        : null;
      enriched.push({
        resourceId: rawId,
        displayName: sanitizeLabel(client.descriptiveName ?? client.descriptive_name, formatGoogleCustomerLabel(rawId)),
        resourceType: 'google_ads_customer',
        metadata: {
          resourceName: `customers/${rawId}`,
          loginCustomerId: mccId,
          parentOrgName: mcc.name,
          ...(currencyCode !== null ? { currencyCode } : {}),
          ...(timeZone !== null ? { timeZone } : {}),
          ...(status !== null ? { status } : {}),
          manager,
          isQueryable: !manager,
          ...(unavailableReason ? { unavailableReason } : {}),
          capabilities: googleCapabilities,
        },
      });
    }
  }

  return enriched;
}

/**
 * Optionally enriches TikTok `oauth2/advertiser/get/` resources with `advertiser/info/`
 * (`name`, `currency`, `status`, `timezone`). Gracefully falls back on non-200 or errors.
 */
export async function enrichTikTokDiscoveredAdvertisers(input: {
  readonly baseResources: readonly DiscoveredOAuthResource[];
  readonly accessToken: string;
  readonly fetcher: OAuthFetcher;
  readonly signal: AbortSignal;
}): Promise<readonly DiscoveredOAuthResource[]> {
  if (input.baseResources.length === 0) return input.baseResources;
  try {
    const ids = input.baseResources.slice(0, MAX_TIKTOK_ADVERTISERS_PER_INFO_CALL).map((r) => r.resourceId);
    const url = new URL('https://business-api.tiktok.com/open_api/v1.3/advertiser/info/');
    url.searchParams.set('advertiser_ids', JSON.stringify(ids));
    url.searchParams.set('fields', JSON.stringify(['name', 'currency', 'status', 'timezone']));
    const response = await input.fetcher(url.toString(), {
      method: 'GET',
      headers: { accept: 'application/json', 'Access-Token': input.accessToken },
      redirect: 'error',
      signal: input.signal,
    });
    if (!response.ok) return input.baseResources;
    const raw = await response.json();
    if (JSON.stringify(raw).includes(input.accessToken)) return input.baseResources;
    if (!isRecord(raw) || (typeof raw.code === 'number' && raw.code !== 0)) return input.baseResources;
    const list = isRecord(raw.data) && Array.isArray(raw.data.list) ? raw.data.list : null;
    if (!list) return input.baseResources;

    const infoById = new Map<string, Record<string, unknown>>();
    for (const item of list) {
      if (!isRecord(item)) continue;
      if (typeof item.advertiser_id !== 'string' && typeof item.advertiser_id !== 'number') continue;
      const id = String(item.advertiser_id).trim();
      if (id) infoById.set(id, item);
    }

    return input.baseResources.map((base) => {
      const info = infoById.get(base.resourceId);
      if (!info) return base;
      const currency = safeMetaString(info.currency);
      const timezone = safeMetaString(info.timezone);
      const status = safeMetaString(info.status);
      return {
        ...base,
        displayName: sanitizeLabel(info.name, base.displayName),
        metadata: {
          ...base.metadata,
          currency,
          timezone,
          status,
        },
      };
    });
  } catch {
    return input.baseResources;
  }
}
