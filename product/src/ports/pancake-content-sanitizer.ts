const MAX_DEFAULT_UTTERANCE_LENGTH = 4096;
const MAX_ATTACHMENTS_PER_MESSAGE = 25;
const MAX_TAGS_PER_CONVERSATION = 30;

export type PancakeAttachmentKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'file'
  | 'sticker'
  | 'template'
  | 'system_message'
  | 'reaction'
  | 'ad_click'
  | 'ad_referral'
  | 'replied_message'
  | 'embed_video'
  | 'link'
  | 'address'
  | 'unknown';

export type PancakeAssetState =
  | 'reference_only'
  | 'unavailable'
  | 'expired'
  | 'unsupported';

export interface PancakeTagDetail {
  readonly id?: string;
  readonly text: string;
  readonly color?: string;
}

export interface PancakeMessageAttachment {
  readonly id: string | null;
  readonly kind: PancakeAttachmentKind;
  readonly url: string | null;
  readonly previewUrl: string | null;
  readonly mimeType: string | null;
  readonly fileName: string | null;
  readonly sizeBytes: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly stickerId: string | null;
  readonly title?: string | null;
  readonly message?: string | null;
  readonly link?: string | null;
  readonly emoji?: string | null;
  readonly adId?: string | null;
  readonly embedUrl?: string | null;
  readonly clickFrom?: string | null;
  readonly contentType?: string | null;
  readonly senderName?: string | null;
  readonly description?: string | null;
  readonly buttons?: readonly Readonly<Record<string, unknown>>[];
  readonly assetState: PancakeAssetState;
}

export interface PancakeConversationReferral {
  readonly adId: string | null;
  readonly postId: string | null;
  readonly source: string | null;
  readonly ref: string | null;
  readonly ctwaClid: string | null;
}

export type PancakeMessageContentType =
  | 'text'
  | 'attachment'
  | 'mixed'
  | 'sticker'
  | 'deleted'
  | 'empty';

export interface SanitizedPancakeContent {
  readonly text: string;
  readonly hadHtml: boolean;
  readonly strippedUnsafeTags: boolean;
  readonly originalLength: number;
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

const DANGEROUS_BLOCK_RE =
  /<\s*(script|style|iframe|object|embed|svg|math|template|noscript)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const DANGEROUS_OPEN_OR_SELF_RE =
  /<\s*(script|style|iframe|object|embed|svg|math|template|noscript)\b[^>]*\/?>/gi;
const BLOCK_BREAK_RE = /<\s*(?:br\s*\/?|\/\s*(?:p|div|li|tr|h[1-6]|blockquote))\s*>/gi;
const ANY_HTML_TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^<>]*)?\/?>/g;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const EVENT_OR_JS_PROTOCOL_RE = /\b(?:on[a-z]+\s*=|javascript\s*:)/i;
const HTML_ENTITY_RE = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,12});/g;

function decodeHtmlEntitiesOnce(input: string): string {
  return input.replace(HTML_ENTITY_RE, (full, body: string) => {
    const lower = body.toLowerCase();
    if (Object.hasOwn(NAMED_HTML_ENTITIES, lower)) return NAMED_HTML_ENTITIES[lower]!;
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      if (Number.isFinite(code) && code >= 0x20 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return ''; }
      }
      return '';
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      if (Number.isFinite(code) && code >= 0x20 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return ''; }
      }
      return '';
    }
    return full;
  });
}

export function sanitizePancakeHtmlContent(
  raw: unknown,
  maxLen = MAX_DEFAULT_UTTERANCE_LENGTH,
): SanitizedPancakeContent {
  if (typeof raw !== 'string') {
    return { text: '', hadHtml: false, strippedUnsafeTags: false, originalLength: 0 };
  }
  const originalLength = raw.length;
  if (originalLength === 0) {
    return { text: '', hadHtml: false, strippedUnsafeTags: false, originalLength: 0 };
  }
  let working = raw.replace(/\r\n?/g, '\n');
  const hadMarkup = /<[a-zA-Z!/]/.test(working);
  const hadEntity = HTML_ENTITY_RE.test(working);
  HTML_ENTITY_RE.lastIndex = 0;

  let strippedUnsafeTags = false;
  const afterDangerous = working
    .replace(HTML_COMMENT_RE, '')
    .replace(DANGEROUS_BLOCK_RE, () => { strippedUnsafeTags = true; return ''; })
    .replace(DANGEROUS_OPEN_OR_SELF_RE, () => { strippedUnsafeTags = true; return ''; });
  if (EVENT_OR_JS_PROTOCOL_RE.test(working)) strippedUnsafeTags = true;

  working = decodeHtmlEntitiesOnce(
    afterDangerous.replace(BLOCK_BREAK_RE, '\n').replace(ANY_HTML_TAG_RE, ''),
  );
  const normalized = working
    .replace(/\u00a0/g, ' ')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, Math.max(0, maxLen));

  return { text: normalized, hadHtml: hadMarkup || hadEntity, strippedUnsafeTags, originalLength };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function safeString(value: unknown, maxLen = 512): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return cleaned.length > 0 ? cleaned.slice(0, maxLen) : null;
}
function safePositiveInt(value: unknown): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : null;
}
export function sanitizeExternalAssetUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch { return null; }
}
function classifyAttachmentKind(item: Record<string, unknown>, mimeType: string | null): PancakeAttachmentKind {
  const rawType = (safeString(item.type, 64) ?? safeString(item.attachment_type, 64) ?? safeString(item.media_type, 64) ?? '').toLowerCase();
  if (rawType === 'system_message' || rawType === 'system') return 'system_message';
  if (rawType === 'reaction') return 'reaction';
  if (rawType === 'ad_click') return 'ad_click';
  if (rawType === 'come_from_tiktok_ads' || rawType === 'come_from_ads' || rawType === 'ad_referral') return 'ad_referral';
  if (rawType === 'replied_message') return 'replied_message';
  if (rawType === 'embed_ttm_video' || rawType === 'embed_video') return 'embed_video';
  if (rawType === 'link') return 'link';
  if (rawType === 'address') return 'address';
  if (rawType.includes('sticker') || item.sticker_id !== undefined || item.stickerId !== undefined) return 'sticker';
  if (rawType.includes('image') || rawType === 'photo' || (mimeType?.startsWith('image/') ?? false)) return 'image';
  if (rawType.includes('video') || (mimeType?.startsWith('video/') ?? false)) return 'video';
  if (rawType.includes('audio') || rawType === 'voice' || (mimeType?.startsWith('audio/') ?? false)) return 'audio';
  if (rawType.includes('template') || rawType === 'fallback' || rawType === 'share') return 'template';
  if (rawType.includes('file') || rawType.includes('document') || item.file_data !== undefined || mimeType !== null) return 'file';
  return 'unknown';
}
function normalizeSingleAttachment(rawItem: unknown): PancakeMessageAttachment | null {
  if (!isRecord(rawItem)) return null;
  const nestedImage = isRecord(rawItem.image_data) ? rawItem.image_data : null;
  const nestedVideo = isRecord(rawItem.video_data) ? rawItem.video_data : null;
  const nestedFile = isRecord(rawItem.file_data) ? rawItem.file_data : null;
  const nestedData = isRecord(rawItem.data) ? rawItem.data : null;
  const nestedPayload = isRecord(rawItem.payload) ? rawItem.payload : null;
  const nestedFrom = isRecord(rawItem.from) ? rawItem.from : null;
  const nestedComment = isRecord(rawItem.comment) ? rawItem.comment : null;
  const firstPostAtt = Array.isArray(rawItem.post_attachments) && isRecord(rawItem.post_attachments[0]) ? rawItem.post_attachments[0] : null;
  const firstPostTarget = firstPostAtt && isRecord(firstPostAtt.target) ? firstPostAtt.target : null;
  const mimeType = safeString(rawItem.mime_type, 128) ?? safeString(rawItem.mimeType, 128) ?? safeString(nestedFile?.mime_type, 128) ?? safeString(nestedData?.mime_type, 128);
  const kind = classifyAttachmentKind(rawItem, mimeType);
  const videoUrl = nestedVideo?.url;
  const rawUrl = kind === 'video' && videoUrl !== undefined && videoUrl !== null
    ? videoUrl
    : (rawItem.url ?? rawItem.file_url ?? rawItem.href ?? nestedImage?.url ?? nestedVideo?.url ?? nestedFile?.url ?? nestedData?.url);
  const url = sanitizeExternalAssetUrl(rawUrl);
  const rawPreview = kind === 'video' && videoUrl !== undefined && videoUrl !== null
    ? (rawItem.preview_url ?? rawItem.thumbnail_url ?? rawItem.url ?? nestedVideo?.preview_url ?? nestedData?.preview_url)
    : (rawItem.preview_url ?? rawItem.thumbnail_url ?? nestedImage?.preview_url ?? nestedVideo?.preview_url ?? nestedData?.preview_url ?? firstPostAtt?.url);
  const previewUrl = sanitizeExternalAssetUrl(rawPreview);
  const stickerId = safeString(rawItem.sticker_id ?? rawItem.stickerId ?? nestedData?.sticker_id, 128);
  const fileName = safeString(rawItem.name, 256) ?? safeString(rawItem.file_name, 256) ?? safeString(rawItem.filename, 256) ?? safeString(nestedFile?.name, 256);
  const id = safeString(rawItem.id ?? rawItem.attachment_id ?? nestedVideo?.video_id, 128);
  const width = safePositiveInt(rawItem.width ?? nestedImage?.width ?? nestedVideo?.width);
  const height = safePositiveInt(rawItem.height ?? nestedImage?.height ?? nestedVideo?.height);
  const sizeBytes = safePositiveInt(rawItem.size ?? rawItem.file_size ?? nestedFile?.size);
  const title = safeString(rawItem.title ?? (kind === 'link' ? rawItem.name : null) ?? nestedPayload?.title ?? nestedData?.title ?? firstPostAtt?.title, 256);
  const description = safeString(rawItem.description ?? firstPostAtt?.description, 1024);
  const message = safeString(
    rawItem.message ?? rawItem.text ?? (kind === 'address' ? (rawItem.full_address ?? rawItem.address) : null)
      ?? nestedComment?.content ?? nestedPayload?.text ?? nestedPayload?.message ?? nestedData?.message,
    1024,
  );
  const link = sanitizeExternalAssetUrl(rawItem.link ?? (kind === 'link' ? rawItem.url : null) ?? firstPostTarget?.url ?? nestedPayload?.url ?? nestedPayload?.link ?? nestedData?.link);
  const embedUrl = sanitizeExternalAssetUrl(rawItem.embed_url ?? (kind === 'embed_video' ? nestedVideo?.url : null));
  const emoji = kind === 'reaction' ? safeString(rawItem.emoji ?? rawItem.reaction, 32) : null;
  const adId = safeString(rawItem.ad_id ?? rawItem.adId, 128);
  const clickFrom = safeString(rawItem.click_from ?? rawItem.clickFrom, 64);
  const contentType = safeString(rawItem.content_type ?? rawItem.contentType, 128);
  const senderName = safeString(nestedFrom?.name ?? nestedFrom?.username ?? nestedComment?.from, 128);
  const rawButtons = Array.isArray(nestedPayload?.buttons) ? nestedPayload.buttons : Array.isArray(rawItem.buttons) ? rawItem.buttons : [];
  const buttons = rawButtons.filter(isRecord).slice(0, 10).map((b) => Object.freeze({ ...b }));
  const isExpired = rawItem.is_expired === true || rawItem.expired === true || rawItem.status === 'expired';
  const isDeleted = rawItem.is_deleted === true || rawItem.is_removed === true;
  const hasRichStructuredContent =
    ((kind === 'template' || kind === 'system_message') && (title !== null || message !== null || link !== null || buttons.length > 0))
    || (kind === 'reaction' && emoji !== null)
    || (kind === 'ad_click' && (adId !== null || embedUrl !== null || description !== null || title !== null))
    || kind === 'ad_referral'
    || (kind === 'replied_message' && (message !== null || id !== null || senderName !== null))
    || (kind === 'embed_video' && (embedUrl !== null || url !== null))
    || (kind === 'link' && (link !== null || title !== null || message !== null))
    || (kind === 'address' && message !== null);
  const assetState: PancakeAssetState = isExpired
    ? 'expired'
    : isDeleted
      ? 'unavailable'
      : url !== null || previewUrl !== null || stickerId !== null || hasRichStructuredContent
        ? 'reference_only'
        : rawUrl !== undefined && rawUrl !== null
          ? 'unsupported'
          : 'unavailable';
  return {
    id, kind, url, previewUrl, mimeType, fileName, sizeBytes, width, height, stickerId,
    ...(title !== null ? { title } : {}),
    ...(description !== null ? { description } : {}),
    ...(message !== null ? { message } : {}),
    ...(link !== null ? { link } : {}),
    ...(emoji !== null ? { emoji } : {}),
    ...(adId !== null ? { adId } : {}),
    ...(embedUrl !== null ? { embedUrl } : {}),
    ...(clickFrom !== null ? { clickFrom } : {}),
    ...(contentType !== null ? { contentType } : {}),
    ...(senderName !== null ? { senderName } : {}),
    ...(buttons.length > 0 ? { buttons } : {}),
    assetState,
  };
}
export function extractPancakeAttachments(rawMsg: Record<string, unknown>): readonly PancakeMessageAttachment[] {
  const candidates: unknown[] = [];
  for (const key of ['attachments', 'files', 'media'] as const) {
    const val = rawMsg[key];
    if (Array.isArray(val)) candidates.push(...val);
    else if (isRecord(val) && Array.isArray(val.data)) candidates.push(...val.data);
    else if (isRecord(val)) candidates.push(val);
  }
  if (isRecord(rawMsg.attachment)) candidates.push(rawMsg.attachment);
  if (isRecord(rawMsg.sticker)) candidates.push({ ...rawMsg.sticker, type: 'sticker' });
  else if (typeof rawMsg.sticker === 'string' && rawMsg.sticker.trim()) candidates.push({ type: 'sticker', url: rawMsg.sticker.trim() });
  else if (rawMsg.sticker_id !== undefined && rawMsg.sticker_id !== null) candidates.push({ type: 'sticker', sticker_id: rawMsg.sticker_id });
  const out: PancakeMessageAttachment[] = [];
  for (const item of candidates) {
    if (out.length >= MAX_ATTACHMENTS_PER_MESSAGE) break;
    const normalized = normalizeSingleAttachment(item);
    if (normalized) out.push(normalized);
  }
  return out;
}
export function describePancakeAttachmentFallback(attachments: readonly PancakeMessageAttachment[]): string {
  if (attachments.length === 0) return '';
  const first = attachments[0]!;
  const suffix = attachments.length > 1 ? ` (+${attachments.length - 1})` : '';
  if (first.kind === 'image') return `[Hình ảnh${suffix}]`;
  if (first.kind === 'video') return `[Video${suffix}]`;
  if (first.kind === 'audio') return `[Âm thanh${suffix}]`;
  if (first.kind === 'sticker') return `[Sticker${suffix}]`;
  if (first.kind === 'file') return first.fileName ? `[Tệp đính kèm: ${first.fileName}${suffix}]` : `[Tệp đính kèm${suffix}]`;
  if (first.kind === 'template') return first.title ? `[${first.title}${suffix}]` : `[Thẻ nội dung${suffix}]`;
  if (first.kind === 'ad_click') return `[Quảng cáo TikTok${suffix}]`;
  if (first.kind === 'ad_referral') return `[Truy cập từ quảng cáo${suffix}]`;
  if (first.kind === 'embed_video') return `[Video TikTok${suffix}]`;
  if (first.kind === 'reaction') return first.emoji ? `[Cảm xúc ${first.emoji}]` : `[Cảm xúc]`;
  if (first.kind === 'replied_message') return `[Trả lời tin nhắn]`;
  if (first.kind === 'link') return first.title ? `[Liên kết: ${first.title.slice(0, 80)}${suffix}]` : `[Liên kết${suffix}]`;
  if (first.kind === 'address') return first.message ? `[Địa chỉ: ${first.message.slice(0, 80)}]` : `[Địa chỉ]`;
  if (first.kind === 'system_message') return first.message ? `[Hệ thống: ${first.message.slice(0, 120)}${suffix}]` : `[Thông báo hệ thống${suffix}]`;
  return `[Đính kèm${suffix}]`;
}
export function classifyPancakeContentType(sanitizedText: string, attachments: readonly PancakeMessageAttachment[], isRemoved = false): PancakeMessageContentType {
  if (isRemoved) return 'deleted';
  const hasText = sanitizedText.length > 0;
  const hasAttachments = attachments.length > 0;
  if (hasText && hasAttachments) return 'mixed';
  if (hasText) return 'text';
  if (hasAttachments) return attachments.every((a) => a.kind === 'sticker') ? 'sticker' : 'attachment';
  return 'empty';
}
export function extractPancakeConversationMetadata(conv: Record<string, unknown>, rawMsg?: Record<string, unknown>): {
  readonly channel: string | null;
  readonly threadType: string | null;
  readonly pagePlatform: string | null;
  readonly tags: readonly string[];
  readonly tagsDetailed: readonly PancakeTagDetail[];
  readonly customerAvatarUrl: string | null;
  readonly referral: PancakeConversationReferral | null;
} {
  const threadType = safeString(conv.type, 64) ?? safeString(rawMsg?.type, 64);
  const pagePlatform = safeString(conv.platform, 64) ?? safeString(conv.page_platform, 64) ?? safeString(conv.channel, 64);
  const channel = pagePlatform ?? threadType;
  const rawTags = Array.isArray(conv.tags) ? conv.tags : [];
  const tags: string[] = [];
  const tagsDetailed: PancakeTagDetail[] = [];
  const seenTags = new Set<string>();
  for (const tag of rawTags) {
    if (tags.length >= MAX_TAGS_PER_CONVERSATION) break;
    const label = typeof tag === 'string' ? safeString(tag, 64) : isRecord(tag) ? safeString(tag.text ?? tag.name ?? tag.label ?? tag.id, 64) : null;
    if (label && !seenTags.has(label)) {
      seenTags.add(label);
      tags.push(label);
      if (isRecord(tag)) {
        const id = safeString(tag.id, 64);
        const color = safeString(tag.color ?? tag.lighten_color, 32);
        tagsDetailed.push({ ...(id ? { id } : {}), text: label, ...(color ? { color } : {}) });
      } else {
        tagsDetailed.push({ text: label });
      }
    }
  }
  const pageCust = isRecord(conv.page_customer) ? conv.page_customer : null;
  const firstCustomer = Array.isArray(conv.customers) && conv.customers.length > 0 && isRecord(conv.customers[0]) ? conv.customers[0] : null;
  const convFrom = isRecord(conv.from) ? conv.from : null;
  const customerAvatarUrl = sanitizeExternalAssetUrl(
    pageCust?.avatar ?? pageCust?.avatar_url ?? firstCustomer?.avatar ?? firstCustomer?.avatar_url ?? convFrom?.avatar ?? conv.customer_avatar ?? conv.avatar,
  );
  const rawRef = isRecord(rawMsg?.referral) ? rawMsg!.referral : isRecord(conv.referral) ? conv.referral : null;
  const adId = safeString(rawRef?.ad_id ?? conv.ad_id, 128) ?? (Array.isArray(conv.ad_ids) && conv.ad_ids.length > 0 ? safeString(conv.ad_ids[0], 128) : null);
  const postId = safeString(conv.post_id ?? rawRef?.post_id ?? rawMsg?.post_id, 128);
  const source = safeString(rawRef?.source ?? conv.source, 64);
  const ref = safeString(rawRef?.ref, 128);
  const ctwaClid = safeString(rawRef?.ctwa_clid ?? conv.ctwa_clid, 128);
  const referral = adId || postId || source || ref || ctwaClid ? { adId, postId, source, ref, ctwaClid } : null;
  return { channel, threadType, pagePlatform, tags, tagsDetailed, customerAvatarUrl, referral };
}
