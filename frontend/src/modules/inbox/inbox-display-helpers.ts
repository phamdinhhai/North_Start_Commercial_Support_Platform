import type {
  ActivityTimeSource,
  ProtectedConversationAttachment,
  ProtectedConversationItem,
  ProtectedConversationLead,
  ProtectedConversationMessage,
} from './protected-conversation-context';

const VN_TZ = 'Asia/Ho_Chi_Minh';

const vnTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TZ,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const vnDayMonthTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TZ,
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const vnDateFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TZ,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const vnFullFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TZ,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const vnPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: VN_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function parseIsoDate(iso?: string | null): Date | null {
  if (!iso || typeof iso !== 'string') return null;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function getVnDateKey(iso?: string | null): string | null {
  const d = parseIsoDate(iso);
  if (!d) return null;
  return vnPartsFormatter.format(d);
}

export function formatVnFullDateTime(iso?: string | null): string {
  const d = parseIsoDate(iso);
  if (!d) return 'Chưa rõ thời gian';
  return vnFullFormatter.format(d);
}

export function formatQueueTimestamp(iso?: string | null, now: Date = new Date()): string {
  const d = parseIsoDate(iso);
  if (!d) return 'Đã đồng bộ';
  const todayKey = vnPartsFormatter.format(now);
  const dateKey = vnPartsFormatter.format(d);
  if (dateKey === todayKey) return vnTimeFormatter.format(d);
  return vnDayMonthTimeFormatter.format(d);
}

export function formatDaySeparatorLabel(iso?: string | null, now: Date = new Date()): string {
  const d = parseIsoDate(iso);
  if (!d) return 'Chưa rõ ngày';
  const todayKey = vnPartsFormatter.format(now);
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const yesterdayKey = vnPartsFormatter.format(yesterday);
  const dateKey = vnPartsFormatter.format(d);
  if (dateKey === todayKey) return 'Hôm nay';
  if (dateKey === yesterdayKey) return 'Hôm qua';
  return vnDateFormatter.format(d);
}

export function formatTimeSourceLabel(source?: ActivityTimeSource | string | null): string {
  switch (source) {
    case 'source_message_time':
    case 'source_occurred_at':
      return 'Giờ gốc từ nguồn';
    case 'conversation_updated_at':
      return 'Giờ cập nhật hội thoại';
    case 'ingested_at':
      return 'Giờ hệ thống đồng bộ (ingested_at)';
    default:
      return 'Thời điểm quan sát';
  }
}

export function formatTimeSourceTooltip(iso?: string | null, source?: ActivityTimeSource | string | null): string {
  const full = formatVnFullDateTime(iso);
  return `${full} (GMT+7) · ${formatTimeSourceLabel(source)}`;
}

export function providerShortLabel(provider?: string | null): string {
  switch ((provider ?? '').toLowerCase()) {
    case 'pancake':
    case 'pancake_chat': return 'Pancake';
    case 'meta-page':
    case 'meta_lead_ads':
    case 'meta_ads': return 'Meta Page';
    case 'zalo-personal':
    case 'personal_zalo': return 'Zalo';
    case 'zalo-oa':
    case 'zalo_oa': return 'Zalo OA';
    default: return provider || 'Nguồn ngoài';
  }
}

export function nativePlatformLabel(pagePlatform?: string | null, provider?: string | null): string {
  const raw = (pagePlatform ?? '').trim().toLowerCase();
  switch (raw) {
    case 'tiktok_business_messaging':
    case 'tiktok': return 'TikTok';
    case 'facebook':
    case 'fb': return 'Facebook';
    case 'instagram':
    case 'ig': return 'Instagram';
    case 'zalo_oa':
    case 'zalo-oa': return 'Zalo OA';
    case 'personal_zalo':
    case 'zalo-personal':
    case 'zalo': return 'Zalo';
    case 'whatsapp':
    case 'whatsapp_official': return 'WhatsApp';
    case 'telegram': return 'Telegram';
    case 'line': return 'LINE';
    case 'pke_chat_plugin':
    case 'webchat': return 'Live Chat';
    default:
      if (raw) return pagePlatform!.trim();
      return providerShortLabel(provider);
  }
}

export function resolveNativePlatformKey(item: Pick<ProtectedConversationItem, 'pagePlatform' | 'provider'> | null | undefined): string {
  if (!item) return 'generic';
  const raw = (item.pagePlatform ?? '').trim().toLowerCase();
  if (raw) return raw;
  return (item.provider ?? '').trim().toLowerCase() || 'generic';
}

export function threadTypeLabel(threadType?: string | null): string {
  switch ((threadType ?? '').trim().toUpperCase()) {
    case 'INBOX': return 'Tin nhắn';
    case 'COMMENT': return 'Bình luận';
    case 'LIVESTREAM': return 'Livestream';
    case 'MESSAGE': return 'Tin nhắn';
    default: return threadType?.trim() || 'Tin nhắn';
  }
}

export function inferIntakeSourceChannel(pagePlatform?: string | null, provider?: string | null): string {
  const platform = (pagePlatform ?? '').trim().toLowerCase();
  if (platform.includes('tiktok')) return 'tiktok';
  if (platform.includes('instagram') || platform === 'ig') return 'instagram';
  if (platform.includes('zalo')) return 'zalo';
  if (platform.includes('whatsapp')) return 'whatsapp';
  if (platform.includes('facebook') || platform === 'fb' || platform === 'messenger') return 'facebook_messenger';
  if (platform === 'telegram' || platform === 'line' || platform === 'pke_chat_plugin') return 'other';
  const prov = (provider ?? '').trim().toLowerCase();
  if (prov.includes('zalo')) return 'zalo';
  if (prov === 'meta-page') return 'facebook_messenger';
  return 'other';
}

export function maskShortId(raw?: string | null, keep = 6): string {
  if (!raw || typeof raw !== 'string') return 'chưa rõ';
  const trimmed = raw.trim();
  if (trimmed.length <= keep + 2) return trimmed;
  return `…${trimmed.slice(-keep)}`;
}

export function hasResolvedDisplayName(item: ProtectedConversationItem | null | undefined): boolean {
  if (!item) return false;
  const genericPrefix = `Pancake ${item.conversationId}`;
  const rawName = item.displayName?.trim();
  if (rawName && rawName !== item.conversationId && rawName !== genericPrefix) return true;
  return Boolean(
    item.associatedLeads?.some((l) => {
      const n = l.displayName?.trim();
      return Boolean(n && n !== item.conversationId && n !== genericPrefix);
    }),
  );
}

export function resolveConversationDisplayTitle(item: ProtectedConversationItem | null | undefined): string {
  if (!item) return 'Chọn hội thoại';
  const genericPrefix = `Pancake ${item.conversationId}`;
  const rawName = item.displayName?.trim();
  if (rawName && rawName !== item.conversationId && rawName !== genericPrefix) return rawName;
  const leadName = item.associatedLeads
    ?.find((l) => l.displayName && l.displayName !== item.conversationId && l.displayName !== genericPrefix)
    ?.displayName?.trim();
  if (leadName) return leadName;
  return 'Khách hàng chưa rõ tên';
}

const AVATAR_TONES = [
  'bg-blue-100 text-blue-800',
  'bg-emerald-100 text-emerald-800',
  'bg-violet-100 text-violet-800',
  'bg-amber-100 text-amber-900',
  'bg-rose-100 text-rose-800',
  'bg-teal-100 text-teal-800',
] as const;

export function getCustomerInitials(name?: string | null): string {
  const cleaned = (name ?? '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^A-Za-zÀ-ỹ0-9\s]/g, ' ')
    .trim();
  if (!cleaned || cleaned.toLowerCase().startsWith('khách hàng chưa rõ')) return 'KH';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function getAvatarToneClass(seed?: string | null): string {
  const text = seed ?? '';
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length]!;
}

export function summarizeConversationLeads(leads: readonly ProtectedConversationLead[] | undefined): {
  readonly primary: ProtectedConversationLead | null;
  readonly additionalCount: number;
  readonly all: readonly ProtectedConversationLead[];
} {
  const seen = new Map<string, ProtectedConversationLead>();
  for (const lead of leads ?? []) {
    if (!seen.has(lead.leadId)) seen.set(lead.leadId, lead);
  }
  const unique = [...seen.values()];
  return {
    primary: unique[0] ?? null,
    additionalCount: Math.max(0, unique.length - 1),
    all: unique,
  };
}

export function normalizeAttachmentKind(att: Pick<ProtectedConversationAttachment, 'kind' | 'type' | 'mimeType'>): string {
  const raw = (att.kind ?? att.type ?? '').trim().toLowerCase();
  if (raw === 'photo' || raw === 'image' || raw.startsWith('image/')) return 'image';
  if (raw === 'video' || raw.startsWith('video/')) return 'video';
  if (raw === 'audio' || raw === 'voice' || raw.startsWith('audio/')) return 'audio';
  if (raw === 'sticker') return 'sticker';
  if (raw === 'reaction') return 'reaction';
  if (raw === 'ad_click') return 'ad_click';
  if (raw === 'ad_referral' || raw === 'come_from_tiktok_ads' || raw === 'come_from_ads') return 'ad_referral';
  if (raw === 'replied_message') return 'replied_message';
  if (raw === 'embed_video' || raw === 'embed_ttm_video') return 'embed_video';
  if (raw === 'link') return 'link';
  if (raw === 'address') return 'address';
  if (raw === 'template' || raw === 'card') return 'template';
  if (raw === 'system_message' || raw === 'system') return 'system_message';
  if (raw === 'file' || raw === 'document') return 'file';
  if (att.mimeType?.startsWith('image/')) return 'image';
  if (att.mimeType?.startsWith('video/')) return 'video';
  if (att.mimeType?.startsWith('audio/')) return 'audio';
  return raw || 'file';
}

export function normalizeAssetState(state?: string | null): string | undefined {
  if (!state || typeof state !== 'string') return undefined;
  const s = state.trim().toLowerCase();
  if (!s) return undefined;
  if (s === 'available' || s === 'ready' || s === 'stored') return 'available';
  if (s === 'reference_only' || s === 'external_reference') return 'reference_only';
  if (s === 'expired' || s === 'revoked') return 'expired';
  if (s === 'denied' || s === 'forbidden') return 'denied';
  if (s === 'unsupported') return 'unsupported';
  if (s === 'unavailable' || s === 'failed' || s === 'missing') return 'unavailable';
  return s;
}

export function formatAttachmentBadge(att: ProtectedConversationAttachment): string {
  const kind = normalizeAttachmentKind(att);
  const kindMap: Record<string, string> = {
    image: 'Hình ảnh',
    video: 'Video',
    audio: 'Âm thanh',
    file: 'Tệp',
    sticker: 'Sticker',
    template: 'Thẻ',
    ad_click: 'Quảng cáo TikTok',
    ad_referral: 'Nguồn quảng cáo',
    embed_video: 'Video TikTok',
    link: 'Liên kết',
    address: 'Địa chỉ',
    reaction: 'Cảm xúc',
    replied_message: 'Trích dẫn',
    system_message: 'Thông báo hệ thống',
  };
  const base = kindMap[kind] ?? 'Đính kèm';
  const labelName = att.fileName || att.title;
  const name = labelName ? `: ${labelName}` : '';
  const stateMap: Record<string, string> = {
    reference_only: 'tham chiếu',
    expired: 'hết hạn',
    denied: 'không có quyền',
    unavailable: 'không khả dụng',
    unsupported: 'chưa hỗ trợ',
  };
  const normState = normalizeAssetState(att.assetState);
  const state = normState && stateMap[normState] ? ` (${stateMap[normState]})` : '';
  return `${base}${name}${state}`;
}

export function resolveMessageSpeakerLabel(msg: ProtectedConversationMessage, isOutbound: boolean): string {
  if (isOutbound) {
    const staff = msg.adminName?.trim() || msg.senderName?.trim();
    if (staff && staff.toUpperCase() !== 'UNKNOWN') return staff;
    return 'Nhân viên';
  }
  const sender = msg.senderName?.trim();
  if (sender && sender.toUpperCase() !== 'UNKNOWN') return sender;
  return 'Khách hàng';
}

export function formatMessageTimestamp(msg: ProtectedConversationMessage, now: Date = new Date()): string {
  const iso = msg.occurredAt ?? msg.observedAt ?? '';
  const d = parseIsoDate(iso);
  if (!d) return 'Chưa rõ giờ';
  const todayKey = vnPartsFormatter.format(now);
  const dateKey = vnPartsFormatter.format(d);
  const formatted = dateKey === todayKey ? vnTimeFormatter.format(d) : vnDayMonthTimeFormatter.format(d);
  if (msg.timeSource === 'source_occurred_at' || msg.timeSource === 'source_message_time') {
    return `${formatted} (giờ nguồn)`;
  }
  return formatted;
}

export function isSafeRenderableMediaUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/v1/media/') || trimmed.startsWith('data:image/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return parsed.toString();
    if (parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

export function getSafeTikTokEmbedUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.tiktok.com') return null;
    if (!parsed.pathname.startsWith('/player/')) return null;
    parsed.searchParams.set('autoplay', '1');
    return parsed.toString();
  } catch {
    return null;
  }
}
