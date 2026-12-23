export type ConversationCompleteness = 'UNKNOWN' | 'PARTIAL' | 'COMPLETE';
export type ConversationVerification = 'UNVERIFIED' | 'SOURCE_AUTHENTICATED' | 'VERIFIED';
export type ActivityTimeSource =
  | 'source_message_time'
  | 'source_occurred_at'
  | 'conversation_updated_at'
  | 'ingested_at';

export interface ProtectedAttachmentButton {
  readonly title?: string;
  readonly url?: string;
}

export interface ProtectedConversationAttachment {
  readonly id?: string | null;
  readonly kind?: string;
  readonly type?: string;
  readonly url?: string | null;
  readonly previewUrl?: string | null;
  readonly streamUrl?: string | null;
  readonly mediaAssetId?: string | null;
  readonly fileName?: string | null;
  readonly mimeType?: string | null;
  readonly title?: string | null;
  readonly description?: string | null;
  readonly message?: string | null;
  readonly link?: string | null;
  readonly emoji?: string | null;
  readonly adId?: string | null;
  readonly embedUrl?: string | null;
  readonly clickFrom?: string | null;
  readonly contentType?: string | null;
  readonly senderName?: string | null;
  readonly assetState?: string;
  readonly unavailableReason?: string | null;
  readonly buttons?: readonly ProtectedAttachmentButton[];
}

export interface ProtectedConversationReferral {
  readonly adId?: string | null;
  readonly postId?: string | null;
  readonly source?: string | null;
  readonly ref?: string | null;
  readonly ctwaClid?: string | null;
}

export interface ProtectedConversationTagDetail {
  readonly id?: string;
  readonly text: string;
  readonly color?: string;
}

export interface ProtectedConversationAssignee {
  readonly id?: string;
  readonly name?: string;
  readonly email?: string;
}

export interface ProtectedConversationProfileNote {
  readonly id?: string;
  readonly message: string;
  readonly createdAt?: string;
  readonly createdBy?: string;
}

export interface ProtectedConversationProfileOrder {
  readonly id?: string;
  readonly status?: string;
  readonly total?: number;
  readonly currency?: string;
  readonly createdAt?: string;
}

export interface ProtectedConversationAdClick {
  readonly adId?: string;
  readonly postId?: string;
  readonly insertedAt?: string;
}

export interface ProtectedConversationCustomerProfile {
  readonly pageCustomerId?: string;
  readonly psid?: string;
  readonly globalCustomerId?: string;
  readonly gender?: string;
  readonly birthday?: string;
  readonly livesIn?: string;
  readonly canInbox?: boolean;
  readonly isBanned?: boolean;
  readonly phoneNumbers?: readonly string[];
  readonly emails?: readonly string[];
  readonly orderCount?: number;
  readonly purchasedAmount?: number;
  readonly levelName?: string;
  readonly notes?: readonly ProtectedConversationProfileNote[];
  readonly recentOrders?: readonly ProtectedConversationProfileOrder[];
  readonly adClicks?: readonly ProtectedConversationAdClick[];
  readonly allowUseDataForTrainingAi?: boolean | null;
}

export interface ProtectedConversationMessage {
  readonly messageId: string | null;
  readonly conversationId?: string;
  readonly pageId?: string | null;
  readonly observedAt: string;
  readonly occurredAt?: string | null;
  readonly ingestedAt?: string | null;
  readonly timeSource?: ActivityTimeSource | null;
  readonly utterance: string | null;
  readonly speaker: string;
  readonly senderId?: string | null;
  readonly senderName?: string | null;
  readonly adminId?: string | null;
  readonly adminName?: string | null;
  readonly isAutomated?: boolean | null;
  readonly aiGenerated?: boolean | null;
  readonly isRemoved?: boolean | null;
  readonly removedBy?: string | null;
  readonly replyToMessageId?: string | null;
  readonly contentType?: string;
  readonly attachments?: readonly ProtectedConversationAttachment[];
  readonly hadHtml?: boolean;
  readonly completeness: string;
  readonly verification: string;
  readonly receiptId: string;
}

export interface ProtectedConversationLead {
  readonly leadId: string;
  readonly displayName?: string;
  readonly status?: string;
}

export interface ProtectedConversationItem {
  readonly canonicalId: string;
  readonly conversationId: string;
  readonly connectionId: string;
  readonly pageId: string | null;
  readonly pageName?: string | null;
  readonly pagePlatform?: string | null;
  readonly pageAvatarUrl?: string | null;
  readonly threadType?: string | null;
  readonly provider: string | null;
  readonly displayName?: string | null;
  readonly channel?: string | null;
  readonly tags?: readonly string[];
  readonly tagsDetailed?: readonly ProtectedConversationTagDetail[];
  readonly currentAssignUsers?: readonly ProtectedConversationAssignee[];
  readonly customerAvatarUrl?: string | null;
  readonly crmCustomerId?: string | null;
  readonly customerProfile?: ProtectedConversationCustomerProfile | null;
  readonly referral?: ProtectedConversationReferral | null;
  readonly lastActivityAt?: string | null;
  readonly lastActivityTimeSource?: ActivityTimeSource | null;
  readonly seen?: boolean | null;
  readonly messageCount?: number | null;
  readonly hasPhone?: boolean | null;
  readonly historicalLeadAmplificationCount?: number;
  readonly messages: readonly ProtectedConversationMessage[];
  readonly messageHistoryLimit?: number;
  readonly messageHistoryTruncated?: boolean;
  readonly completeness: ConversationCompleteness | string;
  readonly verification: ConversationVerification | string;
  readonly associatedLeads?: readonly ProtectedConversationLead[];
  readonly associationState?: 'known' | 'none' | 'partial';
}

export interface ProtectedConversationContextResponse {
  readonly item: ProtectedConversationItem;
  readonly completeness: ConversationCompleteness;
  readonly verification: ConversationVerification;
}

export interface ProtectedConversationContextError {
  readonly status?: number;
  readonly message?: string;
  readonly body?: { readonly code?: string; readonly message?: string };
}

const SAFE_CONVERSATION_ID = /^[A-Za-z0-9:_./+=-]{1,256}$/u;
const SAFE_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ALLOWED_COMPLETENESS = new Set<string>(['UNKNOWN', 'PARTIAL', 'COMPLETE']);
const ALLOWED_VERIFICATION = new Set<string>(['UNVERIFIED', 'SOURCE_AUTHENTICATED', 'VERIFIED']);

export function isValidCompleteness(value: unknown): value is ConversationCompleteness {
  return typeof value === 'string' && ALLOWED_COMPLETENESS.has(value);
}

export function isValidVerification(value: unknown): value is ConversationVerification {
  return typeof value === 'string' && ALLOWED_VERIFICATION.has(value);
}

export function buildProtectedConversationContextPath(target: {
  readonly conversationId: string;
  readonly connectionId?: string | null;
  readonly pageId?: string | null;
  readonly provider?: string | null;
}): string {
  const conversationId = target.conversationId.trim();
  if (!SAFE_CONVERSATION_ID.test(conversationId) || conversationId.includes('..')) {
    throw new Error('CONVERSATION_ID_INVALID');
  }
  const params = new URLSearchParams();
  if (typeof target.connectionId === 'string' && SAFE_UUID.test(target.connectionId.trim())) {
    params.set('connectionId', target.connectionId.trim());
  }
  if (typeof target.pageId === 'string' && target.pageId.trim()) {
    params.set('pageId', target.pageId.trim());
  }
  if (
    target.provider === 'pancake' ||
    target.provider === 'meta-page' ||
    target.provider === 'zalo-personal' ||
    target.provider === 'zalo-oa'
  ) {
    params.set('provider', target.provider);
  }
  const query = params.toString();
  return `/v1/source-integrations/conversations/${encodeURIComponent(conversationId)}/context${query ? `?${query}` : ''}`;
}

export function validateProtectedConversationContext(
  payload: unknown,
  expected?: {
    readonly conversationId?: string;
    readonly canonicalId?: string;
    readonly connectionId?: string;
  },
): ProtectedConversationContextResponse {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('INVALID_CONTEXT_RESPONSE');
  }
  const record = payload as Record<string, unknown>;
  if (!isValidCompleteness(record.completeness) || !isValidVerification(record.verification)) {
    throw new Error('UNTRUSTED_CONTEXT_PROVENANCE');
  }
  const item = record.item as Record<string, unknown> | undefined;
  if (
    !item ||
    typeof item !== 'object' ||
    Array.isArray(item) ||
    typeof item.canonicalId !== 'string' ||
    typeof item.conversationId !== 'string' ||
    typeof item.connectionId !== 'string' ||
    !Array.isArray(item.messages)
  ) {
    throw new Error('INVALID_CONTEXT_RESPONSE');
  }
  if (!isValidCompleteness(item.completeness) || !isValidVerification(item.verification)) {
    throw new Error('UNTRUSTED_CONTEXT_PROVENANCE');
  }
  // Fail-closed guard: never permit the envelope to silently upgrade or relabel item provenance.
  if (record.completeness !== item.completeness || record.verification !== item.verification) {
    throw new Error('UNTRUSTED_CONTEXT_PROVENANCE');
  }
  if (expected?.conversationId && item.conversationId !== expected.conversationId) {
    throw new Error('CONVERSATION_SCOPE_MISMATCH');
  }
  if (expected?.canonicalId && item.canonicalId !== expected.canonicalId) {
    throw new Error('CONVERSATION_SCOPE_MISMATCH');
  }
  if (expected?.connectionId && item.connectionId !== expected.connectionId) {
    throw new Error('CONVERSATION_SCOPE_MISMATCH');
  }
  return payload as ProtectedConversationContextResponse;
}

export function formatProtectedConversationContextError(error: ProtectedConversationContextError): string {
  const code = error?.body?.code;
  if (error?.status === 401) {
    return 'Phiên đăng nhập không còn hiệu lực. Hãy đăng nhập lại để đọc ngữ cảnh hội thoại được bảo vệ.';
  }
  if (error?.status === 403) {
    return 'Bạn không có quyền truy cập ngữ cảnh hội thoại này trong phạm vi hiện tại. Không hiển thị dữ liệu cũ.';
  }
  if (error?.status === 404 && code === 'SOURCE_INTEGRATION_DISABLED') {
    return 'Tính năng đọc ngữ cảnh nguồn đang tắt trên máy chủ.';
  }
  if (error?.status === 404) {
    return 'Không tìm thấy ngữ cảnh hội thoại trong phạm vi workspace và quyền hiện tại.';
  }
  if (error?.status === 409 && code === 'CONVERSATION_SCOPE_AMBIGUOUS') {
    return 'Mã hội thoại xuất hiện ở nhiều kết nối/trang khác nhau. Chọn đúng hội thoại theo kết nối để tránh trộn ngữ cảnh.';
  }
  if (error?.status === 400) {
    return 'Mã hội thoại hoặc tham số phạm vi không hợp lệ.';
  }
  return error?.message ?? 'Không thể tải ngữ cảnh hội thoại được bảo vệ.';
}
