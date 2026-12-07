import { createHash } from 'node:crypto';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';

const DEFAULT_LIVE_BASE_URL = 'https://pages.fm';
const ALLOWED_LIVE_ORIGINS = new Set(['https://pages.fm', 'https://pos.pages.fm', 'https://api.pancake.vn']);
const MAX_MESSAGES_PER_CONVERSATION = 50;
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

export class PancakeTokenConnectorError extends Error {
  constructor(readonly code: PancakeTokenConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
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

export const defaultPancakeFetcher: PancakeHttpFetcher = async (url, init) => {
  const response = await fetch(url, init);
  return { status: response.status, ok: response.ok, json: () => response.json() };
};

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

export async function probePancakeEndpoint(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
): Promise<void> {
  const url = new URL(`/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations`, baseUrl);
  url.searchParams.set('page_access_token', token);
  url.searchParams.set('current_count', '1');
  const payload = await executeBoundedGet(fetcher, url.toString(), token);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);
  }
  if ((payload as Record<string, unknown>).success === false) {
    throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake rejected the provided token');
  }
}

export async function fetchPancakeConversations(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
  limit: number,
): Promise<{ conversationCount: number; messages: NormalizedPancakeMessage[] }> {
  const url = new URL(`/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations`, baseUrl);
  url.searchParams.set('page_access_token', token);
  url.searchParams.set('current_count', String(limit));

  const payload = await executeBoundedGet(fetcher, url.toString(), token);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);
  }
  const record = payload as Record<string, unknown>;
  if (record.success === false) {
    throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake rejected the stored token');
  }
  const rawConversations = Array.isArray(record.conversations)
    ? record.conversations
    : Array.isArray(record.data) ? record.data : null;
  if (!rawConversations) throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502);

  const bounded = rawConversations.slice(0, limit);
  const messages: NormalizedPancakeMessage[] = [];
  for (const item of bounded) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const conv = item as Record<string, unknown>;
    const convId = extractSafeId(conv.id ?? conv.conversation_id);
    if (!convId) continue;
    if ((extractSafeId(conv.page_id) ?? pageId) !== pageId) {
      throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign page_id in response');
    }
    const displayName = extractDisplayName(conv, convId);
    const rawMsgs = Array.isArray(conv.messages) ? conv.messages.slice(0, MAX_MESSAGES_PER_CONVERSATION) : [];
    if (rawMsgs.length > 0) {
      for (const rawMsg of rawMsgs) {
        if (!rawMsg || typeof rawMsg !== 'object' || Array.isArray(rawMsg)) continue;
        const m = rawMsg as Record<string, unknown>;
        const msgId = extractSafeId(m.id ?? m.message_id);
        if (!msgId) continue;
        messages.push({
          messageId: msgId,
          conversationId: convId,
          pageId,
          utterance: extractUtterance(m.message ?? m.original_message ?? m.snippet),
          speaker: extractSpeaker(m, pageId),
          occurredAt: normalizeTimestamp(m.inserted_at ?? m.updated_at ?? conv.updated_at),
          displayName,
        });
      }
    } else {
      messages.push({
        messageId: extractSafeId(conv.last_message_id) ?? `conv-head:${convId}`,
        conversationId: convId,
        pageId,
        utterance: extractUtterance(conv.snippet ?? conv.last_message),
        speaker: 'customer',
        occurredAt: normalizeTimestamp(conv.updated_at ?? conv.inserted_at),
        displayName,
      });
    }
  }
  return { conversationCount: bounded.length, messages };
}

export function deterministicPancakeReceiptId(pageId: string, conversationId: string, messageId: string): string {
  return `pk-tok-${createHash('sha256').update(`${pageId}\0${conversationId}\0${messageId}`, 'utf8').digest('hex').slice(0, 32)}`;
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
    throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake rejected the page access token');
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
  if (JSON.stringify(payload).includes(token)) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
  }
  return payload;
}

function extractSafeId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return !trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f]/.test(trimmed) ? null : trimmed;
}

function extractDisplayName(conv: Record<string, unknown>, convId: string): string {
  const from = conv.from && typeof conv.from === 'object' && !Array.isArray(conv.from)
    ? (conv.from as Record<string, unknown>).name : undefined;
  const candidate = typeof conv.customer_name === 'string'
    ? conv.customer_name : typeof from === 'string' ? from : `Pancake ${convId}`;
  return candidate.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128) || `Pancake ${convId}`;
}

function extractUtterance(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, MAX_UTTERANCE_LENGTH) : '';
}

function extractSpeaker(msg: Record<string, unknown>, pageId: string): 'customer' | 'staff' | 'unknown' {
  const from = msg.from && typeof msg.from === 'object' && !Array.isArray(msg.from) ? (msg.from as Record<string, unknown>) : null;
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
