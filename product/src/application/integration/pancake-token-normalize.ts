import { createHash } from 'node:crypto';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { SourceObservation } from '../../ports/source-observation';
import type { ScopedPilotResourceBounds } from './provider-scoped-activation';
import {
  classifyPancakeContentType,
  describePancakeAttachmentFallback,
  extractPancakeAttachments,
  extractPancakeConversationMetadata,
  sanitizePancakeHtmlContent,
  type PancakeConversationReferral,
  type PancakeMessageAttachment,
  type PancakeMessageContentType,
} from './pancake-content-sanitizer';

const DEFAULT_LIVE_BASE_URL = 'https://pages.fm';
const ALLOWED_LIVE_ORIGINS = new Set(['https://pages.fm', 'https://pos.pages.fm', 'https://api.pancake.vn']);
const JWT_TOKEN_RE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_UTTERANCE_LENGTH = 4096;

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
  init: { readonly method: 'GET' | 'POST'; readonly headers: Record<string, string>; readonly redirect: 'error'; readonly signal?: AbortSignal },
) => Promise<PancakeHttpResponse>;

export interface NormalizedPancakeMessage {
  readonly messageId: string;
  readonly conversationId: string;
  readonly pageId: string;
  readonly utterance: string;
  readonly speaker: 'customer' | 'staff' | 'unknown';
  readonly occurredAt: string | null;
  readonly displayName: string;
  readonly contentType?: PancakeMessageContentType;
  readonly attachments?: readonly PancakeMessageAttachment[];
  readonly hadHtml?: boolean;
  readonly channel?: string | null;
  readonly tags?: readonly string[];
  readonly customerAvatarUrl?: string | null;
  readonly referral?: PancakeConversationReferral | null;
  readonly replyToMessageId?: string | null;
}

export const PANCAKE_PAGE_CAPABILITIES: readonly string[] = Object.freeze([
  'pages',
  'conversations',
  'messages',
  'customers',
  'tags',
]);

export interface DiscoveredPancakePage {
  readonly pageId: string;
  readonly name: string;
  readonly platform: string | null;
  readonly connected: boolean;
  readonly isActivated: boolean;
  readonly shopId: string | null;
  readonly isQueryable: boolean;
  readonly unavailableReason: string | null;
  readonly capabilities: readonly string[];
}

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

export function deterministicPancakeReceiptId(pageId: string, conversationId: string, messageId: string): string {
  return `pk-tok-${createHash('sha256').update(`${pageId}\0${conversationId}\0${messageId}`, 'utf8').digest('hex').slice(0, 32)}`;
}

export function normalizeConversationMessages(
  rawMsgs: readonly unknown[],
  convId: string,
  pageId: string,
  displayName: string,
  convUpdatedAt: unknown,
  rawConversation?: Record<string, unknown>,
): NormalizedPancakeMessage[] {
  const normalized: NormalizedPancakeMessage[] = [];
  const baseConvMeta = rawConversation ? extractPancakeConversationMetadata(rawConversation) : null;
  for (const rawMsg of rawMsgs) {
    if (!isRecord(rawMsg)) continue;
    const msgId = extractSafeId(rawMsg.id ?? rawMsg.message_id);
    if (!msgId) continue;
    const rawText = rawMsg.message ?? rawMsg.original_message ?? rawMsg.snippet;
    const sanitized = sanitizePancakeHtmlContent(rawText, MAX_UTTERANCE_LENGTH);
    const attachments = extractPancakeAttachments(rawMsg);
    const isRemoved = rawMsg.is_removed === true || rawMsg.is_deleted === true;
    const contentType = classifyPancakeContentType(sanitized.text, attachments, isRemoved);
    const utterance = sanitized.text || (attachments.length > 0 ? describePancakeAttachmentFallback(attachments) : '');
    const msgMeta = rawConversation
      ? extractPancakeConversationMetadata(rawConversation, rawMsg)
      : extractPancakeConversationMetadata({}, rawMsg);
    const replyToMessageId = extractSafeId(
      rawMsg.parent_id ??
        rawMsg.reply_to ??
        (isRecord(rawMsg.replied_message) ? rawMsg.replied_message.id : undefined),
    );
    normalized.push({
      messageId: msgId,
      conversationId: convId,
      pageId,
      utterance,
      speaker: extractSpeaker(rawMsg, pageId),
      occurredAt: normalizeTimestamp(rawMsg.inserted_at ?? rawMsg.updated_at ?? convUpdatedAt),
      displayName,
      contentType,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(sanitized.hadHtml ? { hadHtml: true } : {}),
      ...(msgMeta.channel ?? baseConvMeta?.channel ? { channel: msgMeta.channel ?? baseConvMeta?.channel } : {}),
      ...(baseConvMeta && baseConvMeta.tags.length > 0 ? { tags: baseConvMeta.tags } : {}),
      ...(baseConvMeta?.customerAvatarUrl ? { customerAvatarUrl: baseConvMeta.customerAvatarUrl } : {}),
      ...(msgMeta.referral ?? baseConvMeta?.referral ? { referral: msgMeta.referral ?? baseConvMeta?.referral } : {}),
      ...(replyToMessageId ? { replyToMessageId } : {}),
    });
  }
  return normalized;
}

export function extractSafeId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return !trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f]/.test(trimmed) ? null : trimmed;
}

export function extractCustomerId(conv: Record<string, unknown>): string | null {
  if (Array.isArray(conv.customers) && conv.customers.length > 0 && isRecord(conv.customers[0])) {
    const firstId = extractSafeId(conv.customers[0].id);
    if (firstId) return firstId;
  }
  return extractSafeId(conv.customer_id);
}

export function extractDisplayName(conv: Record<string, unknown>, convId: string): string {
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

export function sanitizeText(value: string, maxLen: number): string {
  return value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

export function extractUtterance(value: unknown): string {
  return sanitizePancakeHtmlContent(value, MAX_UTTERANCE_LENGTH).text;
}

function extractSpeaker(msg: Record<string, unknown>, pageId: string): 'customer' | 'staff' | 'unknown' {
  const from = isRecord(msg.from) ? msg.from : null;
  if (from && typeof from.id === 'string') return from.id === pageId ? 'staff' : 'customer';
  if (msg.is_from_page === true) return 'staff';
  if (msg.is_from_page === false) return 'customer';
  return 'unknown';
}

export function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export const PANCAKE_SOURCE_ERROR_MAP: Readonly<Record<string, [PancakeTokenConnectorErrorCode, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404],
  UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403],
  INPUT_INVALID: ['INPUT_INVALID', 400],
  SOURCE_TRUST_INVALID: ['INPUT_INVALID', 400],
  SOURCE_NATIVE_INVALID: ['INPUT_INVALID', 400],
  SOURCE_SCOPE_MISMATCH: ['PROVIDER_EXECUTION_DISABLED', 403],
};

export const PANCAKE_BROKER_ERROR_MAP: Readonly<Record<string, [PancakeTokenConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409],
  CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403],
  CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403],
  CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};

export function resolveEnforcedPancakeSyncBounds(
  bounds: ScopedPilotResourceBounds | null,
  pageId: string,
  requested: { readonly limit?: number; readonly conversationId?: string; readonly maxMessages?: number },
): { readonly limit: number; readonly conversationId?: string; readonly maxMessages: number } {
  if (bounds?.allowedPageIds && !bounds.allowedPageIds.includes(pageId)) {
    throw new PancakeTokenConnectorError('FORBIDDEN', 403, 'Page is not permitted by the workspace scoped pilot allowlist');
  }
  let conversationId = requested.conversationId;
  if (bounds?.allowedConversationIds) {
    if (conversationId !== undefined) {
      if (!bounds.allowedConversationIds.includes(conversationId)) {
        throw new PancakeTokenConnectorError('FORBIDDEN', 403, 'Conversation is not permitted by the workspace scoped pilot allowlist');
      }
    } else if (bounds.allowedConversationIds.length === 1) {
      conversationId = bounds.allowedConversationIds[0];
    } else {
      throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'conversationId is required when workspace allowlist restricts conversations');
    }
  }
  if (conversationId !== undefined && requested.limit !== undefined && requested.limit !== 1) {
    throw new PancakeTokenConnectorError('INPUT_INVALID', 400, 'conversation-targeted sync requires limit=1');
  }
  if (bounds?.maxConversations != null && requested.limit !== undefined && requested.limit > bounds.maxConversations) {
    throw new PancakeTokenConnectorError('FORBIDDEN', 403, 'Requested limit exceeds workspace scoped pilot bound');
  }
  if (bounds?.maxMessages != null && requested.maxMessages !== undefined && requested.maxMessages > bounds.maxMessages) {
    throw new PancakeTokenConnectorError('FORBIDDEN', 403, 'Requested maxMessages exceeds workspace scoped pilot bound');
  }
  const defaultLimit = conversationId !== undefined ? 1 : 20;
  const limit = bounds?.maxConversations != null
    ? Math.min(requested.limit ?? defaultLimit, bounds.maxConversations)
    : (requested.limit ?? defaultLimit);
  const maxMessages = bounds?.maxMessages != null
    ? Math.min(requested.maxMessages ?? 20, bounds.maxMessages)
    : (requested.maxMessages ?? 20);
  return { limit, conversationId, maxMessages };
}

export function buildPancakeSourceObservation(input: {
  readonly connectorId: string;
  readonly pageId: string;
  readonly route: 'pancake-page-api' | 'pancake-synthetic';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly observedAt: string;
  readonly msg: NormalizedPancakeMessage;
}): SourceObservation {
  const { connectorId, pageId, route, executionMode, observedAt, msg } = input;
  return {
    schemaVersion: 1,
    provider: 'pancake',
    route,
    accountId: pageId,
    synthetic: executionMode !== 'live',
    sourceAuthority: executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture',
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
    receiptId: deterministicPancakeReceiptId(pageId, msg.conversationId, msg.messageId),
    native: {
      system: 'pancake',
      pageId,
      conversationId: msg.conversationId,
      messageId: msg.messageId,
      eventId: null,
      revision: null,
    },
    observedAt,
    occurredAt: msg.occurredAt,
    lifecycle: 'upsert-observed',
    displayName: msg.displayName,
    rawPayload: {
      utterance: msg.utterance,
      speaker: msg.speaker,
      original: {
        connector: connectorId,
        authStrategy: 'page-access-token',
        executionMode,
        conversationId: msg.conversationId,
        messageId: msg.messageId,
        ...(msg.contentType ? { contentType: msg.contentType } : {}),
        ...(msg.attachments && msg.attachments.length > 0 ? { attachments: msg.attachments } : {}),
        ...(msg.hadHtml ? { hadHtml: true } : {}),
        ...(msg.channel ? { channel: msg.channel } : {}),
        ...(msg.tags && msg.tags.length > 0 ? { tags: msg.tags } : {}),
        ...(msg.customerAvatarUrl ? { customerAvatarUrl: msg.customerAvatarUrl } : {}),
        ...(msg.referral ? { referral: msg.referral } : {}),
        ...(msg.replyToMessageId ? { replyToMessageId: msg.replyToMessageId } : {}),
      },
    },
  };
}
