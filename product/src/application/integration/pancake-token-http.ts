import { createHash } from 'node:crypto';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';

const DEFAULT_LIVE_BASE_URL = 'https://pages.fm';
const ALLOWED_LIVE_ORIGINS = new Set(['https://pages.fm', 'https://pos.pages.fm', 'https://api.pancake.vn']);
const JWT_TOKEN_RE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_MESSAGES_PER_CONVERSATION = 50;
const MAX_THREAD_MESSAGE_FETCHES = 10;
const THREAD_MESSAGES_LIMIT = 20;
const MAX_DISCOVERED_PAGES = 200;
const MAX_UTTERANCE_LENGTH = 4096;
const DEFAULT_TIMEOUT_MS = 10_000;

export type PancakeTokenConnectorErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INPUT_INVALID'
  | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED'
  | 'TOKEN_VALIDATION_FAILED'
  | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED'
  | 'CREDENTIAL_REVOKED'
  | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_RESPONSE_INVALID'
  | 'SOURCE_INTEGRATION_DISABLED';

/**
 * Redacts query-parameter tokens (`access_token`, `page_access_token`, `api_key`, `token`, `secret`)
 * and sensitive auth headers (`Authorization: Bearer ...`, `x-api-key: ...`,
 * `x-pancake-page-access-token: ...`, `x-pancake-user-access-token: ...`) from URLs/error strings.
 */
export function redactSensitiveUrlTokens(input: string): string {
  return input
    .replace(/([?&](?:access_token|page_access_token|api_key|token|secret)=)[^&#\s"'`]+/gi, '$1[REDACTED]')
    .replace(/((?:authorization\s*[:=]\s*bearer\s+))[^\s"'`,;]+/gi, '$1[REDACTED]')
    .replace(/((?:x-api-key\s*[:=]\s*))[^\s"'`,;]+/gi, '$1[REDACTED]')
    .replace(/((?:x-pancake-(?:page|user)-access-token\s*[:=]\s*))[^\s"'`,;]+/gi, '$1[REDACTED]');
}

export class PancakeTokenConnectorError extends Error {
  constructor(readonly code: PancakeTokenConnectorErrorCode, readonly status: number, message?: string) {
    super(redactSensitiveUrlTokens(message ?? code));
    this.name = 'PancakeTokenConnectorError';
  }
}

export interface PancakeHttpResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly json: () => Promise<unknown>;
}

export type PancakeHttpFetcher = (
  url: string,
  init: { readonly method: 'GET'; readonly headers: Record<string, string>; readonly redirect: 'error'; readonly signal?: AbortSignal },
) => Promise<PancakeHttpResponse>;

export interface NormalizedPancakeMessage {
  readonly messageId: string;
  readonly conversationId: string;
  readonly pageId: string;
  readonly utterance: string;
  readonly speaker: 'customer' | 'staff' | 'unknown';
  readonly occurredAt: string | null;
  readonly displayName: string;
}

export interface DiscoveredPancakePage {
  readonly pageId: string;
  readonly name: string;
  readonly platform: string | null;
  readonly connected: boolean;
  readonly isActivated: boolean;
  readonly shopId: string | null;
}

type PancakeEndpointStrategy = 'account-jwt' | 'page-token';

export const defaultPancakeFetcher: PancakeHttpFetcher = async (url, init) => {
  try {
    const response = await fetch(url, init);
    return { status: response.status, ok: response.ok, json: () => response.json() };
  } catch (error) {
    const detail = error instanceof Error ? redactSensitiveUrlTokens(error.message) : 'Network error';
    throw new Error(`Pancake HTTP fetch failed: ${detail}`);
  }
};

export function isJwtToken(token: string): boolean {
  return JWT_TOKEN_RE.test(token);
}

/**
 * Validates and normalizes the Pancake base URL according to runtime execution mode.
 * Fails closed against arbitrary SSRF targets:
 * - synthetic: strictly http://127.0.0.1[:port] (no credentials, query, hash, or path)
 * - live: strictly official allowlisted HTTPS origins (pages.fm, pos.pages.fm, api.pancake.vn)
 */
export function resolveAllowedPancakeBaseUrl(
  executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  rawBaseUrl?: string,
): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) {
      throw new PancakeTokenConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be http://127.0.0.1 in synthetic mode');
    }
    const parsed = parseSafeUrl(candidate);
    if (
      parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' ||
      parsed.username || parsed.password || parsed.search || parsed.hash ||
      (parsed.pathname !== '/' && parsed.pathname !== '')
    ) {
      throw new PancakeTokenConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1');
    }
    return parsed.origin;
  }

  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (
    parsed.protocol !== 'https:' || parsed.username || parsed.password ||
    parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '') ||
    !ALLOWED_LIVE_ORIGINS.has(parsed.origin)
  ) {
    throw new PancakeTokenConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows official Pancake HTTPS origins');
  }
  return parsed.origin;
}

function parseSafeUrl(raw: string): URL {
  try {
    return new URL(raw);
  } catch {
    throw new PancakeTokenConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format');
  }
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
    throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake rejected the provided access token');
  }

  const categorized = isRecord(payload.categorized) ? payload.categorized : null;
  const fromActivated = Boolean(categorized && Array.isArray(categorized.activated));
  const rawPages = fromActivated
    ? (categorized!.activated as unknown[])
    : Array.isArray(payload.pages)
      ? payload.pages
      : Array.isArray(payload.data)
        ? payload.data
        : null;
  if (!rawPages) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Pancake pages response missing page list');
  }

  const pages: DiscoveredPancakePage[] = [];
  for (const item of rawPages.slice(0, MAX_DISCOVERED_PAGES)) {
    if (!isRecord(item)) continue;
    const pageId = extractSafeId(item.id ?? item.page_id);
    if (!pageId) continue;
    const rawName = typeof item.name === 'string' ? item.name : typeof item.page_name === 'string' ? item.page_name : pageId;
    const name = sanitizeText(rawName, 128) || pageId;
    const platform = typeof item.platform === 'string' ? sanitizeText(item.platform, 64) || null : null;
    const connected = typeof item.connected === 'boolean'
      ? item.connected
      : typeof item.is_connected === 'boolean'
        ? item.is_connected
        : false;
    const isActivated = typeof item.is_activated === 'boolean'
      ? item.is_activated
      : typeof item.isActivated === 'boolean'
        ? item.isActivated
        : fromActivated;
    const shopId = extractSafeId(item.shop_id ?? item.shopId);
    pages.push({ pageId, name, platform, connected, isActivated, shopId });
  }
  return pages;
}

export async function probePancakeEndpoint(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
): Promise<void> {
  await fetchConversationsPayloadWithFallback(fetcher, baseUrl, pageId, token, 1);
}

export async function fetchPancakeConversations(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
  limit: number,
  conversationId?: string,
  maxMessages = 20,
): Promise<{ conversationCount: number; messages: NormalizedPancakeMessage[] }> {
  if (conversationId) {
    const exact = await fetchExactConversationPayload(fetcher, baseUrl, pageId, token, conversationId, maxMessages);
    return normalizeTargetedConversation(exact, pageId, conversationId, maxMessages);
  }
  const { record, strategy } = await fetchConversationsPayloadWithFallback(fetcher, baseUrl, pageId, token, limit);
  const rawConversations = Array.isArray(record.conversations)
    ? record.conversations
    : Array.isArray(record.data) ? record.data : null;
  if (!rawConversations) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);

  const bounded = rawConversations
    .filter(item => !conversationId || (isRecord(item) && extractSafeId(item.id ?? item.conversation_id) === conversationId))
    .slice(0, limit);
  if (conversationId && bounded.length !== 1) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Approved conversation was not returned');
  }
  const messages: NormalizedPancakeMessage[] = [];
  let threadFetchCount = 0;

  for (const item of bounded) {
    if (!isRecord(item)) continue;
    const convId = extractSafeId(item.id ?? item.conversation_id);
    if (!convId) continue;
    if ((extractSafeId(item.page_id) ?? pageId) !== pageId) {
      throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign page_id in response');
    }
    const displayName = extractDisplayName(item, convId);
    const inlineMsgs = Array.isArray(item.messages) ? item.messages.slice(0, MAX_MESSAGES_PER_CONVERSATION) : [];
    let resolvedMsgs = inlineMsgs;

    if (resolvedMsgs.length === 0 && strategy === 'account-jwt' && threadFetchCount < MAX_THREAD_MESSAGE_FETCHES) {
      const customerId = extractCustomerId(item);
      if (customerId) {
        threadFetchCount += 1;
        resolvedMsgs = await fetchThreadMessagesGracefully(fetcher, baseUrl, pageId, convId, customerId, token);
      }
    }

    const normalizedThread = normalizeConversationMessages(resolvedMsgs, convId, pageId, displayName, item.updated_at).slice(0, maxMessages);
    if (normalizedThread.length > 0) {
      messages.push(...normalizedThread);
    } else {
      if (maxMessages < 1) throw new PancakeTokenConnectorError('INPUT_INVALID', 400);
      messages.push({
        messageId: extractSafeId(item.last_message_id) ?? `conv-head:${convId}`,
        conversationId: convId,
        pageId,
        utterance: extractUtterance(item.snippet ?? item.last_message),
        speaker: 'customer',
        occurredAt: normalizeTimestamp(item.updated_at ?? item.inserted_at),
        displayName,
      });
    }
  }
  return { conversationCount: bounded.length, messages };
}

async function fetchExactConversationPayload(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
  conversationId: string,
  maxMessages: number,
): Promise<{ record: Record<string, unknown>; strategy: PancakeEndpointStrategy }> {
  const strategies: readonly PancakeEndpointStrategy[] = isJwtToken(token)
    ? ['account-jwt', 'page-token']
    : ['page-token', 'account-jwt'];
  let lastAuthError: PancakeTokenConnectorError | null = null;
  for (const strategy of strategies) {
    try {
      const path = strategy === 'account-jwt'
        ? `/api/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(conversationId)}/messages`
        : `/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(conversationId)}/messages`;
      const url = new URL(path, baseUrl);
      url.searchParams.set(strategy === 'account-jwt' ? 'access_token' : 'page_access_token', token);
      url.searchParams.set('current_count', String(maxMessages));
      const payload = await executeBoundedGet(fetcher, url.toString(), token);
      if (!isRecord(payload)) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);
      if (payload.success === false) {
        lastAuthError = new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake rejected the provided access token');
        continue;
      }
      const messages = Array.isArray(payload.messages) ? payload.messages : Array.isArray(payload.data) ? payload.data : null;
      if (!messages) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Pancake exact conversation response missing messages');
      if (typeof payload.page_id === 'string' && payload.page_id !== pageId) {
        throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign page_id in exact conversation response');
      }
      if (typeof payload.conversation_id === 'string' && payload.conversation_id !== conversationId) {
        throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign conversation_id in exact response');
      }
      if (messages.length > maxMessages) {
        throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider exceeded the approved message bound');
      }
      for (const message of messages) {
        if (isRecord(message)) {
          if (typeof message.page_id === 'string' && message.page_id !== pageId) {
            throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign page_id in exact message');
          }
          if (typeof message.conversation_id === 'string' && message.conversation_id !== conversationId) {
            throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign conversation_id in exact message');
          }
        }
      }
      return { record: { success: true, conversations: [{ id: conversationId, page_id: pageId, messages }] }, strategy };
    } catch (error) {
      if (error instanceof PancakeTokenConnectorError && error.code === 'TOKEN_VALIDATION_FAILED') {
        lastAuthError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastAuthError ?? new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake rejected the provided access token');
}

function normalizeTargetedConversation(
  exact: { record: Record<string, unknown>; strategy: PancakeEndpointStrategy },
  pageId: string,
  conversationId: string,
  maxMessages: number,
): { conversationCount: number; messages: NormalizedPancakeMessage[] } {
  const first = (exact.record.conversations as unknown[])[0];
  const rawMessages = isRecord(first) && Array.isArray(first.messages) ? first.messages : [];
  const normalized = normalizeConversationMessages(rawMessages.slice(0, maxMessages), conversationId, pageId, conversationId, null);
  return { conversationCount: 1, messages: normalized.slice(0, maxMessages) };
}

export function deterministicPancakeReceiptId(pageId: string, conversationId: string, messageId: string): string {
  return `pk-tok-${createHash('sha256').update(`${pageId}\0${conversationId}\0${messageId}`, 'utf8').digest('hex').slice(0, 32)}`;
}

async function fetchConversationsPayloadWithFallback(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
  limit: number,
): Promise<{ record: Record<string, unknown>; strategy: PancakeEndpointStrategy }> {
  const strategies: readonly PancakeEndpointStrategy[] = isJwtToken(token)
    ? ['account-jwt', 'page-token']
    : ['page-token', 'account-jwt'];
  let lastAuthError: PancakeTokenConnectorError | null = null;

  for (const strategy of strategies) {
    try {
      const url = buildConversationsUrl(baseUrl, pageId, token, limit, strategy);
      const payload = await executeBoundedGet(fetcher, url, token);
      if (!isRecord(payload)) {
        throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);
      }
      if (payload.success === false) {
        throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake rejected the provided token');
      }
      return { record: payload, strategy };
    } catch (error) {
      if (error instanceof PancakeTokenConnectorError && error.code === 'TOKEN_VALIDATION_FAILED') {
        lastAuthError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastAuthError ?? new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake rejected the provided token');
}

function buildConversationsUrl(
  baseUrl: string,
  pageId: string,
  token: string,
  limit: number,
  strategy: PancakeEndpointStrategy,
): string {
  const path = strategy === 'account-jwt'
    ? `/api/v1/pages/${encodeURIComponent(pageId)}/conversations`
    : `/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations`;
  const url = new URL(path, baseUrl);
  url.searchParams.set(strategy === 'account-jwt' ? 'access_token' : 'page_access_token', token);
  url.searchParams.set('current_count', String(limit));
  return url.toString();
}

async function fetchThreadMessagesGracefully(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  convId: string,
  customerId: string,
  token: string,
): Promise<unknown[]> {
  try {
    const url = new URL(
      `/api/v1/pages/${encodeURIComponent(pageId)}/conversations/${encodeURIComponent(convId)}/messages`,
      baseUrl,
    );
    url.searchParams.set('access_token', token);
    url.searchParams.set('customer_id', customerId);
    url.searchParams.set('current_count', String(THREAD_MESSAGES_LIMIT));
    const payload = await executeBoundedGet(fetcher, url.toString(), token);
    if (!isRecord(payload) || payload.success === false) return [];
    const list = Array.isArray(payload.messages)
      ? payload.messages
      : Array.isArray(payload.data)
        ? payload.data
        : [];
    return list.slice(0, MAX_MESSAGES_PER_CONVERSATION);
  } catch {
    return [];
  }
}

function normalizeConversationMessages(
  rawMsgs: readonly unknown[],
  convId: string,
  pageId: string,
  displayName: string,
  convUpdatedAt: unknown,
): NormalizedPancakeMessage[] {
  const normalized: NormalizedPancakeMessage[] = [];
  for (const rawMsg of rawMsgs) {
    if (!isRecord(rawMsg)) continue;
    const msgId = extractSafeId(rawMsg.id ?? rawMsg.message_id);
    if (!msgId) continue;
    normalized.push({
      messageId: msgId,
      conversationId: convId,
      pageId,
      utterance: extractUtterance(rawMsg.message ?? rawMsg.original_message ?? rawMsg.snippet),
      speaker: extractSpeaker(rawMsg, pageId),
      occurredAt: normalizeTimestamp(rawMsg.inserted_at ?? rawMsg.updated_at ?? convUpdatedAt),
      displayName,
    });
  }
  return normalized;
}

async function executeBoundedGet(fetcher: PancakeHttpFetcher, url: string, token: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  let response: PancakeHttpResponse;
  try {
    response = await fetcher(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: controller.signal,
    });
  } catch {
    throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Pancake endpoint');
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401 || response.status === 403) {
    throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake rejected the provided token');
  }
  if (!response.ok) {
    throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 502, `Pancake endpoint returned HTTP ${response.status}`);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Pancake endpoint');
  }
  const serialized = JSON.stringify(payload);
  if (serialized.includes(token) || serialized.includes(encodeURIComponent(token))) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
  }
  return payload;
}

function extractSafeId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return !trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f]/.test(trimmed) ? null : trimmed;
}

function extractCustomerId(conv: Record<string, unknown>): string | null {
  if (Array.isArray(conv.customers) && conv.customers.length > 0 && isRecord(conv.customers[0])) {
    const firstId = extractSafeId(conv.customers[0].id);
    if (firstId) return firstId;
  }
  return extractSafeId(conv.customer_id);
}

function extractDisplayName(conv: Record<string, unknown>, convId: string): string {
  const firstCustomerName =
    Array.isArray(conv.customers) && conv.customers.length > 0 && isRecord(conv.customers[0]) && typeof conv.customers[0].name === 'string'
      ? conv.customers[0].name
      : undefined;
  const from = isRecord(conv.from) && typeof conv.from.name === 'string' ? conv.from.name : undefined;
  const candidate = typeof conv.customer_name === 'string'
    ? conv.customer_name
    : firstCustomerName ?? from ?? `Pancake ${convId}`;
  return sanitizeText(candidate, 128) || `Pancake ${convId}`;
}

function sanitizeText(value: string, maxLen: number): string {
  return value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

function extractUtterance(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, MAX_UTTERANCE_LENGTH) : '';
}

function extractSpeaker(msg: Record<string, unknown>, pageId: string): 'customer' | 'staff' | 'unknown' {
  const from = isRecord(msg.from) ? msg.from : null;
  if (from && typeof from.id === 'string') return from.id === pageId ? 'staff' : 'customer';
  if (msg.is_from_page === true) return 'staff';
  if (msg.is_from_page === false) return 'customer';
  return 'unknown';
}

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
