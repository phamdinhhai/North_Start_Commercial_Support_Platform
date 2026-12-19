import { sanitizeExternalAssetUrl } from './pancake-content-sanitizer';
import { buildConversationsUrl, dateRangeToUnixBounds, inferPancakePagePlatform, type PancakeConversationsDateQuery, type PancakeEndpointStrategy } from './pancake-token-http.helpers';
import {
  defaultPancakeFetcher, deterministicPancakeReceiptId, extractCustomerId, extractDisplayName, extractSafeId,
  isJwtToken, isRecord, normalizeConversationMessages, PANCAKE_PAGE_CAPABILITIES, PancakeTokenConnectorError,
  redactSensitiveUrlTokens, resolveAllowedPancakeBaseUrl, sanitizeText,
  type DiscoveredPancakePage, type NormalizedPancakeMessage, type PancakeHttpFetcher, type PancakeHttpResponse, type PancakeTokenConnectorErrorCode,
} from './pancake-token-normalize';

export {
  defaultPancakeFetcher, deterministicPancakeReceiptId, inferPancakePagePlatform, isJwtToken,
  PancakeTokenConnectorError, redactSensitiveUrlTokens, resolveAllowedPancakeBaseUrl,
  type DiscoveredPancakePage, type NormalizedPancakeMessage, type PancakeHttpFetcher, type PancakeHttpResponse, type PancakeTokenConnectorErrorCode,
};

const MAX_MESSAGES_PER_CONVERSATION = 300;
const PANCAKE_MESSAGES_PAGE_SIZE = 30;
const MAX_DISCOVERED_PAGES = 200;
const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_PANCAKE_PAGINATION_PAGES = 5;
export const MAX_PANCAKE_PAGINATION_PAGES = 30;

export type PancakeTokenHint = 'page-token' | 'account-jwt';

export interface FetchPancakeConversationsOptions {
  readonly sinceDate?: string;
  readonly untilDate?: string;
  readonly continuationCursor?: string | null;
  readonly maxThreadFetches?: number;
}

export interface PancakeConversationContextEnvelope {
  readonly conversationId: string;
  readonly rawConversation: Record<string, unknown> | null;
  readonly rawMessagesResponse: Record<string, unknown> | null;
}

export interface FetchPancakeConversationsResult {
  readonly conversationCount: number;
  readonly pagesProcessed: number;
  readonly truncated: boolean;
  readonly hasMore: boolean;
  readonly continuationCursor: string | null;
  readonly messages: NormalizedPancakeMessage[];
  readonly conversationContexts?: readonly PancakeConversationContextEnvelope[];
}

export interface PancakePageTokenGenerationOutcome {
  readonly token: string | null;
  readonly reason: string | null;
}

export async function discoverPancakePages(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  accessToken: string,
): Promise<DiscoveredPancakePage[]> {
  const url = new URL('/api/v1/pages', baseUrl);
  url.searchParams.set('access_token', accessToken);
  const payload = await executeBoundedGet(fetcher, url.toString(), accessToken);
  if (!isRecord(payload)) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);
  }
  if (payload.success === false) {
    throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Pancake rejected the provided access token');
  }

  const categorized = isRecord(payload.categorized) ? payload.categorized : null;
  const activatedPageIds = new Set<string>(
    categorized && Array.isArray(categorized.activated_page_ids)
      ? categorized.activated_page_ids.map((id) => extractSafeId(id)).filter((id): id is string => id !== null)
      : [],
  );
  const rawCategorizedActivated = categorized && Array.isArray(categorized.activated) ? (categorized.activated as unknown[]) : null;
  const rawTopPages = Array.isArray(payload.pages) ? (payload.pages as unknown[]) : Array.isArray(payload.data) ? (payload.data as unknown[]) : null;
  const rawInactivated = categorized && Array.isArray(categorized.inactivated) ? (categorized.inactivated as unknown[]) : [];
  const rawHidden = categorized && Array.isArray(categorized.hidden) ? (categorized.hidden as unknown[]) : [];
  const rawNoPermission = categorized && Array.isArray(categorized.nopermission) ? (categorized.nopermission as unknown[]) : [];
  const rawRestricted = categorized && Array.isArray(categorized.restricted) ? (categorized.restricted as unknown[]) : [];
  if (
    !rawCategorizedActivated && !rawTopPages && rawInactivated.length === 0 &&
    rawHidden.length === 0 && rawNoPermission.length === 0 && rawRestricted.length === 0
  ) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Pancake pages response missing page list');
  }

  const seen = new Set<string>();
  const pages: DiscoveredPancakePage[] = [];
  const pushPages = (items: readonly unknown[], forcedInactive: boolean, defaultActivated: boolean, reason: string | null) => {
    for (const item of items) {
      if (pages.length >= MAX_DISCOVERED_PAGES) break;
      if (!isRecord(item)) continue;
      const pageId = extractSafeId(item.id ?? item.page_id);
      if (!pageId || seen.has(pageId)) continue;
      seen.add(pageId);
      const rawName = typeof item.name === 'string' ? item.name : typeof item.page_name === 'string' ? item.page_name : pageId;
      const name = sanitizeText(rawName, 128) || pageId;
      const platform = inferPancakePagePlatform(pageId, item.platform);
      const avatarUrl = sanitizeExternalAssetUrl(item.avatar_url ?? item.avatar);
      const connected = typeof item.connected === 'boolean' ? item.connected : typeof item.is_connected === 'boolean' ? item.is_connected : false;
      const isActivated = forcedInactive
        ? false
        : typeof item.is_activated === 'boolean'
          ? item.is_activated
          : typeof item.isActivated === 'boolean'
            ? item.isActivated
            : activatedPageIds.size > 0
              ? activatedPageIds.has(pageId)
              : defaultActivated;
      const isQueryable = !forcedInactive && isActivated !== false;
      const unavailableReason = isQueryable ? null : (reason ?? 'Page is inactivated or restricted in Pancake and cannot be queried');
      const shopId = extractSafeId(item.shop_id ?? item.shopId);
      pages.push({ pageId, name, platform, ...(avatarUrl ? { avatarUrl } : {}), connected, isActivated, shopId, isQueryable, unavailableReason, capabilities: PANCAKE_PAGE_CAPABILITIES });
    }
  };
  if (rawCategorizedActivated) pushPages(rawCategorizedActivated, false, true, null);
  if (rawTopPages) pushPages(rawTopPages, false, true, null);
  pushPages(rawInactivated, true, false, 'Page is inactivated in Pancake; activate it in Pancake before syncing.');
  pushPages(rawHidden, true, false, 'Page is hidden in Pancake; unhide it before syncing.');
  pushPages(rawNoPermission, true, false, 'Missing page permission in Pancake; grant admin access before syncing.');
  pushPages(rawRestricted, true, false, 'Page access is restricted in Pancake; grant admin permissions before syncing.');
  return pages;
}

/**
 * Derives a narrow Page Access Token from a Pancake User Access Token via documented
 * `POST /api/v1/pages/:pageId/generate_page_access_token?access_token=...` (docs.pancake.biz).
 * Returns null if the token is already page-scoped or endpoint is unavailable so caller can safely fall back.
 */
export async function generatePancakePageAccessTokenDetailed(
  baseUrl: string, pageId: string, userAccessToken: string, httpFetch: PancakeHttpFetcher = (u, i) => fetch(u, i),
): Promise<PancakePageTokenGenerationOutcome> {
  const url = new URL(`/api/v1/pages/${encodeURIComponent(pageId)}/generate_page_access_token`, baseUrl);
  url.searchParams.set('page_id', pageId);
  url.searchParams.set('access_token', userAccessToken);
  for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const res = await httpFetch(url.toString(), { method: 'POST', headers: { accept: 'application/json' }, redirect: 'error', signal: controller.signal });
      if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
        await sleepMs(rateLimitBackoffMs(url.toString(), attempt));
        continue;
      }
      const body = await res.json().catch(() => null);
      const providerMsg = isRecord(body) && typeof body.message === 'string' ? sanitizeText(body.message, 160) : null;
      if (!res.ok) return { token: null, reason: providerMsg ?? `HTTP ${res.status}` };
      if (!isRecord(body) || body.success === false) return { token: null, reason: providerMsg ?? 'Pancake denied page token generation' };
      const rawToken = body.page_access_token ?? (isRecord(body.data) ? body.data.page_access_token : undefined);
      return typeof rawToken === 'string' && rawToken.trim().length >= 8 && rawToken.trim().length <= 4096
        ? { token: rawToken.trim(), reason: null }
        : { token: null, reason: 'Pancake did not return page_access_token' };
    } catch { return { token: null, reason: 'Unable to reach Pancake generate_page_access_token' }; }
    finally { clearTimeout(timer); }
  }
  return { token: null, reason: 'HTTP 429' };
}

export async function generatePancakePageAccessToken(
  baseUrl: string, pageId: string, userAccessToken: string, httpFetch: PancakeHttpFetcher = (u, i) => fetch(u, i),
): Promise<string | null> { return (await generatePancakePageAccessTokenDetailed(baseUrl, pageId, userAccessToken, httpFetch)).token; }

export async function probePancakeEndpoint(
  fetcher: PancakeHttpFetcher, baseUrl: string, pageId: string, token: string, tokenHint?: PancakeTokenHint,
): Promise<void> { await fetchConversationsPageWithFallback(fetcher, baseUrl, pageId, token, 0, undefined, tokenHint); }

export async function fetchPancakeConversations(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
  limit: number,
  conversationId?: string,
  maxMessages = 20,
  maxPages = DEFAULT_MAX_PANCAKE_PAGINATION_PAGES,
  options?: FetchPancakeConversationsOptions,
): Promise<FetchPancakeConversationsResult> {
  if (maxMessages < 1) throw new PancakeTokenConnectorError('INPUT_INVALID', 400);
  const boundedMaxPages = Math.min(Math.max(1, Math.trunc(maxPages)), MAX_PANCAKE_PAGINATION_PAGES);
  if (conversationId) {
    const exact = await fetchExactConversationMessages(fetcher, baseUrl, pageId, token, conversationId, maxMessages, boundedMaxPages);
    const displayName = extractDisplayName({}, conversationId, exact.rawResponse);
    const normalized = normalizeConversationMessages(exact.messages.slice(0, maxMessages), conversationId, pageId, displayName, undefined, undefined, exact.rawResponse);
    return {
      conversationCount: 1, pagesProcessed: exact.pagesProcessed, truncated: exact.truncated, hasMore: exact.truncated,
      continuationCursor: exact.truncated ? `current_count:${exact.nextOffset}` : null,
      messages: normalized.slice(0, maxMessages),
      conversationContexts: exact.rawResponse ? [{ conversationId, rawConversation: null, rawMessagesResponse: exact.rawResponse }] : [],
    };
  }

  const dateQuery = dateRangeToUnixBounds(options?.sinceDate, options?.untilDate);
  const collected: Record<string, unknown>[] = [];
  const seenConvIds = new Set<string>();
  let offset = options?.continuationCursor?.startsWith('offset:') ? Math.max(0, Number.parseInt(options.continuationCursor.slice(7), 10) || 0) : 0;
  let lastConversationId: string | undefined = options?.continuationCursor && !options.continuationCursor.startsWith('offset:') ? options.continuationCursor : undefined;
  let pagesProcessed = 0;
  let truncated = false;
  let resolvedStrategy: PancakeEndpointStrategy = isJwtToken(token) ? 'account-jwt' : 'page-token-v2';

  for (let page = 0; page < boundedMaxPages && collected.length < limit; page += 1) {
    const { record, strategy } = await fetchConversationsPageWithFallback(fetcher, baseUrl, pageId, token, offset, lastConversationId, undefined, dateQuery);
    resolvedStrategy = strategy;
    pagesProcessed += 1;
    const rawConversations = Array.isArray(record.conversations) ? record.conversations : Array.isArray(record.data) ? record.data : null;
    if (!rawConversations) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);
    if (rawConversations.length === 0) break;

    let newlySeen = 0;
    let batchLastId: string | undefined;
    for (const item of rawConversations) {
      if (!isRecord(item)) continue;
      const convId = extractSafeId(item.id ?? item.conversation_id);
      if (!convId) continue;
      batchLastId = convId;
      if ((extractSafeId(item.page_id) ?? pageId) !== pageId) {
        throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign page_id in response');
      }
      if (seenConvIds.has(convId)) continue;
      seenConvIds.add(convId);
      newlySeen += 1;
      collected.push(item);
      if (collected.length >= limit) {
        if (rawConversations.length > newlySeen || rawConversations.length >= 20) truncated = true;
        break;
      }
    }

    const nextOffset = offset + rawConversations.length;
    if (newlySeen === 0 || nextOffset <= offset) break;
    offset = nextOffset;
    if (strategy === 'page-token-v2') {
      if (!batchLastId || batchLastId === lastConversationId) break;
      lastConversationId = batchLastId;
    }
    if (page + 1 >= boundedMaxPages && collected.length < limit) truncated = true;
  }

  const bounded = collected.slice(0, limit);
  const maxThreadFetches = options?.maxThreadFetches !== undefined ? Math.max(1, Math.trunc(options.maxThreadFetches)) : bounded.length;
  const messages: NormalizedPancakeMessage[] = [];
  const conversationContexts: PancakeConversationContextEnvelope[] = [];
  let threadFetchCount = 0;
  let lastFetchedConvId: string | null = lastConversationId ?? null;

  for (const item of bounded) {
    const convId = extractSafeId(item.id ?? item.conversation_id)!;
    const inlineMsgs = Array.isArray(item.messages) ? item.messages.slice(0, MAX_MESSAGES_PER_CONVERSATION) : [];
    let resolvedMsgs: unknown[] = [];
    let rawMessagesResponse: Record<string, unknown> | null = null;

    if (threadFetchCount < maxThreadFetches) {
      threadFetchCount += 1;
      lastFetchedConvId = convId;
      const customerId = extractCustomerId(item);
      const threadResult = await fetchThreadMessagesGracefully(
        fetcher, baseUrl, pageId, convId, customerId, token, maxMessages, resolvedStrategy, boundedMaxPages,
      );
      if (threadResult.status === 'answered') {
        resolvedMsgs = threadResult.messages;
        rawMessagesResponse = threadResult.rawResponse;
        if (threadResult.truncated) truncated = true;
      } else if (threadResult.status === 'unimplemented_mock') {
        resolvedMsgs = inlineMsgs.filter(
          (m) => isRecord(m) && extractSafeId(m.id ?? m.message_id) !== null && (m.message !== undefined || m.original_message !== undefined || Array.isArray(m.attachments)),
        );
      }
    } else {
      truncated = true;
      break;
    }

    const displayName = extractDisplayName(item, convId, rawMessagesResponse);
    conversationContexts.push({ conversationId: convId, rawConversation: item, rawMessagesResponse });
    const normalizedThread = normalizeConversationMessages(resolvedMsgs, convId, pageId, displayName, undefined, item, rawMessagesResponse).slice(0, maxMessages);
    if (normalizedThread.length > 0) messages.push(...normalizedThread);
  }
  const continuationCursor = truncated
    ? (resolvedStrategy === 'page-token-v2' ? lastFetchedConvId : `offset:${offset}`)
    : null;
  return { conversationCount: bounded.length, pagesProcessed, truncated, hasMore: truncated, continuationCursor, messages, conversationContexts };
}

/**
 * Fetches Pancake Page Customers directory via official
 * `GET /api/public_api/v1/pages/{page_id}/page_customers` (openapi.yaml L1815).
 * Gracefully returns an empty array if the endpoint is unavailable or unsupported by the token/mock.
 */
export async function fetchPancakePageCustomers(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
  options: { readonly sinceDate?: string; readonly untilDate?: string; readonly maxPages?: number; readonly pageSize?: number } = {},
): Promise<readonly Record<string, unknown>[]> {
  const dateQuery = dateRangeToUnixBounds(options.sinceDate, options.untilDate);
  const nowSec = Math.floor(Date.now() / 1000);
  const untilSec = dateQuery.untilSec ?? nowSec;
  const sinceSec = dateQuery.sinceSec ?? Math.max(1, untilSec - 90 * 86_400);
  const pageSize = Math.max(1, Math.min(100, Math.trunc(options.pageSize ?? 100)));
  const maxPages = Math.max(1, Math.min(20, Math.trunc(options.maxPages ?? 10)));
  const strategy: PancakeEndpointStrategy = isJwtToken(token) ? 'account-jwt' : 'page-token-v1';
  const path = strategy === 'account-jwt'
    ? `/api/v1/pages/${encodeURIComponent(pageId)}/page_customers`
    : `/api/public_api/v1/pages/${encodeURIComponent(pageId)}/page_customers`;
  const collected: Record<string, unknown>[] = [];
  const seen = new Set<string>();

  for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
    try {
      const url = new URL(path, baseUrl);
      url.searchParams.set(strategy === 'account-jwt' ? 'access_token' : 'page_access_token', token);
      url.searchParams.set('since', String(sinceSec));
      url.searchParams.set('until', String(untilSec));
      url.searchParams.set('page_number', String(pageNumber));
      url.searchParams.set('page_size', String(pageSize));
      const payload = await executeBoundedGet(fetcher, url.toString(), token);
      if (!isRecord(payload) || payload.success === false) break;
      const items = Array.isArray(payload.customers) ? payload.customers : Array.isArray(payload.data) ? payload.data : null;
      if (!items || items.length === 0) break;
      let added = 0;
      for (const raw of items) {
        if (!isRecord(raw)) continue;
        const key = extractSafeId(raw.id ?? raw.page_customer_id ?? raw.fb_id ?? raw.psid ?? raw.customer_id);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        collected.push(raw);
        added += 1;
      }
      if (added === 0 || items.length < pageSize) break;
    } catch {
      break;
    }
  }
  return collected;
}

async function fetchExactConversationMessages(
  fetcher: PancakeHttpFetcher, baseUrl: string, pageId: string, token: string, conversationId: string, maxMessages: number, maxPages: number,
): Promise<{ messages: Record<string, unknown>[]; rawResponse: Record<string, unknown> | null; pagesProcessed: number; truncated: boolean; nextOffset: number }> {
  const collected: Record<string, unknown>[] = [];
  const seenMsgIds = new Set<string>();
  let offset = 0;
  let pagesProcessed = 0;
  let truncated = false;
  let preferredStrategy: PancakeEndpointStrategy | null = null;
  let lastRawResponse: Record<string, unknown> | null = null;

  for (let page = 0; page < maxPages && collected.length < maxMessages; page += 1) {
    const { rawMessages, rawResponse, strategy } = await fetchExactConversationPageWithFallback(
      fetcher, baseUrl, pageId, token, conversationId, offset, preferredStrategy,
    );
    preferredStrategy = strategy;
    lastRawResponse = rawResponse;
    pagesProcessed += 1;
    if (rawMessages.length === 0) break;

    let newlySeen = 0;
    for (const message of rawMessages) {
      if (!isRecord(message)) continue;
      if (typeof message.page_id === 'string' && message.page_id !== pageId) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign page_id in exact message');
      if (typeof message.conversation_id === 'string' && message.conversation_id !== conversationId) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign conversation_id in exact message');
      const msgId = extractSafeId(message.id ?? message.message_id);
      if (!msgId || seenMsgIds.has(msgId)) continue;
      seenMsgIds.add(msgId);
      newlySeen += 1;
      collected.push(message);
      if (collected.length >= maxMessages) {
        if (rawMessages.length > newlySeen) truncated = true;
        break;
      }
    }

    const nextOffset = offset + rawMessages.length;
    if (newlySeen === 0 || nextOffset <= offset) break;
    offset = nextOffset;
    if (page + 1 >= maxPages && collected.length < maxMessages) truncated = true;
  }

  return { messages: collected.slice(0, maxMessages), rawResponse: lastRawResponse, pagesProcessed, truncated, nextOffset: offset };
}

async function fetchExactConversationPageWithFallback(
  fetcher: PancakeHttpFetcher, baseUrl: string, pageId: string, token: string, conversationId: string, offset: number, preferredStrategy: PancakeEndpointStrategy | null,
): Promise<{ rawMessages: unknown[]; rawResponse: Record<string, unknown>; strategy: PancakeEndpointStrategy }> {
  const strategies: readonly PancakeEndpointStrategy[] = preferredStrategy
    ? [preferredStrategy]
    : isJwtToken(token) ? ['account-jwt', 'page-token-v1'] : ['page-token-v1', 'account-jwt'];
  let lastAuthError: PancakeTokenConnectorError | null = null;
  for (const strategy of strategies) {
    try {
      const path = strategy === 'account-jwt'
        ? `/api/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(conversationId)}/messages`
        : `/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(conversationId)}/messages`;
      const url = new URL(path, baseUrl);
      url.searchParams.set(strategy === 'account-jwt' ? 'access_token' : 'page_access_token', token);
      url.searchParams.set('current_count', String(offset));
      const payload = await executeBoundedGet(fetcher, url.toString(), token);
      if (!isRecord(payload)) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);
      if (payload.success === false) { lastAuthError = new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Pancake rejected the provided access token'); continue; }
      const messages = Array.isArray(payload.messages) ? payload.messages : Array.isArray(payload.data) ? payload.data : null;
      if (!messages) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Pancake exact conversation response missing messages');
      if (typeof payload.page_id === 'string' && payload.page_id !== pageId) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign page_id in exact conversation response');
      if (typeof payload.conversation_id === 'string' && payload.conversation_id !== conversationId) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign conversation_id in exact response');
      return { rawMessages: messages, rawResponse: payload, strategy };
    } catch (error) {
      if (error instanceof PancakeTokenConnectorError && error.code === 'TOKEN_VALIDATION_FAILED') { lastAuthError = error; continue; }
      throw error;
    }
  }
  throw lastAuthError ?? new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Pancake rejected the provided access token');
}

async function fetchConversationsPageWithFallback(
  fetcher: PancakeHttpFetcher, baseUrl: string, pageId: string, token: string, offset: number,
  lastConversationId?: string, tokenHint?: PancakeTokenHint, dateQuery?: PancakeConversationsDateQuery,
): Promise<{ record: Record<string, unknown>; strategy: PancakeEndpointStrategy }> {
  const strategies: readonly PancakeEndpointStrategy[] =
    tokenHint === 'page-token' ? ['page-token-v2', 'page-token-v1', 'account-jwt']
      : tokenHint === 'account-jwt' ? ['account-jwt', 'page-token-v2', 'page-token-v1']
        : isJwtToken(token) ? ['account-jwt', 'page-token-v2', 'page-token-v1'] : ['page-token-v2', 'page-token-v1', 'account-jwt'];
  let lastAuthError: PancakeTokenConnectorError | null = null;
  let lastNotFoundOrUnavailable: PancakeTokenConnectorError | null = null;

  for (const strategy of strategies) {
    try {
      const url = buildConversationsUrl(baseUrl, pageId, token, offset, strategy, lastConversationId, dateQuery);
      const payload = await executeBoundedGet(fetcher, url, token);
      if (!isRecord(payload)) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);
      if (payload.success === false) {
        const providerMsg = typeof payload.message === 'string' && payload.message.trim()
          ? `Pancake rejected the provided token (${sanitizeText(payload.message, 120)})` : 'Pancake rejected the provided token';
        throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 422, providerMsg);
      }
      return { record: payload, strategy };
    } catch (error) {
      if (error instanceof PancakeTokenConnectorError && error.code === 'TOKEN_VALIDATION_FAILED') { lastAuthError = error; continue; }
      if (error instanceof PancakeTokenConnectorError && error.code === 'PROVIDER_UNAVAILABLE' && /HTTP 404/.test(error.message)) { lastNotFoundOrUnavailable = error; continue; }
      throw error;
    }
  }
  throw lastAuthError ?? lastNotFoundOrUnavailable ?? new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Pancake rejected the provided token');
}

async function fetchThreadMessagesGracefully(
  fetcher: PancakeHttpFetcher, baseUrl: string, pageId: string, convId: string, customerId: string | null,
  token: string, maxMessages: number, strategy: PancakeEndpointStrategy = 'account-jwt', maxPages = DEFAULT_MAX_PANCAKE_PAGINATION_PAGES,
): Promise<{ readonly status: 'answered' | 'error' | 'unimplemented_mock'; readonly messages: unknown[]; readonly rawResponse: Record<string, unknown> | null; readonly truncated: boolean }> {
  try {
    const cap = Math.min(Math.max(1, maxMessages), MAX_MESSAGES_PER_CONVERSATION);
    const pageBudget = Math.max(1, Math.min(maxPages, Math.ceil(cap / PANCAKE_MESSAGES_PAGE_SIZE) + 1));
    const collected: unknown[] = [];
    const seenIds = new Set<string>();
    let currentCount = 0;
    let firstRawResponse: Record<string, unknown> | null = null;
    let truncated = false;
    const path = strategy === 'account-jwt'
      ? `/api/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(convId)}/messages`
      : `/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(convId)}/messages`;

    for (let page = 0; page < pageBudget; page += 1) {
      const url = new URL(path, baseUrl);
      url.searchParams.set(strategy === 'account-jwt' ? 'access_token' : 'page_access_token', token);
      if (customerId) url.searchParams.set('customer_id', customerId);
      url.searchParams.set('current_count', String(currentCount));
      const payload = await executeBoundedGet(fetcher, url.toString(), token);
      if (!isRecord(payload) || payload.success === false) {
        return page === 0 ? { status: 'error', messages: [], rawResponse: null, truncated: false } : { status: 'answered', messages: collected, rawResponse: firstRawResponse, truncated: true };
      }
      const rawArr = Array.isArray(payload.messages) ? payload.messages : Array.isArray(payload.data) ? payload.data : null;
      if (!rawArr) {
        if (page === 0 && Array.isArray(payload.conversations)) return { status: 'unimplemented_mock', messages: [], rawResponse: null, truncated: false };
        return page === 0 ? { status: 'error', messages: [], rawResponse: null, truncated: false } : { status: 'answered', messages: collected, rawResponse: firstRawResponse, truncated: false };
      }
      if (!firstRawResponse) firstRawResponse = payload;
      if (rawArr.length === 0) break;
      let newlyAdded = 0;
      for (const item of rawArr) {
        const msgId = isRecord(item) ? extractSafeId(item.id ?? item.message_id) : null;
        if (msgId && seenIds.has(msgId)) continue;
        if (msgId) seenIds.add(msgId);
        collected.push(item);
        newlyAdded += 1;
        if (collected.length >= cap) {
          if (rawArr.length > newlyAdded || rawArr.length >= PANCAKE_MESSAGES_PAGE_SIZE) truncated = true;
          break;
        }
      }
      if (collected.length >= cap) break;
      if (newlyAdded === 0 || rawArr.length < PANCAKE_MESSAGES_PAGE_SIZE) break;
      currentCount += rawArr.length;
      if (page + 1 >= pageBudget) truncated = true;
    }
    return { status: 'answered', messages: collected.slice(0, cap), rawResponse: firstRawResponse, truncated };
  } catch { return { status: 'error', messages: [], rawResponse: null, truncated: false }; }
}

const MAX_RATE_LIMIT_RETRIES = 2;
const rateLimitBackoffMs = (url: string, attempt: number): number =>
  (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost') ? 10 : 450) * (attempt + 1);
const sleepMs = async (ms: number): Promise<void> => { if (ms > 0) await new Promise((r) => setTimeout(r, ms)); };

async function executeBoundedGet(fetcher: PancakeHttpFetcher, url: string, token: string): Promise<unknown> {
  let response: PancakeHttpResponse | null = null;
  for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try { response = await fetcher(url, { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error', signal: controller.signal }); }
    catch { throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Pancake endpoint'); }
    finally { clearTimeout(timer); }
    if (response.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) { await sleepMs(rateLimitBackoffMs(url, attempt)); continue; }
    break;
  }
  if (!response) throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Pancake endpoint');
  if (response.status === 429) throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 429, 'Pancake rate limit exceeded (HTTP 429); retry shortly');
  if (response.status === 401 || response.status === 403) throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Pancake rejected the provided token');
  if (!response.ok) throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 502, `Pancake endpoint returned HTTP ${response.status}`);
  let payload: unknown;
  try { payload = await response.json(); }
  catch { throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Pancake endpoint'); }
  const serialized = JSON.stringify(payload);
  if (serialized.includes(token) || serialized.includes(encodeURIComponent(token))) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
  }
  return payload;
}
