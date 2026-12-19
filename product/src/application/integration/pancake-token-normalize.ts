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
  type PancakeTagDetail,
} from './pancake-content-sanitizer';
import {
  buildProtectedEvidencePayloadWithRedactor,
  extractPancakeConversationSummary,
  extractPancakeMessageActor,
  type PancakeConversationSummaryMetadata,
  type PancakeFieldLossAccounting,
  type PancakeMessageActorMetadata,
} from './pancake-token-normalize.helpers';
export { type PancakeConversationSummaryMetadata, type PancakeFieldLossAccounting, type PancakeMessageActorMetadata } from './pancake-token-normalize.helpers';

const DEFAULT_LIVE_BASE_URL = 'https://pages.fm';
const ALLOWED_LIVE_ORIGINS = new Set(['https://pages.fm', 'https://pos.pages.fm', 'https://api.pancake.vn']);
const JWT_TOKEN_RE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const OFFSETLESS_ISO_UTC_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)$/;
const MAX_UTTERANCE_LENGTH = 4096;

export type PancakeTokenConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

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

export interface PancakeHttpResponse { readonly status: number; readonly ok: boolean; readonly json: () => Promise<unknown>; }

export type PancakeHttpFetcher = (
  url: string,
  init: { readonly method: 'GET' | 'POST'; readonly headers: Record<string, string>; readonly redirect: 'error'; readonly signal?: AbortSignal },
) => Promise<PancakeHttpResponse>;

export interface PancakeFieldAuthority {
  readonly occurredAt: 'message_inserted_at' | 'message_updated_at' | 'unknown_omitted';
  readonly speaker: 'from_admin_id' | 'from_id_match_page' | 'from_id_non_page' | 'is_from_page_flag' | 'unknown_omitted';
}
export interface NormalizedPancakeMessage {
  readonly messageId: string; readonly conversationId: string; readonly pageId: string;
  readonly utterance: string; readonly speaker: 'customer' | 'staff' | 'unknown';
  readonly occurredAt: string | null; readonly displayName: string;
  readonly lifecycle?: 'upsert-observed' | 'deletion-labelled'; readonly revision?: string | null;
  readonly isRemoved?: boolean; readonly removedBy?: string | null; readonly excludeFromAiRetrieval?: boolean;
  readonly fieldAuthority?: PancakeFieldAuthority;
  readonly protectedEvidencePayload?: Readonly<Record<string, unknown>>;
  readonly fieldLossAccounting?: PancakeFieldLossAccounting;
  readonly contentType?: PancakeMessageContentType; readonly attachments?: readonly PancakeMessageAttachment[];
  readonly hadHtml?: boolean; readonly channel?: string | null; readonly threadType?: string | null; readonly pagePlatform?: string | null;
  readonly tags?: readonly string[]; readonly tagsDetailed?: readonly PancakeTagDetail[];
  readonly customerAvatarUrl?: string | null; readonly referral?: PancakeConversationReferral | null;
  readonly replyToMessageId?: string | null;
  readonly senderId?: string | null; readonly senderName?: string | null;
  readonly adminId?: string | null; readonly adminName?: string | null;
  readonly isAutomated?: boolean; readonly aiGenerated?: boolean;
  readonly conversationSummary?: PancakeConversationSummaryMetadata | null;
}

export const PANCAKE_PAGE_CAPABILITIES: readonly string[] = Object.freeze([
  'pages', 'conversations', 'messages', 'customers', 'tags',
]);

export interface DiscoveredPancakePage {
  readonly pageId: string; readonly name: string; readonly platform: string | null;
  readonly avatarUrl?: string | null;
  readonly connected: boolean; readonly isActivated: boolean; readonly shopId: string | null;
  readonly isQueryable: boolean; readonly unavailableReason: string | null; readonly capabilities: readonly string[];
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

export function deterministicPancakeReceiptId(
  pageId: string,
  conversationId: string,
  messageId: string,
  revision?: string | null,
): string {
  const material = revision ? `${pageId}\0${conversationId}\0${messageId}\0${revision}` : `${pageId}\0${conversationId}\0${messageId}`;
  return `pk-tok-${createHash('sha256').update(material, 'utf8').digest('hex').slice(0, 32)}`;
}

export function derivePancakeMessageRevision(rawMsg: Record<string, unknown>, isRemoved: boolean): string | null {
  const editHistory = Array.isArray(rawMsg.edit_history) ? rawMsg.edit_history : [];
  if (!isRemoved && editHistory.length === 0) return null;
  const removedBy = extractSafeId(rawMsg.removed_by);
  const hash = createHash('sha256')
    .update(JSON.stringify({ isRemoved, removedBy, editCount: editHistory.length, editHistory }), 'utf8')
    .digest('hex')
    .slice(0, 12);
  return isRemoved ? `removed:v${editHistory.length}:${hash}` : `edit:v${editHistory.length}:${hash}`;
}

export function buildProtectedEvidencePayload(
  rawMsg: Record<string, unknown>,
  preTruncatedFields: readonly string[] = [],
  maxBytes?: number,
): { readonly payload: Readonly<Record<string, unknown>>; readonly fieldLossAccounting: PancakeFieldLossAccounting } {
  return buildProtectedEvidencePayloadWithRedactor(rawMsg, redactSensitiveUrlTokens, preTruncatedFields, maxBytes);
}

export function normalizeConversationMessages(
  rawMsgs: readonly unknown[],
  convId: string,
  pageId: string,
  displayName: string,
  _convUpdatedAt?: unknown,
  rawConversation?: Record<string, unknown>,
  rawMessagesResponse?: Record<string, unknown> | null,
): NormalizedPancakeMessage[] {
  const normalized: NormalizedPancakeMessage[] = [];
  const baseConvMeta = rawConversation ? extractPancakeConversationMetadata(rawConversation) : null;
  const convSummary = extractPancakeConversationSummary(rawConversation, rawMessagesResponse, normalizeTimestamp);
  for (const rawMsg of rawMsgs) {
    if (!isRecord(rawMsg)) continue;
    const msgId = extractSafeId(rawMsg.id ?? rawMsg.message_id);
    if (!msgId) continue;
    const rawText = rawMsg.message ?? rawMsg.original_message;
    const preTruncated: string[] = [];
    if (typeof rawText === 'string' && rawText.length > MAX_UTTERANCE_LENGTH) preTruncated.push('message');
    const sanitized = sanitizePancakeHtmlContent(rawText, MAX_UTTERANCE_LENGTH);
    const attachments = extractPancakeAttachments(rawMsg);
    const isRemoved = rawMsg.is_removed === true || rawMsg.is_deleted === true;
    const removedBy = isRemoved ? extractSafeId(rawMsg.removed_by) : null;
    const revision = derivePancakeMessageRevision(rawMsg, isRemoved);
    const contentType = classifyPancakeContentType(isRemoved ? '' : sanitized.text, attachments, isRemoved);
    const utterance = isRemoved
      ? ''
      : (sanitized.text || (attachments.length > 0 ? describePancakeAttachmentFallback(attachments) : ''));
    const msgMeta = rawConversation
      ? extractPancakeConversationMetadata(rawConversation, rawMsg)
      : extractPancakeConversationMetadata({}, rawMsg);
    const replyToMessageId = extractSafeId(
      rawMsg.parent_id ??
        rawMsg.reply_to ??
        (isRecord(rawMsg.replied_message) ? rawMsg.replied_message.id : undefined),
    );
    const actor = extractPancakeMessageActor(rawMsg);
    const speakerRes = extractSpeakerWithAuthority(rawMsg, pageId);
    const tsRes = extractTimestampWithAuthority(rawMsg);
    const evidence = buildProtectedEvidencePayload(rawMsg, preTruncated);
    normalized.push({
      messageId: msgId, conversationId: convId, pageId, utterance, speaker: speakerRes.speaker,
      occurredAt: tsRes.occurredAt, displayName, lifecycle: isRemoved ? 'deletion-labelled' : 'upsert-observed',
      revision, isRemoved, ...(removedBy ? { removedBy } : {}), excludeFromAiRetrieval: isRemoved,
      fieldAuthority: Object.freeze({ occurredAt: tsRes.authority, speaker: speakerRes.authority }),
      protectedEvidencePayload: evidence.payload, fieldLossAccounting: evidence.fieldLossAccounting,
      contentType, ...(attachments.length > 0 ? { attachments } : {}),
      ...(sanitized.hadHtml && !isRemoved ? { hadHtml: true } : {}),
      ...(msgMeta.channel ?? baseConvMeta?.channel ? { channel: msgMeta.channel ?? baseConvMeta?.channel } : {}),
      ...(msgMeta.threadType ?? baseConvMeta?.threadType ? { threadType: msgMeta.threadType ?? baseConvMeta?.threadType } : {}),
      ...(msgMeta.pagePlatform ?? baseConvMeta?.pagePlatform ? { pagePlatform: msgMeta.pagePlatform ?? baseConvMeta?.pagePlatform } : {}),
      ...(baseConvMeta && baseConvMeta.tags.length > 0 ? { tags: baseConvMeta.tags } : {}),
      ...(baseConvMeta && baseConvMeta.tagsDetailed.length > 0 ? { tagsDetailed: baseConvMeta.tagsDetailed } : {}),
      ...(baseConvMeta?.customerAvatarUrl ? { customerAvatarUrl: baseConvMeta.customerAvatarUrl } : {}),
      ...(msgMeta.referral ?? baseConvMeta?.referral ? { referral: msgMeta.referral ?? baseConvMeta?.referral } : {}),
      ...(replyToMessageId ? { replyToMessageId } : {}),
      ...(actor.senderId ? { senderId: actor.senderId } : {}), ...(actor.senderName ? { senderName: actor.senderName } : {}),
      ...(actor.adminId ? { adminId: actor.adminId } : {}), ...(actor.adminName ? { adminName: actor.adminName } : {}),
      ...(actor.isAutomated ? { isAutomated: true } : {}), ...(actor.aiGenerated ? { aiGenerated: true } : {}),
      ...(convSummary ? { conversationSummary: convSummary } : {}),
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

export function extractDisplayName(
  conv: Record<string, unknown>,
  convId: string,
  rawMessagesResponse?: Record<string, unknown> | null,
  profile?: Record<string, unknown> | null,
): string {
  const pageCustomerName = isRecord(conv.page_customer) && typeof conv.page_customer.name === 'string' ? conv.page_customer.name : undefined;
  const firstConvCustomerName =
    Array.isArray(conv.customers) && conv.customers.length > 0 && isRecord(conv.customers[0]) && typeof conv.customers[0].name === 'string'
      ? conv.customers[0].name
      : undefined;
  const firstRespCustomerName =
    rawMessagesResponse && Array.isArray(rawMessagesResponse.customers) && isRecord(rawMessagesResponse.customers[0]) && typeof rawMessagesResponse.customers[0].name === 'string'
      ? rawMessagesResponse.customers[0].name
      : undefined;
  const convFromName = rawMessagesResponse && isRecord(rawMessagesResponse.conv_from) && typeof rawMessagesResponse.conv_from.name === 'string'
    ? rawMessagesResponse.conv_from.name
    : isRecord(conv.conv_from) && typeof conv.conv_from.name === 'string'
      ? conv.conv_from.name
      : undefined;
  const fromName = isRecord(conv.from) && typeof conv.from.name === 'string' ? conv.from.name : undefined;
  const profileName = profile && typeof profile.name === 'string' ? profile.name : undefined;
  const legacyCustomerName = typeof conv.customer_name === 'string' ? conv.customer_name : undefined;
  const candidate = pageCustomerName ?? firstConvCustomerName ?? firstRespCustomerName ?? convFromName ?? fromName ?? profileName ?? legacyCustomerName ?? `Pancake ${convId}`;
  return sanitizeText(candidate, 128) || `Pancake ${convId}`;
}

export function sanitizeText(value: string, maxLen: number): string {
  return value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

export function extractUtterance(value: unknown): string {
  return sanitizePancakeHtmlContent(value, MAX_UTTERANCE_LENGTH).text;
}

export function extractSpeakerWithAuthority(
  msg: Record<string, unknown>,
  pageId: string,
): { readonly speaker: 'customer' | 'staff' | 'unknown'; readonly authority: PancakeFieldAuthority['speaker'] } {
  const from = isRecord(msg.from) ? msg.from : null;
  if (from && extractSafeId(from.admin_id)) return { speaker: 'staff', authority: 'from_admin_id' };
  const fromId = from ? extractSafeId(from.id) : null;
  if (fromId) {
    return fromId === pageId
      ? { speaker: 'staff', authority: 'from_id_match_page' }
      : { speaker: 'customer', authority: 'from_id_non_page' };
  }
  if (msg.is_from_page === true) return { speaker: 'staff', authority: 'is_from_page_flag' };
  if (msg.is_from_page === false) return { speaker: 'customer', authority: 'is_from_page_flag' };
  return { speaker: 'unknown', authority: 'unknown_omitted' };
}

function extractTimestampWithAuthority(
  msg: Record<string, unknown>,
): { readonly occurredAt: string | null; readonly authority: PancakeFieldAuthority['occurredAt'] } {
  const inserted = normalizeTimestamp(msg.inserted_at);
  if (inserted) return { occurredAt: inserted, authority: 'message_inserted_at' };
  const updated = normalizeTimestamp(msg.updated_at);
  if (updated) return { occurredAt: updated, authority: 'message_updated_at' };
  return { occurredAt: null, authority: 'unknown_omitted' };
}

/** Parses Pancake REST timestamps: offset-less ISO datetimes are UTC+0 (+ 'Z'), and numeric Unix seconds/ms are converted to ISO. */
export function normalizeTimestamp(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{10,13}$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      const ms = num > 1e12 ? num : num * 1000;
      return new Date(ms).toISOString();
    }
  }
  const offsetless = OFFSETLESS_ISO_UTC_RE.exec(trimmed);
  const normalizedInput = offsetless ? `${offsetless[1]}T${offsetless[2]}Z` : trimmed;
  const ms = Date.parse(normalizedInput);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export const PANCAKE_SOURCE_ERROR_MAP: Readonly<Record<string, [PancakeTokenConnectorErrorCode, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], INPUT_INVALID: ['INPUT_INVALID', 400],
  SOURCE_TRUST_INVALID: ['INPUT_INVALID', 400], SOURCE_NATIVE_INVALID: ['INPUT_INVALID', 400],
  SOURCE_SCOPE_MISMATCH: ['PROVIDER_EXECUTION_DISABLED', 403],
};

export const PANCAKE_BROKER_ERROR_MAP: Readonly<Record<string, [PancakeTokenConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};

export function resolveEnforcedPancakeSyncBounds(
  bounds: ScopedPilotResourceBounds | null,
  pageId: string,
  requested: {
    readonly limit?: number;
    readonly conversationId?: string;
    readonly maxMessages?: number;
    readonly syncWindowDays?: number;
    readonly sinceDate?: string;
  },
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
  const hasExplicitWindow = requested.syncWindowDays !== undefined || requested.sinceDate !== undefined;
  const windowDays = requested.syncWindowDays ?? 30;
  const defaultLimit = conversationId !== undefined ? 1 : hasExplicitWindow ? (windowDays >= 90 ? 150 : 100) : 20;
  const defaultMaxMessages = hasExplicitWindow ? 100 : 20;
  const limit = bounds?.maxConversations != null
    ? Math.min(requested.limit ?? defaultLimit, bounds.maxConversations)
    : (requested.limit ?? defaultLimit);
  const maxMessages = bounds?.maxMessages != null
    ? Math.min(requested.maxMessages ?? defaultMaxMessages, bounds.maxMessages)
    : (requested.maxMessages ?? defaultMaxMessages);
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
  const isRemoved = msg.isRemoved === true || msg.lifecycle === 'deletion-labelled';
  const revision = msg.revision ?? null;
  const safeDisplayName = sanitizeText(msg.displayName || `Pancake ${msg.conversationId}`, 128) || `Pancake ${msg.conversationId.slice(0, 64)}`;
  const original: Record<string, unknown> = {
    connector: connectorId,
    authStrategy: 'page-access-token',
    executionMode,
    conversationId: msg.conversationId,
    messageId: msg.messageId,
    ...(revision ? { revision } : {}),
    ...(isRemoved ? { isRemoved: true, excludeFromAiRetrieval: true, removedBy: msg.removedBy ?? null } : { excludeFromAiRetrieval: false }),
    ...(msg.fieldAuthority ? { fieldAuthority: msg.fieldAuthority } : {}),
    ...(msg.protectedEvidencePayload ? { protectedEvidencePayload: msg.protectedEvidencePayload } : {}),
    ...(msg.fieldLossAccounting ? { fieldLossAccounting: msg.fieldLossAccounting } : {}),
    ...(msg.contentType ? { contentType: msg.contentType } : {}),
    ...(msg.attachments && msg.attachments.length > 0 ? { attachments: msg.attachments } : {}),
    ...(msg.hadHtml ? { hadHtml: true } : {}),
    ...(msg.channel ? { channel: msg.channel } : {}),
    ...(msg.threadType ? { threadType: msg.threadType } : {}),
    ...(msg.pagePlatform ? { pagePlatform: msg.pagePlatform } : {}),
    ...(msg.tags && msg.tags.length > 0 ? { tags: msg.tags } : {}),
    ...(msg.tagsDetailed && msg.tagsDetailed.length > 0 ? { tagsDetailed: msg.tagsDetailed } : {}),
    ...(msg.customerAvatarUrl ? { customerAvatarUrl: msg.customerAvatarUrl } : {}),
    ...(msg.referral ? { referral: msg.referral } : {}),
    ...(msg.replyToMessageId ? { replyToMessageId: msg.replyToMessageId } : {}),
    ...(msg.senderId ? { senderId: msg.senderId } : {}),
    ...(msg.senderName ? { senderName: msg.senderName } : {}),
    ...(msg.adminId ? { adminId: msg.adminId } : {}),
    ...(msg.adminName ? { adminName: msg.adminName } : {}),
    ...(msg.isAutomated ? { isAutomated: true } : {}),
    ...(msg.aiGenerated ? { aiGenerated: true } : {}),
    ...(msg.conversationSummary ? { ...msg.conversationSummary } : {}),
  };

  const buildObs = (): SourceObservation => ({
    schemaVersion: 1,
    provider: 'pancake',
    route,
    accountId: pageId,
    synthetic: executionMode !== 'live',
    sourceAuthority: executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture',
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
    receiptId: deterministicPancakeReceiptId(pageId, msg.conversationId, msg.messageId, revision),
    native: {
      system: 'pancake',
      pageId,
      conversationId: msg.conversationId,
      messageId: msg.messageId,
      eventId: null,
      revision,
    },
    observedAt,
    occurredAt: msg.occurredAt,
    lifecycle: isRemoved ? 'deletion-labelled' : 'upsert-observed',
    displayName: safeDisplayName,
    rawPayload: {
      utterance: isRemoved ? '' : msg.utterance,
      speaker: msg.speaker,
      original,
    },
  });

  // Guard against SourceObservation 64KB validation ceiling on rich live Pancake payloads
  let obs = buildObs();
  if (Buffer.byteLength(JSON.stringify(obs), 'utf8') > 52_000) {
    delete original.protectedEvidencePayload;
    obs = buildObs();
  }
  if (Buffer.byteLength(JSON.stringify(obs), 'utf8') > 52_000) {
    delete original.customerProfileSummary;
    obs = buildObs();
  }
  if (Buffer.byteLength(JSON.stringify(obs), 'utf8') > 52_000 && Array.isArray(original.attachments)) {
    original.attachments = (original.attachments as unknown[]).slice(0, 5);
    obs = buildObs();
  }
  return obs;
}
