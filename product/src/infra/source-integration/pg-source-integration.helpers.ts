import { extractPancakeAttachments, sanitizePancakeHtmlContent } from '../../ports/pancake-content-sanitizer';
import type { SourceActivityTimeSource, SourceConnection, SourceConversationAttachment, SourceConversationMessage, SourceConversationTagDetail } from '../../ports/source-observation';

export interface GroupedConversationRow {
  _sortTime: string;
  _sortId: string;
  canonicalId: string;
  conversationId: string;
  connectionId: string;
  pageId: string | null;
  pageName: string | null;
  pagePlatform: string | null;
  pageAvatarUrl: string | null;
  threadType: string | null;
  provider: SourceConnection['provider'] | null;
  displayName: string | null;
  channel: string | null;
  seen: boolean | null;
  messageCount: number | null;
  hasPhone: boolean | null;
  tags: string[];
  tagsDetailed: SourceConversationTagDetail[];
  currentAssignUsers: Readonly<Record<string, unknown>>[];
  customerAvatarUrl: string | null;
  customerProfile: Readonly<Record<string, unknown>> | null;
  crmCustomerId: string | null;
  _pancakeNativeKeys?: string[];
  referral: unknown;
  lastActivityAt: string | null;
  lastActivityTimeSource: SourceActivityTimeSource;
  messages: SourceConversationMessage[];
  _messageHistoryTruncated: boolean;
  associatedLeads?: Array<{ leadId: string; displayName: string; status: string }>;
  associationState?: 'known' | 'none' | 'partial';
  historicalLeadAmplificationCount?: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const optStr = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function resolveMessageTimeFields(row: Record<string, unknown>, orig: Record<string, unknown> | null): {
  readonly effectiveIso: string;
  readonly occurredAt: string | null;
  readonly ingestedIso: string;
  readonly timeSource: SourceActivityTimeSource;
} {
  const ingestedIso = new Date(String(row.created_at)).toISOString();
  const hasOccurredAt = row.has_occurred_at === true;
  if (hasOccurredAt && row.effective_time) {
    const iso = new Date(String(row.effective_time)).toISOString();
    return { effectiveIso: iso, occurredAt: iso, ingestedIso, timeSource: 'source_message_time' };
  }
  const convUpdated = optStr(orig?.conversationUpdatedAt);
  if (convUpdated && Number.isFinite(Date.parse(convUpdated))) {
    const iso = new Date(convUpdated).toISOString();
    return { effectiveIso: iso, occurredAt: null, ingestedIso, timeSource: 'conversation_updated_at' };
  }
  const effectiveIso = new Date(String(row.effective_time ?? row.created_at)).toISOString();
  return { effectiveIso, occurredAt: null, ingestedIso, timeSource: 'ingested_at' };
}

/**
 * Re-normalizes legacy stored attachments from immutable `protectedEvidencePayload` on read
 * whenever historical records still carry `unknown` or untyped `system_message` entries,
 * unlocking TikTok `ad_click`, `reaction`, `replied_message`, `embed_ttm_video`, `link`, and `address`
 * without requiring provider re-sync.
 */
export function resolveEffectiveMessageAttachments(
  orig: Record<string, unknown> | null,
): readonly SourceConversationAttachment[] | undefined {
  const stored = Array.isArray(orig?.attachments) ? (orig.attachments as SourceConversationAttachment[]) : [];
  const pep = isObj(orig?.protectedEvidencePayload) ? orig.protectedEvidencePayload : null;
  const needsUpgrade = stored.length === 0 || stored.some(
    (a) => a && (a.kind === 'unknown' || (a.kind === 'system_message' && !a.contentType)),
  );
  if (pep && needsUpgrade && (Array.isArray(pep.attachments) || isObj(pep.attachment) || pep.sticker !== undefined)) {
    const reparsed = extractPancakeAttachments(pep);
    if (reparsed.length > 0) {
      if (stored.length === reparsed.length) {
        return reparsed.map((next, idx) => {
          const prev = stored[idx] as (SourceConversationAttachment & { streamUrl?: string | null; mediaAssetId?: string | null }) | undefined;
          if (!prev) return next;
          const keepPrev = prev.kind !== 'unknown' && !(prev.kind === 'system_message' && !prev.contentType);
          if (keepPrev) return prev;
          return {
            ...next,
            ...(prev.streamUrl ? { streamUrl: prev.streamUrl } : {}),
            ...(prev.mediaAssetId ? { mediaAssetId: prev.mediaAssetId } : {}),
          };
        });
      }
      return reparsed;
    }
  }
  return stored.length > 0 ? stored : undefined;
}

export function buildConversationMessageFromRow(
  row: Record<string, unknown>,
  conversationId: string,
  orig: Record<string, unknown> | null,
  time: { readonly effectiveIso: string; readonly occurredAt: string | null; readonly ingestedIso: string; readonly timeSource: SourceActivityTimeSource },
): SourceConversationMessage {
  const isRemoved = orig?.isRemoved === true || row.lifecycle === 'deletion-labelled';
  const sanitized = isRemoved || row.utterance === null || row.utterance === undefined ? null : sanitizePancakeHtmlContent(row.utterance);
  const attachments = resolveEffectiveMessageAttachments(orig);
  return {
    messageId: typeof row.message_id === 'string' ? row.message_id : null,
    conversationId,
    pageId: typeof row.page_id === 'string' ? row.page_id : null,
    observedAt: time.effectiveIso,
    occurredAt: time.occurredAt,
    ingestedAt: time.ingestedIso,
    timeSource: time.timeSource,
    utterance: isRemoved ? null : sanitized === null ? null : sanitized.text,
    speaker: String(row.speaker ?? 'unknown'),
    receiptId: String(row.receipt_id),
    ...(optStr(orig?.senderId) ? { senderId: optStr(orig?.senderId) } : {}),
    ...(optStr(orig?.senderName) ? { senderName: optStr(orig?.senderName) } : {}),
    ...(optStr(orig?.adminId) ? { adminId: optStr(orig?.adminId) } : {}),
    ...(optStr(orig?.adminName) ? { adminName: optStr(orig?.adminName) } : {}),
    ...(orig?.isAutomated === true ? { isAutomated: true } : {}),
    ...(orig?.aiGenerated === true ? { aiGenerated: true } : {}),
    ...(isRemoved ? { isRemoved: true, removedBy: optStr(orig?.removedBy) } : {}),
    ...(optStr(orig?.replyToMessageId) ? { replyToMessageId: optStr(orig?.replyToMessageId) } : {}),
    ...(typeof orig?.contentType === 'string' ? { contentType: orig.contentType as SourceConversationMessage['contentType'] } : {}),
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    ...(sanitized?.hadHtml || orig?.hadHtml ? { hadHtml: true } : {}),
    verification: 'UNVERIFIED',
    completeness: 'UNKNOWN',
  };
}

export function mergeConversationMetadataFromRow(
  group: GroupedConversationRow,
  row: Record<string, unknown>,
  orig: Record<string, unknown> | null,
): void {
  const id = group.conversationId;
  if (typeof row.obs_display_name === 'string' && row.obs_display_name.trim()) {
    const cand = row.obs_display_name.trim();
    if (!group.displayName || group.displayName === `Pancake ${id}` || group.displayName === id) group.displayName = cand;
  }
  if (!group.pageName) group.pageName = optStr(row.resolved_page_name);
  if (!group.pagePlatform) group.pagePlatform = optStr(row.resolved_page_platform);
  if (!group.pageAvatarUrl) group.pageAvatarUrl = optStr(row.resolved_page_avatar_url);
  if (!group.crmCustomerId) group.crmCustomerId = optStr(row.resolved_crm_customer_id);
  if (!orig) return;

  if (group.pageId) {
    const keys = group._pancakeNativeKeys ?? (group._pancakeNativeKeys = []);
    const addKey = (kind: string, idVal: unknown) => {
      const s = optStr(idVal);
      if (!s) return;
      const k = `pancake:${group.pageId}:${kind}:${s}`;
      if (!keys.includes(k)) keys.push(k);
    };
    addKey('page_customer_id', orig.pageCustomerId);
    addKey('psid', orig.fromPsid);
    addKey('global_customer_id', orig.globalCustomerId);
    const evidence = isObj(orig.protectedEvidencePayload) ? orig.protectedEvidencePayload : null;
    const fromObj = evidence && isObj(evidence.from) ? evidence.from : null;
    const fromId = optStr(fromObj?.id);
    if (fromId && fromId !== group.pageId) addKey('psid', fromId);
  }

  if (!group.threadType) group.threadType = optStr(orig.threadType);
  if (!group.pagePlatform) group.pagePlatform = optStr(orig.pagePlatform);
  if (!group.channel) group.channel = optStr(orig.pagePlatform) ?? optStr(orig.channel);
  // Mutable conversation context uses latest-observed semantics (rows iterate chronologically ASC)
  if (typeof orig.seen === 'boolean') group.seen = orig.seen;
  if (typeof orig.messageCount === 'number' && Number.isSafeInteger(orig.messageCount)) {
    group.messageCount = group.messageCount === null ? orig.messageCount : Math.max(group.messageCount, orig.messageCount);
  }
  if (typeof orig.hasPhone === 'boolean') group.hasPhone = orig.hasPhone;
  const nextAvatar = optStr(orig.customerAvatarUrl);
  if (nextAvatar) group.customerAvatarUrl = nextAvatar;
  if (isObj(orig.referral)) group.referral = orig.referral;
  if (isObj(orig.customerProfileSummary)) {
    group.customerProfile = group.customerProfile
      ? { ...group.customerProfile, ...orig.customerProfileSummary }
      : orig.customerProfileSummary;
  }
  if (!group.crmCustomerId) group.crmCustomerId = optStr(orig.crmCustomerId);
  if (Array.isArray(orig.currentAssignUsers) && orig.currentAssignUsers.length > 0) {
    group.currentAssignUsers = orig.currentAssignUsers.filter(isObj);
  }
  if (Array.isArray(orig.tags)) {
    for (const t of orig.tags) {
      if (typeof t === 'string' && !group.tags.includes(t)) group.tags.push(t);
    }
  }
  if (Array.isArray(orig.tagsDetailed)) {
    const seenTexts = new Set(group.tagsDetailed.map((d) => d.text));
    for (const td of orig.tagsDetailed) {
      if (isObj(td) && typeof td.text === 'string' && td.text.trim() && !seenTexts.has(td.text.trim())) {
        seenTexts.add(td.text.trim());
        group.tagsDetailed.push({
          ...(optStr(td.id) ? { id: optStr(td.id)! } : {}),
          text: td.text.trim(),
          ...(optStr(td.color) ? { color: optStr(td.color)! } : {}),
        });
      }
    }
  }
}

/**
 * Deduplicates canonical messages by messageId across multi-route deliveries (REST/MCP/Webhook)
 * and supersedes earlier text with newer immutable edit/deletion revisions while keeping
 * chronological timeline position.
 */
export function upsertCanonicalConversationMessage(
  messages: SourceConversationMessage[],
  incoming: SourceConversationMessage,
): void {
  if (!incoming.messageId) {
    messages.push(incoming);
    return;
  }
  const existingIdx = messages.findIndex((m) => m.messageId === incoming.messageId);
  if (existingIdx === -1) {
    messages.push(incoming);
    return;
  }
  const prev = messages[existingIdx]!;
  messages[existingIdx] = {
    ...prev,
    ...incoming,
    // Keep original message timestamp if incoming revision omitted occurredAt
    occurredAt: incoming.occurredAt ?? prev.occurredAt,
    observedAt: incoming.occurredAt ? incoming.observedAt : prev.observedAt,
    // If recalled/deleted in the newer revision, clear visible utterance honestly
    utterance: incoming.isRemoved ? '' : (incoming.utterance ?? prev.utterance),
    attachments: incoming.isRemoved ? undefined : (incoming.attachments ?? prev.attachments),
  };
}
