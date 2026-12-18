import type {
  ProtectedConversationAttachment,
  ProtectedConversationItem,
  ProtectedConversationLead,
  ProtectedConversationMessage,
} from './protected-conversation-context';

export function providerShortLabel(provider?: string | null): string {
  switch ((provider ?? '').toLowerCase()) {
    case 'pancake':
    case 'pancake_chat': return 'Pancake';
    case 'meta-page':
    case 'meta_lead_ads':
    case 'meta_ads': return 'Meta Page';
    case 'zalo-personal': return 'Zalo cá nhân';
    case 'zalo-oa': return 'Zalo OA';
    default: return provider || 'Nguồn ngoài';
  }
}

export function resolveConversationDisplayTitle(item: ProtectedConversationItem | null | undefined): string {
  if (!item) return 'Chọn hội thoại';
  const genericPrefix = `Pancake ${item.conversationId}`;
  const rawName = item.displayName?.trim();
  if (rawName && rawName !== item.conversationId && rawName !== genericPrefix) return rawName;
  const leadName = item.associatedLeads?.find((l) => l.displayName && l.displayName !== item.conversationId && l.displayName !== genericPrefix)?.displayName?.trim();
  if (leadName) return leadName;
  return rawName || item.conversationId;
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

export function formatAttachmentBadge(att: ProtectedConversationAttachment): string {
  const kindMap: Record<string, string> = {
    image: 'Hình ảnh',
    video: 'Video',
    audio: 'Âm thanh',
    file: 'Tệp',
    sticker: 'Sticker',
    template: 'Thẻ',
  };
  const base = kindMap[att.kind] ?? 'Đính kèm';
  const name = att.fileName ? `: ${att.fileName}` : '';
  const stateMap: Record<string, string> = {
    reference_only: 'tham chiếu',
    expired: 'hết hạn',
    unavailable: 'không khả dụng',
    unsupported: 'chưa hỗ trợ',
  };
  const state = att.assetState && stateMap[att.assetState] ? ` (${stateMap[att.assetState]})` : '';
  return `${base}${name}${state}`;
}

export function formatMessageTimestamp(msg: ProtectedConversationMessage): string {
  const iso = msg.observedAt ?? '';
  const hhmm = iso.length >= 16 ? `${iso.slice(5, 10)} ${iso.slice(11, 16)}` : iso;
  if (msg.timeSource === 'source_occurred_at') return `${hhmm} (giờ nguồn)`;
  return hhmm || 'Chưa rõ giờ';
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
